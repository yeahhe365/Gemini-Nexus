import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebTabScope } from './web_tab_scope.js';

const tabId = 27;
const windowId = 70;
const url = 'https://gemini.google.com/u/0/app?hl=en';
let tab, win, activationListeners, focusListeners, removeTab;

beforeEach(() => {
    tab = { id: tabId, windowId, url, status: 'complete', active: true };
    win = { id: windowId, state: 'minimized', focused: false };
    activationListeners = new Set();
    focusListeners = new Set();
    removeTab = vi.fn(async () => {
        tab = null;
    });
    vi.stubGlobal('chrome', {
        windows: {
            WINDOW_ID_NONE: -1,
            create: vi.fn(async () => ({ ...win, tabs: [tab] })),
            get: vi.fn(async (id) => (id === windowId ? win : null)),
            update: vi.fn(async (id, changes) => {
                if (id === windowId) Object.assign(win, changes);
                return win;
            }),
            remove: vi.fn(async () => {}),
            onFocusChanged: {
                addListener: vi.fn((listener) => focusListeners.add(listener)),
                removeListener: vi.fn((listener) => focusListeners.delete(listener)),
            },
        },
        tabs: {
            get: vi.fn(async (id) => (id === tabId ? tab : null)),
            query: vi.fn(async () => [tab]),
            remove: removeTab,
            onActivated: {
                addListener: vi.fn((listener) => activationListeners.add(listener)),
                removeListener: vi.fn((listener) => activationListeners.delete(listener)),
            },
        },
        scripting: {
            executeScript: vi.fn(async () => [{ documentId: 'document', result: 7 }]),
        },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Gemini Web minimized window scope', () => {
    it('opens an unfocused minimized window and runs scripts in its active tab', async () => {
        const scope = createWebTabScope();
        const page = await scope.open(url);
        expect(chrome.windows.create).toHaveBeenCalledExactlyOnceWith({
            url,
            state: 'minimized',
            focused: false,
            type: 'normal',
        });
        expect(page.viewed).toBe(false);
        expect(await page.inspect()).toBe(tab);
        expect(page.viewed).toBe(false);
        await expect(page.run(() => 7)).resolves.toBe(7);
        await scope.dispose();
        expect(removeTab).toHaveBeenCalledExactlyOnceWith(tabId);
        expect(activationListeners.size).toBe(0);
        expect(focusListeners.size).toBe(0);
    });

    it('treats the initial activation of the minimized tab as not viewed', async () => {
        const scope = createWebTabScope();
        const page = await scope.open(url);
        for (const listener of activationListeners)
            listener({ tabId, windowId, previousTabId: tabId });
        await Promise.resolve();
        await Promise.resolve();
        expect(page.viewed).toBe(false);
        await page.close();
        expect(removeTab).toHaveBeenCalledExactlyOnceWith(tabId);
        await scope.dispose();
    });

    it('marks a restored and focused window as viewed and leaves it open', async () => {
        const scope = createWebTabScope();
        const page = await scope.open(url);
        win.state = 'normal';
        win.focused = true;
        for (const listener of focusListeners) listener(windowId);
        expect(page.viewed).toBe(true);
        await page.close();
        expect(removeTab).not.toHaveBeenCalled();
        await scope.dispose();
        expect(removeTab).not.toHaveBeenCalled();
    });

    it('detects a restored window when inspecting even without a focus event', async () => {
        const scope = createWebTabScope();
        const page = await scope.open(url);
        win.state = 'normal';
        expect(await page.inspect()).toBe(tab);
        expect(page.viewed).toBe(true);
        await page.close();
        expect(removeTab).not.toHaveBeenCalled();
        await scope.dispose();
    });

    it('detects a restored window before running a page script', async () => {
        const scope = createWebTabScope();
        const page = await scope.open(url);
        win.state = 'normal';
        await expect(page.run(() => 7)).resolves.toBe(7);
        expect(page.viewed).toBe(true);
        await page.close();
        expect(removeTab).not.toHaveBeenCalled();
        await scope.dispose();
    });

    it('falls back to tabs.query when windows.create omits its tab list', async () => {
        chrome.windows.create.mockResolvedValueOnce({ id: windowId, state: 'minimized' });
        const scope = createWebTabScope();
        const page = await scope.open(url);
        expect(chrome.tabs.query).toHaveBeenCalledExactlyOnceWith({ windowId });
        expect(page.viewed).toBe(false);
        await scope.dispose();
        expect(removeTab).toHaveBeenCalledExactlyOnceWith(tabId);
    });

    it('minimizes a window when Chrome ignores the initial minimized state', async () => {
        win.state = 'normal';
        chrome.windows.create.mockImplementationOnce(async () => ({
            ...win,
            tabs: [tab],
        }));
        const scope = createWebTabScope();
        const page = await scope.open(url);
        expect(chrome.windows.update).toHaveBeenCalledExactlyOnceWith(windowId, {
            state: 'minimized',
            focused: false,
        });
        expect(page.viewed).toBe(false);
        await scope.dispose();
        expect(removeTab).toHaveBeenCalledExactlyOnceWith(tabId);
    });

    it('closes the new window if Chrome returns no tab for it', async () => {
        chrome.windows.create.mockResolvedValueOnce({ id: windowId, state: 'minimized' });
        chrome.tabs.query.mockResolvedValueOnce([]);
        const scope = createWebTabScope();
        await expect(scope.open(url)).rejects.toThrow(/did not open/);
        expect(chrome.windows.remove).toHaveBeenCalledExactlyOnceWith(windowId);
        await scope.dispose();
    });

    it('closes unviewed windows when the request is aborted', async () => {
        const controller = new AbortController();
        const scope = createWebTabScope(controller.signal);
        const page = await scope.open(url);
        controller.abort();
        await vi.waitFor(() => expect(removeTab).toHaveBeenCalledExactlyOnceWith(tabId));
        expect(page.viewed).toBe(false);
        await scope.dispose();
        expect(activationListeners.size).toBe(0);
        expect(focusListeners.size).toBe(0);
    });
});
