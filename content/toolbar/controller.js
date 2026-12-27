(function () {
    const TOOLBAR_PROVIDER_STORAGE_KEY = 'geminiToolbarProvider';
    const TOOLBAR_MODEL_STORAGE_KEY = 'geminiToolbarModel';
    const TOOLBAR_WEB_MODEL_STORAGE_KEY = 'geminiToolbarWebSelectedModel';
    const TOOLBAR_OFFICIAL_MODEL_STORAGE_KEY = 'geminiToolbarOfficialSelectedModel';
    const TOOLBAR_OPENAI_MODEL_STORAGE_KEY = 'geminiToolbarOpenaiSelectedModel';
    const TRANSLATION_TARGET_STORAGE_KEY = 'geminiTranslationTargets';
    const config = globalThis.GeminiNexusConfig;
    const { WEB_AVAILABILITY_KEYS, getWebModelLocks, createWebModelLockUpdater } =
        globalThis.GeminiNexusWebModelCatalog;

    const TOOLBAR_MODEL_STORAGE_KEYS = [
        TOOLBAR_PROVIDER_STORAGE_KEY,
        TOOLBAR_MODEL_STORAGE_KEY,
        TOOLBAR_WEB_MODEL_STORAGE_KEY,
        TOOLBAR_OFFICIAL_MODEL_STORAGE_KEY,
        TOOLBAR_OPENAI_MODEL_STORAGE_KEY,
        'geminiModel',
        'geminiWebSelectedModel',
        'geminiProvider',
        'geminiUseOfficialApi',
        'geminiWebThinkingLevel',
        ...config.API_MODEL_STORAGE_KEYS,
    ];

    function getModelStorageKey(provider) {
        if (provider === 'openai') return TOOLBAR_OPENAI_MODEL_STORAGE_KEY;
        const dedicated = config.DEDICATED_API_PROVIDERS[provider];
        if (dedicated) return `gemini${dedicated.storagePrefix}SelectedModel`;
        return provider === 'official'
            ? TOOLBAR_OFFICIAL_MODEL_STORAGE_KEY
            : TOOLBAR_WEB_MODEL_STORAGE_KEY;
    }

    function getToolbarModelSettings(stored) {
        const provider =
            stored[TOOLBAR_PROVIDER_STORAGE_KEY] ||
            stored.geminiProvider ||
            (stored.geminiUseOfficialApi ? 'official' : 'web');
        const settings = { provider, webThinkingLevel: stored.geminiWebThinkingLevel };
        if (provider === 'openai' || provider === 'official') {
            const { model, selectedModel } = config.getStoredApiModels(stored, provider, true);
            settings[`${provider}Model`] = model;
            return { settings, selectedModel };
        }
        if (config.DEDICATED_API_PROVIDERS[provider]) {
            const models = config.getStoredApiModels(stored, provider);
            settings.dedicatedApiProviders = { [provider]: models };
            return { settings, selectedModel: models.selectedModel };
        }
        const selectedModel =
            stored[TOOLBAR_WEB_MODEL_STORAGE_KEY] ||
            stored[TOOLBAR_MODEL_STORAGE_KEY] ||
            stored.geminiWebSelectedModel ||
            stored.geminiModel;
        return { settings, selectedModel };
    }

    function warnSettingsWrite(error) {
        console.warn('Failed to save toolbar settings:', error?.message || error);
    }

    function saveToolbarSettings(update) {
        try {
            chrome.storage.local.set(update)?.catch?.(warnSettingsWrite);
        } catch (error) {
            warnSettingsWrite(error);
        }
    }

    function centeredWindowAnchor(top) {
        const width = 400;
        const height = 100;
        const left = (window.innerWidth - width) / 2;
        return { left, top, right: left + width, bottom: top + height, width, height };
    }

    function getSelectionSignature(data) {
        if (!data || !data.text) return null;
        const rect = data.rect || {};
        return {
            text: data.text,
            startContainer: data.range?.startContainer,
            startOffset: data.range?.startOffset,
            endContainer: data.range?.endContainer,
            endOffset: data.range?.endOffset,
            top: Math.round(rect.top || 0),
            left: Math.round(rect.left || 0),
            width: Math.round(rect.width || 0),
            height: Math.round(rect.height || 0),
        };
    }

    function isSameSelectionSignature(current, dismissed) {
        if (!current || !dismissed) return false;
        if (current.text !== dismissed.text) return false;
        if (current.startContainer && dismissed.startContainer) {
            return (
                current.startContainer === dismissed.startContainer &&
                current.startOffset === dismissed.startOffset &&
                current.endContainer === dismissed.endContainer &&
                current.endOffset === dismissed.endOffset
            );
        }
        return (
            Math.abs(current.top - dismissed.top) <= 2 &&
            Math.abs(current.left - dismissed.left) <= 2 &&
            Math.abs(current.width - dismissed.width) <= 2 &&
            Math.abs(current.height - dismissed.height) <= 2
        );
    }

    class ToolbarController {
        constructor() {
            this.ui = new window.GeminiToolbarUI();
            this.actions = new window.GeminiToolbarActions(this.ui);
            this.speechReader = new window.GeminiSpeechReader();

            this.imageDetector = new window.GeminiImageDetector({
                onShow: (rect) => this.ui.showImageButton(rect),
                onHide: () => this.ui.hideImageButton(),
            });

            this.streamHandler = new window.GeminiStreamHandler(this.ui, {
                onSessionId: (id) => {
                    this.lastSessionId = id;
                },
            });
            this.streamHandler.init();

            this.inputManager = new window.GeminiInputManager();

            this.dispatcher = new window.GeminiToolbarDispatcher(this);

            this.selectionObserver = new window.GeminiSelectionObserver({
                onSelection: this.handleSelection.bind(this),
                onClear: this.handleSelectionClear.bind(this),
                onClick: this.handleClick.bind(this),
            });

            this.visible = false;
            this.currentSelection = '';
            this.currentSelectionSignature = null;
            this.dismissedSelectionSignature = null;
            this.lastRect = null;
            this.lastMousePoint = null;
            this.lastSessionId = null;
            this.currentMode = 'ask';
            // Default off until settings_sync has read storage and confirmed
            // this page isn't on the selection blacklist; otherwise a selection
            // event during the async storage-read window would flash the toolbar
            // once on blacklisted pages.
            this.isSelectionEnabled = false;

            this.handleAction = this.handleAction.bind(this);

            this.init();
        }

        init() {
            this.ui.build();
            this.ui.setCallbacks({
                onAction: this.handleAction,
                onResetConversation: (contextText) => this.resetConversation(contextText),
                onWindowClosed: () => {
                    if (this.languageRefreshPending) this.onLanguageChanged();
                },
                onProviderChange: (provider) => this.handleProviderChange(provider),
                onModelChange: (model) => this.handleModelChange(model),
                onTranslationTargetsChange: () => this.handleTranslationTargetsChange(),
                onWebThinkingToggle: () => this.handleWebThinkingToggle(),
                onImageBtnHover: (isHovering) => {
                    if (isHovering) {
                        this.imageDetector.cancelHide();
                    } else {
                        this.imageDetector.scheduleHide();
                    }
                },
                onHide: () => this.handleToolbarHide(),
            });
            this.watchSettings();
        }

        resetConversation(contextText) {
            this.capture = null;
            this.dispatcher.grammarSource = null;
            this.ui.resetGrammarMode?.();
            this.dispatcher.cancelPendingImageAction();
            this.actions.handleCancel();
            this.actions.lastRequest = null;
            this.actions.lastTranslationRequest = null;
            this.lastSessionId = null;
            this.askContext = contextText;
            this.includePageContext = false;
            this.isGlobalInput = false;
        }

        watchSettings() {
            this.availability = {};
            this.settingsRead = 0;
            this.updateWebModelLocks = createWebModelLockUpdater((values) =>
                this.ui.updateWebModelLocks(values)
            );
            this.syncSettings();

            this.onStorageChanged = this.handleStorageChange.bind(this);
            chrome.storage.onChanged.addListener(this.onStorageChanged);

            this.onLanguageChanged = () => {
                // Recreating the window clears the draft and cancels a pending request.
                this.languageRefreshPending =
                    this.ui.isWindowVisible() || this.ui.isWindowOpening?.();
                if (this.languageRefreshPending) return;
                this.ui.rebuildForLanguageChange();
                this.syncSettings();
            };
            window.addEventListener('gemini-toolbar-language-changed', this.onLanguageChanged);
        }

        handleStorageChange(changes, area) {
            if (area !== 'local') return;
            if (WEB_AVAILABILITY_KEYS.some((key) => changes[key])) {
                for (const key of WEB_AVAILABILITY_KEYS) {
                    if (changes[key]) this.availability[key] = changes[key].newValue;
                }
                this.updateWebModelLocks(getWebModelLocks(this.availability));
            }
            if (TOOLBAR_MODEL_STORAGE_KEYS.some((key) => changes[key])) this.syncSettings();
            if (changes[TRANSLATION_TARGET_STORAGE_KEY]) this.ui.restoreTranslationTargets?.();
        }

        async syncSettings() {
            const readId = ++this.settingsRead;
            let stored;
            try {
                stored = await chrome.storage.local.get([
                    ...TOOLBAR_MODEL_STORAGE_KEYS,
                    ...WEB_AVAILABILITY_KEYS,
                ]);
            } catch (error) {
                console.warn(
                    'Failed to sync toolbar provider/model settings:',
                    error?.message || error
                );
                return;
            }

            // A slower read from the previous provider must not recreate its picker.
            if (this.settingsRead !== readId) return;
            stored = stored || {};
            // A change received during the initial async read supersedes the stored value.
            for (const key of WEB_AVAILABILITY_KEYS) {
                if (!(key in this.availability)) this.availability[key] = stored[key];
            }
            this.updateWebModelLocks(getWebModelLocks(this.availability));

            const { settings, selectedModel } = getToolbarModelSettings(stored);
            this.ui.updateModelList(settings, selectedModel);
        }

        setSelectionEnabled(enabled) {
            this.isSelectionEnabled = enabled;
            if (!enabled) {
                this.handleSelectionClear();
            }
        }

        setImageToolsEnabled(enabled) {
            this.imageDetector.setEnabled(enabled);
        }

        setGeneratedImageWatermarkRemovalEnabled(enabled) {
            this.ui.setGeneratedImageWatermarkRemovalEnabled?.(enabled !== false);
        }

        setCustomSelectionTools(tools) {
            this.ui.setCustomSelectionTools?.(Array.isArray(tools) ? tools : []);
        }

        handleContextAction(mode) {
            this.currentMode = mode;

            if (mode === 'ask') {
                this.showGlobalInput(false);
            } else if (mode === 'page_chat') {
                this.showGlobalInput(true);
            } else if (mode === 'read_page') {
                this.readPageAloud();
            } else if (mode === 'read_selection') {
                this.currentSelection = window.getSelection?.().toString().trim() || '';
                this.readSelectionAloud();
            } else {
                this.sendCaptureInitiationRequest();
            }
        }

        isCurrentCapture(requestId) {
            return Boolean(requestId && requestId === this.capture?.requestId);
        }

        cancelCapture(requestId) {
            if (this.isCurrentCapture(requestId)) this.capture = null;
        }

        async sendCaptureInitiationRequest() {
            const requestId = globalThis.GeminiNexusIds.createPrefixedId('capture');
            const mode = this.currentMode;
            this.capture = { requestId, mode, provider: this.ui.getProvider() };
            try {
                const response = await chrome.runtime.sendMessage({
                    action: 'INITIATE_CAPTURE',
                    source: 'toolbar',
                    requestId,
                    mode,
                });
                if (response?.status === 'error') {
                    throw new Error(
                        response.error ||
                            window.GeminiToolbarStrings?.errors?.screenCaptureFailed ||
                            'Could not start screen capture.'
                    );
                }
            } catch (error) {
                if (!this.isCurrentCapture(requestId)) return;
                this.capture = null;
                this.showExtensionError(error?.message || String(error));
            }
        }

        async handleCropResult(request) {
            // A local shortcut can supply an unnumbered crop when no capture is pending.
            if (request.requestId) {
                if (!this.isCurrentCapture(request.requestId)) return;
            } else if (this.capture) {
                return;
            }
            const mode = this.capture?.mode || this.currentMode;
            if (!['ocr', 'screenshot_translate', 'snip'].includes(mode)) return;
            // Consume the request before cropping. A new capture or ask invalidates this work.
            const crop = { provider: this.capture?.provider ?? this.ui.getProvider() };
            this.capture = crop;
            this.currentMode = 'ask';
            const rect = centeredWindowAnchor(100);

            let finalImage;
            try {
                if (!request.area || !window.GeminiImageCropper?.crop)
                    throw new Error(window.GeminiToolbarStrings?.errors?.imageLoadFailed);
                finalImage = await window.GeminiImageCropper.crop(request.image, request.area);
            } catch (error) {
                if (this.capture !== crop) return;
                this.capture = null;
                await this.showExtensionError(
                    error?.message ||
                        window.GeminiToolbarStrings?.errors?.imageCropFailed ||
                        'Image crop failed. Try a different region or image.'
                );
                return;
            }

            if (this.capture !== crop) return;
            this.capture = null;
            if (crop.provider !== this.ui.getProvider()) {
                await this.showExtensionError(
                    window.GeminiToolbarStrings?.errors?.captureProviderChanged
                );
                return;
            }
            const model = this.ui.getSelectedModel();
            if (mode === 'snip') {
                this.actions.handleImageChat(
                    finalImage,
                    rect,
                    window.GeminiToolbarStrings?.titles?.snip
                );
            } else {
                const promptMode = mode === 'ocr' ? 'ocr' : 'translate';
                this.actions.handleImagePrompt(finalImage, rect, promptMode, model);
            }

            this.visible = true;
        }

        handleGeneratedImageResult(request) {
            if (this.ui) this.ui.handleGeneratedImageResult(request);
        }

        dismissCurrentSelection() {
            this.dismissedSelectionSignature =
                this.currentSelectionSignature ||
                getSelectionSignature({
                    text: this.currentSelection,
                    rect: this.lastRect,
                });
        }

        handleToolbarHide() {
            if (this.visible && !this.ui.isWindowVisible()) {
                this.dismissCurrentSelection();
                this.visible = false;
            }
        }

        handleClick(event) {
            if (this.ui.isHost(event.target)) return;

            if (this.visible && !this.ui.isWindowVisible()) {
                this.dismissCurrentSelection();
            }

            this.hide();
        }

        handleSelection(data) {
            if (!this.isSelectionEnabled) return;

            const signature = getSelectionSignature(data);
            if (
                !data.isDrag &&
                isSameSelectionSignature(signature, this.dismissedSelectionSignature)
            ) {
                return;
            }

            this.dismissedSelectionSignature = null;
            this.currentSelectionSignature = signature;

            const { text, rect, mousePoint } = data;
            this.currentSelection = text;
            this.lastRect = rect;
            this.lastMousePoint = mousePoint;

            this.inputManager.capture();

            this.ui.showGrammarButton(this.inputManager.hasSource());

            this.show(rect, mousePoint);
        }

        handleSelectionClear() {
            if (!this.ui.isWindowVisible()) {
                this.currentSelection = '';
                this.currentSelectionSignature = null;
                this.dismissedSelectionSignature = null;
                this.inputManager.reset();
                this.hide();
            }
        }

        handleModelChange(model) {
            const provider = this.ui.getProvider ? this.ui.getProvider() : 'web';
            if (provider === 'web') {
                this.syncWebThinkingForModel(model, { saveIfChanged: true });
            }
            saveToolbarSettings({ [getModelStorageKey(provider)]: model });
        }

        handleProviderChange(provider) {
            if (provider !== 'web') {
                this.ui.updateWebThinkingToggle?.();
            } else {
                this.syncWebThinkingForModel();
            }
            saveToolbarSettings({ [TOOLBAR_PROVIDER_STORAGE_KEY]: provider });
        }

        handleTranslationTargetsChange() {
            // 重新选择翻译语言时，如果当前正处在一次翻译会话（文本/截图翻译），
            // 自动用新语言重新生成翻译结果，其他模式（总结/解释/提问等）不受影响。
            if (!this.actions?.lastTranslationRequest) return;
            if (typeof this.ui?.isWindowVisible === 'function' && !this.ui.isWindowVisible())
                return;
            this.actions.handleRetry();
        }

        syncWebThinkingForModel(
            model = this.ui?.getSelectedModel?.(),
            { saveIfChanged = false, toggle = false } = {}
        ) {
            const webThinking = globalThis.GeminiNexusWebThinking || window.GeminiNexusWebThinking;
            if (!webThinking || !this.ui) return null;

            const provider = this.ui.getProvider ? this.ui.getProvider() : 'web';
            if (provider !== 'web' || !webThinking.supportsWebThinking(model)) {
                this.ui.updateWebThinkingToggle?.();
                return null;
            }

            const previousLevel =
                this.ui.getWebThinkingLevel?.() || webThinking.DEFAULT_WEB_THINKING_LEVEL;
            const nextLevel = toggle
                ? webThinking.getNextWebThinkingLevel(model, previousLevel)
                : webThinking.normalizeWebThinkingLevelForModel(model, previousLevel);
            this.ui.setWebThinkingLevel?.(nextLevel);

            if (toggle || (saveIfChanged && previousLevel && previousLevel !== nextLevel)) {
                saveToolbarSettings({ geminiWebThinkingLevel: nextLevel });
            }
            return nextLevel;
        }

        handleWebThinkingToggle() {
            this.syncWebThinkingForModel(this.ui?.getSelectedModel?.(), { toggle: true });
        }

        handleAction(actionType, actionPayload) {
            Promise.resolve(this.dispatcher.dispatch(actionType, actionPayload))
                .catch((error) => {
                    console.warn('Gemini toolbar action failed:', error);
                    this.ui.stopLoading?.();
                    return this.showExtensionError(error?.message || String(error));
                })
                .catch(() => {});
        }

        async readSelectionAloud() {
            try {
                await this.speechReader.readSelection(this.currentSelection);
            } catch (error) {
                this.showExtensionError(error.message || String(error));
            }
        }

        async readPageAloud() {
            try {
                await this.speechReader.readPage();
            } catch (error) {
                this.showExtensionError(error.message || String(error));
            }
        }

        show(rect, mousePoint) {
            this.lastRect = rect;
            // Expose the active selection rect so the toolbar's drag handler can
            // remember placement relative to the selection.
            this.ui.currentSelectionRect = rect;
            this.ui.show(rect, mousePoint);
            this.visible = true;
        }

        hide() {
            if (this.ui.isWindowVisible()) return;
            if (!this.visible) return;
            this.ui.hide();
            this.visible = false;
        }

        hideAll(requestId) {
            const capture = this.isCurrentCapture(requestId) ? this.capture : null;
            this.ui.hideAll();
            this.capture = capture;
            this.visible = false;
        }

        showGlobalInput(withPageContext = false) {
            if (this.isGlobalInput && this.includePageContext === withPageContext) {
                if (this.ui.isWindowOpening?.()) return;
                if (this.ui.isWindowVisible()) {
                    this.ui.view.elements.askInput.focus();
                    return;
                }
            }
            const rect = centeredWindowAnchor(window.innerHeight / 2 - 200);
            this.ui.hide();
            const strings = window.GeminiToolbarStrings || {};

            let title = strings.ask || 'Ask Gemini';
            if (withPageContext) {
                title = strings.chatWithPage || 'Chat with Page';
            }

            this.ui.showAskWindow(rect, null, title);

            this.ui.setInputValue('');
            this.currentSelection = '';
            this.lastSessionId = null;
            this.visible = true;

            this.isGlobalInput = true;
            this.includePageContext = withPageContext;
        }

        async showExtensionError(message) {
            const rect = centeredWindowAnchor(Math.max(24, window.innerHeight / 2 - 200));
            const strings = window.GeminiToolbarStrings || {};

            const shown = await this.ui.showAskWindow(rect, null, strings.error || 'Gemini Nexus');
            if (shown === false) return;
            this.ui.showError(message || 'Could not open Gemini Nexus');
            this.visible = true;
        }

        destroy() {
            this.capture = null;
            this.settingsRead++;
            this.updateWebModelLocks(null);
            chrome.storage.onChanged.removeListener(this.onStorageChanged);
            window.removeEventListener('gemini-toolbar-language-changed', this.onLanguageChanged);
            this.streamHandler.destroy();
            this.speechReader.stop();
            this.dispatcher.cancelPendingImageAction?.();
            this.actions.handleCancel?.();
            this.ui.destroy();
            if (this.selectionObserver && typeof this.selectionObserver.disconnect === 'function') {
                this.selectionObserver.disconnect();
            }
            this.selectionObserver = null;

            if (this.imageDetector && typeof this.imageDetector.setEnabled === 'function') {
                this.imageDetector.setEnabled(false);
                this.imageDetector.cancelHide();
            }
            this.imageDetector = null;

            this.currentSelectionSignature = null;
            this.dismissedSelectionSignature = null;
        }
    }

    window.GeminiToolbarController = ToolbarController;
})();
