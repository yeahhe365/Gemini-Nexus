// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageBridge } from './bridge.js';
import { StateManager } from './state.js';
import { appendAiMessage } from '../../background/managers/history_manager.js';
import { withHistoryWriteLock } from '../../shared/data_management/history_lock.js';
import { SessionManager } from '../../sandbox/core/session_manager.js';
import { SessionFlowController } from '../../sandbox/controllers/session_flow.js';

function createFrame() {
    const sandboxWindow = {};
    return {
        getWindow: vi.fn(() => sandboxWindow),
        isWindow: vi.fn((source) => source === sandboxWindow),
        postMessage: vi.fn(),
    };
}

function createState() {
    return {
        getCurrentTabId: vi.fn(() => null),
        getMessageTargetTabId: vi.fn(() => null),
        markUiReady: vi.fn(),
        save: vi.fn(),
        saveMany: vi.fn(),
        setHostTabId: vi.fn(),
        updateSessions: vi.fn(),
    };
}

describe('MessageBridge model persistence', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.chrome = {
            runtime: {
                lastError: null,
                onMessage: { addListener: vi.fn() },
                sendMessage: vi.fn(() => Promise.resolve()),
            },
            storage: {
                local: {
                    get: vi.fn(),
                    set: vi.fn(),
                },
                session: {
                    get: vi.fn(),
                    set: vi.fn(),
                },
            },
            tabs: {
                create: vi.fn(),
                getCurrent: vi.fn((callback) => callback(undefined)),
            },
        };
    });

    it('keeps the request ID on rejected screen capture', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        navigator.mediaDevices = {
            getDisplayMedia: vi.fn().mockRejectedValue(new Error('Cancelled')),
        };
        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: { action: 'REQUEST_SCREEN_CAPTURE', payload: { requestId: 'cap-1' } },
        });
        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: { action: 'SCREEN_CAPTURE_ERROR', requestId: 'cap-1', error: 'Cancelled' },
            })
        );
    });
    it.each([
        ['GET_ACTIVE_SELECTION', 'SELECTION_RESULT'],
        ['INITIATE_CAPTURE', 'CROP_SCREENSHOT'],
        ['INITIATE_CAPTURE', 'SCREEN_CAPTURE_ERROR'],
    ])('only forwards %s results to the originating panel once', (action, resultAction) => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        bridge.forwardToBackground({ action, requestId: 'first' });
        bridge.forwardToBackground({ action, requestId: 'latest' });
        for (const requestId of ['latest', 'another-panel', undefined, 'first', 'latest'])
            bridge.handleRuntimeMessage({ action: resultAction, requestId, tabId: null });
        expect(frame.postMessage.mock.calls.map(([{ payload }]) => payload.requestId)).toEqual([
            'latest',
            'first',
        ]);
    });

    it('saves OpenAI model selections in the OpenAI-specific preference key', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_MODEL',
                payload: {
                    provider: 'openai',
                    model: 'gpt-5',
                },
            },
        });

        expect(state.save).toHaveBeenCalledWith('geminiOpenaiSelectedModel', 'gpt-5');
        expect(state.save).not.toHaveBeenCalledWith('geminiModel', 'gpt-5');
    });

    it.each([
        ['web', 'geminiWebSelectedModel', '8c46e95b1a07cecc'],
        ['official', 'geminiOfficialSelectedModel', 'gemini-4-neon'],
    ])('isolates %s picker saves from other providers', (provider, key, model) => {
        const frame = createFrame();
        const state = createState();
        new MessageBridge(frame, state).saveSelectedModel({ provider, model });
        expect(state.save).toHaveBeenCalledExactlyOnceWith(key, model);
    });

    it('keeps legacy string model saves on the global Gemini model key', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_MODEL',
                payload: 'gemini-3-flash',
            },
        });

        expect(state.save).toHaveBeenCalledWith('geminiModel', 'gemini-3-flash');
    });

    it('saves dedicated provider model selections in provider-specific keys', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_MODEL',
                payload: {
                    provider: 'deepseek',
                    model: 'deepseek-v4-pro',
                },
            },
        });

        expect(state.save).toHaveBeenCalledWith('geminiDeepseekSelectedModel', 'deepseek-v4-pro');
        expect(state.save).not.toHaveBeenCalledWith('geminiModel', 'deepseek-v4-pro');
    });

    it('marks full-page chat launches as standalone tabs', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.runtime.getURL = vi.fn((path) => `chrome-extension://id/${path}`);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'OPEN_FULL_PAGE',
            },
        });

        expect(chrome.tabs.create).toHaveBeenCalledWith({
            url: 'chrome-extension://id/sidepanel/index.html?standalone=1',
        });
    });

    it('keeps both tab bindings when two panels save during a slow write', async () => {
        const stored = { geminiSidePanelSessionBindings: { 9: 'existing' } };
        const wait = Promise.withResolvers();
        const first = new MessageBridge(createFrame(), createState());
        const second = new MessageBridge(createFrame(), createState());
        chrome.storage.session.get.mockImplementation((_keys, cb) => cb(structuredClone(stored)));
        chrome.storage.session.set.mockImplementation(async (data) => {
            await wait.promise;
            Object.assign(stored, data);
        });
        const a = first.saveSidePanelSessionBinding({ tabId: 41, sessionId: 'a' });
        const b = second.saveSidePanelSessionBinding({ tabId: 42, sessionId: 'b' });
        wait.resolve();
        await Promise.all([a, b]);
        expect(stored.geminiSidePanelSessionBindings).toEqual({ 9: 'existing', 41: 'a', 42: 'b' });
    });

    it('merges side panel session bindings with existing session storage', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.session.get.mockImplementation((keys, callback) =>
            callback({
                geminiSidePanelSessionBindings: {
                    7: 'existing-session',
                },
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 42,
                    sessionId: 'session-42',
                },
            },
        });

        await vi.waitFor(() => expect(chrome.storage.session.set).toHaveBeenCalled());
        expect(chrome.storage.session.set).toHaveBeenCalledWith({
            geminiSidePanelSessionBindings: {
                7: 'existing-session',
                42: 'session-42',
            },
        });
    });

    it('does not overwrite side panel session bindings when session storage read fails', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.session.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Session storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 42,
                    sessionId: 'session-42',
                },
            },
        });

        await vi.waitFor(() => expect(warn).toHaveBeenCalled());
        expect(chrome.storage.session.set).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            'Unable to save side panel session binding after storage read failed:',
            expect.any(Error)
        );

        warn.mockRestore();
    });

    it('logs side panel session binding write failures', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.session.get.mockImplementation((keys, callback) =>
            callback({ geminiSidePanelSessionBindings: {} })
        );
        chrome.storage.session.set.mockRejectedValueOnce(new Error('Session storage write failed'));

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 42,
                    sessionId: 'session-42',
                },
            },
        });
        await vi.waitFor(() => expect(warn).toHaveBeenCalled());

        expect(warn).toHaveBeenCalledWith(
            'Unable to save side panel session binding after storage write failed:',
            expect.any(Error)
        );

        warn.mockRestore();
    });

    it('publishes tab host context when the sandbox UI is ready', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.tabs.getCurrent.mockImplementation((callback) => callback({ id: 42 }));

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'UI_READY',
            },
        });

        await Promise.resolve();

        expect(state.markUiReady).toHaveBeenCalled();
        expect(state.setHostTabId).toHaveBeenCalledWith(42);
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'SET_HOST_CONTEXT',
            payload: { isTab: true },
        });
    });

    it('publishes sidepanel host context when Chrome does not expose a current tab', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'UI_READY',
            },
        });

        await Promise.resolve();

        expect(state.setHostTabId).toHaveBeenCalledWith(null);
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'SET_HOST_CONTEXT',
            payload: { isTab: false },
        });
    });

    it('does not route browser control toggles through a standalone host tab without webpage context', () => {
        const frame = createFrame();
        const state = createState();
        state.getCurrentTabId.mockReturnValue(null);
        state.getMessageTargetTabId.mockReturnValue(777);
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });
    });

    it('only forwards the latest result when control is switched on, off and on again', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        const replies = [];
        chrome.runtime.sendMessage.mockImplementation(
            () => new Promise((resolve, reject) => replies.push({ resolve, reject }))
        );
        for (const enabled of [true, false, true])
            bridge.forwardToBackground({ action: 'TOGGLE_BROWSER_CONTROL', enabled });
        replies[2].resolve({ status: 'processed' });
        replies[0].resolve({ status: 'error', error: 'old failure' });
        replies[1].reject(new Error('old stop'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'BACKGROUND_MESSAGE',
            payload: {
                action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                enabled: true,
                status: 'processed',
                error: null,
            },
        });
    });

    it('clears pending control when the worker sends no acknowledgement', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        bridge.forwardToBackground({ action: 'TOGGLE_BROWSER_CONTROL', enabled: true });
        await Promise.resolve();
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'BACKGROUND_MESSAGE',
            payload: expect.objectContaining({
                action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                enabled: true,
                status: 'error',
            }),
        });
    });

    it('requests a pending action only for the matching tab without forwarding the notification into the frame', () => {
        const frame = createFrame();
        const state = createState();
        state.getMessageTargetTabId.mockReturnValue(19);
        state.takePendingAction = vi.fn();
        const bridge = new MessageBridge(frame, state);
        for (const tabId of [34, 19])
            bridge.handleRuntimeMessage({ action: 'SIDE_PANEL_ACTION_PENDING', tabId });
        expect(state.takePendingAction).toHaveBeenCalledOnce();
        expect(frame.postMessage).not.toHaveBeenCalled();
    });

    it('forwards browser control toggle failures back to the sandbox', async () => {
        const frame = createFrame();
        const state = createState();
        state.getMessageTargetTabId.mockReturnValue(777);
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            status: 'error',
            error: 'No controllable browser tab is selected.',
        });
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                    enabled: true,
                    status: 'error',
                    error: 'No controllable browser tab is selected.',
                },
            })
        );
    });

    it('forwards generic background request errors back to the sandbox', async () => {
        const frame = createFrame();
        const state = createState();
        state.getMessageTargetTabId.mockReturnValue(777);
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            status: 'error',
            error: 'Side panel unavailable',
        });
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'GET_OPEN_TABS',
            hostIsTab: true,
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BACKGROUND_REQUEST_ERROR',
                    requestAction: 'GET_OPEN_TABS',
                    error: 'Side panel unavailable',
                },
            })
        );
    });

    it('forwards generic background request rejections back to the sandbox', async () => {
        const frame = createFrame();
        const state = createState();
        state.getMessageTargetTabId.mockReturnValue(777);
        chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('Background unavailable'));
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'GET_ACTIVE_SELECTION',
            hostIsTab: true,
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BACKGROUND_REQUEST_ERROR',
                    requestAction: 'GET_ACTIVE_SELECTION',
                    error: 'Background unavailable',
                },
            })
        );
    });

    it('keeps the request ID on late prompt errors and downloaded images', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        chrome.runtime.sendMessage
            .mockResolvedValueOnce({ status: 'error', error: 'unavailable' })
            .mockResolvedValueOnce({ action: 'FETCH_IMAGE_RESULT', base64: 'image' })
            .mockResolvedValueOnce({ status: 'error', error: 'download failed' });
        bridge.forwardToBackground({ action: 'SEND_PROMPT', requestId: 'older-send' });
        bridge.forwardToBackground({ action: 'FETCH_IMAGE', requestId: 'previous-draft' });
        bridge.forwardToBackground({ action: 'FETCH_IMAGE', requestId: 'failed-draft' });
        await Promise.resolve();
        expect(frame.postMessage.mock.calls.map(([{ payload }]) => payload)).toEqual([
            {
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'SEND_PROMPT',
                requestId: 'older-send',
                error: 'unavailable',
            },
            { action: 'FETCH_IMAGE_RESULT', base64: 'image', requestId: 'previous-draft' },
            {
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'FETCH_IMAGE',
                requestId: 'failed-draft',
                error: 'download failed',
            },
        ]);
    });

    it('routes browser-control prompts through the current webpage tab id', () => {
        const frame = createFrame();
        const state = createState();
        state.getCurrentTabId.mockReturnValue(33);
        state.getMessageTargetTabId.mockReturnValue(777);
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'SEND_PROMPT',
            text: 'Open Google',
            enableBrowserControl: true,
            hostIsTab: true,
        });

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'SEND_PROMPT',
            text: 'Open Google',
            enableBrowserControl: true,
            hostIsTab: true,
            sidePanelTabId: 33,
        });
    });

    it('keeps ordinary prompt routing on the current webpage tab id', () => {
        const frame = createFrame();
        const state = createState();
        state.getCurrentTabId.mockReturnValue(33);
        state.getMessageTargetTabId.mockReturnValue(777);
        const bridge = new MessageBridge(frame, state);

        bridge.forwardToBackground({
            action: 'SEND_PROMPT',
            text: 'Use page context only',
            enableBrowserControl: false,
        });

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'SEND_PROMPT',
            text: 'Use page context only',
            enableBrowserControl: false,
            sidePanelTabId: 33,
        });
    });

    it('forwards runtime messages addressed to the standalone host tab', () => {
        const frame = createFrame();
        const state = createState();
        state.getCurrentTabId.mockReturnValue(null);
        state.getMessageTargetTabId.mockReturnValue(777);
        const bridge = new MessageBridge(frame, state);

        bridge.handleRuntimeMessage({
            action: 'TAB_LOCKED',
            tabId: 777,
            tab: { id: 700, url: 'https://www.google.com/search?q=' },
        });
        bridge.handleRuntimeMessage({
            action: 'TAB_LOCKED',
            tabId: 778,
            tab: { id: 701, url: 'https://example.test/' },
        });

        expect(frame.postMessage).toHaveBeenCalledTimes(1);
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'BACKGROUND_MESSAGE',
            payload: {
                action: 'TAB_LOCKED',
                tabId: 777,
                tab: { id: 700, url: 'https://www.google.com/search?q=' },
            },
        });
    });

    it('ignores malformed messages from the sandbox frame', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: null,
        });

        expect(state.save).not.toHaveBeenCalled();
        expect(state.markUiReady).not.toHaveBeenCalled();
    });

    it('opens the standalone settings page in a new tab from the Chrome side panel', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.runtime.getURL = vi.fn((path) => `chrome-extension://id/${path}`);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'OPEN_SETTINGS_PAGE',
            },
        });

        await Promise.resolve();

        expect(chrome.tabs.create).toHaveBeenCalledWith({
            url: 'chrome-extension://id/settings/index.html',
        });
    });

    it('opens settings inside the current sidepanel page when it is running as a tab', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.tabs.getCurrent.mockImplementation((callback) => callback({ id: 42 }));

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'OPEN_SETTINGS_PAGE',
            },
        });

        await Promise.resolve();

        expect(frame.postMessage).toHaveBeenCalledWith({ action: 'OPEN_SETTINGS_MODAL' });
        expect(chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('saves the text selection blacklist preference', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_TEXT_SELECTION_BLACKLIST',
                payload: 'github.com\n*.google.com',
            },
        });

        expect(state.save).toHaveBeenCalledWith(
            'geminiTextSelectionBlacklist',
            'github.com\n*.google.com'
        );
    });

    it('saves the sidebar expanded preference from the sandbox frame', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SIDEBAR_EXPANDED',
                payload: false,
            },
        });

        expect(state.save).toHaveBeenCalledWith('geminiSidebarExpanded', false);
    });

    it('restores the sidebar expanded preference on request', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSidebarExpanded: false,
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_SIDEBAR_EXPANDED',
            },
        });

        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            ['geminiSidebarExpanded'],
            expect.any(Function)
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDEBAR_EXPANDED',
            payload: false,
        });
    });

    it('does not restore the sidebar expanded preference when storage read fails', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_SIDEBAR_EXPANDED',
            },
        });

        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'RESTORE_SIDEBAR_EXPANDED' })
        );
        expect(warn).toHaveBeenCalledWith(
            'Unable to restore sidebar expanded state after storage read failed:',
            expect.any(Error)
        );

        warn.mockRestore();
    });

    it('restores connection settings on request', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiProvider: 'openai',
                geminiOpenaiModel: 'gpt-4.1, gpt-5',
                geminiOpenaiSelectedModel: 'gpt-5',
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_CONNECTION_SETTINGS',
            },
        });

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_CONNECTION_SETTINGS',
            payload: expect.objectContaining({
                provider: 'openai',
                openaiModel: 'gpt-4.1, gpt-5',
                openaiSelectedModel: 'gpt-5',
                selectedModel: 'gpt-5',
            }),
        });
    });

    it('does not restore connection settings when storage read fails', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_CONNECTION_SETTINGS',
            },
        });

        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'RESTORE_CONNECTION_SETTINGS' })
        );
        expect(warn).toHaveBeenCalledWith(
            'Unable to restore connection settings after storage read failed:',
            expect.any(Error)
        );

        warn.mockRestore();
    });

    it('restores the text selection blacklist preference', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiTextSelectionBlacklist: 'github.com',
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_TEXT_SELECTION_BLACKLIST',
            },
        });

        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            ['geminiTextSelectionBlacklist'],
            expect.any(Function)
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_TEXT_SELECTION_BLACKLIST',
            payload: 'github.com',
        });
    });

    it('does not restore image tool preference when storage read fails', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_IMAGE_TOOLS',
            },
        });

        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'RESTORE_IMAGE_TOOLS' })
        );
        expect(warn).toHaveBeenCalledWith(
            '[Gemini Nexus] Failed to restore image tools setting:',
            'Storage read failed'
        );

        warn.mockRestore();
    });

    it('saves and restores custom selection tools', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const tools = [{ id: 'formal', name: 'Formal', prompt: 'Rewrite: {text}' }];

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_CUSTOM_SELECTION_TOOLS',
                payload: tools,
            },
        });

        expect(state.save).toHaveBeenCalledWith('geminiCustomSelectionTools', [
            { id: 'formal', name: 'Formal', prompt: 'Rewrite: {text}', enabled: true },
        ]);

        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({ geminiCustomSelectionTools: tools })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'GET_CUSTOM_SELECTION_TOOLS',
            },
        });

        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            ['geminiCustomSelectionTools'],
            expect.any(Function)
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_CUSTOM_SELECTION_TOOLS',
            payload: tools,
        });
    });

    it('saves context settings through one shared storage update', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_CONTEXT_SETTINGS',
                payload: {
                    mode: 'recent',
                    recentTurns: 999,
                },
            },
        });

        expect(state.saveMany).toHaveBeenCalledWith({
            geminiContextMode: 'recent',
            geminiContextRecentTurns: 50,
        });
        expect(state.save).not.toHaveBeenCalled();
    });

    it('saves connection settings through one shared storage update', () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_CONNECTION_SETTINGS',
                payload: {
                    provider: 'official',
                    officialModel: 'gemini-test',
                    apiKey: 'key-test',
                    mcpEnabled: true,
                    mcpServers: [{ id: 'srv', url: 'http://localhost/mcp' }],
                    mcpActiveServerId: 'srv',
                },
            },
        });

        expect(state.saveMany).toHaveBeenCalledWith(
            expect.objectContaining({
                geminiProvider: 'official',
                geminiUseOfficialApi: true,
                geminiOfficialModel: 'gemini-test',
                geminiApiKey: 'key-test',
                geminiMcpEnabled: true,
                geminiMcpServers: [{ id: 'srv', url: 'http://localhost/mcp' }],
                geminiMcpActiveServerId: 'srv',
            })
        );
        expect(state.save).not.toHaveBeenCalled();
    });

    it('does not let a stale full-session save truncate a session updated in storage', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [
                    {
                        id: 'session-1',
                        title: 'Current',
                        timestamp: 200,
                        messages: [
                            { role: 'user', text: 'Hi' },
                            { role: 'ai', text: 'Hello' },
                        ],
                    },
                ],
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: [
                    {
                        id: 'session-1',
                        title: 'Stale',
                        timestamp: 100,
                        messages: [{ role: 'user', text: 'Hi' }],
                    },
                ],
            },
        });

        await vi.waitFor(() =>
            expect(state.save).toHaveBeenCalledWith('geminiSessions', [
                expect.objectContaining({
                    id: 'session-1',
                    title: 'Current',
                    messages: [
                        { role: 'user', text: 'Hi' },
                        { role: 'ai', text: 'Hello' },
                    ],
                }),
            ])
        );
    });

    it('does not write stale sessions when the safe-save storage read fails', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: [
                    {
                        id: 'session-1',
                        title: 'Stale',
                        timestamp: 100,
                        messages: [{ role: 'user', text: 'Hi' }],
                    },
                ],
            },
        });

        await vi.waitFor(() => expect(warn).toHaveBeenCalled());
        expect(state.save).not.toHaveBeenCalled();
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'HISTORY_SAVE_FAILED',
        });
        warn.mockRestore();
    });

    it.each(['session', 'group', 'delete'])(
        'reports failed %s writes and keeps the last confirmed snapshot',
        async (kind) => {
            const frame = createFrame();
            const state = new StateManager(frame);
            const bridge = new MessageBridge(frame, state);
            const stored = { geminiGroups: [], geminiSessions: [{ id: 'saved', messages: [] }] };
            state.localStorageData = structuredClone(stored);
            chrome.storage.local.get.mockImplementation((_keys, callback) => callback(stored));
            chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage unavailable'));
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                if (kind === 'group')
                    await bridge.saveGroupSafely({ type: 'createGroup', group: { id: 'g' } });
                else if (kind === 'delete')
                    await bridge.saveSessionsSafely({
                        sessions: [],
                        mutation: { type: 'deleteSession', sessionId: 'saved' },
                    });
                else
                    await bridge.saveSessionsSafely([
                        { id: 'saved', title: 'Changed', messages: [] },
                    ]);
                expect(chrome.storage.local.set).toHaveBeenCalledOnce();
                expect(state.localStorageData).toEqual(stored);
                expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith({
                    action: 'HISTORY_SAVE_FAILED',
                });
            } finally {
                warn.mockRestore();
            }
        }
    );

    it('merges simultaneous group edits and deletes each group with all its assignments in one write', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, new StateManager(frame));
        const storage = {
            geminiGroups: [
                { id: 'keep', title: 'Work' },
                { id: 'remove', title: 'Old' },
            ],
            geminiSessions: [{ id: 'chat', groupId: 'remove', messages: [{ text: 'new' }] }],
        };
        const openPanel = () => {
            const manager = new SessionManager();
            manager.setGroups(storage.geminiGroups);
            return new SessionFlowController(manager, { renderHistoryList: vi.fn() }, {});
        };
        const first = openPanel();
        const second = openPanel();
        chrome.storage.local.get.mockImplementation((_keys, callback) =>
            callback(structuredClone(storage))
        );
        chrome.storage.local.set.mockImplementation(async (update) =>
            Object.assign(storage, update)
        );
        const post = vi.spyOn(window.parent, 'postMessage').mockImplementation((data) => {
            bridge.handleWindowMessage({ source: frame.getWindow(), data: structuredClone(data) });
        });
        try {
            first.handleDeleteGroup('remove');
            first.handleRenameGroup('keep', 'Renamed');
            first.handleAddNewGroup();
            second.handleToggleGroupExpansion('keep');
            second.handleRenameGroup('remove', 'Late rename');
            await withHistoryWriteLock(() => {});
        } finally {
            post.mockRestore();
        }
        expect(storage.geminiGroups).toEqual([
            first.sessionManager.groups[0],
            { id: 'keep', title: 'Renamed', isExpanded: false },
        ]);
        expect(chrome.storage.local.set).toHaveBeenNthCalledWith(1, {
            geminiGroups: [{ id: 'keep', title: 'Work' }],
            geminiSessions: [{ id: 'chat', groupId: null, messages: [{ text: 'new' }] }],
        });
    });

    it('ignores a move to a deleted group and keeps a newer assignment', async () => {
        const state = createState();
        const frame = createFrame();
        const bridge = new MessageBridge(frame, state);
        const current = [{ id: 'chat', groupId: 'new', messages: [{ text: 'new' }] }];
        chrome.storage.local.get.mockImplementation((_keys, callback) =>
            callback({
                geminiSessions: current,
                geminiGroups: [{ id: 'new' }],
            })
        );
        await bridge.saveSessionsSafely({
            sessions: [{ id: 'chat', groupId: 'deleted' }],
            mutation: { type: 'updateSessionGroups', sessionId: 'chat' },
        });
        expect(state.save).not.toHaveBeenCalled();
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SESSIONS',
            payload: current,
        });
    });

    it('waits for an in-flight backup import before changing a group', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, new StateManager(frame));
        const storage = { geminiGroups: [{ id: 'work', title: 'Work' }] };
        const importing = Promise.withResolvers();
        const release = Promise.withResolvers();
        chrome.storage.local.get.mockImplementation((_keys, callback) =>
            callback(structuredClone(storage))
        );
        chrome.storage.local.set.mockImplementation(async (update, callback) => {
            if (update.geminiSessions) {
                importing.resolve();
                await release.promise;
            }
            Object.assign(storage, update);
            callback?.();
        });
        bridge.importHistoryData({
            type: 'GeminiNexus-History',
            history: [],
            groups: [{ id: 'from-backup' }],
        });
        await importing.promise;
        const rename = bridge.saveGroupSafely({
            type: 'updateGroup',
            groupId: 'work',
            field: 'title',
            value: 'New',
        });
        release.resolve();
        await rename;
        expect(storage.geminiGroups).toEqual([{ id: 'work', title: 'New' }, { id: 'from-backup' }]);
    });

    it('applies group updates without truncating newer stored messages', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [
                    {
                        id: 'session-1',
                        title: 'Current',
                        groupId: null,
                        messages: [
                            { role: 'user', text: 'Hi' },
                            { role: 'ai', text: 'Hello' },
                        ],
                    },
                ],
                geminiDeletedSessionIds: {},
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: {
                    sessions: [
                        {
                            id: 'session-1',
                            title: 'Stale',
                            groupId: 'group-1',
                            messages: [{ role: 'user', text: 'Hi' }],
                        },
                    ],
                    mutation: { type: 'updateSessionGroups' },
                },
            },
        });

        await vi.waitFor(() =>
            expect(state.save).toHaveBeenCalledWith('geminiSessions', [
                expect.objectContaining({
                    id: 'session-1',
                    title: 'Current',
                    groupId: 'group-1',
                    messages: [
                        { role: 'user', text: 'Hi' },
                        { role: 'ai', text: 'Hello' },
                    ],
                }),
            ])
        );
    });

    it('applies session metadata updates without truncating newer stored messages', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [
                    {
                        id: 'session-1',
                        title: 'Current',
                        isPinned: false,
                        messages: [
                            { role: 'user', text: 'Hi' },
                            { role: 'ai', text: 'Hello' },
                        ],
                    },
                ],
                geminiDeletedSessionIds: {},
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: {
                    sessions: [
                        {
                            id: 'session-1',
                            title: 'Pinned title',
                            isPinned: true,
                            messages: [{ role: 'user', text: 'Hi' }],
                        },
                    ],
                    mutation: { type: 'updateSessionMetadata', sessionId: 'session-1' },
                },
            },
        });

        await vi.waitFor(() =>
            expect(state.save).toHaveBeenCalledWith('geminiSessions', [
                expect.objectContaining({
                    id: 'session-1',
                    title: 'Pinned title',
                    isPinned: true,
                    messages: [
                        { role: 'user', text: 'Hi' },
                        { role: 'ai', text: 'Hello' },
                    ],
                }),
            ])
        );
    });

    it('preserves newer pin state when a stale window only renames a session', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [
                    {
                        id: 'session-1',
                        title: 'Current',
                        isPinned: true,
                        messages: [{ role: 'user', text: 'Hi' }],
                    },
                ],
                geminiDeletedSessionIds: {},
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: {
                    sessions: [
                        {
                            id: 'session-1',
                            title: 'Renamed from stale window',
                            messages: [{ role: 'user', text: 'Hi' }],
                        },
                    ],
                    mutation: {
                        type: 'updateSessionMetadata',
                        sessionId: 'session-1',
                        fields: ['title'],
                    },
                },
            },
        });

        await vi.waitFor(() =>
            expect(state.save).toHaveBeenCalledWith('geminiSessions', [
                expect.objectContaining({
                    id: 'session-1',
                    title: 'Renamed from stale window',
                    isPinned: true,
                }),
            ])
        );
    });

    it('finishes a side panel deletion before the background can append a late reply', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, new StateManager(frame));
        const storage = { geminiSessions: [{ id: 'deleted', messages: [] }] };
        const writing = Promise.withResolvers();
        const release = Promise.withResolvers();
        chrome.storage.local.get.mockImplementation(async (_keys, callback) => {
            const result = structuredClone(storage);
            callback?.(result);
            return result;
        });
        chrome.storage.local.set.mockImplementation(async (update) => {
            if (update.geminiDeletedSessionIds) {
                writing.resolve();
                await release.promise;
            }
            Object.assign(storage, update);
        });

        bridge.saveSessionsSafely({
            sessions: [],
            mutation: { type: 'deleteSession', sessionId: 'deleted' },
        });
        await writing.promise;
        const lateReply = appendAiMessage('deleted', { text: 'late' });
        await new Promise((resolve) => setTimeout(resolve, 0));
        release.resolve();
        await expect(lateReply).resolves.toBe(false);
        expect(storage.geminiSessions).toEqual([]);
        expect(chrome.storage.local.set).toHaveBeenCalledOnce();
    });

    it('prunes empty sessions from the latest storage, keeping newer replies and new chats', async () => {
        const state = createState();
        const bridge = new MessageBridge(createFrame(), state);
        const current = [
            { id: 'still-empty', messages: [] },
            { id: 'new', messages: [{ role: 'user', text: 'new' }] },
            {
                id: 'active',
                messages: [
                    { role: 'user', text: 'a' },
                    { role: 'ai', text: 'b' },
                ],
            },
        ];
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({ geminiSessions: current })
        );
        await bridge.saveSessionsSafely({
            sessions: [{ id: 'active', messages: [{ role: 'user', text: 'a' }] }],
            mutation: { type: 'pruneSessions' },
        });
        expect(state.save).toHaveBeenCalledWith('geminiSessions', current.slice(1));
    });

    it('rejects a malformed replacement instead of erasing stored sessions', () => {
        const state = createState();
        const bridge = new MessageBridge(createFrame(), state);
        bridge.saveSessionsSafely(null);
        expect(state.save).not.toHaveBeenCalled();
    });

    it('applies delete-session mutations against current storage and records a tombstone', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [
                    {
                        id: 'session-1',
                        title: 'Deleted',
                        messages: [{ role: 'user', text: 'Remove me' }],
                    },
                    {
                        id: 'session-2',
                        title: 'Keep',
                        messages: [{ role: 'user', text: 'Keep me' }],
                    },
                ],
                geminiDeletedSessionIds: {},
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: {
                    sessions: [
                        {
                            id: 'session-2',
                            title: 'Keep',
                            messages: [{ role: 'user', text: 'Keep me' }],
                        },
                    ],
                    mutation: { type: 'deleteSession', sessionId: 'session-1' },
                },
            },
        });

        await vi.waitFor(() =>
            expect(state.saveMany).toHaveBeenCalledWith({
                geminiSessions: [expect.objectContaining({ id: 'session-2' })],
                geminiDeletedSessionIds: expect.objectContaining({
                    'session-1': expect.any(Number),
                }),
            })
        );
        expect(state.save).not.toHaveBeenCalledWith('geminiSessions', expect.any(Array));
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiDeletedSessionIds: expect.objectContaining({
                'session-1': expect.any(Number),
            }),
        });
    });

    it('does not revive a tombstoned session from a stale legacy full-session save', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [],
                geminiDeletedSessionIds: { 'session-1': 123 },
            })
        );

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: {
                action: 'SAVE_SESSIONS',
                payload: [
                    {
                        id: 'session-1',
                        title: 'Stale',
                        messages: [{ role: 'user', text: 'Old' }],
                    },
                ],
            },
        });

        await vi.waitFor(() => expect(state.save).toHaveBeenCalledWith('geminiSessions', []));
    });

    it('imports history by merging new records and clearing matching tombstones', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [{ id: 'existing-session', messages: [{ role: 'user' }] }],
                geminiGroups: [{ id: 'existing-group', title: 'Existing' }],
                geminiDeletedSessionIds: {
                    'new-session': 1,
                    other: 2,
                },
            })
        );
        chrome.storage.local.set.mockImplementation((update, callback) => callback?.());

        bridge.importHistoryData({
            type: 'GeminiNexus-History',
            history: [
                { id: 'existing-session', title: 'Imported duplicate' },
                { id: 'new-session', title: 'Imported' },
            ],
            groups: [
                { id: 'existing-group', title: 'Imported duplicate' },
                { id: 'new-group', title: 'Imported group' },
            ],
        });

        await vi.waitFor(() =>
            expect(chrome.storage.local.set).toHaveBeenCalledWith(
                {
                    geminiSessions: [
                        { id: 'existing-session', messages: [{ role: 'user' }] },
                        { id: 'new-session', title: 'Imported' },
                    ],
                    geminiGroups: [
                        { id: 'existing-group', title: 'Existing' },
                        { id: 'new-group', title: 'Imported group' },
                    ],
                    geminiDeletedSessionIds: { other: 2 },
                },
                expect.any(Function)
            )
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'DATA_IMPORT_RESULT',
            payload: { kind: 'history', ok: true, error: null },
        });
    });

    it('reports history import read failures instead of writing partial data', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });

        bridge.importHistoryData({
            type: 'GeminiNexus-History',
            history: [{ id: 'new-session', title: 'Imported' }],
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'DATA_IMPORT_RESULT',
                payload: {
                    kind: 'history',
                    ok: false,
                    error: 'Storage read failed',
                },
            })
        );
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('waits for a delayed Chrome callback before confirming an import', async () => {
        const frame = createFrame();
        const bridge = new MessageBridge(frame, createState());
        let finish;
        chrome.storage.local.set.mockImplementation((...args) => {
            finish = args[1];
        });
        bridge.importSettingsData({
            type: 'GeminiNexus-Settings',
            settings: { geminiWebSelectedModel: 'neon' },
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(frame.postMessage).not.toHaveBeenCalled();
        finish();
        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith({
                action: 'DATA_IMPORT_RESULT',
                payload: { kind: 'settings', ok: true, error: null },
            })
        );
    });

    it('reports settings import write failures instead of showing success', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.set.mockImplementation((update, callback) => {
            chrome.runtime.lastError = { message: 'Storage quota exceeded' };
            callback?.();
            chrome.runtime.lastError = null;
        });

        bridge.importSettingsData({
            type: 'GeminiNexus-Settings',
            settings: {
                geminiTheme: 'dark',
            },
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'DATA_IMPORT_RESULT',
                payload: {
                    kind: 'settings',
                    ok: false,
                    error: 'Storage quota exceeded',
                },
            })
        );
    });

    it('reports promise-based settings import write failures', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage quota exceeded'));

        bridge.importSettingsData({
            type: 'GeminiNexus-Settings',
            settings: {
                geminiTheme: 'dark',
            },
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'DATA_IMPORT_RESULT',
                payload: {
                    kind: 'settings',
                    ok: false,
                    error: 'Storage quota exceeded',
                },
            })
        );
    });

    it('captures a selected display and forwards a still frame to the sandbox', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        const track = { stop: vi.fn() };
        const drawImage = vi.fn();
        const video = {
            srcObject: null,
            videoWidth: 640,
            videoHeight: 360,
            play: vi.fn(() => Promise.resolve()),
            removeEventListener: vi.fn(),
            addEventListener: vi.fn((event, callback) => {
                if (event === 'loadedmetadata') callback();
            }),
        };
        const canvas = {
            width: 0,
            height: 0,
            getContext: vi.fn(() => ({ drawImage })),
            toDataURL: vi.fn(() => 'data:image/png;base64,SCREEN'),
        };
        const originalCreateElement = document.createElement.bind(document);

        navigator.mediaDevices = {
            getDisplayMedia: vi.fn(() =>
                Promise.resolve({
                    getTracks: () => [track],
                })
            ),
        };
        vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
            if (tagName === 'video') return video;
            if (tagName === 'canvas') return canvas;
            return originalCreateElement(tagName);
        });

        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: { action: 'REQUEST_SCREEN_CAPTURE', payload: { requestId: 'cap-2' } },
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'FETCH_IMAGE_RESULT',
                    requestId: 'cap-2',
                    base64: 'data:image/png;base64,SCREEN',
                    type: 'image/png',
                    name: 'screen_capture.png',
                },
            })
        );
        expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledWith({
            video: true,
            audio: false,
        });
        expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 360);
        expect(track.stop).toHaveBeenCalled();
    });

    it('forwards fetched image responses from the background to the sandbox', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            action: 'FETCH_IMAGE_RESULT',
            base64: 'data:image/png;base64,AAAA',
            type: 'image/png',
            name: 'drop.png',
        });

        bridge.forwardToBackground({
            action: 'FETCH_IMAGE',
            url: 'https://example.test/drop.png',
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'FETCH_IMAGE_RESULT',
                    base64: 'data:image/png;base64,AAAA',
                    type: 'image/png',
                    name: 'drop.png',
                },
            })
        );
    });

    it('forwards generated image fetch errors from the background to the sandbox image', async () => {
        const frame = createFrame();
        const state = createState();
        const bridge = new MessageBridge(frame, state);
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            action: 'GENERATED_IMAGE_RESULT',
            reqId: 'gen_img_1',
            error: 'Image unavailable',
        });

        bridge.forwardToBackground({
            action: 'FETCH_GENERATED_IMAGE',
            url: 'https://example.test/generated.png',
            reqId: 'gen_img_1',
        });

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'GENERATED_IMAGE_RESULT',
                    reqId: 'gen_img_1',
                    error: 'Image unavailable',
                },
            })
        );
    });
});

describe('MessageBridge storage quota guard', () => {
    const QUOTA = 10 * 1024 * 1024;

    function setup({ bytesUsed }) {
        vi.clearAllMocks();
        globalThis.chrome = {
            runtime: {
                lastError: null,
                onMessage: { addListener: vi.fn() },
                sendMessage: vi.fn(() => Promise.resolve()),
            },
            storage: {
                local: {
                    get: vi.fn(),
                    set: vi.fn(),
                    getBytesInUse: vi.fn((callback) => callback(bytesUsed)),
                    QUOTA_BYTES: QUOTA,
                },
                session: { get: vi.fn(), set: vi.fn() },
            },
            tabs: {
                create: vi.fn(),
                getCurrent: vi.fn((callback) => callback(undefined)),
            },
        };
        const frame = createFrame();
        const state = createState();
        return { frame, state, bridge: new MessageBridge(frame, state) };
    }

    function saveSessions(bridge, frame, payload) {
        bridge.handleWindowMessage({
            source: frame.getWindow(),
            data: { action: 'SAVE_SESSIONS', payload },
        });
    }

    // Regression guard: the write used to be skipped with only a console.warn,
    // so the conversation vanished on reload with nothing shown to the user.
    it('tells the sandbox when a save is skipped near the quota', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { frame, state, bridge } = setup({ bytesUsed: QUOTA * 0.99 });

        saveSessions(bridge, frame, [{ id: 'session-1', title: 'Hi', messages: [] }]);

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'STORAGE_QUOTA_EXCEEDED',
                payload: expect.objectContaining({ quotaBytes: QUOTA, usedPercent: 99 }),
            })
        );
        expect(state.save).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it('writes normally below the quota threshold', async () => {
        const { frame, state, bridge } = setup({ bytesUsed: QUOTA * 0.5 });
        chrome.storage.local.get.mockImplementation((keys, callback) => callback({}));

        saveSessions(bridge, frame, [{ id: 'session-1', title: 'Hi', messages: [] }]);

        await vi.waitFor(() =>
            expect(state.save).toHaveBeenCalledWith('geminiSessions', expect.any(Array))
        );
        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'STORAGE_QUOTA_EXCEEDED' })
        );
    });

    it('keeps an in-flight quota check from reordering a new chat and its first reply', async () => {
        const { frame } = setup({ bytesUsed: 0 });
        const bridge = new MessageBridge(frame, new StateManager(frame));
        const storage = { geminiSessions: [] };
        let finishQuotaCheck;
        chrome.storage.local.getBytesInUse.mockImplementation((callback) => {
            finishQuotaCheck = () => callback(0);
        });
        chrome.storage.local.get.mockImplementation(async (_keys, callback) => {
            const result = structuredClone(storage);
            callback?.(result);
            return result;
        });
        chrome.storage.local.set.mockImplementation(async (update) =>
            Object.assign(storage, update)
        );
        const saved = bridge.saveSessionsSafely({
            sessions: [{ id: 'new', messages: [{ role: 'user', text: 'hi' }] }],
            mutation: { type: 'upsertSession', sessionId: 'new' },
        });
        await vi.waitFor(() => expect(finishQuotaCheck).toBeTypeOf('function'));
        const reply = appendAiMessage('new', { text: 'hi back' });
        finishQuotaCheck();
        await saved;
        await expect(reply).resolves.toBe(true);
        expect(storage.geminiSessions[0].messages.map(({ text }) => text)).toEqual([
            'hi',
            'hi back',
        ]);
    });

    it('throttles repeated quota warnings', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { frame, bridge } = setup({ bytesUsed: QUOTA * 0.99 });

        saveSessions(bridge, frame, [{ id: 's1', title: 'a', messages: [] }]);
        saveSessions(bridge, frame, [{ id: 's2', title: 'b', messages: [] }]);

        await vi.waitFor(() =>
            expect(frame.postMessage).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'STORAGE_QUOTA_EXCEEDED' })
            )
        );
        const quotaAlerts = frame.postMessage.mock.calls.filter(
            ([message]) => message.action === 'STORAGE_QUOTA_EXCEEDED'
        );
        expect(quotaAlerts).toHaveLength(1);
        warn.mockRestore();
    });

    // The guard used to block deletes too, which made its own advice
    // ("delete old sessions to free space") impossible to follow.
    it('still applies deletes when storage is near the quota', async () => {
        const { frame, state, bridge } = setup({ bytesUsed: QUOTA * 0.99 });
        chrome.storage.local.get.mockImplementation((keys, callback) => callback({}));

        saveSessions(bridge, frame, {
            sessions: [],
            mutation: { type: 'deleteSession', sessionId: 'session-1' },
        });

        await vi.waitFor(() => expect(state.saveMany).toHaveBeenCalled());
        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'STORAGE_QUOTA_EXCEEDED' })
        );
    });
});
