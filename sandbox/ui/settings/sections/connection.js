import {
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_PROVIDER,
    DEFAULT_THINKING_LEVEL,
} from '../../../../shared/config/constants.js';
import {
    createDefaultMcpServer,
    getDefaultMcpUrlForTransport,
    isMcpServerConfig,
} from '../../../../shared/settings/connection.js';
import {
    inferMcpTransport,
    normalizeMcpHeaders,
    stableMcpHeadersKey,
} from '../../../../shared/mcp/transport.js';
import { normalizeOpenAIWebSearchSettings } from '../../../../shared/settings/openai.js';
import {
    isDedicatedApiProvider,
    normalizeDedicatedApiSettingsPayload,
} from '../../../../shared/settings/dedicated_providers.js';
import { formatMcpHeaders, parseMcpHeadersText } from './mcp_header_fields.js';
import { bindConnectionSectionEvents } from './connection_events.js';
import { sendToBackground } from '../../../../shared/messaging/index.js';
import {
    loadDedicatedApiProviderIntoForm,
    saveDedicatedApiProviderEdits,
} from './dedicated_api_fields.js';
import { modelIcon } from '../../model_icon.js';
import { ModelListEditor } from './provider_model_list.js';
import { queryConnectionElements } from './connection_elements.js';
import { renderMcpToolsUI } from './mcp_tools_view.js';
import { localizeError, t } from '../../../core/i18n.js';
import { createPrefixedId } from '../../../../shared/utils/index.js';
import { getSettingsElement } from '../dom.js';

export function createMcpServerId() {
    return createPrefixedId('srv');
}

function restoreMcpServers(settings) {
    const servers = Array.isArray(settings?.mcpServers)
        ? settings.mcpServers.filter(isMcpServerConfig)
        : [];
    if (servers.length) {
        return servers.map((serverConfig) => ({
            id: serverConfig.id || createMcpServerId(),
            name: serverConfig.name || '',
            transport: serverConfig.transport || DEFAULT_MCP_TRANSPORT,
            url: serverConfig.url || '',
            headers: normalizeMcpHeaders(serverConfig.headers),
            enabled: serverConfig.enabled !== false,
            toolMode: serverConfig.toolMode === 'selected' ? 'selected' : 'all',
            enabledTools: Array.isArray(serverConfig.enabledTools) ? serverConfig.enabledTools : [],
        }));
    }
    // Older settings stored a single server in top-level fields.
    const server = createDefaultMcpServer();
    if (typeof settings?.mcpTransport === 'string' && settings.mcpTransport)
        server.transport = settings.mcpTransport;
    if (typeof settings?.mcpServerUrl === 'string' && settings.mcpServerUrl)
        server.url = settings.mcpServerUrl;
    server.headers = normalizeMcpHeaders(settings?.mcpHeaders);
    server.enabled = settings?.mcpEnabled === true;
    return [server];
}

function setValue(field, value) {
    if (field) field.value = value;
}

function setChecked(field, enabled) {
    if (field) field.checked = enabled === true;
}

export class ConnectionSection {
    constructor() {
        this.elements = queryConnectionElements(getSettingsElement);
        this.mcpServers = [];
        this.mcpActiveServerId = null;
        this.activeProvider = null;
        this.dedicatedApiProviders = normalizeDedicatedApiSettingsPayload();
        this.mcpToolsCache = new Map(); // serverId -> { key, tools }
        this.mcpToolsUiState = new Map(); // serverId -> { openGroups: Set<string> }
        this.modelEditor = new ModelListEditor(this.elements);
        bindConnectionSectionEvents(this);
    }

    setData(settings) {
        const { providerSelect, mcpEnabled } = this.elements;
        this.modelEditor?.reset();
        setValue(providerSelect, settings?.provider || DEFAULT_PROVIDER);
        this._restoreProviderFields(settings || {});
        this.updateVisibility(providerSelect?.value || DEFAULT_PROVIDER);

        if (mcpEnabled) {
            mcpEnabled.checked = settings?.mcpEnabled === true;
            this.updateMcpVisibility(mcpEnabled.checked);
        }
        this.mcpServers = restoreMcpServers(settings);
        const active = this.mcpServers.find((server) => server.id === settings?.mcpActiveServerId);
        this.selectMcpServer(active?.id || this.mcpServers[0].id);
    }

    _restoreProviderFields(settings) {
        const fields = this.elements;
        setValue(fields.officialBaseUrl, settings.officialBaseUrl || DEFAULT_OFFICIAL_BASE_URL);
        setValue(fields.apiKeyInput, settings.apiKey || '');
        setValue(fields.officialModel, settings.officialModel || DEFAULT_OFFICIAL_MODELS);
        setValue(fields.thinkingLevelSelect, settings.thinkingLevel || DEFAULT_THINKING_LEVEL);
        setChecked(fields.webTemporaryChat, settings.webTemporaryChat);
        setChecked(fields.officialWebSearchEnabled, settings.officialWebSearch);

        const openai = normalizeOpenAIWebSearchSettings(settings);
        setValue(fields.openaiBaseUrl, settings.openaiBaseUrl || '');
        setValue(fields.openaiApiKey, settings.openaiApiKey || '');
        setValue(fields.openaiModel, settings.openaiModel || '');
        setValue(
            fields.openaiThinkingLevelSelect,
            settings.openaiThinkingLevel || DEFAULT_THINKING_LEVEL
        );
        setChecked(fields.openaiUseResponsesApi, openai.useResponsesApi);
        setChecked(fields.openaiWebSearch, openai.webSearch);
        this.dedicatedApiProviders = normalizeDedicatedApiSettingsPayload(
            settings.dedicatedApiProviders
        );
    }

    getData() {
        const fields = this.elements;
        const provider = fields.providerSelect?.value ?? DEFAULT_PROVIDER;
        saveDedicatedApiProviderEdits(this, provider);
        if (!this._saveCurrentServerEdits() && fields.mcpEnabled?.checked) return null;

        // Missing controls use defaults. Empty text fields are deliberate edits.
        return {
            provider,
            officialBaseUrl: fields.officialBaseUrl?.value.trim() ?? DEFAULT_OFFICIAL_BASE_URL,
            apiKey: fields.apiKeyInput?.value.trim() ?? '',
            officialModel: fields.officialModel?.value.trim() ?? DEFAULT_OFFICIAL_MODELS,
            thinkingLevel: fields.thinkingLevelSelect?.value ?? DEFAULT_THINKING_LEVEL,
            webTemporaryChat: fields.webTemporaryChat?.checked === true,
            officialWebSearch: fields.officialWebSearchEnabled?.checked === true,
            openaiBaseUrl: fields.openaiBaseUrl?.value.trim() ?? '',
            openaiApiKey: fields.openaiApiKey?.value.trim() ?? '',
            openaiModel: fields.openaiModel?.value.trim() ?? '',
            openaiThinkingLevel: fields.openaiThinkingLevelSelect?.value ?? DEFAULT_THINKING_LEVEL,
            openaiUseResponsesApi: fields.openaiUseResponsesApi?.checked === true,
            openaiWebSearch: fields.openaiWebSearch?.checked === true,
            dedicatedApiProviders: this.dedicatedApiProviders,
            ...this._getMcpSettings(),
        };
    }

    _getMcpSettings() {
        const servers = Array.isArray(this.mcpServers) ? this.mcpServers : [];
        const firstEnabled = servers.find(
            (server) => server.enabled !== false && server.url?.trim()
        );
        return {
            mcpEnabled: this.elements.mcpEnabled?.checked === true,
            mcpServers: structuredClone(servers),
            mcpActiveServerId: this.mcpActiveServerId || (servers[0]?.id ?? null),
            mcpTransport: firstEnabled?.transport || DEFAULT_MCP_TRANSPORT,
            mcpServerUrl: firstEnabled?.url || '',
        };
    }

    selectMcpServer(id) {
        this.mcpActiveServerId = id;
        this._renderMcpServerOptions();
        this._loadActiveServerIntoForm();
        this.setMcpTestStatus('');
    }

    updateVisibility(provider) {
        const { apiKeyContainer, webFields, officialFields, openaiFields, dedicatedApiFields } =
            this.elements;
        if (!apiKeyContainer) return;

        if (webFields) webFields.hidden = provider !== 'web';
        if (officialFields) officialFields.hidden = provider !== 'official';
        if (openaiFields) openaiFields.hidden = provider !== 'openai';
        if (dedicatedApiFields) dedicatedApiFields.hidden = !isDedicatedApiProvider(provider);
        apiKeyContainer.hidden = provider === 'web';
        loadDedicatedApiProviderIntoForm(this, provider);
        getSettingsElement('connection-provider-icon')?.replaceChildren(modelIcon(provider));
        this.activeProvider = provider;
        this.modelEditor?.show(provider);
    }

    updateMcpVisibility(enabled) {
        const { mcpFields } = this.elements;
        if (!mcpFields) return;
        mcpFields.hidden = !enabled;
    }

    _getActiveServer() {
        return (
            this.mcpServers.find((server) => server.id === this.mcpActiveServerId) ||
            this.mcpServers[0] ||
            null
        );
    }

    _saveCurrentServerEdits() {
        const {
            mcpServerName,
            mcpTransport,
            mcpServerUrl,
            mcpHeaders,
            mcpServerEnabled,
            mcpToolMode,
        } = this.elements;

        const server = this._getActiveServer();
        if (!server) return false;

        const prevKey = this._serverKey(server);
        const wasEnabled = server.enabled !== false;

        if (mcpHeaders) {
            try {
                server.headers = parseMcpHeadersText(mcpHeaders.value);
                if (mcpHeaders.getAttribute('aria-invalid') === 'true') {
                    mcpHeaders.removeAttribute('aria-invalid');
                    this.setMcpTestStatus('');
                }
            } catch (error) {
                mcpHeaders.setAttribute('aria-invalid', 'true');
                this.setMcpTestStatus(
                    localizeError(error.message) || t('mcpConnectionFailed'),
                    true
                );
                return false;
            }
        }
        if (mcpServerName) server.name = mcpServerName.value || '';
        if (mcpServerUrl) server.url = (mcpServerUrl.value || '').trim();
        if (mcpTransport)
            server.transport = inferMcpTransport(mcpTransport.value || 'sse', server.url);
        if (mcpServerEnabled) server.enabled = mcpServerEnabled.checked === true;
        if (mcpToolMode) server.toolMode = mcpToolMode.value === 'selected' ? 'selected' : 'all';

        // Disabling or reconfiguring a server invalidates its transport and tool list.
        const nextKey = this._serverKey(server);
        const becameDisabled = wasEnabled && server.enabled === false;
        if (prevKey !== nextKey || becameDisabled) {
            this.setMcpTestStatus('');
            this.disconnectMcpServer(server.id);
            this._renderToolsUI();
        }
        return true;
    }

    // The worker may already have closed the connection.
    disconnectMcpServer(serverId) {
        if (!serverId) return;
        this.mcpToolsCache.delete(serverId);
        try {
            sendToBackground({ action: 'MCP_DISCONNECT', serverId });
        } catch (error) {
            console.warn('[MCP] Failed to request disconnect for server', serverId, error);
        }
    }

    _loadActiveServerIntoForm() {
        const {
            mcpServerSelect,
            mcpServerName,
            mcpTransport,
            mcpServerUrl,
            mcpHeaders,
            mcpServerEnabled,
            mcpToolMode,
        } = this.elements;

        const server = this._getActiveServer();
        if (!server) return;

        setValue(mcpServerSelect, server.id);
        setValue(mcpServerName, server.name || '');
        const transport = inferMcpTransport(server.transport || 'sse', server.url || '');
        server.transport = transport;
        setValue(mcpTransport, transport);
        if (mcpServerUrl) {
            mcpServerUrl.value = server.url || '';
            mcpServerUrl.placeholder = getDefaultMcpUrlForTransport(transport);
        }
        if (mcpHeaders) {
            mcpHeaders.value = formatMcpHeaders(server.headers);
            mcpHeaders.removeAttribute('aria-invalid');
        }
        setChecked(mcpServerEnabled, server.enabled !== false);
        setValue(mcpToolMode, server.toolMode === 'selected' ? 'selected' : 'all');

        this._renderToolsUI();
    }

    _renderMcpServerOptions() {
        const { mcpServerSelect } = this.elements;
        if (!mcpServerSelect) return;

        const active = this._getActiveServer();
        if (active) this.mcpActiveServerId = active.id;

        mcpServerSelect.innerHTML = '';
        for (const server of this.mcpServers) {
            const optionElement = document.createElement('option');
            optionElement.value = server.id;

            const name = (server.name || '').trim();
            const label = name || server.url || t('defaultMcpServer');
            optionElement.textContent = label;
            // Expose enabled state for potential styling; no text prefix
            optionElement.dataset.enabled = server.enabled === false ? 'false' : 'true';
            if (server.enabled === false) optionElement.style.opacity = '0.6';
            mcpServerSelect.appendChild(optionElement);
        }

        if (active) mcpServerSelect.value = active.id;
    }

    setMcpTestStatus(text, isError = false, requestId = null) {
        this.mcpRequestId = requestId;
        const { mcpTestStatus } = this.elements;
        if (!mcpTestStatus) return;
        mcpTestStatus.textContent = text || '';
        mcpTestStatus.classList.toggle('is-error', isError);
        mcpTestStatus.classList.toggle('is-loading', Boolean(requestId));
    }

    matchesMcpRequest(result) {
        return Boolean(
            this.mcpRequestId &&
            result?.requestId === this.mcpRequestId &&
            result.serverId === this.mcpActiveServerId
        );
    }

    _serverKey(server) {
        const transport = (server.transport || 'sse').toLowerCase();
        const url = (server.url || '').trim();
        const headersKey = stableMcpHeadersKey(server.headers);
        return `${transport}:${url}:${headersKey}`;
    }

    _getCachedTools(server) {
        const entry = this.mcpToolsCache.get(server.id);
        if (!entry) return null;
        if (entry.key !== this._serverKey(server)) return null;
        return Array.isArray(entry.tools) ? entry.tools : null;
    }

    setMcpToolsList(serverId, transport, url, tools) {
        const server = this._getActiveServer();
        if (
            !server ||
            server.id !== serverId ||
            server.transport !== transport ||
            server.url !== url
        )
            return this._renderToolsUI();
        this.mcpToolsCache.set(server.id, {
            key: this._serverKey(server),
            tools: Array.isArray(tools) ? tools : [],
        });
        this.setMcpTestStatus('');
        this._renderToolsUI();
    }

    _renderToolsUI() {
        const { mcpToolsSummary, mcpToolList, mcpToolSearch } = this.elements;
        const server = this._getActiveServer();
        if (!server || !mcpToolList || !mcpToolsSummary) return;

        const cached = this._getCachedTools(server) || [];
        renderMcpToolsUI({
            server,
            tools: cached,
            search: mcpToolSearch?.value || '',
            summaryElement: mcpToolsSummary,
            listElement: mcpToolList,
            uiState: this._getToolsUiState(server.id),
            onToolsChange: () => this._renderToolsUI(),
        });
    }

    _getToolsUiState(serverId) {
        const key = serverId || 'default';
        const existing = this.mcpToolsUiState.get(key);
        if (existing) return existing;

        const state = { openGroups: new Set(['(other)']) };
        this.mcpToolsUiState.set(key, state);
        return state;
    }
}
