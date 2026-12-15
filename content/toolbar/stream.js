(function () {
    class GeminiStreamHandler {
        constructor(uiController, callbacks) {
            this.ui = uiController;
            this.callbacks = callbacks || {}; // { onSessionId }
            this.handleStreamMessage = this.handleStreamMessage.bind(this);
        }

        init() {
            chrome.runtime.onMessage.addListener(this.handleStreamMessage);
        }

        destroy() {
            chrome.runtime.onMessage.removeListener(this.handleStreamMessage);
        }

        handleStreamMessage(request) {
            // A previous run's last tab message can arrive after Stop or a new ask.
            if (
                request.source !== 'toolbar' ||
                !request.requestId ||
                request.requestId !== this.ui.activeRequestId
            )
                return false;

            if (request.action === 'GEMINI_WEB_PROGRESS') {
                if (this.ui.isWindowVisible()) {
                    this.ui.showWebProgress(request.stage);
                }
                return false;
            }

            if (request.action === 'GEMINI_STREAM_UPDATE') {
                if (this.ui.isWindowVisible()) {
                    this.ui.showResult(request.text, null, true);
                }
            }

            if (request.action === 'GEMINI_STREAM_DONE') {
                const result = request.result;
                if (result?.status === 'error' && result.webSent === true) {
                    this.ui.setRetryBlocked(true);
                }

                if (request.sessionId) {
                    if (this.callbacks.onSessionId) {
                        this.callbacks.onSessionId(request.sessionId);
                    }
                }

                if (this.ui.isWindowVisible()) {
                    if (result && result.status === 'success') {
                        this.ui.showResult(result.text, null, false, result.images);
                    } else if (result && result.status === 'error') {
                        this.ui.showError(result.text);
                    } else if (result && result.status === 'cancelled') {
                        // A quick-ask can be cancelled by an external path
                        // (e.g. the user sends a sidepanel SEND_PROMPT, whose
                        // cancelActiveRun aborts the in-flight quick-ask).
                        // Without this branch the toolbar stayed in the
                        // loading state forever: no result, no error, no way
                        // to dismiss except closing the toolbar.
                        this.ui.showResult(result.text || '', null, false);
                    }
                }

                // Always clear the streaming/loading indicator for terminal
                // statuses so the toolbar is not left stuck.
                if (
                    result &&
                    (result.status === 'success' ||
                        result.status === 'error' ||
                        result.status === 'cancelled')
                ) {
                    this.ui.stopLoading();
                }
            }
        }
    }

    window.GeminiStreamHandler = GeminiStreamHandler;
})();
