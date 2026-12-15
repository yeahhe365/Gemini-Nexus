import { MAX_CUSTOM_SELECTION_TOOLS } from '../../../shared/settings/selection_tools.js';
import { ConnectionSection } from './sections/connection.js';
import { GeneralSection } from './sections/general.js';
import { AppearanceSection } from './sections/appearance.js';
import { ShortcutsSection } from './sections/shortcuts.js';
import { DataManagementSection } from './sections/data_management.js';
import { AboutSection } from './sections/about.js';
import { DOM_IDS } from './constants.js';
import { getSettingsElement } from './dom.js';
import { isImeEvent } from '../../core/input_helpers.js';
import { t } from '../../core/i18n.js';

export class SettingsView {
    constructor(callbacks) {
        this.callbacks = callbacks || {};
        this._escapeKeyHandler = null;
        this._saveFeedbackTimer = null;
        this.connection = new ConnectionSection();
        this.general = new GeneralSection(this.callbacks);
        this.appearance = new AppearanceSection(this.callbacks);
        this.shortcuts = new ShortcutsSection();
        this.dataManagement = new DataManagementSection(this.callbacks);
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

        btnClose?.addEventListener('click', () => this.close());
        modal?.addEventListener('click', (event) => {
            if (event.target === modal) this.close();
        });
        btnSave?.addEventListener('click', () => this.handleSave());
        btnReset?.addEventListener('click', () => this.callbacks.onReset?.());
        this.bindTabs(modal);
    }

    bindTabs(modal) {
        const tablist = modal?.querySelector('.settings-tabs');
        if (!tablist) return;

        const tabs = [...tablist.querySelectorAll('.settings-tab')];
        const sections = modal.querySelectorAll('.settings-section');
        const tabTitle = getSettingsElement(DOM_IDS.TAB_TITLE);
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

    async handleSave() {
        if (this.elements.btnSave?.disabled) return;
        const settingsData = this.getFormData();
        if (!settingsData) {
            getSettingsElement('settings-tab-connection')?.click();
            this.connection.elements.mcpHeaders?.focus();
            return;
        }

        // Concurrent additions can exceed the limit even with the Add button disabled.
        if (settingsData.customSelectionTools.length > MAX_CUSTOM_SELECTION_TOOLS) {
            getSettingsElement('settings-tab-general')?.click();
            this.general.elements.customSelectionToolsList?.lastElementChild
                ?.querySelector('.custom-selection-tool-name')
                ?.focus();
            this.showSaveFeedback(false, t('selectionToolLimit'));
            return;
        }
        this.clearSaveFeedback();
        this.setSaving(true);
        const save = this.callbacks.onSave(settingsData);
        this.activeSave = save;
        const saved = await save.catch(() => false);
        if (this.activeSave !== save) return;
        this.activeSave = null;
        this.setSaving(false);
        this.showSaveFeedback(saved);
    }

    setSaving(saving) {
        const { btnSave, btnReset, modal } = this.elements;
        if (btnSave) btnSave.disabled = saving;
        if (btnReset) btnReset.disabled = saving;
        const body = modal?.querySelector('.settings-body');
        if (body) body.inert = saving;
    }

    showSaveFeedback(saved = true, message) {
        const { btnSave, saveStatus } = this.elements;

        this.clearSaveFeedback();

        if (btnSave) {
            btnSave.classList.add(saved ? 'is-saved' : 'is-failed');
            btnSave.disabled = saved;
        }

        if (saveStatus) {
            saveStatus.textContent =
                message || (saved ? t('settingsSaved') : t('settingsSaveFailed'));
            saveStatus.hidden = false;
        }

        this._saveFeedbackTimer = setTimeout(() => this.clearSaveFeedback(), saved ? 1800 : 5000);
    }

    clearSaveFeedback() {
        const { btnSave, saveStatus } = this.elements;
        clearTimeout(this._saveFeedbackTimer);
        this._saveFeedbackTimer = null;
        if (btnSave) {
            btnSave.classList.remove('is-saved', 'is-failed');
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
        if (!connectionData) return null;
        return { shortcuts: shortcutsData, connection: connectionData, ...this.general.getData() };
    }

    open() {
        const { modal } = this.elements;
        if (!modal) return;
        if (!modal.classList.contains('visible')) {
            this.returnFocus = document.activeElement;
            this.background = [...modal.parentElement.children].filter(
                (element) => element !== modal && !element.inert && element instanceof HTMLElement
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
                    !isImeEvent(keyEvent) &&
                    !keyEvent.defaultPrevented &&
                    this.elements.modal &&
                    this.elements.modal.classList.contains('visible')
                ) {
                    this.close();
                }
            };
            document.addEventListener('keydown', this._escapeKeyHandler);
        }

        this.callbacks.onOpen?.();
        firstTab?.focus({ preventScroll: true });
    }

    close() {
        this.connection.modelEditor.cancelRequest();
        this.connection.setMcpTestStatus('');
        if (this.elements.modal) {
            this.elements.modal.classList.remove('visible');
        }

        if (this._escapeKeyHandler) {
            document.removeEventListener('keydown', this._escapeKeyHandler);
            this._escapeKeyHandler = null;
        }

        if (this.activeSave) {
            this.activeSave = null;
            this.setSaving(false);
        }
        this.clearSaveFeedback();
        for (const element of this.background || []) element.inert = false;
        this.background = null;
        this.callbacks.onClose?.();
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
}
