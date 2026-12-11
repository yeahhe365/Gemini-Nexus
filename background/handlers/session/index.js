import { PromptHandler } from './prompt_handler.js';
import { PromptPreviewHandler } from './prompt_preview_handler.js';
import { QuickAskHandler } from './quick_ask_handler.js';
import { ContextHandler } from './context_handler.js';
import { TtsHandler } from './tts_handler.js';
import { WebCapabilitiesHandler } from './web_capabilities_handler.js';
import { isDesktopAskLocation } from '../../../shared/config/desktop_ask.js';

function getDesktopAskTabId(sender) {
    if (
        sender?.id !== chrome.runtime.id ||
        !sender?.url ||
        !isDesktopAskLocation(sender.url) ||
        !Number.isInteger(sender.tab?.id) ||
        sender.tab.id <= 0
    ) {
        return null;
    }
    const url = new URL(sender.url);
    return url.protocol === 'chrome-extension:' && url.hostname === chrome.runtime.id
        ? sender.tab.id
        : null;
}

export class SessionMessageHandler {
    constructor(sessionManager, imageHandler, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.mcpManager = mcpManager;
        this.promptHandler = new PromptHandler(sessionManager, controlManager, mcpManager);
        this.desktopPromptHandlers = new Map();
        this.promptPreviewHandler = new PromptPreviewHandler(controlManager, mcpManager);
        this.quickAskHandler = new QuickAskHandler(sessionManager, imageHandler);
        this.contextHandler = new ContextHandler(sessionManager);
        this.ttsHandler = new TtsHandler(sessionManager);
        this.webCapabilitiesHandler = new WebCapabilitiesHandler(sessionManager.auth);
    }

    handle(request, sender, sendResponse) {
        const desktopTabId = getDesktopAskTabId(sender);
        if (request.action === 'REFRESH_WEB_CAPABILITIES') {
            return this.webCapabilitiesHandler.handle(request, sender, sendResponse);
        }

        if (request.action === 'SEND_PROMPT') {
            const promptRequest = { ...request };
            delete promptRequest.desktopTabId;
            if (desktopTabId !== null) {
                let handler = this.desktopPromptHandlers.get(desktopTabId);
                if (!handler) {
                    handler = new PromptHandler(this.sessionManager, null, this.mcpManager, {
                        abortKey: `desktopAsk:${desktopTabId}`,
                        desktopTabId,
                    });
                    this.desktopPromptHandlers.set(desktopTabId, handler);
                }
                return handler.handle(
                    { ...promptRequest, includePageContext: false, enableBrowserControl: false },
                    sendResponse
                );
            }
            return this.promptHandler.handle(promptRequest, sendResponse);
        }

        if (request.action === 'PREVIEW_PROMPT') {
            return this.promptPreviewHandler.handle(request, sender, sendResponse);
        }

        if (request.action === 'QUICK_ASK') {
            return this.runQuickAsk(
                () => this.quickAskHandler.handleQuickAsk(request, sender),
                sender,
                sendResponse
            );
        }

        if (request.action === 'QUICK_ASK_IMAGE') {
            return this.runQuickAsk(
                () => this.quickAskHandler.handleQuickAskImage(request, sender),
                sender,
                sendResponse
            );
        }

        if (this.ttsHandler.handle(request, sendResponse)) {
            return true;
        }

        if (request.action === 'CANCEL_PROMPT') {
            const cancelled =
                desktopTabId === null
                    ? this.cancelSidePanelRun()
                    : this.cancelDesktopAskForTab(desktopTabId);
            sendResponse({ status: cancelled ? 'cancelled' : 'no_active_request' });
            return false;
        }

        if (request.action === 'SET_CONTEXT') {
            if (desktopTabId !== null) {
                sendResponse({ status: 'context_updated' });
                return true;
            }
            return this.contextHandler.handleSetContext(request, sendResponse);
        }

        if (request.action === 'RESET_CONTEXT') {
            if (desktopTabId !== null) {
                sendResponse({ status: 'reset' });
                return true;
            }
            return this.contextHandler.handleResetContext(request, sendResponse);
        }

        return false;
    }

    // Called when the side panel is closed mid-stream. Aborts the upstream
    // provider fetch so tokens/quota are not wasted streaming into a closed
    // panel, and stops the prompt loop. (Side-panel SEND_PROMPT runs are not
    // tied to a content-script tab, so tab-close does not cover them.)
    // Returns whether an in-flight run was actually aborted.
    cancelSidePanelRun() {
        const cancelled = this.sessionManager.cancelCurrentRequest('prompt');
        this.promptHandler.cancel();
        return cancelled;
    }

    cancelDesktopAskForTab(tabId, { dispose = false } = {}) {
        const handler = this.desktopPromptHandlers.get(tabId);
        if (!handler) return false;
        const cancelled = handler.cancelActiveRun();
        if (dispose) this.desktopPromptHandlers.delete(tabId);
        return cancelled;
    }

    // Both quick-ask entry points need the same bracketing: claim the requesting
    // content-script tab as the active run before starting, then release it and
    // reply exactly once when the run settles.
    runQuickAsk(startRun, sender, sendResponse) {
        this.quickAskHandler.trackActiveTab(sender);
        startRun().finally(() => {
            this.quickAskHandler.clearActiveTab(sender);
            sendResponse({ status: 'completed' });
        });
        return true;
    }

    // Called when a content-script tab is closed mid-quick-ask. Aborts the
    // upstream fetch for that run so it does not stream into a dead tab.
    cancelQuickAskForTab(tabId) {
        if (this.quickAskHandler.isActiveTab(tabId)) {
            this.sessionManager.cancelCurrentRequest(`quickAsk:${tabId}`);
        }
    }
}
