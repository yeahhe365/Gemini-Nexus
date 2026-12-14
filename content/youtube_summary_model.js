(function () {
    const config = globalThis.GeminiNexusConfig;
    const catalog = globalThis.GeminiNexusWebModelCatalog;
    const PROVIDERS = Object.freeze({
        official: 'official',
        openai: 'openai',
    });
    const STORAGE_KEYS = Object.freeze([
        'geminiProvider',
        'geminiUseOfficialApi',
        'geminiModel',
        'geminiWebSelectedModel',
        ...(config?.API_MODEL_STORAGE_KEYS || []),
    ]);

    function getDefaultWebModel() {
        return catalog?.DEFAULT_WEB_MODEL || config?.DEFAULT_STORED_GEMINI_MODEL || null;
    }

    function getStoredProvider(stored) {
        return (
            stored.geminiProvider ||
            (stored.geminiUseOfficialApi === true ? PROVIDERS.official : config?.DEFAULT_PROVIDER)
        );
    }

    function createSummaryConfig(provider, model) {
        return {
            provider: provider || config?.DEFAULT_PROVIDER,
            model: model || null,
        };
    }

    async function getStoredSummaryModel() {
        const summaryConfig = await getStoredSummaryConfig();
        return summaryConfig.model;
    }

    async function getStoredSummaryConfig() {
        const fallback = getDefaultWebModel();
        try {
            const stored = await chrome.storage?.local?.get?.(STORAGE_KEYS);
            if (!stored) return createSummaryConfig(config?.DEFAULT_PROVIDER, fallback);

            const provider = getStoredProvider(stored);

            if (
                provider === PROVIDERS.openai ||
                provider === PROVIDERS.official ||
                config?.DEDICATED_API_PROVIDERS?.[provider]
            ) {
                return createSummaryConfig(
                    provider,
                    config.getStoredApiModels(stored, provider).selectedModel
                );
            }

            const model = catalog?.normalizeWebModel(
                stored.geminiWebSelectedModel || stored.geminiModel
            );
            return createSummaryConfig(
                provider,
                catalog?.getSupportedWebModelValues().includes(model) ? model : fallback
            );
        } catch {
            return createSummaryConfig(config?.DEFAULT_PROVIDER, fallback);
        }
    }

    window.GeminiYouTubeSummaryModel = {
        getStoredSummaryConfig,
        getStoredSummaryModel,
    };
})();
