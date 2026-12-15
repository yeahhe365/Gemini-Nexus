(function () {
    window.GeminiMessageRouter?.destroy?.();

    function forwardSidePanelCaptureMessage(message) {
        try {
            const result = chrome.runtime.sendMessage(message);
            result?.catch?.((error) => {
                console.warn('Could not forward side panel capture message:', error);
            });
        } catch (error) {
            console.warn('Could not forward side panel capture message:', error);
        }
    }

    class MessageRouter {
        constructor() {
            this.toolbarController = null;
            this.selectionOverlay = null;
            this.capture = null;
            this.handleRuntimeMessage = (request, sender, sendResponse) => {
                return this.handle(request, sender, sendResponse);
            };
            this.isInitialized = false;
        }

        init(toolbarController, selectionOverlay) {
            if (this.isInitialized) this.destroy();
            this.toolbarController = toolbarController;
            this.selectionOverlay = selectionOverlay;
            chrome.runtime.onMessage.addListener(this.handleRuntimeMessage);
            this.isInitialized = true;
        }

        destroy() {
            if (this.isInitialized) {
                chrome.runtime?.onMessage?.removeListener?.(this.handleRuntimeMessage);
            }
            this.isInitialized = false;
            this.cancelSelection();
            this.toolbarController = null;
            this.selectionOverlay = null;
        }

        cancelSelection() {
            if (!this.capture) return;
            this.capture.cancel();
            this.selectionOverlay?.cancel?.();
            this.capture = null;
        }

        startSelection(request) {
            const { source, requestId, mode, image, targetSidePanelTabId: tabId } = request;
            const panel = source === 'sidepanel';
            const route = { requestId, tabId };
            if (!panel && mode && this.toolbarController) this.toolbarController.currentMode = mode;
            const capture = {
                cancel: () => {
                    if (this.capture !== capture) return;
                    this.capture = null;
                    if (panel)
                        forwardSidePanelCaptureMessage({
                            action: 'SCREEN_CAPTURE_ERROR',
                            cancelled: true,
                            ...route,
                        });
                    else this.toolbarController?.cancelCapture?.(requestId);
                },
            };
            this.capture = capture;
            this.selectionOverlay.start(image, {
                onCancel: capture.cancel,
                onSelect: async (area) => {
                    if (this.capture !== capture || capture.processing) return;
                    if (!panel) {
                        this.capture = null;
                        if (
                            source !== 'toolbar' ||
                            this.toolbarController?.isCurrentCapture(requestId)
                        ) {
                            await this.toolbarController?.handleCropResult({
                                action: 'CROP_SCREENSHOT',
                                source,
                                requestId,
                                image,
                                area,
                                mode,
                            });
                        }
                        return;
                    }
                    // Crop the preview itself. The page or active tab may have changed
                    // since the user started dragging. Only send the selected region.
                    capture.processing = true;
                    let result;
                    try {
                        const cropped = await window.GeminiNexusCrop.cropImage(image, area);
                        result = { action: 'CROP_SCREENSHOT', image: cropped, mode, cropped: true };
                    } catch (error) {
                        result = {
                            action: 'SCREEN_CAPTURE_ERROR',
                            error: error?.message || 'Capture failed',
                        };
                    }
                    if (this.capture !== capture) return;
                    this.capture = null;
                    forwardSidePanelCaptureMessage({ ...result, ...route });
                },
            });
        }

        handle(request, sender, sendResponse) {
            if (request.action === 'CONTEXT_MENU_ACTION') {
                if (this.toolbarController) {
                    this.toolbarController.handleContextAction(request.mode);
                }
                sendResponse({ status: 'ok' });
                return true;
            }

            const toolbarCapture =
                request.source === 'toolbar' &&
                ['SHOW_EXTENSION_ERROR', 'HIDE_FOR_CAPTURE', 'START_SELECTION'].includes(
                    request.action
                );
            if (toolbarCapture && !this.toolbarController?.isCurrentCapture(request.requestId)) {
                sendResponse({ status: 'stale' });
                return true;
            }
            if (request.action === 'SHOW_EXTENSION_ERROR') {
                if (this.toolbarController) {
                    if (toolbarCapture) this.toolbarController.cancelCapture(request.requestId);
                    this.toolbarController.showExtensionError(request.message);
                }
                sendResponse({ status: 'ok' });
                return true;
            }

            if (request.action === 'SHOW_QUICK_ASK') {
                if (this.toolbarController) {
                    this.toolbarController.showGlobalInput(false);
                }
                sendResponse({ status: 'ok' });
                return true;
            }

            if (request.action === 'HIDE_FOR_CAPTURE') {
                this.cancelSelection();
                this.pendingCaptureId = request.requestId;
                this.toolbarController?.hideAll(toolbarCapture ? request.requestId : undefined);
                sendResponse({ status: 'hidden' });
                return true;
            }

            if (request.action === 'START_SELECTION') {
                if (request.requestId !== this.pendingCaptureId) {
                    sendResponse({ status: 'stale' });
                    return true;
                }
                this.pendingCaptureId = null;
                this.cancelSelection();
                this.toolbarController?.hideAll(toolbarCapture ? request.requestId : undefined);
                this.startSelection(request);
                sendResponse({ status: 'selection_started' });
                return true;
            }

            if (request.action === 'GENERATED_IMAGE_RESULT') {
                if (this.toolbarController) {
                    this.toolbarController.handleGeneratedImageResult(request);
                }
                sendResponse({ status: 'ok' });
                return true;
            }

            if (request.action === 'GET_SELECTION') {
                sendResponse({ selection: window.getSelection().toString() });
                return true;
            }

            if (request.action === 'GET_PAGE_CONTENT') {
                this._getPageContent(sendResponse);
                return true;
            }

            return false;
        }

        _getPageContent(sendResponse) {
            try {
                let text = document.body.innerText || '';
                text = text.replace(/\n{3,}/g, '\n\n');
                sendResponse({ content: text });
            } catch (error) {
                sendResponse({ content: '', error: error.message });
            }
        }
    }

    window.GeminiMessageRouter = new MessageRouter();
})();
