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
    const { providerSelect } = section.elements;
    if (providerSelect) {
        providerSelect.addEventListener('change', (event) => {
            saveDedicatedApiProviderEdits(section);
            section.updateVisibility(event.target.value);
        });
    }

    const { mcpEnabled } = section.elements;
    if (mcpEnabled) {
        mcpEnabled.addEventListener('change', (event) => {
            section.updateMcpVisibility(event.target.checked === true);
            section.setMcpTestStatus('');
        });
    }

    const {
        mcpServerSelect,
        mcpAddServer,
        mcpRemoveServer,
        mcpServerName,
        mcpTransport,
        mcpServerUrl,
        mcpHeaders,
        mcpServerEnabled,
        mcpTestConnection,
        mcpToolMode,
        mcpRefreshTools,
        mcpEnableAllTools,
        mcpDisableAllTools,
        mcpToolSearch,
    } = section.elements;

    if (mcpServerSelect) {
        mcpServerSelect.addEventListener('change', (event) => {
            if (!section._saveCurrentServerEdits()) {
                mcpServerSelect.value = section.mcpActiveServerId;
                mcpHeaders?.focus();
                return;
            }
            section.mcpActiveServerId = event.target.value;
            section._loadActiveServerIntoForm();
            section._renderMcpServerOptions();
            section.setMcpTestStatus('');
        });
    }

    if (mcpAddServer) {
        mcpAddServer.addEventListener('click', () => {
            if (!section._saveCurrentServerEdits()) return mcpHeaders?.focus();
            const server = createDefaultMcpServer();
            section.mcpServers.push(server);
            section.mcpActiveServerId = server.id;
            section._renderMcpServerOptions();
            section._loadActiveServerIntoForm();
            section.setMcpTestStatus('');
        });
    }

    if (mcpRemoveServer) {
        mcpRemoveServer.addEventListener('click', () => {
            section._saveCurrentServerEdits();
            const id = section.mcpActiveServerId;
            if (!id) return;

            // Tear down the live transport + clear the cached tool list for the
            // server being removed. Without this the SSE/WebSocket/streamable-
            // HTTP connection stays open in the background's connection map and
            // the UI keeps a stale tool entry for a server that no longer exists.
            section.disconnectMcpServer(id);
            section.mcpToolsCache.delete(id);
            section.mcpToolsUiState.delete(id);

            section.mcpServers = section.mcpServers.filter((server) => server.id !== id);

            if (section.mcpServers.length === 0) {
                const server = createDefaultMcpServer();
                server.enabled = false;
                section.mcpServers = [server];
            }

            section.mcpActiveServerId = section.mcpServers[0].id;
            section._renderMcpServerOptions();
            section._loadActiveServerIntoForm();
            section.setMcpTestStatus('');
        });
    }

    const onEdit = () => {
        section._saveCurrentServerEdits();
        section._renderMcpServerOptions();
    };

    if (mcpServerName) mcpServerName.addEventListener('input', onEdit);
    if (mcpServerUrl) mcpServerUrl.addEventListener('input', onEdit);
    if (mcpHeaders) mcpHeaders.addEventListener('input', onEdit);
    if (mcpTransport) {
        mcpTransport.addEventListener('change', () => {
            const server = section._getActiveServer();
            const prevTransport = server ? server.transport || 'sse' : 'sse';
            const nextTransport = mcpTransport.value || 'sse';

            if (mcpServerUrl) {
                mcpServerUrl.placeholder = getDefaultMcpUrlForTransport(nextTransport);
            }

            if (server && mcpServerUrl) {
                const currentUrl = (mcpServerUrl.value || '').trim();
                const prevDefault = getDefaultMcpUrlForTransport(prevTransport);
                if (!currentUrl || currentUrl === prevDefault) {
                    mcpServerUrl.value = getDefaultMcpUrlForTransport(nextTransport);
                }
            }

            onEdit();
        });
    }
    if (mcpServerEnabled) mcpServerEnabled.addEventListener('change', onEdit);

    if (mcpToolMode) {
        mcpToolMode.addEventListener('change', () => {
            section._saveCurrentServerEdits();
            section._renderToolsUI();
        });
    }

    if (mcpToolSearch) {
        mcpToolSearch.addEventListener('input', () => {
            section._renderToolsUI();
        });
    }

    function bindMcpRequest(button, action, status) {
        button?.addEventListener('click', () => {
            if (!section._saveCurrentServerEdits()) return;
            const server = section._getActiveServer();
            if (!server) return;

            const requestId = createPrefixedId('mcp');
            section.setMcpTestStatus(status(), false, requestId);
            sendToBackground({
                action,
                requestId,
                serverId: server.id,
                transport: inferMcpTransport(server.transport, server.url),
                url: server.url || '',
                headers: normalizeMcpHeaders(server.headers),
            });
        });
    }

    bindMcpRequest(mcpRefreshTools, 'MCP_LIST_TOOLS', () => t('mcpFetchingTools'));
    bindMcpRequest(mcpTestConnection, 'MCP_TEST_CONNECTION', () => t('mcpTestingConnection'));

    if (mcpEnableAllTools) {
        mcpEnableAllTools.addEventListener('click', () => {
            if (!section._saveCurrentServerEdits()) return mcpHeaders?.focus();
            const server = section._getActiveServer();
            if (!server) return;
            const cached = section._getCachedTools(server);
            if (!cached || cached.length === 0) return;
            server.toolMode = 'selected';
            server.enabledTools = cached.map((tool) => tool.name).filter(Boolean);
            section._loadActiveServerIntoForm();
            section._renderToolsUI();
        });
    }

    if (mcpDisableAllTools) {
        mcpDisableAllTools.addEventListener('click', () => {
            if (!section._saveCurrentServerEdits()) return mcpHeaders?.focus();
            const server = section._getActiveServer();
            if (!server) return;
            server.toolMode = 'selected';
            server.enabledTools = [];
            section._loadActiveServerIntoForm();
            section._renderToolsUI();
        });
    }
}
