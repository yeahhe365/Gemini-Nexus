import { appendMessage } from '../render/message.js';
import { sendToBackground, saveSessionsToStorage } from '../../shared/messaging/index.js';
import { t } from '../core/i18n.js';
import { createPrefixedId } from '../../shared/utils/index.js';
import {
    normalizeMessageImages,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import {
    getLiveArtifactsSystemInstruction,
    getLiveArtifactLanguage,
} from '../core/live_artifacts.js';

// Idle (no stream / tool activity) budget before the UI treats a run as stuck.
// Browser-control tool loops may legitimately run longer between model turns.
const WATCHDOG_DEFAULT_MS = 90 * 1000;
const WATCHDOG_BROWSER_CONTROL_MS = 3 * 60 * 1000;

function getMcpServers(connection) {
    const { mcpServers, mcpServerUrl, mcpTransport } = connection;
    if (Array.isArray(mcpServers) && mcpServers.length) {
        return mcpServers.filter(
            (server) => server && server.enabled !== false && server.url && server.url.trim()
        );
    }
    // Older configurations describe a single server with top-level fields.
    if (!mcpServerUrl && !mcpTransport) return [];
    return [
        {
            id: '_legacy_',
            name: '',
            transport: mcpTransport || 'sse',
            url: mcpServerUrl || '',
            enabled: true,
            toolMode: 'all',
            enabledTools: [],
        },
    ];
}

function buildMcpOptions(connection) {
    const mcpServers = getMcpServers(connection);
    const [firstServer] = mcpServers;
    return {
        enableMcpTools: connection.mcpEnabled === true && mcpServers.length > 0,
        mcpServers,
        mcpTransport: firstServer?.transport || 'sse',
        mcpServerUrl: firstServer?.url || '',
        mcpServerId: firstServer ? firstServer.id : null,
        mcpToolMode: firstServer?.toolMode || 'all',
        mcpEnabledTools: Array.isArray(firstServer?.enabledTools) ? firstServer.enabledTools : [],
    };
}

function buildSystemInstruction(liveArtifactsEnabled, instruction) {
    const liveArtifacts =
        liveArtifactsEnabled === true
            ? getLiveArtifactsSystemInstruction(getLiveArtifactLanguage())
            : '';
    const additional = typeof instruction === 'string' ? instruction.trim() : '';
    return [liveArtifacts, additional].filter(Boolean).join('\n\n');
}

export class PromptController {
    constructor(sessionManager, uiController, imageManager, appController) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.imageManager = imageManager;
        this.app = appController;
        this.requestId = null;
        this.generationStartedAt = 0;
        this.lastGenerationActivityAt = 0;
        this.generatingWithBrowserControl = false;
    }

    buildRequestPayload(text, files, sessionId, extra = {}) {
        const selectedModel = this.app.getSelectedModel();
        const connection = this.ui?.settings?.connectionData || {};
        const { systemInstruction: instruction, ...requestExtra } = extra;
        const systemInstruction = buildSystemInstruction(
            this.app.liveArtifactsEnabled,
            instruction
        );

        return {
            action: 'SEND_PROMPT',
            requestId: this.requestId,
            text,
            files,
            model: selectedModel,
            webThinkingLevel: connection.webThinkingLevel,
            includePageContext: this.app.pageContextActive,
            enableBrowserControl: this.app.browserControlActive,
            hostIsTab: this.app.hostIsTab === true,
            ...buildMcpOptions(connection),
            sessionId,
            ...(systemInstruction ? { systemInstruction } : {}),
            ...requestExtra,
        };
    }

    canEditHistory() {
        return this.app.getConnectionProvider() !== 'web';
    }

    getMessageEditOptions(messageIndex) {
        if (!this.canEditHistory()) return {};

        return {
            onEdit: (nextText) => this.resendFromMessage(messageIndex, nextText),
        };
    }

    setGeneratingState(isGenerating, sessionId = null, requestId = null) {
        this.requestId = isGenerating ? requestId || createPrefixedId('sidepanel') : null;
        this.app.isGenerating = isGenerating;
        this.app.generatingSessionId = isGenerating ? sessionId : null;
        // The toggle can change while an ordinary reply is streaming.
        this.generatingWithBrowserControl = isGenerating && this.app.browserControlActive === true;
        const startedAt = isGenerating ? Date.now() : 0;
        this.generationStartedAt = startedAt;
        this.lastGenerationActivityAt = startedAt;
        this.ui.setLoading(isGenerating);
        this.app.sessionFlow.refreshHistoryUI();
        this._armGenerationWatchdog(isGenerating);
    }

    /** Call on stream/tool activity so stuck detection does not fire mid-loop. */
    markGenerationActivity() {
        if (!this.app.isGenerating) return;
        this.lastGenerationActivityAt = Date.now();
        // Re-arm idle watchdog: absolute wall-clock timers incorrectly kill
        // healthy browser-control loops that stay active for many minutes.
        this._armGenerationWatchdog(true);
    }

    cancelBackgroundRequest() {
        sendToBackground({
            action: 'CANCEL_PROMPT',
            ...(this.requestId && { requestId: this.requestId }),
        });
    }

    /**
     * Hard-reset generating UI/state. Safe to call multiple times.
     * Does not send CANCEL_PROMPT (caller may do that).
     */
    forceClearGenerating({ status = '', keepStatusMs = 2500 } = {}) {
        if (this._generationWatchdogTimer) {
            clearTimeout(this._generationWatchdogTimer);
            this._generationWatchdogTimer = null;
        }
        // Clear the originating session's cached stream before dropping its id.
        this.app.messageHandler?.clearActiveStream?.();
        this.requestId = null;
        this.app.isGenerating = false;
        this.app.generatingSessionId = null;
        this.generatingWithBrowserControl = false;
        this.generationStartedAt = 0;
        this.lastGenerationActivityAt = 0;
        this.ui.setLoading(false);
        this.app.sessionFlow?.refreshHistoryUI?.();
        if (status) {
            this.ui.updateStatus(status);
            if (this._forceClearStatusTimer) clearTimeout(this._forceClearStatusTimer);
            this._forceClearStatusTimer = setTimeout(() => {
                this._forceClearStatusTimer = null;
                if (!this.app.isGenerating) this.ui.updateStatus('');
            }, keepStatusMs);
        }
    }

    /**
     * If stream/reply never reaches the sandbox (parent postMessage drop,
     * SW death, network hang), isGenerating stays true and the send button
     * becomes a silent Stop/Cancel with no further progress. Auto-recover.
     * Budget is idle time since last activity (stream/tool), not wall clock
     * from send — re-armed by markGenerationActivity().
     */
    _armGenerationWatchdog(isGenerating) {
        if (this._generationWatchdogTimer) {
            clearTimeout(this._generationWatchdogTimer);
            this._generationWatchdogTimer = null;
        }
        if (!isGenerating) return;
        const startedFor = this.app.generatingSessionId;
        const timeoutMs = this.generatingWithBrowserControl
            ? WATCHDOG_BROWSER_CONTROL_MS
            : WATCHDOG_DEFAULT_MS;
        this._generationWatchdogTimer = setTimeout(() => {
            this._generationWatchdogTimer = null;
            if (!this.app.isGenerating) return;
            if (startedFor && this.app.generatingSessionId !== startedFor) return;

            const last = this.lastGenerationActivityAt || this.generationStartedAt || 0;
            const idleMs = last ? Date.now() - last : timeoutMs;
            // Activity arrived after we scheduled this timer (race); re-arm.
            if (idleMs < timeoutMs) {
                this._armGenerationWatchdog(true);
                return;
            }

            console.warn(
                `[Gemini Nexus] Generation watchdog: clearing stuck isGenerating after ${timeoutMs}ms idle`
            );
            // Cancel the SW run so late tool outputs / replies cannot race a
            // new send. forceClear alone only unlocks UI and drops messages.
            this.cancelBackgroundRequest();
            this.forceClearGenerating({ status: t('requestTimedOut'), keepStatusMs: 4000 });
        }, timeoutMs);
    }

    getMessageFiles(message) {
        const attachments = normalizeUserAttachments(message?.attachments);
        if (attachments.length > 0) return attachments;
        return this.buildFilesFromImages(normalizeMessageImages(message?.image));
    }

    buildFilesFromImages(images) {
        return images.map((base64, index) => {
            const mimeMatch = typeof base64 === 'string' ? base64.match(/^data:([^;]+);/) : null;
            const type = mimeMatch ? mimeMatch[1] : 'image/png';
            const ext = type.split('/')[1] || 'png';
            return {
                base64,
                type,
                name: `edited-message-${index + 1}.${ext}`,
            };
        });
    }

    showPromptNotice(message, durationMs) {
        this.ui.updateStatus(message);
        setTimeout(() => {
            if (!this.app.isGenerating) this.ui.updateStatus('');
        }, durationMs);
    }

    appendUserMessage(currentId, session, text, files) {
        if (session.messages.length === 0) {
            const titleUpdate = this.sessionManager.updateTitle(currentId, text || t('imageSent'));
            if (titleUpdate) this.app.sessionFlow.refreshHistoryUI();
        }

        const displayAttachments = files.length > 0 ? files : null;

        const messageIndex = session.messages.length;

        appendMessage(
            this.ui.historyDiv,
            text,
            'user',
            displayAttachments,
            null,
            null,
            this.getMessageEditOptions(messageIndex)
        );

        this.sessionManager.addMessage(currentId, 'user', text, displayAttachments);

        saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
            type: 'upsertSession',
            sessionId: currentId,
        });

        // Rebinding in place avoids resetting the background context on every send.
        this.app.boundSessionId = currentId;
        this.app.saveCurrentTabSessionBinding?.(currentId);
        this.app.sessionFlow.refreshHistoryUI();

        if (session.context) {
            sendToBackground({
                action: 'SET_CONTEXT',
                context: session.context,
                model: this.app.getSelectedModel(),
            });
        }
    }

    async sendPromptText(text, files = [], { consumeDraft = false } = {}) {
        if (this.app.isGenerating) {
            console.info('[Gemini Nexus] send ignored: already generating', {
                sessionId: this.app.generatingSessionId,
            });
            return;
        }

        if (!text && files.length === 0) {
            this.showPromptNotice(t('enterMessageToSend'), 2000);
            return;
        }

        if (!this.sessionManager.currentSessionId) {
            this.sessionManager.createSession();
        }

        const currentId = this.sessionManager.currentSessionId;
        const session = this.sessionManager.getCurrentSession();
        if (!session) {
            console.error('[Gemini Nexus] send aborted: no current session after create');
            this.ui.updateStatus(t('sessionCreateFailed'));
            return;
        }

        this.appendUserMessage(currentId, session, text, files);
        if (consumeDraft) {
            this.ui.resetInput();
            this.imageManager.clearFile();
        }

        this.setGeneratingState(true, currentId);

        const payload = this.buildRequestPayload(text, files, currentId);
        console.info('[Gemini Nexus] SEND_PROMPT → parent', {
            sessionId: currentId,
            model: payload.model,
            enableBrowserControl: payload.enableBrowserControl,
            textLen: (text || '').length,
            files: Array.isArray(files) ? files.length : 0,
        });
        sendToBackground(payload);
    }

    async send() {
        if (this.app.isGenerating) return;

        if (this.imageManager.hasPendingFiles?.()) {
            this.showPromptNotice(t('waitForAttachments'), 2500);
            return;
        }
        const text = this.ui.inputFn.value.trim();
        const files = this.imageManager.getFiles();

        await this.sendPromptText(text, files, { consumeDraft: true });
    }

    async sendText(text) {
        const nextText = String(text || '').trim();
        await this.sendPromptText(nextText, []);
    }

    async resendFromMessage(messageIndex, editedText) {
        if (this.app.isGenerating) return false;
        if (!this.canEditHistory()) {
            this.showPromptNotice(t('editNotSupportedForWeb'), 3000);
            return false;
        }

        const currentId = this.sessionManager.currentSessionId;
        const session = this.sessionManager.getCurrentSession();
        if (!session || !Array.isArray(session.messages)) return false;

        const target = session.messages[messageIndex];
        const files = this.getMessageFiles(target);
        const nextText = (editedText || '').trim();
        if (!target || target.role !== 'user' || (!nextText && files.length === 0)) {
            return false;
        }

        const editBase = {
            timestamp: session.timestamp,
            messageCount: session.messages.length,
            title: session.title,
        };
        const editResult = this.sessionManager.editUserMessageAndTruncate(
            currentId,
            messageIndex,
            nextText
        );
        if (!editResult) return false;

        saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
            type: 'replaceSession',
            sessionId: currentId,
            editBase,
        });
        this.app.sessionFlow.refreshHistoryUI();
        this.app.rerender();

        this.setGeneratingState(true, currentId);

        sendToBackground(
            this.buildRequestPayload(nextText, files, currentId, {
                historyOverride: editResult.previousMessages,
                sessionSnapshot: { ...editResult.session, editBase },
            })
        );

        return true;
    }

    cancel({ notifyBackground = true } = {}) {
        // Always clear local generating UI even if state was half-desynced
        // (isGenerating true without a live SW run). Previously we returned
        // early when !isGenerating, leaving a stuck Stop button with no way out.
        const wasGenerating = this.app.isGenerating === true;
        if (wasGenerating && notifyBackground) this.cancelBackgroundRequest();
        this.forceClearGenerating({
            status: wasGenerating ? t('cancelled') : '',
            keepStatusMs: 2500,
        });
    }
}
