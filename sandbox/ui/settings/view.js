import { ConnectionSection } from './sections/connection.js';
import { GeneralSection } from './sections/general.js';
import { AppearanceSection } from './sections/appearance.js';
import { ShortcutsSection } from './sections/shortcuts.js';
import { DataManagementSection } from './sections/data_management.js';
import { AboutSection } from './sections/about.js';
import { DOM_IDS } from './constants.js';
import { getSettingsElement } from './dom.js';
import { t } from '../../core/i18n.js';

export class SettingsView {
    constructor(callbacks) {
        this.callbacks = callbacks || {};
        this.elements = {};
        this._escapeKeyHandler = null;
        this._saveFeedbackTimer = null;

        this.connection = new ConnectionSection();

        // Forward exactly the events GeneralSection fires (see general.js); a key
        // here with no matching `fire()` in the section is a silently dead callback.
        this.general = new GeneralSection({
            onTextSelectionChange: (value) => this.fire('onTextSelectionChange', value),
            onImageToolsChange: (value) => this.fire('onImageToolsChange', value),
            onImageToolsBlacklistChange: (value) => this.fire('onImageToolsBlacklistChange', value),
            onGeneratedImageWatermarkRemovalChange: (value) =>
                this.fire('onGeneratedImageWatermarkRemovalChange', value),
            onSidebarBehaviorChange: (value) => this.fire('onSidebarBehaviorChange', value),
            onSidePanelScopeChange: (value) => this.fire('onSidePanelScopeChange', value),
        });

        this.appearance = new AppearanceSection({
            onThemeChange: (value) => this.fire('onThemeChange', value),
            onLanguageChange: (value) => this.fire('onLanguageChange', value),
        });

        this.shortcuts = new ShortcutsSection();

        this.dataManagement = new DataManagementSection({
            onDownloadLogs: () => this.fire('onDownloadLogs'),
            onExportHistory: () => this.fire('onExportHistory'),
            onImportHistory: (payload) => this.fire('onImportHistory', payload),
            onExportSettings: () => this.fire('onExportSettings'),
            onImportSettings: (payload) => this.fire('onImportSettings', payload),
        });

        this.about = new AboutSection();

        this.queryElements();
        this.bindEvents();
    }

    queryElements() {
        this.elements = {
            modal: getSettingsElement(DOM_IDS.MODAL),
            btnClose: getSettingsElement(DOM_IDS.BTN_CLOSE),
            btnSave: getSettingsElement(DOM_IDS.BTN_SAVE_SHORTCUTS),
            saveStatus: getSettingsElement(DOM_IDS.SAVE_STATUS),
            btnReset: getSettingsElement(DOM_IDS.BTN_RESET_SHORTCUTS),
        };
    }

    bindEvents() {
        const { modal, btnClose, btnSave, btnReset } = this.elements;

        if (btnClose) btnClose.addEventListener('click', () => this.close());
        if (modal) {
            modal.addEventListener('click', (clickEvent) => {
                if (clickEvent.target === modal) this.close();
            });
        }

        if (btnSave) btnSave.addEventListener('click', () => this.handleSave());
        if (btnReset) btnReset.addEventListener('click', () => this.handleReset());

        const tablist = modal?.querySelector('.settings-tabs');
        if (!tablist) return;

        const tabs = [...tablist.querySelectorAll('.settings-tab')];
        const sections = modal.querySelectorAll('.settings-section');
        const tabTitle = getSettingsElement('settings-tab-title');
        const settingsBody = modal.querySelector('.settings-body');
        const compactLayout = window.matchMedia('(max-width: 720px)');
        const updateOrientation = () => {
            tablist.setAttribute(
                'aria-orientation',
                compactLayout.matches ? 'horizontal' : 'vertical'
            );
        };
        updateOrientation();
        compactLayout.addEventListener('change', updateOrientation);

        const activateTab = (tab) => {
            for (const item of tabs) {
                const selected = item === tab;
                item.classList.toggle('active', selected);
                item.setAttribute('aria-selected', String(selected));
                item.tabIndex = selected ? 0 : -1;
            }
            for (const section of sections) {
                section.classList.toggle('active', section.dataset.section === tab.dataset.tab);
            }
            const label = tab.querySelector('.tab-label');
            if (tabTitle && label) {
                tabTitle.textContent = label.textContent;
                tabTitle.dataset.i18n = label.dataset.i18n;
            }
            if (settingsBody) settingsBody.scrollTop = 0;
        };

        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => activateTab(tab));
            tab.addEventListener('keydown', (event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                const previous = compactLayout.matches ? 'ArrowLeft' : 'ArrowUp';
                const next = compactLayout.matches ? 'ArrowRight' : 'ArrowDown';
                let target;
                if (event.key === previous) target = tabs[(index + tabs.length - 1) % tabs.length];
                else if (event.key === next) target = tabs[(index + 1) % tabs.length];
                else if (event.key === 'Home') target = tabs[0];
                else if (event.key === 'End') target = tabs.at(-1);
                else return;
                event.preventDefault();
                activateTab(target);
                target.focus();
            });
        });
    }

    handleSave() {
        const settingsData = this.getFormData();

        this.fire('onSave', settingsData);
        this.showSaveFeedback();
    }

    showSaveFeedback() {
        const { btnSave, saveStatus } = this.elements;

        if (this._saveFeedbackTimer) {
            clearTimeout(this._saveFeedbackTimer);
            this._saveFeedbackTimer = null;
        }

        if (btnSave) {
            btnSave.classList.add('is-saved');
            btnSave.disabled = true;
        }

        if (saveStatus) {
            saveStatus.textContent = t('settingsSaved');
            saveStatus.hidden = false;
        }

        this._saveFeedbackTimer = setTimeout(() => this.clearSaveFeedback(), 1800);
    }

    clearSaveFeedback() {
        const { btnSave, saveStatus } = this.elements;
        clearTimeout(this._saveFeedbackTimer);
        this._saveFeedbackTimer = null;
        if (btnSave) {
            btnSave.classList.remove('is-saved');
            btnSave.disabled = false;
        }
        if (saveStatus) {
            saveStatus.hidden = true;
            saveStatus.textContent = '';
        }
    }

    getFormData() {
        const shortcutsData = this.shortcuts.getData();
        const connectionData = this.connection.getData();
        const generalData = this.general.getData();

        return {
            shortcuts: shortcutsData,
            connection: connectionData,
            textSelection: generalData.textSelection,
            textSelectionBlacklist: generalData.textSelectionBlacklist,
            customSelectionTools: generalData.customSelectionTools,
            imageTools: generalData.imageTools,
            imageToolsBlacklist: generalData.imageToolsBlacklist,
            generatedImageWatermarkRemoval: generalData.generatedImageWatermarkRemoval,
            accountIndices: generalData.accountIndices,
            sidebarBehavior: generalData.sidebarBehavior,
            sidePanelScope: generalData.sidePanelScope,
            contextMode: generalData.contextMode,
            contextRecentTurns: generalData.contextRecentTurns,
        };
    }

    handleReset() {
        this.fire('onReset');
    }

    open() {
        if (this.elements.modal) {
            const modal = this.elements.modal;
            if (!modal.classList.contains('visible')) {
                this.returnFocus = document.activeElement;
                this.background = [...modal.parentElement.children].filter(
                    (element) =>
                        element !== modal && !element.inert && element instanceof HTMLElement
                );
                for (const element of this.background) element.inert = true;
            }
            modal.classList.add('visible');

            const firstTab = document.querySelector('.settings-tab[data-tab="connection"]');
            if (firstTab) firstTab.click();

            if (!this._escapeKeyHandler) {
                this._escapeKeyHandler = (keyEvent) => {
                    if (
                        keyEvent.key === 'Escape' &&
                        this.elements.modal &&
                        this.elements.modal.classList.contains('visible')
                    ) {
                        this.close();
                    }
                };
                document.addEventListener('keydown', this._escapeKeyHandler);
            }

            this.fire('onOpen');
            firstTab?.focus({ preventScroll: true });
        }
    }

    close() {
        if (this.elements.modal) {
            this.elements.modal.classList.remove('visible');
        }

        if (this._escapeKeyHandler) {
            document.removeEventListener('keydown', this._escapeKeyHandler);
            this._escapeKeyHandler = null;
        }

        if (this._saveFeedbackTimer) this.clearSaveFeedback();
        for (const element of this.background || []) element.inert = false;
        this.background = null;
        this.fire('onClose');
        this.returnFocus?.focus({ preventScroll: true });
        this.returnFocus = null;
    }

    setShortcuts(shortcuts) {
        this.shortcuts.setData(shortcuts);
    }

    setThemeValue(theme) {
        this.appearance.setTheme(theme);
    }

    setLanguageValue(lang) {
        this.appearance.setLanguage(lang);
    }

    applyVisualTheme(theme) {
        this.appearance.applyVisualTheme(theme);
    }

    setToggles(textSelection, imageTools, generatedImageWatermarkRemoval, imageToolsBlacklist) {
        this.general.setToggles(
            textSelection,
            imageTools,
            generatedImageWatermarkRemoval,
            imageToolsBlacklist
        );
    }

    setTextSelectionBlacklist(value) {
        this.general.setTextSelectionBlacklist(value);
    }

    setCustomSelectionTools(tools) {
        this.general.setCustomSelectionTools(tools);
    }

    setSidebarBehavior(behavior) {
        this.general.setSidebarBehavior(behavior);
    }

    setAccountIndices(value) {
        this.general.setAccountIndices(value);
    }

    setSidePanelScope(scope) {
        this.general.setSidePanelScope(scope);
    }

    setContextSettings(settings) {
        this.general.setContextSettings(settings);
    }

    setConnectionSettings(data) {
        this.connection.setData(data);
    }

    displayStars(count) {
        this.about.displayStars(count);
    }

    hasFetchedStars() {
        return this.about.hasFetchedStars();
    }

    getCurrentVersion() {
        return this.about.getCurrentVersion();
    }

    displayUpdateStatus(latest, isUpdateAvailable) {
        this.about.displayUpdateStatus(latest, isUpdateAvailable);
    }

    setAppVersion(version) {
        this.about.setCurrentVersion(version);
    }

    fire(event, data) {
        if (this.callbacks[event]) this.callbacks[event](data);
    }
}
