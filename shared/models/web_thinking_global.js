(function () {
    const catalog = globalThis.GeminiNexusWebModelCatalog;

    const DEFAULT_WEB_THINKING_LEVEL = 'minimal';
    const MANUAL_WEB_MODELS = new Set(['hydrogen', 'neon', 'carbon']);
    const WEB_THINKING_LEVELS = Object.freeze(['minimal', 'low', 'medium', 'high']);
    const WEB_NATIVE_THINKING_LEVELS = Object.freeze({
        STANDARD: 1,
        EXTENDED: 2,
        DEEP_THINK: 3,
        MEDIUM: 4,
    });

    function normalizeWebThinkingLevel(level, fallback = DEFAULT_WEB_THINKING_LEVEL) {
        const normalized = String(level || '')
            .trim()
            .toLowerCase();
        return WEB_THINKING_LEVELS.includes(normalized) ? normalized : fallback;
    }

    function supportsWebThinking(model) {
        return MANUAL_WEB_MODELS.has(catalog.normalizeWebModel(model));
    }

    function getWebThinkingFastLevel(model) {
        if (supportsWebThinking(model)) return 'low';
        const config = catalog?.getWebModelHeaderConfig?.(model);
        return normalizeWebThinkingLevel(config?.fastThinkingLevel, 'low');
    }

    function normalizeWebThinkingLevelForModel(
        model,
        level,
        fallback = DEFAULT_WEB_THINKING_LEVEL
    ) {
        const normalized = normalizeWebThinkingLevel(level, fallback);
        if (normalized === 'minimal' && getWebThinkingFastLevel(model) !== 'minimal') {
            return 'low';
        }
        return normalized;
    }

    function getNextWebThinkingLevel(model, currentLevel) {
        if (!supportsWebThinking(model)) return currentLevel;
        const level = normalizeWebThinkingLevelForModel(model, currentLevel);
        if (level === 'low') return 'medium';
        return level === 'medium' ? 'high' : 'low';
    }

    function getWebNativeThinkingLevel(model, level) {
        const normalized = normalizeWebThinkingLevelForModel(model, level);
        if (normalized === 'minimal' || normalized === 'low') {
            return WEB_NATIVE_THINKING_LEVELS.STANDARD;
        }
        if (normalized === 'medium') {
            return WEB_NATIVE_THINKING_LEVELS.MEDIUM;
        }
        return WEB_NATIVE_THINKING_LEVELS.EXTENDED;
    }

    globalThis.GeminiNexusWebThinking = Object.freeze({
        DEFAULT_WEB_THINKING_LEVEL,
        WEB_THINKING_LEVELS,
        WEB_NATIVE_THINKING_LEVELS,
        normalizeWebThinkingLevel,
        supportsWebThinking,
        getWebThinkingFastLevel,
        normalizeWebThinkingLevelForModel,
        getNextWebThinkingLevel,
        getWebNativeThinkingLevel,
    });
})();
