(function () {
    const DOMBuilder = window.GeminiToolbarDOM;
    const View = window.GeminiToolbarView;
    const DragController = window.GeminiDragController;
    const Events = window.GeminiToolbarEvents;
    const GrammarManager = window.GeminiUIGrammar;
    const Renderer = window.GeminiUIRenderer;
    const ActionsDelegate = window.GeminiToolbarUIActions;
    const CodeCopyHandler = window.GeminiCodeCopyHandler;
    const CustomSelectionToolsUI = window.GeminiCustomSelectionToolsUI;
    const TranslationTargetStore = window.GeminiTranslationTargetStore;

    // Trailing debounce for ResizeObserver-driven window-size persistence.
    const WINDOW_DIMENSIONS_SAVE_DELAY_MS = 300;

    function getStrings() {
        return window.GeminiToolbarStrings || {};
    }

    function getConfig() {
        return globalThis.GeminiNexusConfig || {};
    }

    function getDefaultWebModel() {
        return (
            window.GeminiWebModels?.DEFAULT_WEB_MODEL ||
            getConfig().DEFAULT_STORED_GEMINI_MODEL ||
            ''
        );
    }

    function createApiModelOptions(settings, provider) {
        const config = getConfig();
        if (provider === 'official') {
            const fallback = config.DEFAULT_OFFICIAL_MODEL || '';
            return createCustomModelOptions(
                settings.officialModel || config.DEFAULT_OFFICIAL_MODELS,
                { value: fallback, label: fallback },
                provider
            );
        }
        if (provider === 'openai') {
            return createCustomModelOptions(settings.openaiModel, {
                value: config.DEFAULT_OPENAI_MODEL || '',
                label: getStrings().customModel || 'Custom Model',
            });
        }
        const providerConfig = config.DEDICATED_API_PROVIDERS?.[provider];
        if (!providerConfig) return null;
        const providerSettings = settings.dedicatedApiProviders?.[provider];
        const fallback = providerConfig.defaultModel || '';
        return createCustomModelOptions(
            providerSettings?.model || providerConfig.defaultModels,
            { value: fallback, label: fallback || getStrings().customModel || 'Custom Model' },
            provider
        );
    }

    function getWebThinking() {
        return globalThis.GeminiNexusWebThinking || window.GeminiNexusWebThinking || null;
    }

    function getDefaultWebThinkingLevel() {
        return getWebThinking()?.DEFAULT_WEB_THINKING_LEVEL || 'minimal';
    }

    function getThinkingToggleTitle(level, fastLevel) {
        const strings = getStrings();
        if (level === fastLevel) {
            return fastLevel === 'minimal'
                ? strings.toolbarThinkingMinimalFastTitle || 'Thinking: Minimal (Fast Mode)'
                : strings.toolbarThinkingLowFastTitle || 'Thinking: Low (Fast Mode)';
        }
        if (level === 'medium')
            return strings.toolbarThinkingMediumTitle || 'Thinking: Medium (Balanced Mode)';
        return strings.toolbarThinkingHighTitle || 'Thinking: High (Deep Mode)';
    }

    function syncWebThinkingToggle(button, settings = {}, model) {
        const webThinking = getWebThinking();
        if (!button || !webThinking) return false;

        const shouldShow = settings.provider === 'web' && webThinking.supportsWebThinking?.(model);
        button.hidden = !shouldShow;
        if (!shouldShow) {
            button.classList.remove('is-fast');
            button.removeAttribute('data-thinking-level');
            button.removeAttribute('data-fast-thinking-level');
            button.setAttribute('aria-pressed', 'false');
            return false;
        }

        const level = webThinking.normalizeWebThinkingLevelForModel(
            model,
            settings.webThinkingLevel
        );
        const fastLevel = webThinking.getWebThinkingFastLevel(model);
        const isFast = level === fastLevel;

        button.classList.toggle('is-fast', isFast);
        button.dataset.thinkingLevel = level;
        button.dataset.fastThinkingLevel = fastLevel;
        button.title = getThinkingToggleTitle(level, fastLevel);
        button.setAttribute(
            'aria-label',
            `${button.title} · ${getStrings().toolbarThinkingToggleAria || 'Toggle thinking level'}`
        );
        button.removeAttribute('aria-pressed');
        const icon = button.querySelector('svg');
        if (icon) {
            icon.setAttribute('fill', level === 'medium' ? 'currentColor' : 'none');
            icon.setAttribute('fill-opacity', level === 'medium' ? '0.4' : '1');
        }
        return true;
    }

    function createCustomModelOptions(rawModels, fallbackOption, provider) {
        const modelIds = getConfig().parseConfiguredModels(rawModels);

        if (modelIds.length === 0) return [fallbackOption];
        return modelIds.map((value) => ({
            value,
            label: getConfig().getApiModelLabel?.(provider, value) || value,
        }));
    }

    class ToolbarUI {
        constructor() {
            this.host = null;
            this.shadow = null;
            this.view = null;
            this.dragController = null;
            this.events = null;
            this.domBuilder = new DOMBuilder();
            this.callbacks = {};
            this.isBuilt = false;
            this.activeRequestId = null;
            this.pendingWindowDimensions = null;
            this.saveDimensionsTimer = null;
            this.provider = getConfig().DEFAULT_PROVIDER || 'web';
            this.webThinkingLevel = getDefaultWebThinkingLevel();
            this.translationTargetStore = new TranslationTargetStore();

            this.grammarManager = null;
            this.bridge = null;
            this.renderer = null;
            this.actionsDelegate = null;
            this.codeCopyHandler = null;
            this.customSelectionTools = null;
        }

        setCallbacks(callbacks) {
            this.callbacks = callbacks;
        }

        _disposeRuntimeComponents() {
            // Persist the latest debounced window size before tearing down.
            this.flushWindowDimensions();
            // Language changes rebuild the view. Release document listeners and observers first.
            if (this.events && typeof this.events.disconnect === 'function') {
                try {
                    this.events.disconnect();
                } catch (error) {
                    console.warn('[Gemini Nexus] Failed to disconnect toolbar events:', error);
                }
            }
            this.events = null;

            // Tear down the previous image-preview controller's document-level
            // pan listeners before a new WindowView recreates it.
            this.dragController?.reset?.();
            this.toolbarDragController?.reset?.();
            this.view?.windowView?.hide?.();
            const previousImagePreview = this.view?.windowView?.imagePreview;
            if (previousImagePreview && typeof previousImagePreview.destroy === 'function') {
                try {
                    previousImagePreview.destroy();
                } catch (error) {
                    console.warn('[Gemini Nexus] Failed to destroy image preview:', error);
                }
            }

            // Destroy the previous renderer bridge so its window message
            // listener is removed before a new one is created.
            this.renderer?.reset();
            if (this.bridge && typeof this.bridge.destroy === 'function') {
                try {
                    this.bridge.destroy();
                } catch (error) {
                    console.warn('[Gemini Nexus] Failed to destroy renderer bridge:', error);
                }
            }
            this.bridge = null;
        }

        _initializeRuntimeComponents() {
            this._disposeRuntimeComponents();

            this.view = new View(this.shadow);
            this.grammarManager = new GrammarManager(this.view);

            // Language rebuilds need a fresh bridge to keep rendering Markdown.
            if (this.host && window.GeminiRendererBridge) {
                this.bridge = new window.GeminiRendererBridge(this.host);
            }

            this.renderer = new Renderer(this.view, this.bridge);
            this.renderer.setGeneratedImageWatermarkRemovalEnabled(
                this.generatedImageWatermarkRemovalEnabled
            );
            this.actionsDelegate = new ActionsDelegate(this);
            this.codeCopyHandler = new CodeCopyHandler();
            this.customSelectionTools = new CustomSelectionToolsUI({
                elements: this.view.elements,
                tools: this.customSelectionTools?.getTools?.() || [],
                onAction: (...args) => this.fireCallback('onAction', ...args),
            });
            this._bindDragControllers();

            this.events = new Events(this);
            this.events.bind(this.view.elements, this.view.elements.askWindow);
            this.view.setSelectedTranslationTargets(this.translationTargetStore.getTargets());
            this.customSelectionTools.render();
        }

        _bindDragControllers() {
            this.dragController = new DragController(
                this.view.elements.askWindow,
                this.view.elements.askHeader,
                {
                    onSnap: (side, top) => this.view.dockWindow(side, top),
                    onUndock: () => this.view.undockWindow(),
                }
            );

            this.toolbarDragController = new DragController(
                this.view.elements.toolbar,
                this.view.elements.toolbarDrag,
                {
                    onDragEnd: () => {
                        const rect = this.currentSelectionRect;
                        if (!rect) return;
                        const placed = this.view.elements.toolbar.getBoundingClientRect();
                        window.GeminiViewLayout.rememberOffsetFromDrag(
                            rect,
                            placed.left,
                            placed.top,
                            placed.width
                        );
                    },
                }
            );

            // Double-click the drag handle to reset the toolbar to the default
            // selection-anchored position.
            this.view.elements.toolbarDrag?.addEventListener('dblclick', () => {
                window.GeminiViewLayout.resetOffset();
            });
        }

        build() {
            if (this.isBuilt) return;

            const { host, shadow } = this.domBuilder.create();
            this.host = host;
            this.shadow = shadow;

            this._initializeRuntimeComponents();
            this.isBuilt = true;
            this.restoreTranslationTargets();
        }

        destroy() {
            this._disposeRuntimeComponents();
            this.host?.remove();
            this.isBuilt = false;
        }

        rebuildForLanguageChange() {
            if (!this.isBuilt || !this.domBuilder || !this.domBuilder.rerender) return;
            this.callbacks.onResetConversation?.();
            this.domBuilder.rerender();
            this._initializeRuntimeComponents();
        }

        get actions() {
            return this.actionsDelegate;
        }

        get codeCopy() {
            return this.codeCopyHandler;
        }

        handleImageClick() {
            this.fireCallback('onAction', 'image_analyze');
        }

        handleImageHover(isHovering) {
            this.fireCallback('onImageBtnHover', isHovering);
        }

        handleModelChange(model) {
            this.fireCallback('onModelChange', model);
            this.updateWebThinkingToggle();
        }

        handleProviderChange(provider) {
            this.provider = provider || 'web';
            this.updateWebThinkingToggle();
            this.fireCallback('onProviderChange', this.provider);
        }

        handleWebThinkingToggle() {
            this.fireCallback('onWebThinkingToggle');
        }

        setCustomSelectionTools(tools) {
            this.customSelectionTools?.setTools(tools);
        }

        setGeneratedImageWatermarkRemovalEnabled(enabled) {
            this.generatedImageWatermarkRemovalEnabled = enabled !== false;
            this.renderer?.setGeneratedImageWatermarkRemovalEnabled?.(
                this.generatedImageWatermarkRemovalEnabled
            );
        }

        handleTranslationTargetsChange(targets) {
            const previous = [...(this.translationTargetStore.getTargets() || [])];
            const storedTargets = this.translationTargetStore.setTargets(targets);
            this.view.setSelectedTranslationTargets(storedTargets);
            // 重新选择了翻译语言时通知 controller 自动重新生成；
            // 归一化后无变化时不触发，避免重复请求。
            const previousSet = new Set(previous);
            const changed =
                previous.length !== storedTargets.length ||
                storedTargets.some((value) => !previousSet.has(value));
            if (changed && !this.retryBlocked) {
                this.fireCallback('onTranslationTargetsChange', storedTargets);
            }
        }

        async restoreTranslationTargets() {
            const targets = await this.translationTargetStore.restore();
            this.view?.setSelectedTranslationTargets(targets);
        }

        saveWindowDimensions(width, height) {
            // ResizeObserver fires continuously while dragging: coalesce into
            // one trailing write so storage is not hammered per frame.
            this.pendingWindowDimensions = { width, height };
            if (this.saveDimensionsTimer) clearTimeout(this.saveDimensionsTimer);
            this.saveDimensionsTimer = setTimeout(() => {
                this.saveDimensionsTimer = null;
                this.flushWindowDimensions();
            }, WINDOW_DIMENSIONS_SAVE_DELAY_MS);
        }

        flushWindowDimensions() {
            if (this.saveDimensionsTimer) {
                clearTimeout(this.saveDimensionsTimer);
                this.saveDimensionsTimer = null;
            }
            const pending = this.pendingWindowDimensions;
            this.pendingWindowDimensions = null;
            if (!pending) return;
            const storage = globalThis.chrome?.storage?.local;
            if (!storage || typeof storage.set !== 'function') return;
            storage
                .set({ gemini_nexus_window_size: { w: pending.width, h: pending.height } })
                .catch?.(() => {});
        }

        fireCallback(type, ...args) {
            // Translation preferences must never fall through to the action dispatcher.
            if (type === 'onTranslationTargetsChange') {
                this.callbacks.onTranslationTargetsChange?.(...args);
                return;
            }
            switch (type) {
                case 'onImageBtnHover':
                case 'onModelChange':
                case 'onProviderChange':
                case 'onWebThinkingToggle':
                case 'onHide':
                    if (this.callbacks[type]) {
                        this.callbacks[type](...args);
                        return;
                    }
            }
            this.callbacks.onAction?.(...args);
        }

        show(rect, mousePoint) {
            this.view.showToolbar(rect, mousePoint);
        }

        hide() {
            this.toolbarDragController?.cancelDrag?.();
            this.view.hideToolbar();
            this.fireCallback('onHide');
        }

        hideAll() {
            this.hide();
            this.hideAskWindow();
            this.hideImageButton();
        }

        showImageButton(rect) {
            this.view.showImageButton(rect);
        }

        hideImageButton() {
            this.view.hideImageButton();
        }

        showAskWindow(
            rect,
            contextText,
            title = getStrings().ask || 'Ask Gemini',
            mousePoint = null
        ) {
            this.renderer?.reset();
            this.callbacks.onResetConversation?.(contextText);
            return this.view.showAskWindow(
                rect,
                contextText,
                title,
                () => this.dragController.reset(),
                mousePoint
            );
        }

        showLoading(loadingMessage) {
            this.renderer?.reset();
            this.setRetryBlocked(false);
            this.view.showLoading(loadingMessage);
        }

        showWebProgress(stage) {
            const message = getStrings().webProgress?.[stage];
            if (typeof message === 'string') this.view.showWebProgress(message);
        }

        setRetryBlocked(blocked) {
            this.retryBlocked = blocked;
            const retry = this.view?.elements.buttons?.retry;
            if (retry) retry.disabled = blocked;
        }

        stopLoading() {
            this.activeRequestId = null;
            this.renderer?.stopStreaming();
            this.view.updateStreamingState(false);
            if (this.grammarManager) {
                this.grammarManager.updateResultActions(false);
            }
        }

        showResult(text, title, isStreaming, images = []) {
            return this.renderer?.show(text, title, isStreaming, images, () => {
                this.grammarManager?.updateResultActions(isStreaming);
            });
        }

        handleGeneratedImageResult(request) {
            if (this.renderer) {
                this.renderer.handleGeneratedImageResult(request);
            }
        }

        showError(text) {
            this.activeRequestId = null;
            this.renderer?.reset();
            this.view.showError(text);
        }

        hideAskWindow() {
            this.dragController?.cancelDrag?.();
            this.renderer?.reset();
            this.callbacks.onResetConversation?.();
            this.view.hideAskWindow();
            this.resetGrammarMode();
            this.callbacks.onWindowClosed?.();
        }

        setInputValue(text) {
            this.view.setInputValue(text);
        }

        setTranslationTargetMode(enabled) {
            this.view.setTranslationTargetsVisible(enabled);
            if (enabled)
                this.view.setSelectedTranslationTargets(this.translationTargetStore.getTargets());
        }

        toggleTranslationTargetDropdown() {
            this.view.toggleTranslationTargetDropdown();
        }

        closeTranslationTargetDropdown() {
            this.view.closeTranslationTargetDropdown();
        }

        getSelectedTranslationTargets() {
            const selected = this.view?.getSelectedTranslationTargets();
            if (selected) {
                this.translationTargetStore.normalizeTargets(selected);
            }
            return this.translationTargetStore.getTargets();
        }

        getSelectedModel() {
            return this.view ? this.view.getSelectedModel() : getDefaultWebModel();
        }

        getProvider() {
            return this.provider;
        }

        updateWebModelLocks(values) {
            this.lockedWebModels = values;
            if (this.provider === 'web') {
                this.view.updateModelOptions(this.webModelOptions(), this.getSelectedModel());
            }
        }

        webModelOptions() {
            const options = window.GeminiWebModels.createOptions();
            for (const option of options) {
                if (!this.lockedWebModels?.includes(option.value)) continue;
                option.disabled = true;
                option.label = `🔒 ${option.label} · ${getStrings().webModelUnavailable || 'Unavailable for this account'}`;
            }
            return options;
        }

        updateModelList(settings, currentModel) {
            const provider = settings.provider || (settings.useOfficialApi ? 'official' : 'web');
            this.provider = provider;
            this.webThinkingLevel =
                getWebThinking()?.normalizeWebThinkingLevel?.(settings.webThinkingLevel) ||
                getDefaultWebThinkingLevel();
            this.view.setSelectedProvider(provider);
            let options = createApiModelOptions(settings, provider);
            if (!options) {
                options = this.webModelOptions();
                // A saved Web hash can predate the current catalog; resolve it so the
                // quick-ask select keeps the user's model instead of the default one.
                currentModel = window.GeminiWebModels.normalizeModel(currentModel);
            }

            this.view.updateModelOptions(options, currentModel);
            this.updateWebThinkingToggle();
        }

        getWebThinkingLevel() {
            return this.webThinkingLevel || getDefaultWebThinkingLevel();
        }

        setWebThinkingLevel(level) {
            const webThinking = getWebThinking();
            this.webThinkingLevel =
                webThinking?.normalizeWebThinkingLevelForModel?.(this.getSelectedModel(), level) ||
                getDefaultWebThinkingLevel();
            this.updateWebThinkingToggle();
        }

        updateWebThinkingToggle() {
            syncWebThinkingToggle(
                this.view?.elements?.askThinkingToggle,
                {
                    provider: this.provider,
                    webThinkingLevel: this.getWebThinkingLevel(),
                },
                this.getSelectedModel()
            );
        }

        setGrammarMode(enabled) {
            this.grammarManager?.setMode(enabled);
        }

        resetGrammarMode() {
            if (this.grammarManager) {
                this.grammarManager.reset();
            }
        }

        showGrammarButton(show) {
            if (this.grammarManager) {
                this.grammarManager.showTriggerButton(show);
            }
        }

        showCopySelectionFeedback(success) {
            this.view.toggleCopySelectionIcon(success);
            setTimeout(() => {
                this.view.toggleCopySelectionIcon(null);
            }, 2000);
        }

        isVisible() {
            if (!this.view) return false;
            return this.view.isToolbarVisible() || this.view.isWindowVisible();
        }

        isWindowOpening() {
            return this.view?.windowView?.isOpening === true;
        }

        isWindowVisible() {
            if (!this.view) return false;
            return this.view.isWindowVisible();
        }

        isHost(target) {
            if (!this.view) return false;
            return this.view.isHost(target, this.host);
        }
    }

    window.GeminiToolbarUI = ToolbarUI;
})();
