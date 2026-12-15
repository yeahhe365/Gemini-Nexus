import {
    DEFAULT_MCP_HTTP_URL,
    DEFAULT_MCP_SSE_URL,
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_MCP_WS_URL,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_PROVIDER,
    DEFAULT_STORED_GEMINI_MODEL,
    DEFAULT_THINKING_LEVEL,
    getStoredApiModels,
} from '../config/constants.js';
import { createPrefixedId } from '../utils/index.js';
import { normalizeWebModel, getSupportedWebModelValues } from '../models/web_models.js';
import { normalizeWebThinkingLevel } from '../models/web_thinking.js';
import { normalizeOpenAIWebSearchSettings } from './openai.js';
import {
    DEDICATED_API_STORAGE_KEYS,
    createDedicatedApiSettingsPayload,
    createDedicatedApiStorageUpdate,
    getDedicatedApiSelectedModel,
    getDedicatedApiStorageKeys,
    isDedicatedApiProvider,
} from './dedicated_providers.js';

export const CONNECTION_STORAGE_KEYS = [
    'geminiProvider',
    'geminiUseOfficialApi',
    'geminiModel',
    'geminiWebSelectedModel',
    'geminiOfficialSelectedModel',
    'geminiWebThinkingLevel',
    'geminiWebTemporaryChat',
    'geminiOfficialBaseUrl',
    'geminiApiKey',
    'geminiOfficialModel',
    'geminiThinkingLevel',
    'geminiOfficialWebSearch',
    'geminiOpenaiBaseUrl',
    'geminiOpenaiApiKey',
    'geminiOpenaiModel',
    'geminiOpenaiSelectedModel',
    'geminiOpenaiThinkingLevel',
    'geminiOpenaiUseResponsesApi',
    'geminiOpenaiWebSearchMode',
    'geminiOpenaiWebSearch',
    'geminiMcpEnabled',
    'geminiMcpTransport',
    'geminiMcpServerUrl',
    'geminiMcpServers',
    'geminiMcpActiveServerId',
    ...DEDICATED_API_STORAGE_KEYS,
];

const GEMINI_OPENAI_WEB_SEARCH_KEYS = {
    useResponsesApiKey: 'geminiOpenaiUseResponsesApi',
    webSearchKey: 'geminiOpenaiWebSearch',
    webSearchModeKey: 'geminiOpenaiWebSearchMode',
};

const LEGACY_OPENAI_WEB_SEARCH_KEYS = {
    fallbackUseResponsesApiKey: 'openaiUseResponsesApi',
    fallbackWebSearchKey: 'openaiWebSearch',
    fallbackWebSearchModeKey: 'openaiWebSearchMode',
};

export function getOpenAIWebSearchStorageKeys({ includeLegacyFallbacks = false } = {}) {
    return includeLegacyFallbacks
        ? { ...GEMINI_OPENAI_WEB_SEARCH_KEYS, ...LEGACY_OPENAI_WEB_SEARCH_KEYS }
        : GEMINI_OPENAI_WEB_SEARCH_KEYS;
}

export function getConnectionProvider(storageData = {}) {
    return (
        storageData.geminiProvider ||
        (storageData.geminiUseOfficialApi === true ? 'official' : DEFAULT_PROVIDER)
    );
}

export function getOfficialApiModels(stored) {
    return getStoredApiModels(stored, 'official');
}

export function getSelectedModelForProvider(
    storageData = {},
    provider = getConnectionProvider(storageData)
) {
    if (isDedicatedApiProvider(provider))
        return getDedicatedApiSelectedModel(storageData, provider);
    if (provider === 'openai' || provider === 'official') {
        return getStoredApiModels(storageData, provider).selectedModel;
    }
    const web = normalizeWebModel(storageData.geminiWebSelectedModel || storageData.geminiModel);
    return getSupportedWebModelValues().includes(web) ? web : DEFAULT_STORED_GEMINI_MODEL;
}

export function createConnectionSettingsPayload(storageData = {}, options = {}) {
    const provider = getConnectionProvider(storageData);
    const official = getOfficialApiModels(storageData);
    const webSelectedModel = getSelectedModelForProvider(storageData, 'web');
    const openai = getStoredApiModels(storageData, 'openai');
    const selectedModel =
        provider === 'official'
            ? official.selectedModel
            : provider === 'openai'
              ? openai.selectedModel
              : getSelectedModelForProvider(storageData, provider);
    const openaiSettings = normalizeOpenAIWebSearchSettings(
        storageData,
        getOpenAIWebSearchStorageKeys(options)
    );

    return {
        provider,
        useOfficialApi: storageData.geminiUseOfficialApi === true,
        selectedModel,
        webSelectedModel,
        officialSelectedModel: official.selectedModel,
        webThinkingLevel: normalizeWebThinkingLevel(storageData.geminiWebThinkingLevel),
        webTemporaryChat: storageData.geminiWebTemporaryChat === true,
        openaiSelectedModel: storageData.geminiOpenaiModel ? openai.selectedModel : '',
        officialBaseUrl: storageData.geminiOfficialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        apiKey: storageData.geminiApiKey || '',
        officialModel: official.model,
        thinkingLevel: storageData.geminiThinkingLevel || DEFAULT_THINKING_LEVEL,
        officialWebSearch: storageData.geminiOfficialWebSearch === true,
        openaiBaseUrl: storageData.geminiOpenaiBaseUrl || '',
        openaiApiKey: storageData.geminiOpenaiApiKey || '',
        openaiModel: storageData.geminiOpenaiModel || '',
        openaiThinkingLevel: storageData.geminiOpenaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        openaiUseResponsesApi: openaiSettings.useResponsesApi,
        openaiWebSearch: openaiSettings.webSearch,
        dedicatedApiProviders: createDedicatedApiSettingsPayload(storageData),
        mcpEnabled: storageData.geminiMcpEnabled === true,
        mcpTransport: storageData.geminiMcpTransport || DEFAULT_MCP_TRANSPORT,
        mcpServerUrl: storageData.geminiMcpServerUrl || DEFAULT_MCP_HTTP_URL,
        mcpServers: Array.isArray(storageData.geminiMcpServers)
            ? storageData.geminiMcpServers
            : null,
        mcpActiveServerId: storageData.geminiMcpActiveServerId || null,
    };
}

export function createConnectionStorageUpdate(payload = {}) {
    const update = {
        geminiProvider: payload.provider,
        geminiUseOfficialApi: payload.provider === 'official',
        geminiWebThinkingLevel: normalizeWebThinkingLevel(payload.webThinkingLevel),
        geminiWebTemporaryChat: payload.webTemporaryChat === true,
        geminiOfficialBaseUrl: payload.officialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        geminiApiKey: payload.apiKey || '',
        geminiOfficialModel: payload.officialModel || DEFAULT_OFFICIAL_MODELS,
        geminiThinkingLevel: payload.thinkingLevel || DEFAULT_THINKING_LEVEL,
        geminiOfficialWebSearch: payload.officialWebSearch === true,
        geminiOpenaiBaseUrl: payload.openaiBaseUrl || '',
        geminiOpenaiApiKey: payload.openaiApiKey || '',
        geminiOpenaiModel: payload.openaiModel || '',
        geminiOpenaiThinkingLevel: payload.openaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        geminiOpenaiUseResponsesApi: payload.openaiUseResponsesApi === true,
        geminiOpenaiWebSearch: payload.openaiWebSearch === true,
        ...createDedicatedApiStorageUpdate(payload.dedicatedApiProviders),
        geminiMcpEnabled: payload.mcpEnabled === true,
        geminiMcpTransport: payload.mcpTransport || DEFAULT_MCP_TRANSPORT,
        geminiMcpServerUrl: payload.mcpServerUrl || '',
        geminiMcpServers: Array.isArray(payload.mcpServers) ? payload.mcpServers : [],
        geminiMcpActiveServerId: payload.mcpActiveServerId || null,
    };
    // An already-open settings page can trail the chat picker. Only persist
    // edits made in that form; full restores still support the legacy payload.
    const changed = payload.modelSelectionChanges;
    for (const [provider, value] of Object.entries({
        web: payload.webSelectedModel,
        official: payload.officialSelectedModel,
        openai: payload.openaiSelectedModel,
    })) {
        if (value && (!changed || changed.includes(provider))) {
            const key = {
                web: 'geminiWebSelectedModel',
                official: 'geminiOfficialSelectedModel',
                openai: 'geminiOpenaiSelectedModel',
            }[provider];
            update[key] = value;
        }
    }
    if (changed) {
        for (const provider of Object.keys(payload.dedicatedApiProviders || {})) {
            const keys = getDedicatedApiStorageKeys(provider);
            if (keys && !changed.includes(provider)) delete update[keys.selectedModel];
        }
    }
    return update;
}

export function getDefaultMcpUrlForTransport(transport) {
    const normalized = String(transport || DEFAULT_MCP_TRANSPORT).toLowerCase();
    if (normalized === 'ws' || normalized === 'websocket') return DEFAULT_MCP_WS_URL;
    if (normalized === 'streamable-http' || normalized === 'streamablehttp') {
        return DEFAULT_MCP_HTTP_URL;
    }
    return DEFAULT_MCP_SSE_URL;
}

export function isMcpServerConfig(server) {
    return (
        server !== null &&
        typeof server === 'object' &&
        !Array.isArray(server) &&
        ['id', 'name', 'transport', 'url'].every(
            (key) => server[key] == null || typeof server[key] === 'string'
        )
    );
}

export function createDefaultMcpServer(id = createPrefixedId('srv')) {
    return {
        id,
        name: 'Local Proxy',
        transport: DEFAULT_MCP_TRANSPORT,
        url: DEFAULT_MCP_HTTP_URL,
        headers: {},
        enabled: true,
        toolMode: 'all',
        enabledTools: [],
    };
}
