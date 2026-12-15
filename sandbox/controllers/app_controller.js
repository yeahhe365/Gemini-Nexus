import { MessageHandler } from './message_handler.js';
import { SessionFlowController } from './session_flow.js';
import { PromptController } from './prompt.js';
import { t, formatT } from '../core/i18n.js';
import { createPrefixedId } from '../../shared/utils/index.js';
import { saveSessionsToStorage, sendToBackground } from '../../shared/messaging/index.js';
import {
    DEFAULT_PROVIDER,
    DEFAULT_SIDE_PANEL_SCOPE,
    DEFAULT_STORED_GEMINI_MODEL,
} from '../../shared/config/constants.js';
import {
    getNextWebThinkingLevel,
    normalizeWebThinkingLevelForModel,
    supportsWebThinking,
} from '../../shared/models/web_thinking.js';
import { isDedicatedApiProvider } from '../../shared/settings/dedicated_providers.js';
import {
    formatLiveArtifactFollowupPrompt,
    getLiveArtifactLanguage,
} from '../core/live_artifacts.js';

const AUTO_RESTORE_WINDOW_MS = 10 * 60 * 1000;

function shouldRestoreSession(session, behavior) {
    if (!session || behavior === 'new') return false;
    return behavior === 'restore' || Date.now() - session.timestamp < AUTO_RESTORE_WINDOW_MS;
}

export class AppController {
    constructor(sessionManager, uiController, imageManager) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.imageManager = imageManager;

        this.isGenerating = false;
        this.generatingSessionId = null;
        this.pageContextActive = false;
        this.browserControlActive = false;
        this.browserControlEnablePending = false;
        this.browserControlHasTarget = false;
        this.liveArtifactsEnabled = false;
        this.sidePanelScope = DEFAULT_SIDE_PANEL_SCOPE;
        this.currentTabId = null;
        this.boundSessionId = null;
        this.hostIsTab = false;
        this.sessionsRestored = false;

        // Sidebar Restore Behavior: 'auto', 'restore', 'new'
        this.sidebarRestoreBehavior = 'auto';

        this.messageHandler = new MessageHandler(sessionManager, uiController, imageManager, this);

        this.sessionFlow = new SessionFlowController(sessionManager, uiController, this);
        this.prompt = new PromptController(sessionManager, uiController, imageManager, this);

        document.addEventListener('gemini-provider-changed', () => {
            if (!this.isGenerating) this.rerender();
        });

        if (this.ui.setBrowserControlCallbacks) {
            this.ui.setBrowserControlCallbacks({
                onChoose: () => this.handleTabSwitcher(),
                onStop: () => this.toggleBrowserControl(false),
            });
        }
    }

    setCaptureMode(mode) {
        const requestId = createPrefixedId('capture');
        this.imageManager.draft.capture = { requestId, mode };
        return requestId;
    }

    requestSelection() {
        const requestId = createPrefixedId('selection');
        this.imageManager.draft.selectionId = requestId;
        sendToBackground({ action: 'GET_ACTIVE_SELECTION', requestId });
    }

    togglePageContext() {
        this.pageContextActive = !this.pageContextActive;
        this.ui.chat.togglePageContext(this.pageContextActive);

        if (this.pageContextActive) {
            this._checkPageContent();
        }
    }

    _checkPageContent() {
        this.ui.updateStatus(t('readingPage'));
        sendToBackground({ action: 'CHECK_PAGE_CONTEXT' });
    }

    toggleLiveArtifacts(forceState = null) {
        const nextState = forceState === null ? !this.liveArtifactsEnabled : forceState === true;
        this.liveArtifactsEnabled = nextState;
        this.ui.chat.toggleLiveArtifacts?.(this.liveArtifactsEnabled);
    }

    async handleLiveArtifactFollowUp(payload) {
        const prompt = formatLiveArtifactFollowupPrompt(payload, getLiveArtifactLanguage());
        if (!prompt) return false;

        await this.prompt.sendText(prompt);
        return true;
    }

    setBrowserControlActiveState(active) {
        this.browserControlActive = active === true;
        if (!this.browserControlActive) {
            this.browserControlEnablePending = false;
            this.browserControlHasTarget = false;
        }

        const browserControlButton = document.getElementById('browser-control-btn');
        if (browserControlButton) {
            browserControlButton.classList.toggle('active', this.browserControlActive);
            browserControlButton.setAttribute(
                'aria-pressed',
                this.browserControlActive ? 'true' : 'false'
            );
        }

        this.ui.setBrowserControlVisible(this.browserControlActive);
        if (!this.browserControlActive) {
            this.ui.updateBrowserControlState?.({ tab: null, attached: false });
        }
    }

    toggleBrowserControl(forceState = null) {
        const nextState = forceState === null ? !this.browserControlActive : forceState === true;
        if (nextState === this.browserControlActive) return;

        // A control task is a single run. Stop it when the user disables
        // browser control, while leaving ordinary chat generations untouched.
        if (!nextState && this.prompt.generatingWithBrowserControl === true) {
            this.prompt.cancel();
        }

        this.browserControlEnablePending = nextState;
        this.setBrowserControlActiveState(nextState);

        // Signal background to start/stop debugger session immediately
        sendToBackground({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: this.browserControlActive,
            hostIsTab: this.hostIsTab,
        });
    }

    handleTabSwitcher() {
        sendToBackground({ action: 'GET_OPEN_TABS' });
    }

    handleTabSelected(tabId, shouldSwitch = true) {
        if (!this.browserControlActive) return;
        sendToBackground({ action: 'SWITCH_TAB', tabId: tabId, switchVisual: shouldSwitch });
    }

    showStorageWarning(message) {
        this.ui.updateStatus(message);
        clearTimeout(this.storageWarningTimer);
        this.storageWarningTimer = setTimeout(() => {
            if (this.ui.chat.statusDiv?.innerText === message) this.ui.updateStatus('');
        }, 12000);
    }

    handleNewChat() {
        this.sessionFlow.handleNewChat();
    }

    switchToSession(sessionId) {
        this.sessionFlow.switchToSession(sessionId);
    }

    rerender() {
        const currentId = this.sessionManager.currentSessionId;
        if (currentId) {
            this.switchToSession(currentId);
        }
    }

    getSelectedModel() {
        return this.ui.modelSelect ? this.ui.modelSelect.value : DEFAULT_STORED_GEMINI_MODEL;
    }

    getConnectionProvider() {
        const connectionData = this.ui.settings?.connectionData;
        if (connectionData?.provider) return connectionData.provider;
        return connectionData?.useOfficialApi === true ? 'official' : DEFAULT_PROVIDER;
    }

    setHostContext(context = {}) {
        this.hostIsTab = context.isTab === true;
    }

    handleModelChange(model) {
        const connectionData = this.ui.settings?.connectionData;
        const provider = this.getConnectionProvider();
        if (connectionData) {
            connectionData.selectedModel = model;
            if (provider === 'openai') connectionData.openaiSelectedModel = model;
            if (provider === 'web') connectionData.webSelectedModel = model;
            if (provider === 'official') connectionData.officialSelectedModel = model;
        }
        if (isDedicatedApiProvider(provider) && connectionData) {
            const providers = connectionData.dedicatedApiProviders || {};
            const current = providers[provider] || { provider };
            connectionData.dedicatedApiProviders = {
                ...providers,
                [provider]: {
                    ...current,
                    selectedModel: model,
                },
            };
        }
        if (provider === 'web') {
            this.syncWebThinkingForModel(model, { saveIfChanged: true });
        }
        window.parent.postMessage(
            {
                action: 'SAVE_MODEL',
                payload: { provider, model },
            },
            '*'
        );
    }

    syncWebThinkingForModel(model = this.getSelectedModel(), { saveIfChanged = false } = {}) {
        const connectionData = this.ui.settings?.connectionData;
        if (!connectionData) return null;

        const provider = this.getConnectionProvider();
        if (provider !== 'web' || !supportsWebThinking(model)) {
            this.ui.updateWebThinkingToggle?.(connectionData);
            return null;
        }

        const previousLevel = connectionData.webThinkingLevel;
        const nextLevel = normalizeWebThinkingLevelForModel(model, previousLevel);
        this.applyWebThinkingLevel(
            connectionData,
            nextLevel,
            saveIfChanged && previousLevel && previousLevel !== nextLevel
        );
        return nextLevel;
    }

    handleWebThinkingToggle() {
        const connectionData = this.ui.settings?.connectionData;
        if (!connectionData) return;

        const provider = this.getConnectionProvider();
        const model = this.getSelectedModel();
        if (provider !== 'web' || !supportsWebThinking(model)) {
            this.ui.updateWebThinkingToggle?.(connectionData);
            return;
        }

        const nextLevel = getNextWebThinkingLevel(model, connectionData.webThinkingLevel);
        this.applyWebThinkingLevel(connectionData, nextLevel, true);
    }

    applyWebThinkingLevel(connectionData, nextLevel, save) {
        connectionData.webThinkingLevel = nextLevel;
        this.ui.updateWebThinkingToggle?.(connectionData);
        if (!save) return;
        window.parent.postMessage(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: nextLevel,
            },
            '*'
        );
    }

    handleDeleteSession(sessionId) {
        this.sessionFlow.handleDeleteSession(sessionId);
    }

    handleCancel() {
        this.prompt.cancel();
    }

    handleSendMessage() {
        this.prompt.send();
    }

    saveCurrentTabSessionBinding(sessionId) {
        if (!Number.isInteger(this.currentTabId) || this.currentTabId <= 0) return;
        window.parent.postMessage(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: this.currentTabId,
                    sessionId,
                },
            },
            '*'
        );
    }

    getBoundSession() {
        return this.boundSessionId ? this.sessionManager.getSessionById(this.boundSessionId) : null;
    }

    restoreRememberedTabSession() {
        const boundSession = this.getBoundSession();
        if (boundSession) {
            if (this.sessionManager.currentSessionId !== boundSession.id) {
                this.switchToSession(boundSession.id);
            }
            return;
        }

        this.sessionFlow.enterDraft();
    }

    syncCurrentSessionFromStorage(previous) {
        const session = this.sessionManager.getSessionById(previous.id);
        if (!session) return;
        // A second panel may append a question or edit an earlier turn, including
        // a replacement of the same length. Metadata-only saves leave the view alone.
        const { id, messages } = session;
        if (
            messages.length === previous.messages.length &&
            messages.every(
                (message, index) =>
                    message?.role === previous.messages[index]?.role &&
                    message?.text === previous.messages[index]?.text
            )
        )
            return;

        const scrollState = this.ui.getChatScrollState ? this.ui.getChatScrollState() : null;
        this.sessionFlow.switchToSession(id, { restoreScrollState: scrollState });
        this.messageHandler.markSessionRenderedFromStorage(id, messages.length);
    }

    restoreTabContext(payload) {
        if (this.currentTabId && this.currentTabId !== payload?.tabId) {
            this.sessionFlow.interruptCapture();
        }
        this.currentTabId = payload?.tabId || null;
        this.boundSessionId = payload?.sessionId || null;
        // The composer is interactive before the initial tab lookup completes.
        if (!this.sessionsRestored && this.sidePanelScope === DEFAULT_SIDE_PANEL_SCOPE) {
            this.sessionFlow.draftTabId = this.currentTabId;
        }
        const pageContextAvailable = Number.isInteger(this.currentTabId) && this.currentTabId > 0;
        this.ui.setPageContextAvailable?.(pageContextAvailable);
        // When no webpage is bound the toggle is disabled — clear sticky "on"
        // so UI and SEND_PROMPT includePageContext stay consistent.
        if (!pageContextAvailable && this.pageContextActive) {
            this.pageContextActive = false;
            this.ui.chat?.togglePageContext?.(false);
        }
        if (this.sessionsRestored && this.sidePanelScope === DEFAULT_SIDE_PANEL_SCOPE) {
            this.restoreRememberedTabSession();
        }
    }

    restoreSessions(payload) {
        const restoredSessions = Array.isArray(payload) ? payload : [];
        const previousCurrentId = this.sessionManager.currentSessionId;
        const previousCurrentSession = this.sessionManager.getCurrentSession();

        const wasRestored = this.sessionsRestored;
        this.sessionManager.setSessions(restoredSessions);
        this.sessionFlow.pruneDrafts();
        if (previousCurrentId && !this.sessionManager.currentSessionId) {
            this.sessionFlow.changeComposer(null, { discardCurrent: true });
        }
        this.sessionsRestored = true;
        this.sessionFlow.refreshHistoryUI();
        if (this.sessionManager.sessions.length !== restoredSessions.length) {
            saveSessionsToStorage(this.sessionManager.getPersistableSessions(), {
                type: 'pruneSessions',
            });
        }

        if (previousCurrentId && previousCurrentSession) {
            this.syncCurrentSessionFromStorage(previousCurrentSession);
        }

        // A storage update must not replace an open conversation or an unsent draft.
        if (wasRestored && !previousCurrentId) return;
        if (this.sessionManager.currentSessionId && this.sessionManager.getCurrentSession()) return;
        if (this.sidePanelScope === DEFAULT_SIDE_PANEL_SCOPE) {
            this.restoreRememberedTabSession();
            return;
        }

        const [firstSession] = this.sessionManager.getSortedSessions();
        if (shouldRestoreSession(firstSession, this.sidebarRestoreBehavior)) {
            this.switchToSession(firstSession.id);
        } else {
            this.sessionFlow.enterDraft();
        }
    }

    handlePanelMessage(action, payload) {
        switch (action) {
            case 'STORAGE_QUOTA_EXCEEDED': {
                const usedPercent = Number.isFinite(payload?.usedPercent)
                    ? payload.usedPercent
                    : 95;
                this.showStorageWarning(formatT('storageQuotaExceeded', { usedPercent }));
                return;
            }
            case 'HISTORY_LOAD_FAILED':
                this.showStorageWarning(t('historyLoadFailed'));
                return;
            case 'HISTORY_SAVE_FAILED':
                this.showStorageWarning(t('historySaveFailed'));
                return;
            case 'RESTORE_SIDEBAR_BEHAVIOR':
                this.sidebarRestoreBehavior = payload;
                this.ui.settings.updateSidebarBehavior(payload);
                return;
            case 'RESTORE_SIDE_PANEL_SCOPE':
                this.sidePanelScope = payload || DEFAULT_SIDE_PANEL_SCOPE;
                this.ui.settings.updateSidePanelScope(payload);
                return;
            case 'RESTORE_CONTEXT_SETTINGS':
                this.ui.settings.updateContextSettings(payload);
                return;
            case 'RESTORE_SIDE_PANEL_TAB_CONTEXT':
                this.restoreTabContext(payload);
                return;
            case 'RESTORE_GROUPS':
                this.sessionManager.setGroups(payload);
                if (this.sessionsRestored) this.sessionFlow.refreshHistoryUI();
                return;
            case 'RESTORE_SESSIONS':
                this.restoreSessions(payload);
                return;
            case 'RESTORE_CONNECTION_SETTINGS':
                this.ui.settings.updateConnectionSettings(payload);
                this.ui.updateModelList(payload);
                return;
            case 'RESTORE_WEB_MODEL_LOCKS':
                this.ui.updateWebModelLocks(payload);
                return;
        }
    }

    showTemporaryStatus(message) {
        this.ui.updateStatus(message);
        setTimeout(() => {
            if (!this.isGenerating) this.ui.updateStatus('');
        }, 3000);
    }

    handleBackgroundRequestError(payload) {
        const { requestAction, requestId, error } = payload;
        if (requestAction === 'INITIATE_CAPTURE') {
            this.messageHandler.handleScreenCaptureError(payload);
            return;
        }
        if (requestAction === 'GET_ACTIVE_SELECTION') {
            this.messageHandler.handleSelectionResult(payload);
            return;
        }
        if (requestAction === 'FETCH_IMAGE' && requestId) {
            this.messageHandler.handleImageResult(payload);
            return;
        }

        // Only a failure of the in-flight prompt can end generation.
        if (requestAction === 'CANCEL_PROMPT' && this.isGenerating) return;
        const status = error || 'Background request failed.';
        if (requestAction !== 'SEND_PROMPT') {
            this.showTemporaryStatus(status);
            return;
        }
        if (!this.isGenerating || !this.messageHandler.matchesRequest(payload)) return;
        this.prompt.forceClearGenerating({ status, keepStatusMs: 3000 });
    }

    handleBrowserControlToggleResult(payload) {
        if (this.browserControlActive !== payload.enabled) return;
        this.browserControlEnablePending = false;
        if (payload.status !== 'error') return;
        this.setBrowserControlActiveState(!payload.enabled);
        this.showTemporaryStatus(payload.error || 'Browser control could not be updated.');
    }

    handleTabLock(payload) {
        if (!this.browserControlActive) return;
        if (
            Number.isInteger(payload.tabId) &&
            Number.isInteger(this.currentTabId) &&
            payload.tabId !== this.currentTabId
        ) {
            return;
        }

        if (payload.tab === null) {
            // An empty broadcast while Chrome is choosing a target is
            // normal. Only a confirmed lock can subsequently be lost.
            if (this.browserControlEnablePending || !this.browserControlHasTarget) return;
            // A deliberate close_page still has a final reply to deliver.
            if (this.prompt.generatingWithBrowserControl && !payload.closedByTool) {
                // The background already ended control. A global cancel
                // here could interrupt a newer task in another panel.
                this.prompt.cancel({ notifyBackground: false });
            }
            this.setBrowserControlActiveState(false);
            return;
        }
        if (!Number.isInteger(payload.tab?.id) || payload.tab.id <= 0) return;
        this.browserControlHasTarget = true;
        if (payload.attached === true) this.browserControlEnablePending = false;
        this.ui.updateBrowserControlState({
            tab: payload.tab,
            attached: payload.attached === true,
        });
    }

    async handleIncomingMessage(event) {
        const { action, payload } = event.data || {};
        if (action !== 'BACKGROUND_MESSAGE') {
            this.handlePanelMessage(action, payload);
            return;
        }
        if (!payload || typeof payload !== 'object') return;

        switch (payload.action) {
            case 'SWITCH_SESSION':
                this.switchToSession(payload.sessionId);
                return;
            case 'ACTIVATE_BROWSER_CONTROL':
                this.toggleBrowserControl(true);
                this.ui.inputFn?.focus();
                return;
            case 'BROWSER_CONTROL_TOGGLE_RESULT':
                this.handleBrowserControlToggleResult(payload);
                return;
            case 'BACKGROUND_REQUEST_ERROR':
                this.handleBackgroundRequestError(payload);
                return;
            case 'SERVICE_WORKER_STARTED':
                // A numbered send can itself wake the worker and already has an idle timer.
                if (this.isGenerating && !this.prompt.requestId) {
                    console.warn(
                        '[Gemini Nexus] Clearing stuck generating state after service worker start'
                    );
                    this.prompt.forceClearGenerating();
                }
                return;
            case 'OPEN_TABS_RESULT':
                if (payload.error) {
                    this.showTemporaryStatus(payload.error);
                    return;
                }
                if (!this.browserControlActive) return;
                this.ui.openTabSelector(
                    payload.tabs,
                    (tabId, shouldSwitch) => this.handleTabSelected(tabId, shouldSwitch),
                    payload.lockedTabId
                );
                return;
            case 'TAB_LOCKED':
                this.handleTabLock(payload);
                return;
            case 'PAGE_CONTEXT_RESULT': {
                const count = new Intl.NumberFormat().format(payload.length);
                this.showTemporaryStatus(t('pageReadSuccess').replace('{count}', count));
                return;
            }
            default:
                await this.messageHandler.handle(payload);
        }
    }
}
