import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_THINKING_LEVEL,
} from '../../../shared/config/constants.js';
import {
    getConnectionProvider,
    getOpenAIWebSearchStorageKeys,
    getWebAccountIndex,
    CONNECTION_STORAGE_KEYS,
} from '../../../shared/settings/connection.js';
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
    try {
        stored = await chrome.storage.local.get([
            ...CONNECTION_STORAGE_KEYS,
            'geminiApiKeyPointer',
            'geminiContextMode',
            'geminiContextRecentTurns',
        ]);
    } catch (error) {
        console.warn('[Gemini Nexus] Failed to read connection settings:', error);
        stored = {};
    }

    const provider = normalizeProviderOverride(options.provider) || getConnectionProvider(stored);

    let activeApiKey = stored.geminiApiKey || '';

    if (provider === 'official' && activeApiKey.includes(',')) {
        const apiKeys = activeApiKey
            .split(',')
            .map((apiKey) => apiKey.trim())
            .filter((apiKey) => apiKey);

        if (apiKeys.length > 0) {
            let pointer = stored.geminiApiKeyPointer || 0;

            if (typeof pointer !== 'number' || pointer >= apiKeys.length || pointer < 0) {
                pointer = 0;
            }

            activeApiKey = apiKeys[pointer];

            const nextPointer = (pointer + 1) % apiKeys.length;
            // Serialize pointer writes to avoid concurrent read-modify-write races
            const toWrite = nextPointer;
            const writeTask = pointerRotationQueue
                .then(() => chrome.storage.local.set({ geminiApiKeyPointer: toWrite }))
                .catch((error) => {
                    console.warn(
                        '[Gemini Nexus] Failed to persist Official API key rotation pointer:',
                        error
                    );
                });
            pointerRotationQueue = writeTask.catch(() => {});
            await writeTask.catch(() => {});

            debugLog(`[Gemini Nexus] Rotating Official API Key (Index: ${pointer})`);
        }
    } else {
        activeApiKey = activeApiKey.trim();
    }

    const openaiSettings = normalizeOpenAIWebSearchSettings(
        stored,
        getOpenAIWebSearchStorageKeys()
    );

    return {
        provider: provider,
        webThinkingLevel: normalizeWebThinkingLevel(stored.geminiWebThinkingLevel),
        webTemporaryChat: stored.geminiWebTemporaryChat === true,
        webAccountIndex: getWebAccountIndex(stored),
        webModels: Array.isArray(stored.geminiWebModelCatalogByAccount?.[getWebAccountIndex(stored)])
            ? stored.geminiWebModelCatalogByAccount[getWebAccountIndex(stored)]
            : [],
        webSkills: Array.isArray(stored.geminiWebSkillsByAccount?.[getWebAccountIndex(stored)])
            ? stored.geminiWebSkillsByAccount[getWebAccountIndex(stored)]
            : [],
        webCapabilitiesUpdatedAt:
            stored.geminiWebCapabilitiesUpdatedAtByAccount?.[getWebAccountIndex(stored)] || null,
        officialBaseUrl: stored.geminiOfficialBaseUrl || DEFAULT_OFFICIAL_BASE_URL,
        apiKey: activeApiKey,
        officialModel: stored.geminiOfficialModel || DEFAULT_OFFICIAL_MODELS,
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
