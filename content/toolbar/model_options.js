(function () {
    const catalog = window.GeminiNexusWebModelCatalog;

    window.GeminiWebModels = {
        DEFAULT_WEB_MODEL: catalog.DEFAULT_WEB_MODEL,
        createOptions: catalog.createWebModelOptions,
        createOptionMarkup: catalog.createWebModelOptionMarkup,
        normalizeModel: catalog.normalizeWebModel,
        resolveImagePromptModel: catalog.normalizeWebModel,
    };
})();
