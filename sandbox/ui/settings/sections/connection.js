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
import { t } from '../../../core/i18n.js';
import { createPrefixedId } from '../../../../shared/utils/index.js';
import { getSettingsElement } from '../dom.js';

export function createMcpServerId() {
    return createPrefixedId('srv');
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

    setData(data) {
        const {
            providerSelect,
            officialBaseUrl,
            apiKeyInput,
            officialModel,
            thinkingLevelSelect,
            webTemporaryChat,
            officialWebSearchEnabled,
            openaiBaseUrl,
            openaiApiKey,
            openaiModel,
            openaiThinkingLevelSelect,
            openaiUseResponsesApi,
            openaiWebSearch,
            mcpEnabled,
        } = this.elements;

        this.modelEditor?.reset();
        if (providerSelect) providerSelect.value = data?.provider || DEFAULT_PROVIDER;

        if (officialBaseUrl)
            officialBaseUrl.value = data?.officialBaseUrl || DEFAULT_OFFICIAL_BASE_URL;
        if (apiKeyInput) apiKeyInput.value = data?.apiKey || '';
        if (officialModel) officialModel.value = data?.officialModel || DEFAULT_OFFICIAL_MODELS;
        if (thinkingLevelSelect)
            thinkingLevelSelect.value = data?.thinkingLevel || DEFAULT_THINKING_LEVEL;
        if (webTemporaryChat) webTemporaryChat.checked = data?.webTemporaryChat === true;
        if (officialWebSearchEnabled)
            officialWebSearchEnabled.checked = data?.officialWebSearch === true;

        if (openaiBaseUrl) openaiBaseUrl.value = data?.openaiBaseUrl || '';
        if (openaiApiKey) openaiApiKey.value = data?.openaiApiKey || '';
        if (openaiModel) openaiModel.value = data?.openaiModel || '';
        if (openaiThinkingLevelSelect)
            openaiThinkingLevelSelect.value = data?.openaiThinkingLevel || DEFAULT_THINKING_LEVEL;
        const openaiSettings = normalizeOpenAIWebSearchSettings(data || {});
        if (openaiUseResponsesApi) openaiUseResponsesApi.checked = openaiSettings.useResponsesApi;
        if (openaiWebSearch) openaiWebSearch.checked = openaiSettings.webSearch;

        this.dedicatedApiProviders = normalizeDedicatedApiSettingsPayload(
            data?.dedicatedApiProviders
        );
        this.updateVisibility(providerSelect?.value || DEFAULT_PROVIDER);

        if (mcpEnabled) {
            mcpEnabled.checked = data?.mcpEnabled === true;
            this.updateMcpVisibility(mcpEnabled.checked);
        }

        const servers = Array.isArray(data?.mcpServers)
            ? data.mcpServers.filter(isMcpServerConfig)
            : [];
        const activeId =
            data && typeof data.mcpActiveServerId === 'string' ? data.mcpActiveServerId : null;

        if (servers.length > 0) {
            this.mcpServers = servers.map((serverConfig) => ({
                id: serverConfig.id || createMcpServerId(),
                name: serverConfig.name || '',
                transport: serverConfig.transport || DEFAULT_MCP_TRANSPORT,
                url: serverConfig.url || '',
                headers: normalizeMcpHeaders(serverConfig.headers),
                enabled: serverConfig.enabled !== false,
                toolMode: serverConfig.toolMode === 'selected' ? 'selected' : 'all',
                enabledTools: Array.isArray(serverConfig.enabledTools)
                    ? serverConfig.enabledTools
                    : [],
            }));
            this.mcpActiveServerId =
                activeId && this.mcpServers.some((serverConfig) => serverConfig.id === activeId)
                    ? activeId
                    : this.mcpServers[0].id;
        } else {
            const server = createDefaultMcpServer();
            if (typeof data?.mcpTransport === 'string' && data.mcpTransport)
                server.transport = data.mcpTransport;
            if (typeof data?.mcpServerUrl === 'string' && data.mcpServerUrl)
                server.url = data.mcpServerUrl;
            server.headers = normalizeMcpHeaders(data?.mcpHeaders);
            server.enabled = data?.mcpEnabled === true;
            this.mcpServers = [server];
            this.mcpActiveServerId = server.id;
        }

        this._renderMcpServerOptions();
        this._loadActiveServerIntoForm();
        this.setMcpTestStatus('');
    }

    getData() {
        const {
            providerSelect,
            officialBaseUrl,
            apiKeyInput,
            officialModel,
            thinkingLevelSelect,
            webTemporaryChat,
            officialWebSearchEnabled,
            openaiBaseUrl,
            openaiApiKey,
            openaiModel,
            openaiThinkingLevelSelect,
            openaiUseResponsesApi,
            openaiWebSearch,
            mcpEnabled,
        } = this.elements;

        const provider = providerSelect ? providerSelect.value : DEFAULT_PROVIDER;
        saveDedicatedApiProviderEdits(this, provider);
        if (!this._saveCurrentServerEdits() && mcpEnabled?.checked) return null;
        const servers = Array.isArray(this.mcpServers) ? this.mcpServers : [];
        const firstEnabled = servers.find(
            (serverConfig) =>
                serverConfig.enabled !== false && serverConfig.url && serverConfig.url.trim()
        );

        return {
            provider,
            officialBaseUrl: officialBaseUrl
                ? officialBaseUrl.value.trim()
                : DEFAULT_OFFICIAL_BASE_URL,
            apiKey: apiKeyInput ? apiKeyInput.value.trim() : '',
            officialModel: officialModel ? officialModel.value.trim() : DEFAULT_OFFICIAL_MODELS,
            thinkingLevel: thinkingLevelSelect ? thinkingLevelSelect.value : DEFAULT_THINKING_LEVEL,
            webTemporaryChat: webTemporaryChat ? webTemporaryChat.checked === true : false,
            officialWebSearch: officialWebSearchEnabled
                ? officialWebSearchEnabled.checked === true
                : false,
            openaiBaseUrl: openaiBaseUrl ? openaiBaseUrl.value.trim() : '',
            openaiApiKey: openaiApiKey ? openaiApiKey.value.trim() : '',
            openaiModel: openaiModel ? openaiModel.value.trim() : '',
            openaiThinkingLevel: openaiThinkingLevelSelect
                ? openaiThinkingLevelSelect.value
                : DEFAULT_THINKING_LEVEL,
            openaiUseResponsesApi: openaiUseResponsesApi
                ? openaiUseResponsesApi.checked === true
                : false,
            openaiWebSearch: openaiWebSearch ? openaiWebSearch.checked === true : false,
            dedicatedApiProviders: this.dedicatedApiProviders,

            mcpEnabled: mcpEnabled ? mcpEnabled.checked === true : false,
            mcpServers: structuredClone(servers),
            mcpActiveServerId: this.mcpActiveServerId || (servers[0] ? servers[0].id : null),

            mcpTransport: firstEnabled
                ? firstEnabled.transport || DEFAULT_MCP_TRANSPORT
                : DEFAULT_MCP_TRANSPORT,
            mcpServerUrl: firstEnabled ? firstEnabled.url || '' : '',
        };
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
        document.getElementById('connection-provider-icon')?.replaceChildren(modelIcon(provider));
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
                this.setMcpTestStatus(error.message || t('mcpConnectionFailed'), true);
                return false;
            }
        }
        if (mcpServerName) server.name = mcpServerName.value || '';
        if (mcpServerUrl) server.url = (mcpServerUrl.value || '').trim();
        if (mcpTransport)
            server.transport = inferMcpTransport(mcpTransport.value || 'sse', server.url);
        if (mcpServerEnabled) server.enabled = mcpServerEnabled.checked === true;
        if (mcpToolMode) server.toolMode = mcpToolMode.value === 'selected' ? 'selected' : 'all';

        // If the connection identity (transport/url/headers) changed, the
        // previously-fetched tool list and live transport are stale. Disconnect
        // the live connection so the next call reconnects with the new config,
        // and drop the cached tool list. Disabling a server also tears down its
        // transport so it stops consuming the connection / streaming in the
        // background.
        const nextKey = this._serverKey(server);
        const becameDisabled = wasEnabled && server.enabled === false;
        if (prevKey !== nextKey || becameDisabled) {
            this.setMcpTestStatus('');
            this.disconnectMcpServer(server.id);
            this.mcpToolsCache.delete(server.id);
            this._renderToolsUI();
        }
        return true;
    }

    // Ask the background to close the live MCP transport for a server and
    // clear its tool-list cache. Best-effort: failures (e.g. SW restarted,
    // server never connected) are swallowed by the handler. This is the single
    // chokepoint for #11 (remove), #12 (cache invalidation), and #13 (save /
    // disable) — all three previously left the transport open.
    disconnectMcpServer(serverId) {
        if (!serverId) return;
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

        if (mcpServerSelect) mcpServerSelect.value = server.id;
        if (mcpServerName) mcpServerName.value = server.name || '';
        const transport = inferMcpTransport(server.transport || 'sse', server.url || '');
        server.transport = transport;
        if (mcpTransport) mcpTransport.value = transport;
        if (mcpServerUrl) {
            mcpServerUrl.value = server.url || '';
            mcpServerUrl.placeholder = getDefaultMcpUrlForTransport(transport);
        }
        if (mcpHeaders) {
            mcpHeaders.value = formatMcpHeaders(server.headers);
            mcpHeaders.removeAttribute('aria-invalid');
        }
        if (mcpServerEnabled) mcpServerEnabled.checked = server.enabled !== false;
        if (mcpToolMode) mcpToolMode.value = server.toolMode === 'selected' ? 'selected' : 'all';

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
            search: mcpToolSearch ? mcpToolSearch.value || '' : '',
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

        const state = { openGroups: new Set() };
        // Default: keep groups expanded for usability.
        state.openGroups.add('(other)');
        this.mcpToolsUiState.set(key, state);
        return state;
    }
}
