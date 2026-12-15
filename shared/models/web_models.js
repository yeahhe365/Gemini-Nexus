import './web_model_catalog.js';

export const {
    DEFAULT_WEB_MODEL,
    WEB_AVAILABILITY_KEYS,
    getWebAccountIndex,
    getWebModelLocks,
    createWebModelLockUpdater,
    createWebModelOptions,
    createWebModelOptionMarkup,
    getWebModelHeaderConfig,
    getSupportedWebModelValues,
    normalizeWebModel,
} = globalThis.GeminiNexusWebModelCatalog;
