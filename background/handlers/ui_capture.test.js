import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleInitiateCapture } from './ui_capture.js';

describe('capture request routing', () => {
    afterEach(() => vi.unstubAllGlobals());
    function setup() {
        const tab = { id: 7, windowId: 22, active: true };
        const tabs = {
            get: vi.fn(async () => tab),
            query: vi.fn(),
            sendMessage: vi.fn(async () => ({ status: 'hidden' })),
        };
        const runtime = { sendMessage: vi.fn(async () => {}) };
        vi.stubGlobal('chrome', { tabs, runtime });
        const captureScreenshot = vi.fn(async () => ({ base64: 'preview' }));
        const context = {
            getTargetSidePanelTabId: () => tab.id,
            imageHandler: { captureScreenshot },
        };
        const start = (source) =>
            handleInitiateCapture(
                context,
                { action: 'INITIATE_CAPTURE', mode: 'ocr', source, requestId: 'A' },
                {}
            );
        return { tabs, runtime, captureScreenshot, start };
    }
    it('stops rather than capturing an unrelated tab after the target closes', async () => {
        const { tabs, runtime, captureScreenshot, start } = setup();
        tabs.get.mockRejectedValueOnce(new Error('closed'));
        start('sidepanel');
        await vi.waitFor(() =>
            expect(runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
                action: 'SCREEN_CAPTURE_ERROR',
                requestId: 'A',
                tabId: 7,
                error: 'Capture failed',
            })
        );
        expect(captureScreenshot).not.toHaveBeenCalled();
        expect(tabs.query).not.toHaveBeenCalled();
    });
    it('keeps the toolbar request ID during setup and on failure', async () => {
        const { tabs, captureScreenshot, start } = setup();
        captureScreenshot.mockRejectedValueOnce(new Error('capture cancelled'));
        start('toolbar');
        await vi.waitFor(() => expect(tabs.sendMessage).toHaveBeenCalledTimes(2));
        expect(tabs.sendMessage.mock.calls).toEqual([
            [7, { action: 'HIDE_FOR_CAPTURE', source: 'toolbar', requestId: 'A' }],
            [
                7,
                {
                    action: 'SHOW_EXTENSION_ERROR',
                    source: 'toolbar',
                    requestId: 'A',
                    message: 'capture cancelled',
                },
            ],
        ]);
    });
    it('clears the superseded panel request when the preview is stale', async () => {
        const { tabs, runtime, start } = setup();
        tabs.sendMessage
            .mockResolvedValueOnce({ status: 'hidden' })
            .mockResolvedValueOnce({ status: 'stale' });
        start('sidepanel');
        await vi.waitFor(() =>
            expect(runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
                action: 'SCREEN_CAPTURE_ERROR',
                requestId: 'A',
                tabId: 7,
                cancelled: true,
            })
        );
    });
});
