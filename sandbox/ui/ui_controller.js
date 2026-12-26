import { ChatController } from './chat.js';
import { SidebarController } from './sidebar.js';
import { SettingsController } from './settings/index.js';
import { ViewerController } from './viewer.js';
import { TabSelectorController } from './tab_selector.js';
import { createModelOptions, getPreferredModel, getModelProvider } from './model_options.js';
import { resizeSelectToSelectedOption } from './model_select_width.js';
import { initModelPicker, syncModelPicker, updateWebModelLocks } from './model_picker.js';
import { modelCatalog } from './model_catalog.js';
import { syncWebThinkingToggle } from './web_thinking_toggle.js';
import { t } from '../core/i18n.js';

export class UIController {
    constructor(elements) {
        this.layoutResizeFrame = null;
        this.checkLayout();

        this.chat = new ChatController(elements);

        this.sidebar = new SidebarController(elements, {
            onOverlayClick: () => this.settings.close(),
        });

        this.settings = new SettingsController({
            onOpen: () => this.sidebar.close(),
            onSaveFailed: () => this.chat.updateStatus(t('settingsSaveFailed')),
            onSettingsChanged: (connectionSettings, meta = {}) => {
                this.updateModelList(connectionSettings);
                if (meta.providerChanged) {
                    document.dispatchEvent(new CustomEvent('gemini-provider-changed'));
                }
            },
        });

        this.viewer = new ViewerController();

        this.tabSelector = new TabSelectorController();

        this.inputFn = this.chat.inputFn;
        this.historyDiv = this.chat.historyDiv;
        this.sendBtn = this.chat.sendBtn;
        this.modelSelect = elements.modelSelect;
        this.webThinkingToggle = document.getElementById('web-thinking-toggle');
        this.tabSwitcherBtn = document.getElementById('tab-switcher-btn');
        window.addEventListener('resize', () => this.scheduleLayoutCheck());
        document.addEventListener('gemini-language-changed', () =>
            this.updateWebThinkingToggle(this.settings.connectionData)
        );
        this.updateWebThinkingToggle(this.settings.connectionData);
    }

    checkLayout() {
        // Threshold for Wide Mode (e.g. Full Page Tab or large side panel)
        const isWide = window.innerWidth > 800;
        const wasWide = document.body.classList.contains('layout-wide');
        if (isWide) {
            document.body.classList.add('layout-wide');
        } else {
            document.body.classList.remove('layout-wide');
        }

        if (this.sidebar && wasWide !== isWide) {
            this.sidebar.handleLayoutModeChange(isWide);
        }
    }

    setHostContext(context = {}) {
        document.body.classList.toggle('host-tab', context.isTab === true);
    }

    setPageContextAvailable(isAvailable) {
        const available = isAvailable === true;
        document.body.classList.toggle('has-page-context', available);

        // Always visible so the tool is discoverable; disabled when no webpage is bound.
        const pageContextBtn = document.getElementById('page-context-btn');
        if (pageContextBtn) {
            pageContextBtn.disabled = !available;
            const titleKey = available ? 'pageContextTooltip' : 'pageContextUnavailableTooltip';
            pageContextBtn.dataset.i18nTitle = titleKey;
            pageContextBtn.title = available
                ? t('pageContextTooltip')
                : t('pageContextUnavailableTooltip');
            pageContextBtn.setAttribute('aria-label', pageContextBtn.title);
            if (!available) {
                // Visual off when the control cannot be toggled.
                pageContextBtn.classList.remove('active');
                pageContextBtn.setAttribute('aria-pressed', 'false');
            }
        }
    }

    scheduleLayoutCheck() {
        if (this.layoutResizeFrame !== null) return;

        this.layoutResizeFrame = window.requestAnimationFrame(() => {
            this.layoutResizeFrame = null;
            this.checkLayout();
        });
    }

    updateWebModelLocks(locks) {
        updateWebModelLocks(this.modelSelect, locks);
    }

    updateModelList(settings) {
        if (!this.modelSelect) return;

        const preferred = getPreferredModel(settings, this.modelSelect.value);
        this.modelSelect.innerHTML = '';
        const options = createModelOptions(settings);
        const provider = getModelProvider(settings);
        const providerLabel = document.getElementById('model-picker-provider');
        const providerOption = Array.from(
            document.getElementById('provider-select')?.options || []
        ).find((option) => option.value === provider);
        if (providerLabel && providerOption) {
            providerLabel.dataset.i18n = providerOption.dataset.i18n;
            providerLabel.textContent = providerOption.text;
        }
        this.modelSelect.dataset.provider = provider;
        this.updateAttachmentHints(provider);

        options.forEach((option) => {
            const optionElement = document.createElement('option');
            optionElement.value = option.value;
            optionElement.textContent = option.label;
            this.modelSelect.appendChild(optionElement);
        });

        // Restore selection if valid, else default
        const match = options.find((option) => option.value === preferred);
        if (match) {
            this.modelSelect.value = preferred;
        } else {
            if (options.length > 0) {
                this.modelSelect.value = options[0].value;
            }
            this.modelSelect.dispatchEvent(new Event('change'));
        }

        initModelPicker(this.modelSelect, {
            catalog: modelCatalog(settings),
            onReview: (target) => this.settings.open(target),
        });
        resizeSelectToSelectedOption(this.modelSelect);
        this.updateWebThinkingToggle(settings);
    }

    updateAttachmentHints(provider) {
        // Only the official Gemini adapter accepts document attachments.
        // Keep pending files intact when users switch provider or language.
        const documents = provider === 'official';
        const action = document.querySelector('[data-empty-action="upload"]');
        const title = action?.querySelector('.chat-empty-tip-title');
        const hint = action?.querySelector('.chat-empty-tip-detail');
        if (title && hint) {
            title.dataset.i18n = documents ? 'chatEmptyFile' : 'chatEmptyImage';
            title.textContent = documents ? t('chatEmptyFile') : t('chatEmptyImage');
            hint.dataset.i18n = documents ? 'chatEmptyFileHint' : 'chatEmptyImageHint';
            hint.textContent = documents ? t('chatEmptyFileHint') : t('chatEmptyImageHint');
        }
        const upload = document.getElementById('upload-btn');
        if (upload) {
            upload.dataset.i18nTitle = documents ? 'uploadImageTooltip' : 'uploadImageOnly';
            upload.title = documents ? t('uploadImageTooltip') : t('uploadImageOnly');
            upload.setAttribute('aria-label', upload.title);
        }
        if (this.inputFn) {
            this.inputFn.dataset.i18nPlaceholder = documents
                ? 'askPlaceholder'
                : 'imagePlaceholder';
            this.inputFn.placeholder = documents ? t('askPlaceholder') : t('imagePlaceholder');
        }
    }

    resizeModelSelect() {
        resizeSelectToSelectedOption(this.modelSelect);
        syncModelPicker(this.modelSelect);
    }

    updateWebThinkingToggle(settings = this.settings?.connectionData || {}) {
        syncWebThinkingToggle(this.webThinkingToggle, settings, this.modelSelect?.value);
    }

    updateStatus(text) {
        this.chat.updateStatus(text);
    }
    clearChatHistory() {
        this.chat.clear();
    }
    getChatScrollState() {
        return this.chat.getScrollState();
    }
    restoreChatScrollState(state) {
        this.chat.restoreScrollState(state);
    }
    scrollToBottom(options) {
        this.chat.scrollToBottom(options);
    }
    resetInput() {
        this.chat.resetInput();
    }
    setLoading(isLoading) {
        this.chat.setLoading(isLoading);
    }

    renderHistoryList(sessions, groups, currentId, callbacks, renderState) {
        this.sidebar.renderList(sessions, groups, currentId, callbacks, renderState);
    }

    updateShortcuts(payload) {
        this.settings.updateShortcuts(payload);
    }
    updateTheme(theme) {
        this.settings.updateTheme(theme);
    }
    updateLanguage(lang) {
        this.settings.updateLanguage(lang);
    }

    openTabSelector(tabs, onSelect, lockedTabId) {
        this.tabSelector.open(tabs, onSelect, lockedTabId);
    }

    setBrowserControlVisible(show) {
        if (this.tabSelector) {
            this.tabSelector.setControlVisible(show);
        }
        if (this.tabSwitcherBtn) {
            this.tabSwitcherBtn.hidden = true;
        }
    }

    updateBrowserControlState(state) {
        if (this.tabSelector) this.tabSelector.updateControlState(state);
    }

    setBrowserControlCallbacks(callbacks) {
        if (this.tabSelector) this.tabSelector.setControlCallbacks(callbacks);
    }
}
