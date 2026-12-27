const UI_LANGUAGES = Object.freeze(['en', 'zh']);

export function normalizeLanguagePreference(value) {
    if (typeof value !== 'string') return 'system';
    const language = value.trim().toLowerCase().split(/[-_]/, 1)[0];
    return UI_LANGUAGES.includes(language) ? language : 'system';
}

export function resolveUiLanguage(preference, browserLanguage = '') {
    const normalized = normalizeLanguagePreference(preference);
    if (normalized !== 'system') return normalized;
    return normalizeLanguagePreference(browserLanguage) === 'zh' ? 'zh' : 'en';
}
