import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_THINKING_LEVEL,
} from '../../../shared/config/constants.js';
import {
    getConnectionProvider,
    getOfficialApiModels,
    getSelectedModelForProvider,
    getOpenAIWebSearchStorageKeys,
    CONNECTION_STORAGE_KEYS,
} from '../../../shared/settings/connection.js';
import { getWebAccountIndex } from '../../../shared/models/web_models.js';
import { normalizeWebThinkingLevel } from '../../../shared/models/web_thinking.js';
import { normalizeOpenAIWebSearchSettings } from '../../../shared/settings/openai.js';
import {
    createDedicatedApiSettingsPayload,
    isDedicatedApiProvider,
} from '../../../shared/settings/dedicated_providers.js';
import { debugLog } from '../../../shared/logging/debug.js';

let pointerRotationQueue = Promise.resolve();

function normalizeProviderOverride(provider) {
    const normalized = String(provider || '').trim();
    return normalized === 'web' ||
        normalized === 'official' ||
        normalized === 'openai' ||
        isDedicatedApiProvider(normalized)
        ? normalized
        : null;
}

export async function getConnectionSettings(options = {}) {
    let stored;
    let webAccountIndex;
    try {
        stored = await chrome.storage.local.get([
            ...CONNECTION_STORAGE_KEYS,
            'geminiApiKeyPointer',
            'geminiAccountIndices',
            'geminiAccountPointer',
            'geminiContextMode',
            'geminiContextRecentTurns',
        ]);
        webAccountIndex = getWebAccountIndex(stored);
    } catch (error) {
        console.warn('[Gemini Nexus] Failed to read connection settings:', error);
        stored = {};
    }

    const provider = normalizeProviderOverride(options.provider) || getConnectionProvider(stored);

    let activeApiKey = stored.geminiApiKey || '';

    if (provider === 'official' && activeApiKey.includes(',')) {
        // Read, pick and advance the pointer inside one serialized task. Reading
        // the pointer before queueing lets two concurrent requests both pick the
        // same key and write the same next index.
        const rotateOfficialKey = async () => {
            let latest = stored;
            try {
                latest = await chrome.storage.local.get(['geminiApiKey', 'geminiApiKeyPointer']);
            } catch (error) {
                console.warn(
                    '[Gemini Nexus] Failed to refresh Official API keys before rotation:',
                    error
                );
            }
            const apiKeys = String(latest?.geminiApiKey ?? activeApiKey)
                .split(',')
                .map((apiKey) => apiKey.trim())
                .filter((apiKey) => apiKey);
            if (apiKeys.length === 0) return activeApiKey.trim();

            let pointer = latest?.geminiApiKeyPointer;
            if (typeof pointer !== 'number' || pointer >= apiKeys.length || pointer < 0) {
                pointer = 0;
            }
            const key = apiKeys[pointer];
            try {
                await chrome.storage.local.set({
                    geminiApiKeyPointer: (pointer + 1) % apiKeys.length,
                });
            } catch (error) {
                console.warn(
                    '[Gemini Nexus] Failed to persist Official API key rotation pointer:',
                    error
                );
            }
            debugLog(`[Gemini Nexus] Rotating Official API Key (Index: ${pointer})`);
            return key;
        };
        const rotationTask = pointerRotationQueue.then(rotateOfficialKey, rotateOfficialKey);
        pointerRotationQueue = rotationTask.then(
            () => undefined,
            () => undefined
        );
        activeApiKey = await rotationTask;
    } else {
        activeApiKey = activeApiKey.trim();
    }

    const openaiSettings = normalizeOpenAIWebSearchSettings(
        stored,
        getOpenAIWebSearchStorageKeys()
    );

    return {
        provider: provider,
        selectedModel: getSelectedModelForProvider(stored, provider),
        webThinkingLevel: normalizeWebThinkingLevel(stored.geminiWebThinkingLevel),
        webTemporaryChat: stored.geminiWebTemporaryChat === true,
        webAccountIndex,
        officialBaseUrl: stored.geminiOfficialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        apiKey: activeApiKey,
        officialModel: getOfficialApiModels(stored).model,
        thinkingLevel: stored.geminiThinkingLevel || DEFAULT_THINKING_LEVEL,
        officialWebSearch: stored.geminiOfficialWebSearch === true,
        openaiBaseUrl: stored.geminiOpenaiBaseUrl || '',
        openaiApiKey: stored.geminiOpenaiApiKey || '',
        openaiModel: stored.geminiOpenaiModel || '',
        openaiThinkingLevel: stored.geminiOpenaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        openaiUseResponsesApi: openaiSettings.useResponsesApi,
        openaiWebSearch: openaiSettings.webSearch,
        dedicatedApiProviders: createDedicatedApiSettingsPayload(stored),
        contextMode: stored.geminiContextMode || DEFAULT_CONTEXT_MODE,
        contextRecentTurns: stored.geminiContextRecentTurns || DEFAULT_CONTEXT_RECENT_TURNS,
    };
}
