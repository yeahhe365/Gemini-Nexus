import {
    appendAiMessage,
    appendAiMessageIfDisplayable,
    invalidateSessionContextSummary,
    replaceSessionSnapshot,
} from '../../managers/history_manager.js';
import { PromptBuilder } from './prompt/builder.js';
import { ToolExecutor } from './prompt/tool_executor.js';
import {
    buildNarrationNudgePrompt,
    buildToolContinuationPrompt,
    createIntermediateAiResult,
    detectPromptLanguage,
    executePendingToolResult,
    getToolResultsFiles,
    hasOfficialResponses,
    injectBrowserControlSnapshot,
    looksLikeUnexecutedBrowserActionPlan,
    persistToolOutputMessages,
    updateBrowserControlFunctionResponses,
} from './prompt/tool_loop.js';
import { providerErrorDetails } from '../../managers/session/error_classifier.js';
import { getUiLanguage } from '../../../shared/i18n/ui_language.js';
import { formatErrorText } from '../../../shared/i18n/errors.js';

const MAX_PROMPT_STEPS = 30;
const OWNERSHIP_ERROR = 'Browser control is already active in another panel.';

function cancellableDelay(ms, isCancelled) {
    return new Promise((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            clearInterval(checkTimer);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        const checkTimer = setInterval(() => {
            if (isCancelled()) finish();
        }, 100);
    });
}

async function getStoredProvider() {
    try {
        const stored = await chrome.storage.local.get(['geminiProvider', 'geminiUseOfficialApi']);
        return stored.geminiProvider || (stored.geminiUseOfficialApi === true ? 'official' : 'web');
    } catch (error) {
        console.warn('Failed to read provider from chrome.storage:', error);
        return 'web';
    }
}

async function sendRuntimeMessage(message) {
    try {
        await chrome.runtime.sendMessage(message);
    } catch (error) {
        console.warn('[PromptHandler] sendRuntimeMessage failed:', error?.message || error);
    }
}

function getBrowserControlTaskTitle(text) {
    const normalized = String(text || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!normalized) return 'Browser control';
    return normalized.length > 28 ? `${normalized.slice(0, 27)}...` : normalized;
}

// A stream follows its conversation across tab switches. The source distinguishes
// side panel updates from toolbar broadcasts that share the runtime channel.
function createStreamCallbacks(request, isCancelled) {
    const source = {
        source: 'sidepanel',
        requestId: request.requestId,
        sessionId: request.sessionId || null,
    };
    return {
        onProgress(stage) {
            if (isCancelled()) return;
            void sendRuntimeMessage({ action: 'GEMINI_WEB_PROGRESS', ...source, stage });
        },
        onUpdate(text, thoughts) {
            if (isCancelled()) return;
            chrome.runtime
                .sendMessage({ action: 'GEMINI_STREAM_UPDATE', ...source, text, thoughts })
                .catch(() => {});
        },
    };
}

function createInitialTurn(request, initial) {
    return {
        text: initial.userPrompt,
        historyPromptText: request.text,
        systemInstruction: initial.systemInstruction,
        files: request.files,
        officialUserParts: request.officialUserParts || null,
        officialFunctionResponseBatchId: request.officialFunctionResponseBatchId || null,
    };
}

async function prepareNudgeTurn(continuation, previous, result) {
    const { request, language, options } = continuation;
    const intermediate = createIntermediateAiResult(result);
    if (request.sessionId) await appendAiMessageIfDisplayable(request.sessionId, intermediate);
    if (options.isCancelled()) return null;
    chrome.runtime
        .sendMessage({
            action: 'AGENT_INTERMEDIATE_MESSAGE',
            requestId: request.requestId,
            sessionId: request.sessionId || null,
            text: intermediate.text || '',
            thoughts: intermediate.thoughts || null,
            suppressCopy: true,
        })
        .catch(() => {});
    return {
        systemInstruction: previous.systemInstruction,
        text: buildNarrationNudgePrompt(language),
        historyPromptText: intermediate.text || result.text || '',
        files: [],
        officialUserParts: null,
        officialFunctionResponseBatchId: null,
    };
}

export class PromptHandler {
    constructor(sessionManager, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.controlManager = controlManager;
        this.builder = new PromptBuilder(controlManager, mcpManager);
        this.toolExecutor = new ToolExecutor(controlManager, mcpManager);
        this.activeRun = null;
    }

    cancel() {
        return this.cancelActiveRun();
    }

    async createCancellationReply(request) {
        const isZh = (await getUiLanguage()) === 'zh';
        return {
            action: 'GEMINI_REPLY',
            requestId: request.requestId,
            sessionId: request?.sessionId || null,
            text: isZh ? '已取消' : 'Request cancelled.',
            status: 'cancelled',
        };
    }

    cancelActiveRun({ notify = false } = {}) {
        const run = this.activeRun;
        if (!run || run.cancelled) return false;

        run.cancelled = true;
        // Only abort the prompt bucket, not quick-ask tabs
        if (this.sessionManager?.cancelCurrentRequest) {
            try {
                this.sessionManager.cancelCurrentRequest('prompt');
            } catch {}
        }
        if (notify) {
            void this.createCancellationReply(run.request).then((reply) =>
                sendRuntimeMessage(reply)
            );
        }
        return true;
    }

    isRunCancelled(run) {
        if (!run || run.cancelled || this.activeRun !== run) return true;
        if (run.controlEpoch === undefined) return false;
        // Before activation the manager may still be stopped from a prior run.
        // Only a change of epoch invalidates a prompt awaiting history writes.
        return run.controlReady
            ? !this.controlManager.isControlEpochCurrent(run.controlEpoch)
            : this.controlManager.getControlEpoch() !== run.controlEpoch;
    }

    handle(incoming, sendResponse, ownerTabId = incoming.sidePanelTabId, panelDocumentId) {
        const requestId =
            incoming.requestId ||
            `sidepanel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const request = { ...incoming, requestId };
        // Reject another panel before it can supersede the current task.
        if (
            request.enableBrowserControl &&
            this.controlManager?.isOwnedByAnotherPanel?.(ownerTabId) === true
        ) {
            void getUiLanguage().then((uiLanguage) =>
                sendRuntimeMessage({
                    action: 'GEMINI_REPLY',
                    requestId,
                    sessionId: request.sessionId || null,
                    status: 'error',
                    text: formatErrorText(OWNERSHIP_ERROR, uiLanguage),
                    retryable: false,
                })
            );
            sendResponse({ status: 'completed' });
            return false;
        }
        this.cancelActiveRun({ notify: true });

        const run = {
            request,
            panelDocumentId,
            cancelled: false,
            controlEpoch: request.enableBrowserControl
                ? this.controlManager?.getControlEpoch?.()
                : undefined,
            controlReady: false,
            id: requestId,
        };
        this.activeRun = run;
        console.info('[Gemini Nexus] SEND_PROMPT received', {
            runId: run.id,
            sessionId: request?.sessionId || null,
            model: request?.model || null,
            enableBrowserControl: request?.enableBrowserControl === true,
            textLen: typeof request?.text === 'string' ? request.text.length : 0,
        });

        // Chrome requires a synchronous return value to keep sendResponse open.
        void this.processRun(run, ownerTabId, sendResponse);
        return true;
    }

    async saveEditedHistory(request, isCancelled) {
        const provider = await getStoredProvider();
        if (isCancelled()) return false;
        if (provider === 'web') {
            throw new Error('History editing is not supported for Gemini Web Client.');
        }
        const snapshot = request.sessionSnapshot;
        const saved = await replaceSessionSnapshot(snapshot).catch((error) => {
            console.warn('[PromptHandler] Could not commit edited conversation:', error);
            return false;
        });
        if (isCancelled()) return false;
        if (!saved) {
            // A newer edit may own the stored history. Report this error to the UI only.
            const isZh = (await getUiLanguage()) === 'zh';
            void sendRuntimeMessage({
                action: 'GEMINI_REPLY',
                requestId: request.requestId,
                sessionId: request.sessionId || null,
                text: isZh
                    ? '编辑未保存，消息未发送。请重新打开对话，查看最新记录后再编辑。'
                    : 'Your edit could not be saved. No message was sent. Reopen the conversation to review the latest messages before editing again.',
                status: 'error',
                errorKind: 'unknown',
                retryable: false,
            });
            return false;
        }
        // The old summary refers to message positions before the edit.
        if (snapshot.id) await invalidateSessionContextSummary(snapshot.id);
        return true;
    }

    async activateControl(run, ownerTabId) {
        const { request } = run;
        const manager = this.controlManager;
        if (!manager) throw new Error('Browser control is unavailable.');
        // A second panel may have taken ownership while history was being saved.
        if (manager.isOwnedByAnotherPanel?.(ownerTabId) === true) {
            throw new Error(OWNERSHIP_ERROR);
        }
        if (ownerTabId) manager.setOwnerSidePanelTabId(ownerTabId);
        manager.setControlTaskTitle(getBrowserControlTaskTitle(request.text));
        if (!manager.getTargetTabId()) {
            const hostIsTab = request.hostIsTab === true;
            const enabling = manager.enableControl({
                createDefaultTab: hostIsTab && !request.sidePanelTabId,
                ...(hostIsTab && request.sidePanelTabId && { targetTabId: request.sidePanelTabId }),
                isCancelled: () => run.cancelled || this.activeRun !== run,
            });
            // enableControl starts a fresh epoch synchronously. Capture it before
            // yielding so a stop followed by a restart cannot revive this request.
            run.controlEpoch = manager.getControlEpoch?.();
            if ((await enabling) === false) {
                if (this.isRunCancelled(run)) return;
                throw new Error(
                    manager.lastControlError || 'Browser control could not be enabled.'
                );
            }
        }
        run.controlReady = true;
    }

    async processRun(run, ownerTabId, sendResponse) {
        const { request, id: requestId } = run;
        const isCancelled = () => this.isRunCancelled(run);
        try {
            if (request.sessionSnapshot) {
                const saved = await this.saveEditedHistory(request, isCancelled);
                if (!saved) return;
            }
            if (isCancelled()) return;
            if (request.enableBrowserControl) {
                await this.activateControl(run, ownerTabId);
                if (isCancelled()) return;
            }

            // Keep cancellation checks and callbacks out of the serialized turn.
            const options = { controlEpoch: run.controlEpoch, isCancelled };
            const initial = await this.builder.build(request, options);
            if (isCancelled()) return;
            const { onUpdate, onProgress } = createStreamCallbacks(request, isCancelled);
            const continuation = {
                request,
                language: detectPromptLanguage(request.text),
                options,
                systemInstruction: initial.continuationSystemInstruction,
            };
            let turn = createInitialTurn(request, initial);
            let nudged = false;

            for (let step = 1; step <= MAX_PROMPT_STEPS; step++) {
                const result = await this.sessionManager.handleSendPrompt(
                    { ...request, ...turn },
                    onUpdate,
                    'prompt',
                    onProgress
                );
                if (isCancelled() || !result) return;
                if (result.status !== 'success') {
                    void sendRuntimeMessage({ ...result, requestId });
                    await this.persistTerminalError(request, result);
                    return;
                }

                const pending = await executePendingToolResult({
                    result,
                    request,
                    loopCount: step - 1,
                    toolExecutor: this.toolExecutor,
                    options,
                });
                if (isCancelled()) return;
                if (pending.toolResult) {
                    turn = await this.prepareToolTurn(continuation, turn, result, pending, step);
                    if (!turn || isCancelled()) return;
                    await cancellableDelay(2000 + Math.random() * 2000, isCancelled);
                } else if (
                    !nudged &&
                    request.enableBrowserControl === true &&
                    looksLikeUnexecutedBrowserActionPlan(result.text)
                ) {
                    nudged = true;
                    turn = await prepareNudgeTurn(continuation, turn, result);
                    if (!turn || isCancelled()) return;
                    await cancellableDelay(1500 + Math.random() * 1500, isCancelled);
                } else {
                    if (request.sessionId) await appendAiMessage(request.sessionId, result);
                    if (!isCancelled()) void sendRuntimeMessage({ ...result, requestId });
                    return;
                }
                if (isCancelled()) return;
            }
            throw new Error(
                'Browser-control tool loop reached the maximum number of steps (' +
                    MAX_PROMPT_STEPS +
                    ') without a final answer.'
            );
        } catch (error) {
            console.error('Prompt loop error:', error);
            if (isCancelled()) return;
            const uiLanguage = await getUiLanguage();
            const errorResult = {
                action: 'GEMINI_REPLY',
                requestId,
                sessionId: request.sessionId || null,
                text: formatErrorText(error.message, uiLanguage),
                status: 'error',
                ...providerErrorDetails(error),
            };
            chrome.runtime.sendMessage(errorResult).catch(() => {});
            await this.persistTerminalError(request, errorResult);
        } finally {
            // Finish in the same turn as the final reply so a new prompt cannot
            // supersede a run which has already sent its answer.
            this.finishRun(run, sendResponse);
        }
    }

    finishRun(run, sendResponse) {
        if (this.activeRun === run) {
            // Explicit cancellation and supersession already notify the UI.
            if (!run.cancelled && this.isRunCancelled(run)) {
                void this.createCancellationReply(run.request).then((reply) =>
                    sendRuntimeMessage(reply)
                );
            }
            this.activeRun = null;
        }
        sendResponse({ status: 'completed' });
    }

    async prepareToolTurn(continuation, previous, result, pending, step) {
        const { request, options, language } = continuation;
        const { toolResult, pendingNativeCalls } = pending;
        const { isCancelled } = options;
        const files = getToolResultsFiles(toolResult.results || [toolResult]);
        const outputForModel = await injectBrowserControlSnapshot({
            toolResult,
            outputForModel: toolResult.outputForModel,
            request,
            controlManager: this.controlManager,
            options,
        });
        if (isCancelled()) return null;
        // The provider sees the latest snapshot. The visible history keeps the original output.
        const native = hasOfficialResponses(toolResult);
        const nextResult = native
            ? updateBrowserControlFunctionResponses(toolResult, outputForModel)
            : toolResult;
        const savedText = await persistToolOutputMessages({
            request,
            result,
            toolResult: nextResult,
            loopCount: step,
            pendingNativeCalls,
            sendRuntimeMessage,
            isCancelled,
        });
        if (isCancelled()) return null;
        return {
            systemInstruction: continuation.systemInstruction ?? previous.systemInstruction,
            files,
            text: native
                ? ''
                : buildToolContinuationPrompt(toolResult.toolName, outputForModel, language),
            historyPromptText: savedText ?? previous.historyPromptText,
            officialUserParts: native ? nextResult.officialResponseParts : null,
            officialFunctionResponseBatchId: native ? nextResult.officialResponseBatchId : null,
        };
    }

    // Persist terminal errors so reloading the chat restores the same bubble.
    async persistTerminalError(request, result) {
        if (!request?.sessionId || !result || result.status !== 'error') return;
        const text = typeof result.text === 'string' ? result.text.trim() : '';
        if (!text) return;
        try {
            await appendAiMessage(request.sessionId, {
                text,
                thoughts: null,
                sources: null,
                images: null,
                suppressCopy: true,
                ...(result.webSent === true && { webSent: true, retryable: false }),
                context: result.context || null,
            });
        } catch (error) {
            console.warn('[PromptHandler] Failed to persist error history:', error);
        }
    }
}
