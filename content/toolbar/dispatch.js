(function () {
    const IMAGE_ACTION_MODES = new Map([
        ['image_analyze', 'analyze'],
        ['image_describe', 'analyze'],
        ['image_extract', 'ocr'],
        ['image_translate', 'translate'],
        ['image_upscale', 'upscale'],
        ['image_remove_bg', 'remove_bg'],
        ['image_remove_watermark', 'remove_watermark'],
        ['image_expand', 'expand'],
        ['image_remove_text', 'remove_text'],
        ['image_chat', 'chat'],
    ]);

    class ToolbarDispatcher {
        constructor(controller) {
            this.controller = controller;
            this.actionSequence = 0;
        }

        get ui() {
            return this.controller.ui;
        }
        get actions() {
            return this.controller.actions;
        }
        get inputManager() {
            return this.controller.inputManager;
        }
        get imageDetector() {
            return this.controller.imageDetector;
        }

        /**
         * Image actions all start from the hovered image: resolve the URL to send
         * and the rect the ask-window anchors to, then dismiss the hover button and
         * drop the session link so the next run starts a fresh conversation.
         * Returns null when no image is under the cursor.
         */
        async _beginImageAction(sequence) {
            const currentImage = this.imageDetector.getCurrentImage();
            if (!currentImage) return null;

            const provider = this.ui.getProvider?.();
            const imageUrl = await this._resolveImageUrl(currentImage);
            if (sequence !== this.actionSequence || provider !== this.ui.getProvider?.())
                return null;
            const imageRect = currentImage.getBoundingClientRect();

            this.ui.hideImageButton();
            this.controller.lastSessionId = null;

            return { imageUrl, imageRect };
        }

        cancelPendingImageAction() {
            this.actionSequence++;
        }

        async dispatch(actionType, actionPayload) {
            const sequence = ++this.actionSequence;
            const currentModel = this.ui.getSelectedModel();

            const imageMode = IMAGE_ACTION_MODES.get(actionType);
            if (imageMode) {
                try {
                    const image = await this._beginImageAction(sequence);
                    if (!image) return;
                    const { imageUrl, imageRect } = image;
                    if (imageMode === 'chat') {
                        await this.actions.handleImageChat(imageUrl, imageRect);
                    } else {
                        await this.actions.handleImagePrompt(
                            imageUrl,
                            imageRect,
                            imageMode,
                            currentModel
                        );
                    }
                } catch {
                    if (sequence === this.actionSequence) await this._showImageLoadError();
                }
                return;
            }

            switch (actionType) {
                case 'copy_selection':
                    if (this.controller.currentSelection) {
                        navigator.clipboard
                            .writeText(this.controller.currentSelection)
                            .then(() => this.ui.showCopySelectionFeedback(true))
                            .catch((clipboardError) => {
                                console.error('Failed to copy text:', clipboardError);
                                this.ui.showCopySelectionFeedback(false);
                            });
                    }
                    break;

                case 'ask':
                    if (this.controller.currentSelection) {
                        this.controller.hide();
                        this.ui.showAskWindow(
                            this.controller.lastRect,
                            this.controller.currentSelection,
                            window.GeminiToolbarStrings?.ask || 'Ask Gemini',
                            this.controller.lastMousePoint
                        );
                        this.controller.visible = true;
                    }
                    break;

                case 'translate':
                case 'explain':
                case 'summarize':
                case 'grammar': {
                    if (!this.controller.currentSelection) return;
                    const source = this.inputManager.source;
                    this.controller.lastSessionId = null;
                    const shown = await this.actions.handleQuickAction(
                        actionType,
                        this.controller.currentSelection,
                        this.controller.lastRect,
                        currentModel,
                        this.controller.lastMousePoint
                    );
                    if (shown !== false && actionType === 'grammar') {
                        this.grammarSource = source;
                        this.ui.setGrammarMode(Boolean(source));
                    }
                    break;
                }

                case 'generate_image':
                    if (!this.controller.currentSelection) return;
                    this.controller.lastSessionId = null;
                    this.actions.handleGenerateImage(
                        this.controller.currentSelection,
                        this.controller.lastRect,
                        currentModel,
                        this.controller.lastMousePoint
                    );
                    break;

                case 'read_selection':
                    if (!this.controller.currentSelection) return;
                    this.controller.readSelectionAloud();
                    break;

                case 'read_page':
                    this.controller.readPageAloud();
                    break;

                case 'custom_selection_tool':
                    if (!this.controller.currentSelection || !actionPayload) return;
                    this.controller.lastSessionId = null;
                    this.actions.handleCustomSelectionTool(
                        actionPayload,
                        this.controller.currentSelection,
                        this.controller.lastRect,
                        currentModel,
                        this.controller.lastMousePoint
                    );
                    break;

                case 'insert_result':
                    this._handleInsert(actionPayload, false);
                    break;

                case 'replace_result':
                    this._handleInsert(actionPayload, true);
                    break;

                case 'submit_ask':
                    if (actionPayload) {
                        this.actions.handleSubmitAsk(
                            actionPayload,
                            this.controller.askContext,
                            this.controller.lastSessionId,
                            currentModel,
                            this.controller.includePageContext
                        );
                    }
                    break;

                case 'retry_ask':
                    this.actions.handleRetry();
                    break;

                case 'cancel_ask':
                    this.actions.handleCancel();
                    this._closeConversation();
                    break;

                case 'stop_ask':
                    this.actions.handleCancel();
                    this.ui.stopLoading();
                    break;

                case 'continue_chat':
                    this.actions.handleContinueChat(this.controller.lastSessionId);
                    this._closeConversation();
                    break;
            }
        }

        _closeConversation() {
            this.ui.hideAskWindow();
            this.controller.visible = false;
            this.controller.lastSessionId = null;
        }

        async _showImageLoadError() {
            const currentImage = this.imageDetector.getCurrentImage();
            const imageRect = currentImage?.getBoundingClientRect?.() || this.controller.lastRect;
            if (!imageRect) return;

            this.ui.hideImageButton();
            const shown = await this.ui.showAskWindow(
                imageRect,
                null,
                window.GeminiToolbarStrings?.imageTools || 'Image tools'
            );
            if (shown === false) return;
            this.ui.showError(
                window.GeminiToolbarStrings?.errors?.imageLoadFailed ||
                    'Could not read this image. Try opening the original image or choose another one.'
            );
        }

        async _resolveImageUrl(imageElement) {
            const url = imageElement?.currentSrc || imageElement?.src || '';
            if (url.startsWith('blob:')) {
                return await this._blobUrlToDataUrl(url);
            }
            return url;
        }

        async _blobUrlToDataUrl(url) {
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`Failed to load blob image: ${response.status}`);
            }
            const blob = await response.blob();
            return await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
        }

        _handleInsert(text, replace) {
            const source = this.grammarSource;
            if (!source) return;
            this.grammarSource = null;
            this.ui.resetGrammarMode();
            if (!this.inputManager.insert(text, replace, source)) {
                this.ui.view.elements.contextPreview.textContent =
                    window.GeminiToolbarStrings.errors.selectionChanged;
            }
        }
    }

    window.GeminiToolbarDispatcher = ToolbarDispatcher;
})();
