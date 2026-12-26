import { createPrefixedId } from '../../../../shared/utils/index.js';
import {
    createDefaultMcpServer,
    getDefaultMcpUrlForTransport,
} from '../../../../shared/settings/connection.js';
import { saveDedicatedApiProviderEdits } from './dedicated_api_fields.js';
import { sendToBackground } from '../../../../shared/messaging/index.js';
import { inferMcpTransport, normalizeMcpHeaders } from '../../../../shared/mcp/transport.js';
import { t } from '../../../core/i18n.js';

export function bindConnectionSectionEvents(section) {
    const { providerSelect, mcpEnabled, mcpRefreshTools, mcpTestConnection } = section.elements;
    providerSelect?.addEventListener('change', () => {
        saveDedicatedApiProviderEdits(section);
        section.updateVisibility(providerSelect.value);
    });
    mcpEnabled?.addEventListener('change', () => {
        section.updateMcpVisibility(mcpEnabled.checked === true);
        section.setMcpTestStatus('');
    });

    bindServerSelection(section);
    bindServerEdits(section);
    bindToolSelection(section);
    mcpRefreshTools?.addEventListener('click', () => {
        sendMcpRequest(section, 'MCP_LIST_TOOLS', t('mcpFetchingTools'));
    });
    mcpTestConnection?.addEventListener('click', () => {
        sendMcpRequest(section, 'MCP_TEST_CONNECTION', t('mcpTestingConnection'));
    });
}

function bindServerSelection(section) {
    const { mcpServerSelect, mcpAddServer, mcpRemoveServer, mcpHeaders } = section.elements;
    mcpServerSelect?.addEventListener('change', () => {
        if (!section._saveCurrentServerEdits()) {
            mcpServerSelect.value = section.mcpActiveServerId;
            mcpHeaders?.focus();
            return;
        }
        section.selectMcpServer(mcpServerSelect.value);
    });

    mcpAddServer?.addEventListener('click', () => {
        if (!section._saveCurrentServerEdits()) return mcpHeaders?.focus();
        const server = createDefaultMcpServer();
        section.mcpServers.push(server);
        section.selectMcpServer(server.id);
    });

    mcpRemoveServer?.addEventListener('click', () => {
        section._saveCurrentServerEdits();
        const id = section.mcpActiveServerId;
        if (!id) return;
        section.disconnectMcpServer(id);
        section.mcpToolsUiState.delete(id);
        section.mcpServers = section.mcpServers.filter((server) => server.id !== id);
        if (!section.mcpServers.length) {
            section.mcpServers.push({ ...createDefaultMcpServer(), enabled: false });
        }
        section.selectMcpServer(section.mcpServers[0].id);
    });
}

function bindServerEdits(section) {
    const { mcpServerName, mcpTransport, mcpServerUrl, mcpHeaders, mcpServerEnabled } =
        section.elements;
    const onEdit = () => {
        section._saveCurrentServerEdits();
        section._renderMcpServerOptions();
    };
    for (const input of [mcpServerName, mcpServerUrl, mcpHeaders]) {
        input?.addEventListener('input', onEdit);
    }
    mcpServerEnabled?.addEventListener('change', onEdit);
    mcpTransport?.addEventListener('change', () => {
        const server = section._getActiveServer();
        if (mcpServerUrl) {
            const url = (mcpServerUrl.value || '').trim();
            const nextDefault = getDefaultMcpUrlForTransport(mcpTransport.value || 'sse');
            mcpServerUrl.placeholder = nextDefault;
            // Keep user-supplied endpoints when changing transports.
            if (
                server &&
                (!url || url === getDefaultMcpUrlForTransport(server.transport || 'sse'))
            ) {
                mcpServerUrl.value = nextDefault;
            }
        }
        onEdit();
    });
}

function bindToolSelection(section) {
    const { mcpToolMode, mcpToolSearch, mcpEnableAllTools, mcpDisableAllTools } = section.elements;
    mcpToolMode?.addEventListener('change', () => {
        section._saveCurrentServerEdits();
        section._renderToolsUI();
    });
    mcpToolSearch?.addEventListener('input', () => section._renderToolsUI());
    mcpEnableAllTools?.addEventListener('click', () => selectAllTools(true));
    mcpDisableAllTools?.addEventListener('click', () => selectAllTools(false));

    function selectAllTools(enabled) {
        if (!section._saveCurrentServerEdits()) return section.elements.mcpHeaders?.focus();
        const server = section._getActiveServer();
        if (!server) return;
        const tools = enabled ? section._getCachedTools(server) : [];
        if (enabled && !tools?.length) return;
        server.toolMode = 'selected';
        server.enabledTools = tools.map((tool) => tool.name).filter(Boolean);
        section._loadActiveServerIntoForm();
    }
}

function sendMcpRequest(section, action, status) {
    if (!section._saveCurrentServerEdits()) return;
    const server = section._getActiveServer();
    if (!server) return;
    const requestId = createPrefixedId('mcp');
    section.setMcpTestStatus(status, false, requestId);
    sendToBackground({
        action,
        requestId,
        serverId: server.id,
        transport: inferMcpTransport(server.transport, server.url),
        url: server.url || '',
        headers: normalizeMcpHeaders(server.headers),
    });
}
