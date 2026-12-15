import { sendAnthropicMessage } from '../../../services/providers/anthropic.js';
import { sendOpenAIMessage } from '../../../services/providers/openai_compatible.js';
import {
    createDedicatedApiChatPayload,
    getDedicatedApiHeaders,
    getDedicatedApiProviderConfig,
    getDedicatedApiReasoningEffort,
} from '../../../shared/settings/dedicated_providers.js';

// Chat and history compression use the same model and reasoning settings.
// Search and tool inputs belong to the current chat request only.
export function createOpenAIConfig(settings, model) {
    return {
        baseUrl: settings.openaiBaseUrl,
        apiKey: settings.openaiApiKey,
        model,
        reasoningEffort: settings.openaiThinkingLevel,
        useResponsesApi: settings.openaiUseResponsesApi === true,
    };
}

export function createDedicatedRequest(providerSettings, model, { forChat = false } = {}) {
    const { provider, baseUrl, apiKey, thinkingLevel } = providerSettings;
    const { transport } = getDedicatedApiProviderConfig(provider);
    if (transport === 'anthropic-messages') {
        return {
            sendMessage: sendAnthropicMessage,
            config: { baseUrl, apiKey, model, thinkingLevel },
        };
    }
    const config = {
        baseUrl,
        apiKey,
        model,
        reasoningEffort: getDedicatedApiReasoningEffort(provider, thinkingLevel, model),
        useResponsesApi: transport === 'openai-responses',
        chatPayload: createDedicatedApiChatPayload(provider, providerSettings, model),
        headers: getDedicatedApiHeaders(provider),
    };
    if (forChat) config.webSearch = config.useResponsesApi && providerSettings.webSearch === true;
    return { sendMessage: sendOpenAIMessage, config };
}
