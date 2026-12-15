import { DOM_IDS } from '../constants.js';
import { getSettingsElement } from '../dom.js';

export class AppearanceSection {
    constructor(callbacks) {
        this.callbacks = callbacks || {};
        this.queryElements();
        this.bindEvents();
    }

    queryElements() {
        this.elements = {
            themeSelect: getSettingsElement(DOM_IDS.THEME_SELECT),
            languageSelect: getSettingsElement(DOM_IDS.LANGUAGE_SELECT),
        };
    }

    bindEvents() {
        const { themeSelect, languageSelect } = this.elements;

        themeSelect?.addEventListener('change', (event) =>
            this.callbacks.onThemeChange?.(event.target.value)
        );
        languageSelect?.addEventListener('change', (event) =>
            this.callbacks.onLanguageChange?.(event.target.value)
        );

        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
            if (themeSelect && themeSelect.value === 'system') {
                this.applyVisualTheme('system');
            }
        });
    }

    setTheme(theme) {
        if (this.elements.themeSelect) this.elements.themeSelect.value = theme;
        this.applyVisualTheme(theme);
    }

    setLanguage(lang) {
        if (this.elements.languageSelect) this.elements.languageSelect.value = lang;
    }

    applyVisualTheme(theme) {
        document.querySelectorAll('.theme-switch [data-appearance]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.appearance === theme));
        });
        let applied = theme;
        if (theme === 'system') {
            applied = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        document.documentElement.setAttribute('data-theme', applied);
    }
}
