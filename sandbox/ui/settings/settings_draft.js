import {
    DEFAULT_PROVIDER,
    DEFAULT_MCP_HTTP_URL,
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_THINKING_LEVEL,
} from '../../../shared/config/constants.js';
import { changedRowIds, mergeSettingsRows } from '../../../shared/settings/save_normalize.js';
import { createDefaultMcpServer } from '../../../shared/settings/connection.js';
import { DEFAULT_WEB_THINKING_LEVEL } from '../../../shared/models/web_thinking.js';
import { normalizeDedicatedApiSettingsPayload } from '../../../shared/settings/dedicated_providers.js';

export function createInitialConnection() {
    return {
        provider: DEFAULT_PROVIDER,
        useOfficialApi: false,
        webThinkingLevel: DEFAULT_WEB_THINKING_LEVEL,
        webTemporaryChat: false,
        officialBaseUrl: DEFAULT_OFFICIAL_BASE_URL,
        apiKey: '',
        officialModel: DEFAULT_OFFICIAL_MODELS,
        thinkingLevel: DEFAULT_THINKING_LEVEL,
        officialWebSearch: false,
        openaiBaseUrl: '',
        openaiApiKey: '',
        openaiModel: '',
        openaiSelectedModel: '',
        openaiThinkingLevel: DEFAULT_THINKING_LEVEL,
        openaiUseResponsesApi: false,
        openaiWebSearch: false,
        dedicatedApiProviders: normalizeDedicatedApiSettingsPayload(),
        mcpEnabled: false,
        mcpTransport: DEFAULT_MCP_TRANSPORT,
        mcpServerUrl: DEFAULT_MCP_HTTP_URL,
        mcpServers: [createDefaultMcpServer()],
        mcpActiveServerId: null,
    };
}

// A chat picker change also broadcasts the full settings payload. It should
// update the active chat without resetting an unrelated form or its requests.
export function connectionFormChanged(previous, settings) {
    return Object.entries(settings).some(([field, value]) => {
        if (
            field === 'selectedModel' ||
            field.endsWith('SelectedModel') ||
            field === 'webThinkingLevel'
        )
            return false;
        if (field === 'dedicatedApiProviders' && value) {
            return Object.entries(value).some(([provider, fields]) =>
                connectionFormChanged(previous[field]?.[provider] || {}, fields)
            );
        }
        return (
            value !== previous[field] && JSON.stringify(value) !== JSON.stringify(previous[field])
        );
    });
}

// A connection restore can arrive while a model list or server is being
// edited. Keep local changes and accept new values for untouched fields.
export function mergeSettingsDraft(base, draft, incoming) {
    const merged = { ...incoming };
    for (const [key, value] of Object.entries(draft)) {
        if (JSON.stringify(value) === JSON.stringify(base[key])) continue;
        if (key === 'dedicatedApiProviders') {
            merged[key] = Object.fromEntries(
                Object.entries(value).map(([provider, config]) => [
                    provider,
                    mergeSettingsDraft(base[key][provider], config, incoming[key]?.[provider]),
                ])
            );
        } else if (key === 'mcpServers') {
            merged[key] = mergeSettingsRows(incoming[key], value, changedRowIds(base[key], value));
        } else merged[key] = value;
    }
    return merged;
}
