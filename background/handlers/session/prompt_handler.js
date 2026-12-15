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
    injectBrowserControlSnapshot,
    looksLikeUnexecutedBrowserActionPlan,
    persistToolOutputMessages,
    updateBrowserControlFunctionResponses,
} from './prompt/tool_loop.js';
import { providerErrorDetails } from '../../managers/session/error_classifier.js';

// One free retry when the model narrates a browser step without tool JSON.
const MAX_NARRATION_NUDGES = 1;

function cancellableDelay(ms, run, handler) {
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            clearInterval(checkTimer);
            resolve();
        }, ms);
        const checkTimer = setInterval(() => {
            if (handler.isRunCancelled(run)) {
                clearTimeout(timer);
                clearInterval(checkTimer);
                resolve();
            }
        }, 100);
    });
}
const REQUEST_CANCELLED_TEXT = 'Request cancelled.';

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

    createCancellationReply(request) {
        return {
            action: 'GEMINI_REPLY',
            requestId: request.requestId,
            sessionId: request?.sessionId || null,
            text: REQUEST_CANCELLED_TEXT,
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
            sendRuntimeMessage(this.createCancellationReply(run.request));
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
        const ownedByAnotherPanel = () =>
            request.enableBrowserControl &&
            this.controlManager?.isOwnedByAnotherPanel?.(ownerTabId) === true;
        const ownershipError = 'Browser control is already active in another panel.';
        // Reject another panel before it can supersede the current task.
        if (ownedByAnotherPanel()) {
            void sendRuntimeMessage({
                action: 'GEMINI_REPLY',
                requestId,
                sessionId: request.sessionId || null,
                status: 'error',
                text: 'Error: ' + ownershipError,
                retryable: false,
            });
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

        (async () => {
            const isCancelled = () => this.isRunCancelled(run);
            const onProgress = (stage) => {
                if (isCancelled()) return;
                // Like stream updates, follow the generating session across tab switches.
                // Filtering by the original tab would drop watchdog heartbeats.
                void sendRuntimeMessage({
                    action: 'GEMINI_WEB_PROGRESS',
                    source: 'sidepanel',
                    requestId: run.id,
                    sessionId: request.sessionId || null,
                    stage,
                });
            };
            const onUpdate = (partialText, partialThoughts) => {
                if (isCancelled()) return;
                // Catch errors if receiver (UI) is closed/unavailable.
                // Tag with source='sidepanel' + a per-run requestId so the
                // broadcast cannot be mistaken for a toolbar quick-ask stream
                // by content/toolbar/stream.js (whose guard
                // `if (request.source && request.source !== 'toolbar') return false`
                // only rejects messages whose source is explicitly non-toolbar;
                // an undefined source previously fell through and leaked
                // sidepanel tokens into every open toolbar ask window).
                chrome.runtime
                    .sendMessage({
                        action: 'GEMINI_STREAM_UPDATE',
                        source: 'sidepanel',
                        requestId: run.id,
                        sessionId: request.sessionId || null,
                        text: partialText,
                        thoughts: partialThoughts,
                    })
                    .catch(() => {});
            };

            try {
                if (request.sessionSnapshot) {
                    const provider = await getStoredProvider();
                    if (isCancelled()) return;
                    if (provider === 'web') {
                        throw new Error('History editing is not supported for Gemini Web Client.');
                    }
                    const snapshotSaved = await replaceSessionSnapshot(
                        request.sessionSnapshot
                    ).catch((error) => {
                        console.warn(
                            '[PromptHandler] Could not commit edited conversation:',
                            error
                        );
                        return false;
                    });
                    if (isCancelled()) return;
                    if (!snapshotSaved) {
                        // The stored conversation may belong to a newer edit. Never
                        // append this unsent turn's error to that conversation.
                        void sendRuntimeMessage({
                            action: 'GEMINI_REPLY',
                            requestId,
                            sessionId: request.sessionId || null,
                            text: chrome.i18n?.getUILanguage?.()?.startsWith('zh')
                                ? '编辑未保存，消息未发送。请重新打开对话，查看最新记录后再编辑。'
                                : 'Your edit could not be saved. No message was sent. Reopen the conversation to review the latest messages before editing again.',
                            status: 'error',
                            errorKind: 'unknown',
                            retryable: false,
                        });
                        return;
                    }
                    // A history edit invalidates any previously-compressed
                    // summary (it referenced message text/indices that were
                    // just truncated). The snapshot already nulls the
                    // in-memory field, but invalidate explicitly too so a
                    // snapshot-write race cannot leave a stale persisted
                    // summary that prepareManagedContext would later load.
                    if (request.sessionSnapshot?.id) {
                        await invalidateSessionContextSummary(request.sessionSnapshot.id);
                    }
                }

                if (isCancelled()) return;
                if (request.enableBrowserControl) {
                    const manager = this.controlManager;
                    if (!manager) throw new Error('Browser control is unavailable.');
                    if (ownedByAnotherPanel()) throw new Error(ownershipError);
                    if (ownerTabId) manager.setOwnerSidePanelTabId(ownerTabId);
                    manager.setControlTaskTitle(getBrowserControlTaskTitle(request.text));
                    if (!manager.getTargetTabId()) {
                        // enableControl starts a fresh epoch synchronously. Capture it
                        // before yielding so stop/re-enable cannot revive this request.
                        const enabling = manager.enableControl({
                            createDefaultTab: request.hostIsTab === true && !request.sidePanelTabId,
                            ...(request.hostIsTab === true &&
                                request.sidePanelTabId && {
                                    targetTabId: request.sidePanelTabId,
                                }),
                            isCancelled: () => run.cancelled || this.activeRun !== run,
                        });
                        run.controlEpoch = manager.getControlEpoch?.();
                        if ((await enabling) === false) {
                            if (isCancelled()) return;
                            throw new Error(
                                manager.lastControlError || 'Browser control could not be enabled.'
                            );
                        }
                    }
                    run.controlReady = true;
                    if (isCancelled()) return;
                }

                // Keep callbacks out of serialized provider requests and history.
                const options = { controlEpoch: run.controlEpoch, isCancelled };
                const buildResult = await this.builder.build(request, options);
                if (isCancelled()) return;
                let systemInstruction = buildResult.systemInstruction;
                let currentPromptText = buildResult.userPrompt;
                let currentHistoryText = request.text;
                const continuationLanguage = detectPromptLanguage(request.text);

                let currentFiles = request.files;
                // Avoid mutating the original request object across loop iterations
                let mutableOfficialParts = request.officialUserParts || null;
                let mutableBatchId = request.officialFunctionResponseBatchId || null;

                let loopCount = 0;
                let narrationNudges = 0;
                // A model stuck in a tool-calling loop (repeatedly retrying a failing
                // action, or oscillating between take_snapshot and click) would run
                // forever, consuming API quota and holding the debugger attached.
                // maxLoops == 0 historically meant "unlimited"; 30 is generous enough for
                // well-behaved agentic tasks while still stopping runaways.
                const MAX_LOOPS = 30;

                let keepLooping = true;

                while (keepLooping && loopCount < MAX_LOOPS) {
                    if (this.isRunCancelled(run)) break;

                    const result = await this.sessionManager.handleSendPrompt(
                        {
                            ...request,
                            officialUserParts: mutableOfficialParts,
                            officialFunctionResponseBatchId: mutableBatchId,
                            text: currentPromptText,
                            historyPromptText: currentHistoryText,
                            systemInstruction,
                            files: currentFiles,
                        },
                        onUpdate,
                        'prompt',
                        onProgress
                    );

                    if (this.isRunCancelled(run)) break;

                    if (!result || result.status !== 'success') {
                        // If error, notify UI and break loop
                        if (result) {
                            void sendRuntimeMessage({ ...result, requestId });
                            // Persist error rows so reload/history export matches what
                            // the user saw (UI already saved the optimistic user message).
                            await this.persistTerminalError(request, result);
                        }
                        break;
                    }

                    const { toolResult, pendingNativeCalls } = await executePendingToolResult({
                        result,
                        request,
                        loopCount,
                        toolExecutor: this.toolExecutor,
                        options,
                    });

                    if (this.isRunCancelled(run)) break;

                    if (toolResult) {
                        systemInstruction =
                            buildResult.continuationSystemInstruction ?? systemInstruction;
                        // Feed tool output back to the model and continue the loop.
                        loopCount++;
                        const allToolFiles = getToolResultsFiles(
                            toolResult.results || [toolResult]
                        );
                        currentFiles = allToolFiles; // Send new files if any, or clear previous files

                        const outputForModel = await injectBrowserControlSnapshot({
                            toolResult,
                            outputForModel: toolResult.outputForModel,
                            request: {
                                ...request,
                                officialUserParts: mutableOfficialParts,
                                officialFunctionResponseBatchId: mutableBatchId,
                            },
                            controlManager: this.controlManager,
                            options,
                        });
                        if (isCancelled()) break;

                        const isOfficialFunctionResponse =
                            Array.isArray(toolResult.officialResponseParts) &&
                            toolResult.officialResponseParts.length > 0;

                        const nextToolResult = isOfficialFunctionResponse
                            ? updateBrowserControlFunctionResponses(toolResult, outputForModel)
                            : toolResult;

                        // Format observation for the model. Official native function
                        // calls use functionResponse parts instead of synthetic text.
                        currentPromptText = isOfficialFunctionResponse
                            ? ''
                            : buildToolContinuationPrompt(
                                  toolResult.toolName,
                                  outputForModel,
                                  continuationLanguage
                              );

                        // Save "User" message (Tool Output) to history to keep context in sync
                        // NOTE: We do NOT save the massive auto-snapshot text to the user history to keep the UI clean.
                        if (this.isRunCancelled(run)) break;
                        const persistedHistoryText = await persistToolOutputMessages({
                            request,
                            result,
                            toolResult: nextToolResult,
                            loopCount,
                            pendingNativeCalls,
                            sendRuntimeMessage,
                            isCancelled,
                        });
                        if (isCancelled()) break;
                        if (persistedHistoryText !== null) {
                            currentHistoryText = persistedHistoryText;
                        }

                        if (isOfficialFunctionResponse) {
                            mutableOfficialParts = nextToolResult.officialResponseParts;
                            mutableBatchId = nextToolResult.officialResponseBatchId;
                        } else {
                            mutableOfficialParts = null;
                            mutableBatchId = null;
                        }

                        // Wait 2-4 seconds before sending the next request.
                        // This prevents "No valid response" errors caused by rapid-fire requests.
                        await cancellableDelay(2000 + Math.random() * 2000, run, this);

                        if (this.isRunCancelled(run)) break;
                    } else if (
                        request.enableBrowserControl === true &&
                        narrationNudges < MAX_NARRATION_NUDGES &&
                        looksLikeUnexecutedBrowserActionPlan(result?.text)
                    ) {
                        // Model described the next browser action but emitted no
                        // tool-call JSON. Nudge once instead of ending the loop.
                        narrationNudges++;
                        loopCount++;

                        const intermediate = createIntermediateAiResult(result);
                        if (request.sessionId) {
                            await appendAiMessageIfDisplayable(request.sessionId, intermediate);
                        }
                        if (isCancelled()) break;
                        chrome.runtime
                            .sendMessage({
                                action: 'AGENT_INTERMEDIATE_MESSAGE',
                                requestId,
                                sessionId: request.sessionId || null,
                                text: intermediate.text || '',
                                thoughts: intermediate.thoughts || null,
                                suppressCopy: true,
                            })
                            .catch(() => {});

                        currentPromptText = buildNarrationNudgePrompt(continuationLanguage);
                        currentHistoryText = intermediate.text || result?.text || '';
                        currentFiles = [];
                        mutableOfficialParts = null;
                        mutableBatchId = null;

                        await cancellableDelay(1500 + Math.random() * 1500, run, this);
                        if (this.isRunCancelled(run)) break;
                    } else {
                        // No tool execution, final answer reached.
                        // Only final replies are persisted and sent as GEMINI_REPLY.
                        // Intermediate tool-call JSON is consumed by the loop and should not
                        // terminate the UI streaming state.
                        if (request.sessionId) {
                            await appendAiMessage(request.sessionId, result);
                        }

                        if (isCancelled()) break;
                        void sendRuntimeMessage({ ...result, requestId });
                        keepLooping = false;
                    }
                }

                // If the loop exhausted the step cap without the model emitting a
                // final (tool-free) answer, surface a clear error instead of
                // silently finalizing with whatever the last intermediate state was.
                if (!isCancelled() && keepLooping && loopCount >= MAX_LOOPS) {
                    throw new Error(
                        'Browser-control tool loop reached the maximum number of steps (' +
                            MAX_LOOPS +
                            ') without a final answer.'
                    );
                }
            } catch (error) {
                console.error('Prompt loop error:', error);
                if (!this.isRunCancelled(run)) {
                    const errorResult = {
                        action: 'GEMINI_REPLY',
                        requestId,
                        sessionId: request.sessionId || null,
                        text: 'Error: ' + error.message,
                        status: 'error',
                        ...providerErrorDetails(error),
                    };
                    chrome.runtime.sendMessage(errorResult).catch(() => {});
                    await this.persistTerminalError(request, errorResult);
                }
            } finally {
                if (this.activeRun === run) {
                    // Explicit cancellation and supersession already notify the UI.
                    if (!run.cancelled && isCancelled()) {
                        void sendRuntimeMessage(this.createCancellationReply(request));
                    }
                    this.activeRun = null;
                }
                sendResponse({ status: 'completed' });
            }
        })();
        return true;
    }

    /**
     * Persist a terminal error as an AI history row so reloads / bridge
     * /records match the bubble the user saw (user row is optimistic-saved
     * before SEND_PROMPT).
     */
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
