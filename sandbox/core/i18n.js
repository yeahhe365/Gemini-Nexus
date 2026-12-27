import { translations } from './translations.js';
import { normalizeLanguagePreference, resolveUiLanguage } from '../../shared/i18n/language.js';
import { localizeErrorMessage } from '../../shared/i18n/errors.js';

let savedPreference = 'system';
let currentLang = resolveUiLanguage(savedPreference, navigator.language);

// Apply initial lang attribute for CSS/DOM consistency
try {
    document.documentElement.lang = currentLang;
} catch {
    // 静默降级:DOM 不可用时跳过初始语言属性设置
}

export function setLanguagePreference(pref) {
    savedPreference = normalizeLanguagePreference(pref);
    currentLang = resolveUiLanguage(savedPreference, navigator.language);
    document.documentElement.lang = currentLang;
}

export function getLanguagePreference() {
    return savedPreference;
}

export function localizeError(message, fallback = '') {
    return localizeErrorMessage(message || fallback, currentLang);
}

export function t(key) {
    return translations[currentLang][key] || key;
}

export function formatT(key, values = {}) {
    return t(key).replace(/\{(\w+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    );
}

export function applyTranslations() {
    const elements = document.querySelectorAll('[data-i18n]');
    elements.forEach((element) => {
        const key = element.getAttribute('data-i18n');
        const text = t(key);
        if (text) element.textContent = text;
    });

    const placeholders = document.querySelectorAll('[data-i18n-placeholder]');
    placeholders.forEach((element) => {
        const key = element.getAttribute('data-i18n-placeholder');
        const text = t(key);
        if (text) element.placeholder = text;
    });

    const titles = document.querySelectorAll('[data-i18n-title]');
    titles.forEach((element) => {
        const key = element.getAttribute('data-i18n-title');
        const text = t(key);
        if (text) {
            element.title = text;
            element.setAttribute('aria-label', text);
        }
    });
}
