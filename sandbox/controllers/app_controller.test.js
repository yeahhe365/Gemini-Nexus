// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../core/session_manager.js';
import { AppController } from './app_controller.js';
import { saveSessionsToStorage, sendToBackground } from '../../shared/messaging/index.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(),
}));

vi.mock('../render/context_compression.js', () => ({
    appendContextCompressionNotice: vi.fn(),
}));

vi.mock('../../shared/dom/crop_image.js', () => ({
    cropImage: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({
    downloadTextFile: vi.fn(),
    saveGroupsToStorage: vi.fn(),
    saveSessionsToStorage: vi.fn(),
    sendToBackground: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function createUi() {
    const inputFn = document.createElement('textarea');
    inputFn.focus = vi.fn();

    return {
        chat: { togglePageContext: vi.fn(), toggleLiveArtifacts: vi.fn() },
        clearChatHistory: vi.fn(),
        historyDiv: document.createElement('div'),
        inputFn,
        modelSelect: { value: 'gemini-test' },
        renderHistoryList: vi.fn(),
        resetInput: vi.fn(),
        getChatScrollState: vi.fn(() => ({ scrollTop: 120, isNearBottom: false })),
        restoreChatScrollState: vi.fn(),
        scrollToBottom: vi.fn(),
        settings: {
            connectionData: { provider: 'web' },
            updateContextSettings: vi.fn(),
            updateConnectionSettings: vi.fn(),
            updateSidebarBehavior: vi.fn(),
            updateSidePanelScope: vi.fn(),
        },
        setBrowserControlVisible: vi.fn(),
        setPageContextAvailable: vi.fn(),
        setLoading: vi.fn(),
        updateBrowserControlState: vi.fn(),
        updateWebThinkingToggle: vi.fn(),
        setBrowserControlCallbacks: vi.fn(),
        updateModelList: vi.fn(),
        openTabSelector: vi.fn(),
        updateStatus: vi.fn(),
    };
}

function createAppHarness() {
    const sessionManager = new SessionManager();
    const ui = createUi();
    const imageManager = {
        getFiles: vi.fn(() => []),
        clearFile: vi.fn(),
    };
    const app = new AppController(sessionManager, ui, imageManager);
    return { app, sessionManager, ui };
}

function backgroundEvent(payload) {
    return { data: { action: 'BACKGROUND_MESSAGE', payload } };
}

function restoreEvent(payload) {
    return {
        data: {
            action: 'RESTORE_SESSIONS',
            payload,
        },
    };
}

function realSession(overrides = {}) {
    return {
        id: 'real',
        title: 'Real chat',
        timestamp: 100,
        messages: [{ role: 'user', text: 'Hello' }],
        context: null,
        ...overrides,
    };
}

describe('AppController session restore behavior', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    });

    it('restores a valid remembered-tab bound session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'real';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));

        expect(sessionManager.currentSessionId).toBe('real');
        expect(app.boundSessionId).toBe('real');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('falls back to draft when a remembered-tab binding points to a removed blank session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'blank';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(
            restoreEvent([
                {
                    id: 'blank',
                    title: 'New Chat',
                    timestamp: 200,
                    messages: [],
                },
                realSession(),
            ])
        );

        expect(sessionManager.currentSessionId).toBeNull();
        expect(sessionManager.sessions).toEqual([expect.objectContaining({ id: 'real' })]);
        expect(saveSessionsToStorage).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            { type: 'pruneSessions' }
        );
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: null,
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('restores the active tab binding after sessions are already loaded', async () => {
        const { app, sessionManager } = createAppHarness();
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        expect(sessionManager.currentSessionId).toBeNull();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
        });

        expect(app.currentTabId).toBe(123);
        expect(sessionManager.currentSessionId).toBe('real');
    });

    it('updates page-context availability from restored tab context', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: 123 },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(true);

        app.pageContextActive = true;
        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: null },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(false);
        expect(app.pageContextActive).toBe(false);
        expect(ui.chat.togglePageContext).toHaveBeenCalledWith(false);
    });

    it('restores saved groups and rerenders history after sessions are loaded', async () => {
        const { app, sessionManager, ui } = createAppHarness();

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.renderHistoryList.mockClear();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_GROUPS',
                payload: [{ id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false }],
            },
        });

        expect(sessionManager.groups).toEqual([
            { id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false },
        ]);
        expect(ui.renderHistoryList).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            [expect.objectContaining({ id: 'group-1' })],
            sessionManager.currentSessionId,
            expect.objectContaining({ onAddGroup: expect.any(Function) }),
            { isGenerating: false, generatingSessionId: null }
        );
    });

    it('rerenders the current chat when storage updates add an AI reply', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        const markRendered = vi.spyOn(app.messageHandler, 'markSessionRenderedFromStorage');
        app.sidePanelScope = 'remembered_tabs';
        sessionManager.setSessions([realSession()]);
        sessionManager.setCurrentId('real');

        await app.handleIncomingMessage(
            restoreEvent([
                realSession({
                    messages: [
                        { role: 'user', text: 'Hello' },
                        { role: 'ai', text: 'Hi there' },
                    ],
                }),
            ])
        );

        expect(sessionManager.currentSessionId).toBe('real');
        expect(ui.clearChatHistory).toHaveBeenCalled();
        expect(ui.getChatScrollState).toHaveBeenCalled();
        expect(ui.restoreChatScrollState).toHaveBeenCalledWith({
            scrollTop: 120,
            isNearBottom: false,
        });
        expect(ui.scrollToBottom).not.toHaveBeenCalled();
        expect(markRendered).toHaveBeenCalledWith('real', 2);
    });

    it('keeps both Gemini choices in memory when a settings save follows a picker change', () => {
        const { app, ui } = createAppHarness();
        const settings = ui.settings.connectionData;
        settings.provider = 'official';
        app.handleModelChange('gemini-4-neon');
        settings.provider = 'web';
        app.handleModelChange('hydrogen');
        expect(settings).toMatchObject({
            webSelectedModel: 'hydrogen',
            officialSelectedModel: 'gemini-4-neon',
            selectedModel: 'hydrogen',
        });
    });

    it('saves model changes with the active provider so OpenAI selection can persist separately', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData.provider = 'openai';

        app.handleModelChange('gpt-5');

        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_MODEL',
                payload: {
                    provider: 'openai',
                    model: 'gpt-5',
                },
            },
            '*'
        );
    });

    it('cycles manual Gemini Web thinking through low, medium and high', () => {
        const { app, ui } = createAppHarness();
        ui.modelSelect.value = 'neon';
        ui.settings.connectionData = { provider: 'web', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(ui.settings.connectionData.webThinkingLevel).toBe('low');
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData);
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'low',
            },
            '*'
        );

        app.handleWebThinkingToggle();
        expect(ui.settings.connectionData.webThinkingLevel).toBe('medium');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            { action: 'SAVE_WEB_THINKING_LEVEL', payload: 'medium' },
            '*'
        );

        app.handleWebThinkingToggle();
        expect(ui.settings.connectionData.webThinkingLevel).toBe('high');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'high',
            },
            '*'
        );
    });

    it('preserves the manual thinking choice while Auto ignores toggles', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData = { provider: 'web', webThinkingLevel: 'medium' };
        ui.modelSelect.value = 'auto';
        app.handleModelChange('auto');
        app.handleWebThinkingToggle();
        ui.modelSelect.value = 'carbon';
        app.handleModelChange('carbon');
        expect(ui.settings.connectionData.webThinkingLevel).toBe('medium');
        expect(window.parent.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SAVE_WEB_THINKING_LEVEL' }),
            '*'
        );
    });

    it('does not toggle Web thinking for non-Web providers', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData = { provider: 'official', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(window.parent.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SAVE_WEB_THINKING_LEVEL' }),
            '*'
        );
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData);
    });

    it('toggles Live Artifacts mode and updates the chat tool state', () => {
        const { app, ui } = createAppHarness();

        app.toggleLiveArtifacts();

        expect(app.liveArtifactsEnabled).toBe(true);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenCalledWith(true);

        app.toggleLiveArtifacts(false);

        expect(app.liveArtifactsEnabled).toBe(false);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenLastCalledWith(false);
    });

    it('formats Live Artifact follow-up payloads and sends them back into the current chat', async () => {
        const { app } = createAppHarness();
        const sendText = vi.spyOn(app.prompt, 'sendText').mockResolvedValue();

        await app.handleLiveArtifactFollowUp({
            instruction: '继续细化第二个方案',
            title: '方案矩阵',
            state: { selected: 'B' },
        });

        expect(sendText).toHaveBeenCalledWith(
            expect.stringContaining('请根据 Live Artifact 中的交互选择继续处理。')
        );
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('继续细化第二个方案'));
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('"selected": "B"'));
    });

    it('sends the standalone host flag when enabling browser control', () => {
        const { app, ui } = createAppHarness();

        app.setHostContext({ isTab: true });
        app.toggleBrowserControl(true);

        expect(app.browserControlActive).toBe(true);
        expect(ui.setBrowserControlVisible).toHaveBeenCalledWith(true);
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });
    });

    it('rolls back optimistic browser control UI when background enable fails', async () => {
        const { app, ui } = createAppHarness();
        const button = document.createElement('button');
        button.id = 'browser-control-btn';
        document.body.appendChild(button);

        app.toggleBrowserControl(true);
        expect(app.browserControlActive).toBe(true);
        expect(button.classList.contains('active')).toBe(true);

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                    enabled: true,
                    status: 'error',
                    error: 'No controllable browser tab is selected.',
                },
            },
        });

        expect(app.browserControlActive).toBe(false);
        expect(button.classList.contains('active')).toBe(false);
        expect(ui.setBrowserControlVisible).toHaveBeenLastCalledWith(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('No controllable browser tab is selected.');
    });

    it.each(['GET_OPEN_TABS', 'SWITCH_TAB'])(
        'keeps a running prompt active on %s failure',
        async (requestAction) => {
            const { app, ui } = createAppHarness();
            app.toggleBrowserControl(true);
            app.prompt.setGeneratingState(true, 'active');

            await app.handleIncomingMessage({
                data: {
                    action: 'BACKGROUND_MESSAGE',
                    payload: {
                        action: 'BACKGROUND_REQUEST_ERROR',
                        requestAction,
                        error: 'Side panel unavailable',
                    },
                },
            });

            expect(ui.updateStatus).toHaveBeenCalledWith('Side panel unavailable');
            expect(app.isGenerating).toBe(true);
            app.prompt.forceClearGenerating();
        }
    );

    it('shows open-tabs result errors instead of opening an empty selector', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'OPEN_TABS_RESULT',
                    tabs: [],
                    lockedTabId: 1,
                    error: 'Tabs unavailable',
                },
            },
        });

        expect(ui.updateStatus).toHaveBeenCalledWith('Tabs unavailable');
        expect(ui.openTabSelector).not.toHaveBeenCalled();
    });

    it('cancels an active control prompt before releasing the target', async () => {
        const { app, ui } = createAppHarness();
        app.toggleBrowserControl(true);
        await app.prompt.sendText('Read the page');
        const { onStop } = ui.setBrowserControlCallbacks.mock.calls[0][0];
        sendToBackground.mockClear();
        onStop();
        onStop();
        expect(sendToBackground.mock.calls).toEqual([
            [{ action: 'CANCEL_PROMPT' }],
            [{ action: 'TOGGLE_BROWSER_CONTROL', enabled: false, hostIsTab: false }],
        ]);
        expect(app.isGenerating).toBe(false);
        expect(app.browserControlActive).toBe(false);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: null,
            attached: false,
        });
    });

    it('keeps ordinary chat running when control is enabled and stopped mid-reply', async () => {
        const { app } = createAppHarness();
        await app.prompt.sendText('Ordinary chat');
        app.toggleBrowserControl(true);
        app.toggleBrowserControl();
        expect(app.isGenerating).toBe(true);
        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'CANCEL_PROMPT' });
        app.prompt.forceClearGenerating();
    });

    it('ignores late tab state, picker responses and stale callbacks after stop', async () => {
        const { app, ui } = createAppHarness();
        const tab = { id: 7, title: 'Test' };
        app.toggleBrowserControl(true);
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'OPEN_TABS_RESULT', tabs: [tab] })
        );
        const select = ui.openTabSelector.mock.calls[0][1];
        app.toggleBrowserControl(false);
        ui.updateBrowserControlState.mockClear();
        sendToBackground.mockClear();
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'TAB_LOCKED', tab, attached: true })
        );
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'OPEN_TABS_RESULT', tabs: [tab] })
        );
        select(7, true);
        expect(ui.openTabSelector).toHaveBeenCalledTimes(1);
        expect(ui.updateBrowserControlState).not.toHaveBeenCalled();
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(app.browserControlActive).toBe(false);
    });

    it('ignores startup and unrelated broadcasts, then clears a lost target without a global cancel', async () => {
        const { app, ui } = createAppHarness();
        app.currentTabId = 12;
        const lock = (tab, attached, tabId = 12) =>
            app.handleIncomingMessage(
                backgroundEvent({ action: 'TAB_LOCKED', tab, attached, tabId })
            );
        app.toggleBrowserControl(true);
        await lock(null, false);
        await lock({ id: 7 }, false);
        await lock(null, false);
        expect(app.browserControlActive).toBe(true);
        await lock({ id: 7 }, true);
        await lock(null, false, 42);
        await lock({ id: 8 }, false);
        expect(app.browserControlActive).toBe(true);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: { id: 8 },
            attached: false,
        });
        await app.prompt.sendText('Check the new tab');
        sendToBackground.mockClear();
        await lock(null, false);
        expect(app.browserControlActive).toBe(false);
        expect(app.isGenerating).toBe(false);
        expect(ui.setBrowserControlVisible).toHaveBeenLastCalledWith(false);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: null,
            attached: false,
        });
        expect(sendToBackground).not.toHaveBeenCalled();
    });

    it('keeps the final reply pending when the tool deliberately closed the last tab', async () => {
        const { app } = createAppHarness();
        app.toggleBrowserControl(true);
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'TAB_LOCKED', tab: { id: 7 }, attached: true })
        );
        await app.prompt.sendText('Close this tab');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'TAB_LOCKED',
                tab: null,
                closedByTool: true,
                attached: false,
            })
        );
        expect(app.browserControlActive).toBe(false);
        expect(app.isGenerating).toBe(true);
        app.prompt.forceClearGenerating();
    });

    it('forwards locked tab updates to the browser control bar state', async () => {
        const { app, ui } = createAppHarness();
        app.toggleBrowserControl(true);

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'TAB_LOCKED',
                    attached: true,
                    tab: {
                        id: 7,
                        title: 'OpenAI News',
                        url: 'https://openai.com/news/',
                        controllable: true,
                    },
                },
            },
        });

        expect(ui.updateBrowserControlState).toHaveBeenCalledWith({
            attached: true,
            tab: {
                id: 7,
                title: 'OpenAI News',
                url: 'https://openai.com/news/',
                controllable: true,
            },
        });
    });

    it('ignores malformed incoming window messages', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({ data: null });
        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: null,
            },
        });

        expect(ui.updateBrowserControlState).not.toHaveBeenCalled();
        expect(ui.updateStatus).not.toHaveBeenCalled();
    });
});
