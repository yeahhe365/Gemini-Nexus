// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    StateManager,
    getContextTabFromTabs,
    getOwnerTabIdFromLocation,
    isStandalonePageFromLocation,
    isExtensionHostPageTab,
} from './state.js';

function createFrame() {
    return {
        getWindow: vi.fn(() => ({})),
        postMessage: vi.fn(),
        reveal: vi.fn(),
    };
}

function normalizeTab(tabOrId) {
    return typeof tabOrId === 'number'
        ? { id: tabOrId, title: `Tab ${tabOrId}`, url: `https://tab-${tabOrId}.test/` }
        : tabOrId;
}

function setupChrome(activeTab = 33) {
    const listeners = {};
    const tab = normalizeTab(activeTab);

    globalThis.chrome = {
        storage: {
            local: {
                get: vi.fn((keys, callback) => callback({})),
                set: vi.fn(),
                remove: vi.fn(),
            },
            session: {
                get: vi.fn((keys, callback) => callback({ geminiSidePanelSessionBindings: {} })),
                set: vi.fn(),
            },
            onChanged: {
                addListener: vi.fn((listener) => {
                    listeners.storageChanged = listener;
                }),
            },
        },
        tabs: {
            query: vi.fn((query, callback) => callback([tab])),
            get: vi.fn((tabId, callback) => callback(tabId === tab.id ? tab : normalizeTab(tabId))),
            onActivated: {
                addListener: vi.fn((listener) => {
                    listeners.activated = listener;
                }),
            },
            onUpdated: {
                addListener: vi.fn((listener) => {
                    listeners.updated = listener;
                }),
            },
            onRemoved: {
                addListener: vi.fn((listener) => {
                    listeners.removed = listener;
                }),
            },
        },
        runtime: {
            lastError: null,
            getManifest: vi.fn(() => ({ version: 'test' })),
        },
    };

    return listeners;
}

function setupChromeWithLocalData(localData, activeTabId = 33) {
    const listeners = setupChrome(activeTabId);
    chrome.storage.local.get.mockImplementation((keys, callback) => callback(localData));
    return listeners;
}

describe('StateManager tab ownership', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        window.history.replaceState(null, '', '/sidepanel/index.html');
    });

    it('resets cached appearance when another panel clears it during startup', () => {
        localStorage.setItem('geminiTheme', 'dark');
        localStorage.setItem('geminiLanguage', 'en');
        const listeners = setupChrome();
        let finishRead;
        chrome.storage.local.get.mockImplementation((keys, done) => {
            finishRead = done;
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        listeners.storageChanged(
            { geminiTheme: { oldValue: 'dark' }, geminiLanguage: { oldValue: 'en' } },
            'local'
        );
        finishRead({ geminiTheme: 'dark', geminiLanguage: 'en' });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_THEME',
            payload: 'system',
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_LANGUAGE',
            payload: 'system',
        });
        expect(localStorage.getItem('geminiTheme')).toBe('system');
        expect(localStorage.getItem('geminiLanguage')).toBe('system');
    });

    it('parses a positive owner tab id from the side panel URL', () => {
        expect(
            getOwnerTabIdFromLocation({
                href: 'chrome-extension://id/sidepanel/index.html?tabId=123',
            })
        ).toBe(123);
        expect(
            getOwnerTabIdFromLocation({
                href: 'chrome-extension://id/sidepanel/index.html?tabId=0',
            })
        ).toBeNull();
        expect(getOwnerTabIdFromLocation({ href: 'not a url' })).toBeNull();
    });

    it('recognizes full-page chat launches as standalone pages', () => {
        expect(
            isStandalonePageFromLocation({
                href: 'chrome-extension://id/sidepanel/index.html?standalone=1',
            })
        ).toBe(true);
        expect(
            isStandalonePageFromLocation({
                href: 'chrome-extension://id/sidepanel/index.html',
            })
        ).toBe(false);
        expect(isStandalonePageFromLocation({ href: 'not a url' })).toBe(false);
    });

    it('recognizes extension-hosted chat pages as non-webpage tab contexts', () => {
        expect(
            isExtensionHostPageTab({
                id: 44,
                url: 'chrome-extension://id/sidepanel/index.html',
            })
        ).toBe(true);
        expect(
            isExtensionHostPageTab({
                id: 45,
                url: 'chrome-extension://id/sandbox/index.html?theme=dark',
            })
        ).toBe(true);
        expect(
            isExtensionHostPageTab({
                id: 46,
                url: 'https://example.test/',
            })
        ).toBe(false);
    });

    it('keeps a tab-scoped side panel bound to its owner tab when active tab changes', () => {
        window.history.replaceState(null, '', '/sidepanel/index.html?tabId=11');
        const listeners = setupChrome(22);
        const manager = new StateManager(createFrame());

        manager.init();
        listeners.activated({ tabId: 22 });

        expect(chrome.tabs.query).not.toHaveBeenCalled();
        expect(manager.getCurrentTabId()).toBe(11);
    });

    it('uses active tab tracking only for unscoped side panel pages', () => {
        const listeners = setupChrome(33);
        const manager = new StateManager(createFrame());

        manager.init();
        listeners.activated({ tabId: 44 });

        expect(chrome.tabs.query).toHaveBeenCalledWith(
            { currentWindow: true },
            expect.any(Function)
        );
        expect(manager.getCurrentTabId()).toBe(44);
    });

    it('ignores tabs activated in another browser window', () => {
        const listeners = setupChrome({ id: 33, windowId: 1, active: true });
        const manager = new StateManager(createFrame());
        manager.init();
        listeners.activated({ tabId: 44, windowId: 2 });
        expect(manager.getCurrentTabId()).toBe(33);
    });

    it('waits for the current window during startup when another window activates a tab', () => {
        const listeners = setupChrome({ id: 33, windowId: 1, active: true });
        const frame = createFrame();
        const manager = new StateManager(frame);
        let firstRead;
        chrome.tabs.query.mockImplementationOnce((query, callback) => {
            firstRead = callback;
        });
        manager.init();
        manager.markUiReady();
        listeners.activated({ tabId: 44, windowId: 2 });
        firstRead([{ id: 30, windowId: 1, active: true }]);
        expect(manager.getCurrentTabId()).toBe(33);
        expect(frame.reveal).toHaveBeenCalledOnce();
    });

    it('ignores a stale fallback lookup after the user closes a tab and selects another', () => {
        const listeners = setupChrome({ id: 33, windowId: 1, active: true });
        const manager = new StateManager(createFrame());
        manager.init();
        let fallback;
        chrome.tabs.query.mockImplementationOnce((query, callback) => {
            fallback = callback;
        });
        listeners.removed(33);
        listeners.activated({ tabId: 44, windowId: 1 });
        fallback([{ id: 30, windowId: 1, active: true }]);
        expect(manager.getCurrentTabId()).toBe(44);
    });

    it('keeps the most recent tab when an older activation callback arrives late', () => {
        const listeners = setupChrome({ id: 33, windowId: 1 });
        const manager = new StateManager(createFrame());
        manager.init();
        let delayed;
        chrome.tabs.get.mockImplementationOnce((id, callback) => {
            delayed = () => callback(normalizeTab(id));
        });
        listeners.activated({ tabId: 44, windowId: 1 });
        listeners.activated({ tabId: 55, windowId: 1 });
        delayed();
        expect(manager.getCurrentTabId()).toBe(55);
    });

    it('does not bind an unscoped side panel to an active standalone chat tab', () => {
        setupChrome({
            id: 44,
            title: 'Gemini Nexus',
            url: 'chrome-extension://id/sidepanel/index.html',
        });
        const manager = new StateManager(createFrame());

        manager.init();

        expect(manager.getCurrentTabId()).toBeNull();
    });

    it('does not bind a marked standalone full-page chat to a recent webpage tab', () => {
        window.history.replaceState(null, '', '/sidepanel/index.html?standalone=1');
        const listeners = setupChrome({ id: 33, active: true, url: 'https://active.test/' });
        const manager = new StateManager(createFrame());

        manager.init();
        listeners.activated({ tabId: 33 });

        expect(chrome.tabs.query).not.toHaveBeenCalled();
        expect(manager.getCurrentTabId()).toBeNull();
    });

    it('falls back to the most recently accessed webpage when the active tab is an extension page', () => {
        const contextTab = getContextTabFromTabs([
            {
                id: 44,
                active: true,
                lastAccessed: 300,
                url: 'chrome-extension://id/sidepanel/index.html',
            },
            { id: 45, active: false, lastAccessed: 200, url: 'https://older.test/' },
            { id: 46, active: false, lastAccessed: 400, url: 'https://recent.test/' },
        ]);

        expect(contextTab.id).toBe(46);
    });

    it('uses the standalone host tab id for message routing without page context', () => {
        setupChrome({
            id: 44,
            title: 'Gemini Nexus',
            url: 'chrome-extension://id/sidepanel/index.html',
        });
        const manager = new StateManager(createFrame());

        manager.init();
        manager.setHostTabId(777);

        expect(manager.getCurrentTabId()).toBeNull();
        expect(manager.getMessageTargetTabId()).toBe(777);

        manager.setHostTabId(null);

        expect(manager.getMessageTargetTabId()).toBeNull();
    });

    it('prefers webpage context over the standalone host tab for message routing', () => {
        setupChrome(33);
        const manager = new StateManager(createFrame());

        manager.init();
        manager.setHostTabId(777);

        expect(manager.getCurrentTabId()).toBe(33);
        expect(manager.getMessageTargetTabId()).toBe(33);
    });

    it('keeps the previous webpage context when standalone chat becomes active', () => {
        const listeners = setupChrome(33);
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        chrome.tabs.get.mockImplementation((tabId, callback) => {
            if (tabId === 44) {
                callback({
                    id: 44,
                    title: 'Gemini Nexus',
                    url: 'chrome-extension://id/sidepanel/index.html',
                });
                return;
            }
            callback(normalizeTab(tabId));
        });

        listeners.activated({ tabId: 44 });

        expect(manager.getCurrentTabId()).toBe(33);
    });

    it.each([
        [{ geminiTheme: 'dark', geminiLanguage: 'zh' }, 'dark', 'zh'],
        [{}, 'light', 'en'],
    ])('prefers saved appearance over the legacy shell cache for %j', (stored, theme, language) => {
        setupChrome();
        localStorage.setItem('geminiTheme', 'light');
        localStorage.setItem('geminiLanguage', 'en');
        chrome.storage.local.get.mockImplementation((keys, done) => {
            done(Object.fromEntries(Object.entries(stored).filter(([key]) => keys.includes(key))));
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        expect(frame.postMessage).toHaveBeenCalledWith({ action: 'RESTORE_THEME', payload: theme });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_LANGUAGE',
            payload: language,
        });
        expect(localStorage.getItem('geminiTheme')).toBe(theme);
        expect(localStorage.getItem('geminiLanguage')).toBe(language);
    });

    it('restores the OpenAI-specific selected model when the OpenAI provider is active', () => {
        setupChromeWithLocalData({
            geminiProvider: 'openai',
            geminiModel: 'gemini-3-flash',
            geminiOpenaiModel: 'gpt-4.1, gpt-5',
            geminiOpenaiSelectedModel: 'gpt-5',
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_CONNECTION_SETTINGS',
            payload: expect.objectContaining({
                provider: 'openai',
                openaiModel: 'gpt-4.1, gpt-5',
                openaiSelectedModel: 'gpt-5',
                selectedModel: 'gpt-5',
            }),
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_MODEL',
            payload: 'gpt-5',
        });
    });

    it('restores Web locks and clears them on account switches without resetting the connection', () => {
        const checkedAt = Date.now();
        const listeners = setupChromeWithLocalData({
            geminiAccountIndices: '0, 2',
            geminiAccountPointer: 1,
            geminiWebModelAvailability: {
                accountIndex: '2',
                checkedAt,
                models: { auto: true, neon: false },
            },
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();

        expect(chrome.storage.local.get.mock.calls[0][0]).toEqual(
            expect.arrayContaining([
                'geminiAccountIndices',
                'geminiAccountPointer',
                'geminiWebModelAvailability',
            ])
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_WEB_MODEL_LOCKS',
            payload: { values: ['neon'], expiresAt: checkedAt + 600000 },
        });
        frame.postMessage.mockClear();
        listeners.storageChanged({ geminiAccountPointer: { newValue: 0 } }, 'local');
        expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'RESTORE_WEB_MODEL_LOCKS',
            payload: null,
        });
    });

    it('uses the latest Web account if it changes during the initial storage read', () => {
        const listeners = setupChrome();
        let resolveRead;
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            resolveRead = callback;
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        const checkedAt = Date.now();
        listeners.storageChanged({ geminiAccountPointer: { newValue: 1 } }, 'local');
        resolveRead({
            geminiAccountIndices: '1,2',
            geminiAccountPointer: 0,
            geminiWebModelAvailability: {
                accountIndex: '2',
                checkedAt,
                models: { neon: false },
            },
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_WEB_MODEL_LOCKS',
            payload: { values: ['neon'], expiresAt: checkedAt + 600000 },
        });
    });

    it('keeps selection changes and removed settings while the initial read is pending', () => {
        const listeners = setupChrome();
        let resolveRead;
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            resolveRead = callback;
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        listeners.storageChanged(
            {
                geminiProvider: { newValue: 'web' },
                geminiWebSelectedModel: { newValue: 'neon' },
                geminiWebTemporaryChat: { oldValue: true },
            },
            'local'
        );
        resolveRead({
            geminiProvider: 'official',
            geminiWebSelectedModel: 'auto',
            geminiWebTemporaryChat: true,
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_CONNECTION_SETTINGS',
            payload: expect.objectContaining({
                provider: 'web',
                selectedModel: 'neon',
                webTemporaryChat: false,
            }),
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_MODEL',
            payload: 'neon',
        });
    });

    it('keeps a tab binding changed during startup instead of restoring its stale session', () => {
        const listeners = setupChrome();
        let resolveRead;
        chrome.storage.session.get.mockImplementation((keys, callback) => {
            resolveRead = callback;
        });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        listeners.storageChanged(
            { geminiSidePanelSessionBindings: { newValue: { 33: 'new' } } },
            'session'
        );
        resolveRead({ geminiSidePanelSessionBindings: { 33: 'old' } });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: expect.objectContaining({ tabId: 33, sessionId: 'new' }),
        });
    });

    it('restores text selection blacklist during initialization', () => {
        setupChromeWithLocalData({
            geminiTextSelectionBlacklist: 'github.com\n*.google.com',
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_TEXT_SELECTION_BLACKLIST',
            payload: 'github.com\n*.google.com',
        });
    });

    it('restores the persisted collapsed sidebar state during initialization', () => {
        setupChromeWithLocalData({
            geminiSidebarExpanded: false,
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();

        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            expect.arrayContaining(['geminiSidebarExpanded']),
            expect.any(Function)
        );
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDEBAR_EXPANDED',
            payload: false,
        });
        expect(localStorage.getItem('geminiSidebarExpanded')).toBe('false');
    });

    it('posts the current tab URL with side panel tab context', () => {
        setupChrome({
            id: 33,
            title: 'Video',
            url: 'https://www.youtube.com/watch?v=nU9c-PffHPg',
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: {
                tabId: 33,
                sessionId: null,
                title: 'Video',
                url: 'https://www.youtube.com/watch?v=nU9c-PffHPg',
            },
        });
    });

    it('does not replay initial restore data when UI_READY is repeated', () => {
        setupChromeWithLocalData({
            geminiSessions: [{ id: 'session-1', title: 'First session', messages: [] }],
            pendingSessionId: 'session-1',
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();

        manager.markUiReady();

        expect(frame.postMessage).not.toHaveBeenCalled();
    });

    it('ignores legacy global commands, even during startup', () => {
        const listeners = setupChromeWithLocalData({ pendingSessionId: 'other-tab' });
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        listeners.storageChanged({ pendingSessionId: { newValue: 'another-tab' } }, 'local');
        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'BACKGROUND_MESSAGE' })
        );
    });

    it('restores sessions before consuming the matching tab’s pending action', async () => {
        setupChrome(33);
        const payload = { action: 'SWITCH_SESSION', sessionId: 'summary-session' };
        chrome.runtime.sendMessage = vi.fn(async () => payload);
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
        manager.markUiReady();
        await Promise.resolve();
        expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'TAKE_SIDE_PANEL_ACTION',
            tabId: 33,
        });
        const messages = frame.postMessage.mock.calls.map(([message]) => message);
        expect(messages.at(-1)).toEqual({ action: 'BACKGROUND_MESSAGE', payload });
        expect(messages.some(({ action }) => action === 'RESTORE_SESSIONS')).toBe(true);
    });

    it('drops a late panel action after a tab switch', async () => {
        const listeners = setupChrome(33);
        let finish;
        chrome.runtime.sendMessage = vi.fn(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        const resolvePrevious = finish;
        listeners.activated({ tabId: 44 });
        resolvePrevious({ action: 'ACTIVATE_BROWSER_CONTROL' });
        await Promise.resolve();
        expect(frame.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'BACKGROUND_MESSAGE' })
        );
    });

    it('leaves the current chat alone when a different tab saves its binding', () => {
        const listeners = setupChrome(33);
        const frame = createFrame();
        const manager = new StateManager(frame);
        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();
        listeners.storageChanged(
            { geminiSidePanelSessionBindings: { newValue: { 44: 'chat' } } },
            'session'
        );
        expect(frame.postMessage).not.toHaveBeenCalled();
        listeners.activated({ tabId: 44 });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: expect.objectContaining({ tabId: 44, sessionId: 'chat' }),
        });
    });

    it('continues initialization with default state when local storage cannot be read', () => {
        setupChrome(33);
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Local storage unavailable' };
            callback(undefined);
            chrome.runtime.lastError = null;
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const frame = createFrame();
        const manager = new StateManager(frame);

        try {
            manager.init();
            manager.markUiReady();

            expect(frame.reveal).toHaveBeenCalled();
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'RESTORE_CONNECTION_SETTINGS',
                payload: expect.any(Object),
            });
            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to load side panel local state:',
                'Local storage unavailable'
            );
            expect(frame.postMessage).toHaveBeenLastCalledWith({ action: 'HISTORY_LOAD_FAILED' });
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('continues initialization with empty bindings when session storage cannot be read', () => {
        setupChrome(33);
        chrome.storage.session.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Session storage unavailable' };
            callback(undefined);
            chrome.runtime.lastError = null;
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const frame = createFrame();
        const manager = new StateManager(frame);

        try {
            manager.init();
            manager.markUiReady();

            expect(frame.reveal).toHaveBeenCalled();
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: expect.objectContaining({
                    tabId: 33,
                    sessionId: null,
                }),
            });
            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to load side panel session state:',
                'Session storage unavailable'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('continues initialization without a tab context when active tab lookup fails', () => {
        setupChrome(33);
        chrome.tabs.query.mockImplementation((query, callback) => {
            chrome.runtime.lastError = { message: 'Tabs unavailable' };
            callback(undefined);
            chrome.runtime.lastError = null;
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const frame = createFrame();
        const manager = new StateManager(frame);

        try {
            manager.init();
            manager.markUiReady();

            expect(manager.getCurrentTabId()).toBeNull();
            expect(frame.reveal).toHaveBeenCalled();
            expect(frame.postMessage).toHaveBeenCalledWith({
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: {
                    tabId: null,
                    sessionId: null,
                    title: '',
                    url: '',
                },
            });
            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to resolve active side panel tab:',
                'Tabs unavailable'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('updates tab context when the current tab URL changes', () => {
        const listeners = setupChrome(33);
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();

        listeners.updated(
            33,
            { url: 'https://www.youtube.com/watch?v=nU9c-PffHPg' },
            {
                id: 33,
                title: 'Video',
                url: 'https://www.youtube.com/watch?v=nU9c-PffHPg',
            }
        );

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: {
                tabId: 33,
                sessionId: null,
                title: 'Video',
                url: 'https://www.youtube.com/watch?v=nU9c-PffHPg',
            },
        });
    });

    it('suppresses page context when the current tab navigates to an extension host page', () => {
        const listeners = setupChrome(33);
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();

        listeners.updated(
            33,
            { url: 'chrome-extension://id/sidepanel/index.html' },
            {
                id: 33,
                title: 'Gemini Nexus',
                url: 'chrome-extension://id/sidepanel/index.html',
            }
        );

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: {
                tabId: 33,
                sessionId: null,
                title: '',
                url: '',
            },
        });
    });

    it('forwards sidebar expanded storage changes to the sandbox after initialization', () => {
        const listeners = setupChromeWithLocalData({
            geminiSidebarExpanded: true,
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();

        listeners.storageChanged(
            {
                geminiSidebarExpanded: { oldValue: true, newValue: false },
            },
            'local'
        );

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_SIDEBAR_EXPANDED',
            payload: false,
        });
        expect(localStorage.getItem('geminiSidebarExpanded')).toBe('false');
    });

    it('forwards local settings changes saved by the standalone settings page', () => {
        const listeners = setupChromeWithLocalData({
            geminiProvider: 'web',
            geminiOfficialModel: 'gemini-2.5-flash',
            geminiTextSelectionBlacklist: 'old.example',
        });
        const frame = createFrame();
        const manager = new StateManager(frame);

        manager.init();
        manager.markUiReady();
        frame.postMessage.mockClear();

        listeners.storageChanged(
            {
                geminiProvider: { oldValue: 'web', newValue: 'official' },
                geminiOfficialModel: {
                    oldValue: 'gemini-2.5-flash',
                    newValue: 'gemini-2.5-pro',
                },
                geminiTextSelectionBlacklist: {
                    oldValue: 'old.example',
                    newValue: 'github.com',
                },
            },
            'local'
        );

        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_TEXT_SELECTION_BLACKLIST',
            payload: 'github.com',
        });
        expect(frame.postMessage).toHaveBeenCalledWith({
            action: 'RESTORE_CONNECTION_SETTINGS',
            payload: expect.objectContaining({
                provider: 'official',
                officialModel: 'gemini-2.5-pro',
            }),
        });
    });

    it('logs storage write failures when saving side panel state', async () => {
        setupChrome(33);
        chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage quota exceeded'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const manager = new StateManager(createFrame());

        try {
            manager.save('geminiTheme', 'dark');
            await Promise.resolve();

            expect(chrome.storage.local.set).toHaveBeenCalledWith({ geminiTheme: 'dark' });
            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to save side panel state:',
                'Storage quota exceeded'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('saves multiple side panel state keys with one storage write', () => {
        setupChromeWithLocalData({
            geminiSessions: [],
            geminiDeletedSessionIds: {},
        });
        const manager = new StateManager(createFrame());

        manager.init();
        manager.markUiReady();
        chrome.storage.local.set.mockClear();
        manager.saveMany({
            geminiSessions: [{ id: 'session-2', messages: [] }],
            geminiDeletedSessionIds: { 'session-1': 123 },
        });

        expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiSessions: [{ id: 'session-2', messages: [] }],
            geminiDeletedSessionIds: { 'session-1': 123 },
        });
    });

    it('removes a closed tab without undoing another panel’s more recent binding', async () => {
        setupChrome(33);
        const bindings = { 44: 'old', 33: 'previous' };
        chrome.storage.session.get.mockImplementation((_keys, cb) =>
            cb({ geminiSidePanelSessionBindings: { ...bindings } })
        );
        const manager = new StateManager(createFrame());
        manager.init();
        bindings[33] = 'recent';
        bindings[55] = 'other';
        await manager.removeSessionBinding(44);
        expect(chrome.storage.session.set).toHaveBeenCalledWith({
            geminiSidePanelSessionBindings: { 33: 'recent', 55: 'other' },
        });
    });

    it('logs storage write failures when removing closed-tab session bindings', async () => {
        const listeners = setupChrome(33);
        chrome.storage.session.get.mockImplementation((keys, callback) =>
            callback({ geminiSidePanelSessionBindings: { 44: 'session-44' } })
        );
        chrome.storage.session.set.mockRejectedValueOnce(new Error('Session storage write failed'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const manager = new StateManager(createFrame());

        try {
            manager.init();
            manager.markUiReady();
            listeners.removed(44);
            await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());

            expect(chrome.storage.session.set).toHaveBeenCalledWith({
                geminiSidePanelSessionBindings: {},
            });
            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to save side panel session binding after storage write failed:',
                expect.objectContaining({ message: 'Session storage write failed' })
            );
        } finally {
            warnSpy.mockRestore();
        }
    });
});

describe('StateManager boot key coverage', () => {
    it('loads custom selection tools during init', () => {
        setupChrome(33);
        const manager = new StateManager(createFrame());

        manager.init();

        const requestedKeys = chrome.storage.local.get.mock.calls[0][0];
        expect(requestedKeys).toContain('geminiCustomSelectionTools');
    });
});
