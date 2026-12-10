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
        // --- PROMPT EXECUTION ---
        if (request.action === 'SEND_PROMPT') {
            return this.promptHandler.handle(request, sendResponse);
        }

        // --- QUICK ASK (CONTENT SCRIPT) ---
        if (request.action === 'QUICK_ASK') {
            this.quickAskHandler.handleQuickAsk(request, sender).finally(() => {
                sendResponse({ status: 'completed' });
            });
            return true;
        }

        // --- QUICK ASK IMAGE ---
        if (request.action === 'QUICK_ASK_IMAGE') {
            this.quickAskHandler.handleQuickAskImage(request, sender).finally(() => {
                sendResponse({ status: 'completed' });
            });
            return true;
        }

        if (this.ttsHandler.handle(request, sendResponse)) {
            return true;
        }

        // --- CONTROL ---
        if (request.action === 'CANCEL_PROMPT') {
            const sessionId = request.sessionId || null;
            const cancelled = this.sessionManager.cancelCurrentRequest(sessionId);
            // Ensure the prompt loop logic also stops
            this.promptHandler.cancel(sessionId);
            sendResponse({ status: cancelled ? 'cancelled' : 'no_active_request' });
            return false;
        }

        // --- CONTEXT ---
        if (request.action === 'SET_CONTEXT') {
            return this.contextHandler.handleSetContext(request, sendResponse);
        }

        if (request.action === 'RESET_CONTEXT') {
            return this.contextHandler.handleResetContext(request, sendResponse);
        }

        if (request.action === 'LIST_GEMINI_WEB_ACCOUNTS') {
            this.sessionManager
                .listWebAccounts()
                .then((accounts) => {
                    sendResponse({ action: 'GEMINI_WEB_ACCOUNTS_RESULT', ok: true, accounts });
                })
                .catch((error) => {
                    sendResponse({
                        action: 'GEMINI_WEB_ACCOUNTS_RESULT',
                        ok: false,
                        accounts: [],
                        error: error.message || String(error),
                    });
                });
            return true;
        }

        if (request.action === 'SELECT_GEMINI_WEB_ACCOUNT') {
            this.sessionManager
                .selectWebAccount(request.accountIndex, request.accountIndices)
                .then((selection) => {
                    sendResponse({ action: 'GEMINI_WEB_ACCOUNT_SELECTED', ...selection });
                })
                .catch((error) => {
                    sendResponse({ status: 'error', error: error.message || String(error) });
                });
            return true;
        }

        return false;
    }
}
