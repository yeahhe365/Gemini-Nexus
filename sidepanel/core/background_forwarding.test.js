import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardToBackground, isMessageForCurrentTab } from './background_forwarding.js';

describe('request preview forwarding', () => {
    let bridge;

    beforeEach(() => {
        bridge = {
            state: { getCurrentTabId: () => 7 },
            postBackgroundMessage: vi.fn(),
        };
        globalThis.chrome = { runtime: { sendMessage: vi.fn() } };
    });

    it('forwards the response only to the requesting sandbox', async () => {
        const response = {
            action: 'PROMPT_PREVIEW_RESULT',
            requestId: 'preview-1',
            status: 'success',
            preview: { text: 'Model input' },
        };
        chrome.runtime.sendMessage.mockResolvedValue(response);

        forwardToBackground(bridge, { action: 'PREVIEW_PROMPT', requestId: 'preview-1' });
        await vi.waitFor(() => expect(bridge.postBackgroundMessage).toHaveBeenCalledWith(response));
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'PREVIEW_PROMPT',
            requestId: 'preview-1',
            sidePanelTabId: 7,
        });
    });

    it('keeps preview transport failures separate from generation failures', async () => {
        chrome.runtime.sendMessage.mockRejectedValue(new Error('Unavailable'));
        forwardToBackground(bridge, { action: 'PREVIEW_PROMPT', requestId: 'preview-2' });
        await vi.waitFor(() =>
            expect(bridge.postBackgroundMessage).toHaveBeenCalledWith({
                action: 'PROMPT_PREVIEW_RESULT',
                requestId: 'preview-2',
                status: 'error',
            })
        );
        expect(bridge.postBackgroundMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'BACKGROUND_REQUEST_ERROR' })
        );
    });
});

describe('desktop prompt routing', () => {
    it('delivers desktop updates only to their owning popup and preserves shared history updates', () => {
        const desktop = { isDesktopPage: true, getMessageTargetTabId: () => 42 };
        const otherDesktop = { isDesktopPage: true, getMessageTargetTabId: () => 43 };
        const sidepanel = { getMessageTargetTabId: () => 42 };
        const scoped = { action: 'GEMINI_REPLY', desktopTabId: 42 };
        const ordinary = { action: 'GEMINI_REPLY' };
        const shared = { action: 'SESSIONS_UPDATED' };

        expect(isMessageForCurrentTab(desktop, scoped)).toBe(true);
        expect(isMessageForCurrentTab(otherDesktop, scoped)).toBe(false);
        expect(isMessageForCurrentTab(sidepanel, scoped)).toBe(false);
        expect(isMessageForCurrentTab(desktop, ordinary)).toBe(false);
        expect(isMessageForCurrentTab(sidepanel, ordinary)).toBe(true);
        expect(isMessageForCurrentTab(desktop, shared)).toBe(true);
    });
});
