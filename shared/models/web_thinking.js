import './web_model_catalog.js';
import './web_thinking_global.js';

export const {
    DEFAULT_WEB_THINKING_LEVEL,
    WEB_NATIVE_THINKING_LEVELS,
    normalizeWebThinkingLevel,
    supportsWebThinking,
    getWebThinkingFastLevel,
    normalizeWebThinkingLevelForModel,
    getNextWebThinkingLevel,
    getWebNativeThinkingLevel,
} = globalThis.GeminiNexusWebThinking;
