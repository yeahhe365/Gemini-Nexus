import './web_model_catalog.js';

const catalog = globalThis.GeminiNexusWebModelCatalog;

export const DEFAULT_WEB_MODEL = catalog.DEFAULT_WEB_MODEL;

export function createWebModelOptions(dynamicModels = []) {
    return catalog.createWebModelOptions(dynamicModels);
}

export function createWebModelOptionMarkup(dynamicModels = []) {
    return catalog.createWebModelOptionMarkup(dynamicModels);
}

export function registerDynamicWebModels(models) {
    return catalog.registerDynamicWebModels(models);
}

export function getWebModelHeaderConfig(model) {
    return catalog.getWebModelHeaderConfig(model);
}

export function getSupportedWebModelValues() {
    return catalog.getSupportedWebModelValues();
}

export function normalizeWebModel(model) {
    return catalog.normalizeWebModel(model);
}
