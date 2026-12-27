import { appendContextCompressionNotice } from '../render/context_compression.js';
import { localizeError, t } from '../core/i18n.js';
import {
    handleCropScreenshotResult,
    handleGeneratedImageFetchResult,
    handleImageFetchResult,
    handleSelectionTextResult,
} from './message_results.js';
import { MessageReplyRenderState, renderGeminiReply } from './message_reply_renderer.js';
import {
    MessageStreamState,
    clearActiveStream as clearActiveStreamHelper,
    createStreamingBubble as createStreamingBubbleHelper,
    finalizeActiveStream as finalizeActiveStreamHelper,
    resetStream as resetStreamHelper,
    restoreStreamForSession as restoreStreamForSessionHelper,
} from './message_stream_state.js';
import {
    handleToolCallStatusMessage as handleToolCallStatusMessageRequest,
    handleToolOutputMessage as handleToolOutputMessageRequest,
} from './message_tool_messages.js';

const webProgressLabels = {
    loading: () => t('webLoading'),
    preparing: () => t('webPreparing'),
    sending: () => t('webSending'),
    generating: () => t('webGenerating'),
    reading: () => t('webReading'),
    recovering: () => t('webRecovering'),
};

export class MessageHandler {
    constructor(sessionManager, uiController, imageManager, appController) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.imageManager = imageManager;
        this.app = appController;
        this.streamingBubble = null;
        // Session id that owns streamingBubble, so late replies for an old run
        // cannot tear down a newer generation's bubble.
        this.streamingBubbleSessionId = null;
        this.contextCompressionNotice = null;
        this.webProgress = null;
        this.streamState = new MessageStreamState();
        this.replyRenderState = new MessageReplyRenderState();
    }

    async handle(request) {
        switch (request.action) {
            case 'MCP_TEST_RESULT':
                this.forwardSettingsResult('updateMcpTestResult', request);
                return;
            case 'MCP_TOOLS_RESULT':
                this.forwardSettingsResult('updateMcpToolsResult', request);
                return;
            case 'PROVIDER_MODELS_RESULT':
                this.forwardSettingsResult('updateProviderModelsResult', request);
                return;
            case 'GEMINI_STREAM_UPDATE':
                this.handleStreamUpdate(request);
                return;
            case 'GEMINI_WEB_PROGRESS':
                this.handleWebProgress(request);
                return;
            case 'GEMINI_CONTEXT_STATUS':
                this.handleContextStatus(request);
                return;
            case 'GEMINI_REPLY':
                this.handleGeminiReply(request);
                return;
            case 'TOOL_OUTPUT_MESSAGE':
                this.handleToolOutputMessage(request);
                return;
            case 'TOOL_CALL_STATUS_MESSAGE':
                this.handleToolCallStatusMessage(request);
                return;
            case 'AGENT_INTERMEDIATE_MESSAGE':
                this.handleAgentIntermediateMessage(request);
                return;
            case 'FETCH_IMAGE_RESULT':
                this.handleImageResult(request);
                return;
            case 'SCREEN_CAPTURE_ERROR':
                this.handleScreenCaptureError(request);
                return;
            case 'GENERATED_IMAGE_RESULT':
                await this.handleGeneratedImageResult(request);
                return;
            case 'CROP_SCREENSHOT':
                await this.handleCropResult(request);
                return;
            case 'SELECTION_RESULT':
                this.handleSelectionResult(request);
                return;
            default:
                return;
        }
    }

    forwardSettingsResult(method, request) {
        const settings = this.ui?.settings;
        if (typeof settings?.[method] === 'function') settings[method](request);
    }

    handleScreenCaptureError(request) {
        const draft = this.app.sessionFlow.findRequestDraft(request.requestId)?.attachments;
        if (!draft || draft.capture?.requestId !== request.requestId) return;
        delete draft.capture;
        if (draft !== this.imageManager.draft) return;
        if (request.cancelled) return this.ui.updateStatus('');
        this.ui.updateStatus(localizeError(request.error) || t('screenCaptureFailed'));
        setTimeout(() => this.ui.updateStatus(''), 3000);
    }

    isCurrentSessionMessage(request) {
        const sessionId = this.getRequestSessionId(request);
        return sessionId !== null && sessionId === this.sessionManager.currentSessionId;
    }

    matchesRequest(request) {
        const requestId = this.app.prompt?.requestId;
        return !requestId || requestId === request.requestId;
    }

    isGeneratingSessionMessage(request) {
        if (!this.matchesRequest(request)) return false;
        const sessionId = this.getRequestSessionId(request);
        return sessionId !== null && sessionId === this.app.generatingSessionId;
    }

    hasPersistedAiReply(session, request) {
        return this.replyRenderState.hasPersistedAiReply(session, request);
    }

    markSessionRenderedFromStorage(sessionId, messageCount) {
        this.replyRenderState.markSessionRenderedFromStorage(sessionId, messageCount);
    }

    hasStorageRenderedAiReply(session, request) {
        return this.replyRenderState.hasStorageRenderedAiReply(session, request);
    }

    getRequestSessionId(request) {
        return request?.sessionId || null;
    }

    clearStreamState(sessionId = null) {
        if (!sessionId || this.webProgress?.sessionId === sessionId) this.webProgress = null;
        this.streamState.clear(sessionId);
    }

    // Progress belongs to the composer only. Never store it as a reply or a tool call.
    handleWebProgress(request) {
        if (
            request.source !== 'sidepanel' ||
            !Object.hasOwn(webProgressLabels, request.stage) ||
            !this.app.isGenerating ||
            !this.isGeneratingSessionMessage(request)
        )
            return;
        this.app.prompt.markGenerationActivity();
        this.webProgress = {
            requestId: request.requestId,
            sessionId: request.sessionId,
            stage: request.stage,
        };
        if (this.isCurrentSessionMessage(request))
            this.ui.updateStatus(webProgressLabels[this.webProgress.stage]());
    }

    handleStreamUpdate(request) {
        if (!this.isGeneratingSessionMessage(request)) return;
        this.app.prompt?.markGenerationActivity?.();
        const state = this.streamState.cache(request);
        const displayText = state?.text || '';

        if (!this.isCurrentSessionMessage(request)) return;

        if (!this.streamingBubble) {
            createStreamingBubbleHelper(this, state);
        }

        this.streamingBubble.update(displayText, request.thoughts, { isStreaming: true });

        if (this.app.isGenerating) return;
        // Restoring the generating state also arms the prompt's idle watchdog.
        if (typeof this.app.prompt?.setGeneratingState === 'function') {
            this.app.prompt.setGeneratingState(
                true,
                this.getRequestSessionId(request),
                request.requestId
            );
        } else {
            this.app.isGenerating = true;
            this.ui.setLoading(true);
        }
    }

    handleContextStatus(request) {
        if (!this.isGeneratingSessionMessage(request)) return;
        const state = this.streamState.cache({
            ...request,
            contextState: request.state === 'compressing' ? request.state : null,
        });
        if (!this.isCurrentSessionMessage(request)) return;

        if (request.state === 'compressing') {
            if (this.contextCompressionNotice) {
                this.contextCompressionNotice.dispose?.();
            }
            this.contextCompressionNotice = appendContextCompressionNotice(
                this.ui.historyDiv,
                t('contextCompressing')
            );
            return;
        }

        if (!this.contextCompressionNotice) return;

        if (request.state !== 'compressed' && request.state !== 'compression_failed') return;
        const label =
            request.state === 'compressed'
                ? t('contextCompressed')
                : t('contextCompressionFallback');
        this.contextCompressionNotice.update(label);
        this.contextCompressionNotice = null;
        if (state) state.contextState = null;
    }

    ownsReply(request) {
        if (this.isGeneratingSessionMessage(request)) return true;
        // A restarted worker can leave a loading composer without its generating session id.
        // Recover only for the visible conversation when no other session owns the run.
        return (
            this.app.isGenerating === true &&
            !this.app.generatingSessionId &&
            this.isCurrentSessionMessage(request)
        );
    }

    handleGeminiReply(request) {
        if (!this.matchesRequest(request)) return;
        const sessionId = this.getRequestSessionId(request);
        if (!this.ownsReply(request)) {
            // A cancelled reply may still own a dangling bubble. Never remove a newer run's bubble.
            if (
                !this.app.isGenerating &&
                sessionId &&
                this.streamingBubble &&
                this.streamingBubbleSessionId === sessionId
            ) {
                this.resetStream({ remove: true });
            }
            return;
        }

        this.app.prompt.forceClearGenerating();
        this.clearStreamState(sessionId);
        if (!this.isCurrentSessionMessage(request)) {
            this.resetStream();
            return;
        }

        renderGeminiReply(this, this.sessionManager.getCurrentSession(), request);
    }

    handleToolOutputMessage(request) {
        return handleToolOutputMessageRequest(this, request);
    }

    handleToolCallStatusMessage(request) {
        return handleToolCallStatusMessageRequest(this, request);
    }

    /**
     * Browser-control loop nudged after a narration-only model turn.
     * Finalize the current stream bubble as an intermediate AI row so the
     * next generation can start a fresh stream without losing the plan text.
     */
    handleAgentIntermediateMessage(request) {
        if (!this.isGeneratingSessionMessage(request)) return;
        this.app.prompt?.markGenerationActivity?.();
        if (!this.isCurrentSessionMessage(request)) {
            this.clearStreamState(this.getRequestSessionId(request));
            return;
        }

        const sessionId = this.getRequestSessionId(request);
        const text =
            typeof request.text === 'string'
                ? request.text
                : this.getStreamRawText(sessionId) || '';
        const thoughts =
            typeof request.thoughts === 'string'
                ? request.thoughts
                : this.getStreamThoughts(sessionId);

        if (this.streamingBubble) {
            if (typeof this.streamingBubble.finalize === 'function') {
                this.streamingBubble.finalize(text, thoughts || undefined, {
                    suppressCopy: request.suppressCopy !== false,
                });
            } else if (typeof this.streamingBubble.dispose === 'function') {
                this.streamingBubble.dispose();
            }
            this.streamingBubble = null;
            this.streamingBubbleSessionId = null;
        }

        this.clearStreamState(sessionId);
    }

    finalizeActiveStream(state = {}) {
        finalizeActiveStreamHelper(this, state);
    }

    getStreamRawText(sessionId) {
        return this.streamState.getRawText(sessionId);
    }

    getStreamThoughts(sessionId) {
        return this.streamState.getThoughts(sessionId);
    }

    getRequestToolCallText(request, sessionId) {
        return this.streamState.getRequestToolCallText(request, sessionId);
    }

    handleImageResult(request) {
        handleImageFetchResult(request, this);
    }

    async handleGeneratedImageResult(request) {
        await handleGeneratedImageFetchResult(request, {
            removeWatermark: this.ui?.settings?.generatedImageWatermarkRemovalEnabled !== false,
        });
    }

    async handleCropResult(request) {
        await handleCropScreenshotResult(request, {
            ui: this.ui,
            imageManager: this.imageManager,
            app: this.app,
        });
    }

    handleSelectionResult(request) {
        handleSelectionTextResult(request, this);
    }

    // Called by AppController on cancel/switch
    resetStream(options = {}) {
        if (this.webProgress && this.isCurrentSessionMessage(this.webProgress))
            this.ui.updateStatus('');
        resetStreamHelper(this, options);
    }

    clearActiveStream() {
        this.webProgress = null;
        clearActiveStreamHelper(this);
    }

    restoreStreamForSession(sessionId) {
        restoreStreamForSessionHelper(this, sessionId, (session, state) =>
            this.hasPersistedAiReply(session, state)
        );
        if (
            this.webProgress &&
            this.webProgress.sessionId === sessionId &&
            this.isGeneratingSessionMessage(this.webProgress)
        ) {
            this.ui.updateStatus(webProgressLabels[this.webProgress.stage]());
        }
    }
}
