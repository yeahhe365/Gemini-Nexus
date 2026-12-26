import { PromptHandler } from './prompt_handler.js';
import { QuickAskHandler } from './quick_ask_handler.js';
import { ContextHandler } from './context_handler.js';
import { TtsHandler } from './tts_handler.js';

export class SessionMessageHandler {
    constructor(sessionManager, imageHandler, controlManager, mcpManager) {
        this.sessionManager = sessionManager;
        this.promptHandler = new PromptHandler(sessionManager, controlManager, mcpManager);
        this.quickAskHandler = new QuickAskHandler(sessionManager, imageHandler);
        this.contextHandler = new ContextHandler(sessionManager);
        this.ttsHandler = new TtsHandler(sessionManager);
    }

    handle(request, sender, sendResponse) {
        if (request.action === 'SEND_PROMPT') {
            const ownerTabId = request.hostIsTab === true ? sender?.tab?.id : undefined;
            return this.promptHandler.handle(request, sendResponse, ownerTabId, sender?.documentId);
        }

        if (request.action === 'QUICK_ASK' || request.action === 'QUICK_ASK_IMAGE') {
            const run =
                request.action === 'QUICK_ASK_IMAGE'
                    ? this.quickAskHandler.handleQuickAskImage(request, sender)
                    : this.quickAskHandler.handleQuickAsk(request, sender);
            run.then(
                () => sendResponse({ status: 'completed' }),
                () => sendResponse({ status: 'completed' })
            );
            return true;
        }

        if (request.action === 'CANCEL_QUICK_ASK') {
            const cancelled = this.quickAskHandler.cancelToolbar(
                sender?.tab?.id,
                request.requestId
            );
            sendResponse({ status: cancelled ? 'cancelled' : 'no_active_request' });
            return false;
        }

        if (this.ttsHandler.handle(request, sendResponse)) {
            return true;
        }

        if (request.action === 'CANCEL_PROMPT') {
            const cancelled = this.cancelSidePanelRun(request.requestId, sender?.documentId);
            sendResponse({ status: cancelled ? 'cancelled' : 'no_active_request' });
            return false;
        }

        if (request.action === 'SET_CONTEXT') {
            return this.contextHandler.handleSetContext(request, sendResponse);
        }

        if (request.action === 'RESET_CONTEXT') {
            return this.contextHandler.handleResetContext(request, sendResponse);
        }

        return false;
    }

    // A global panel can switch webpage tabs without changing documents. A
    // delayed pagehide from a different window or a reload must not stop it.
    cancelSidePanelRun(requestId, panelDocumentId) {
        const run = this.promptHandler.activeRun;
        if (run?.panelDocumentId && run.panelDocumentId !== panelDocumentId) return false;
        if (requestId && requestId !== run?.id) return false;
        if (run) return this.promptHandler.cancel();
        return !requestId && !panelDocumentId && this.sessionManager.cancelCurrentRequest('prompt');
    }

    // Called when a content-script tab is closed mid-quick-ask. Aborts the
    // upstream fetch for that run so it does not stream into a dead tab.
    cancelQuickAskForTab(tabId) {
        this.quickAskHandler.cancelTab(tabId);
    }
}
