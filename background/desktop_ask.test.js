import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDesktopAsk } from './desktop_ask.js';

const url = 'chrome-extension://test-extension/sidepanel/index.html?standalone=1&desktop=1';

describe('desktop ask window', () => {
    beforeEach(() => {
        globalThis.chrome = {
            runtime: {
                getURL: (path) => 'chrome-extension://test-extension/' + path,
                sendMessage: vi.fn(async () => {}),
            },
            tabs: {
                query: vi.fn(async () => []),
                update: vi.fn(async () => {}),
            },
            windows: {
                get: vi.fn(async () => ({ type: 'popup', state: 'normal' })),
                update: vi.fn(async () => {}),
                create: vi.fn(async () => {}),
            },
        };
    });

    it('opens a compact native Chrome window without a new UI application', async () => {
        await openDesktopAsk();
        expect(chrome.windows.create).toHaveBeenCalledWith({
            url,
            type: 'popup',
            focused: true,
            width: 520,
            height: 680,
        });
    });

    it('reuses an existing desktop window even after a service worker restart', async () => {
        chrome.tabs.query.mockResolvedValue([{ id: 42, windowId: 7, url }]);
        chrome.windows.get.mockResolvedValue({ type: 'popup', state: 'minimized' });

        await openDesktopAsk();
        expect(chrome.tabs.update).toHaveBeenCalledWith(42, { active: true });
        expect(chrome.windows.update).toHaveBeenCalledWith(7, { state: 'normal', focused: true });
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'FOCUS_DESKTOP_ASK',
            tabId: 42,
        });
        expect(chrome.windows.create).not.toHaveBeenCalled();
    });

    it('coalesces repeated shortcut presses during startup', async () => {
        let resolveTabs;
        chrome.tabs.query.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveTabs = resolve;
                })
        );

        const first = openDesktopAsk();
        const second = openDesktopAsk();
        expect(second).toBe(first);
        resolveTabs([]);
        await Promise.all([first, second]);
        expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    });
});
