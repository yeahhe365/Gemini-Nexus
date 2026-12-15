// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

async function installMessageRouter() {
    vi.resetModules();
    globalThis.chrome = {
        runtime: {
            onMessage: {
                addListener: vi.fn(),
                removeListener: vi.fn(),
            },
            sendMessage: vi.fn(),
        },
    };
    await import('./messages.js');
    return window.GeminiMessageRouter;
}

function createHarness() {
    return {
        overlay: {
            start: vi.fn(),
        },
        toolbar: {
            currentMode: 'ask',
            handleContextAction: vi.fn(),
            handleCropResult: vi.fn(),
            hideAll: vi.fn(),
            showGlobalInput: vi.fn(),
            showExtensionError: vi.fn(),
        },
    };
}

describe('GeminiMessageRouter capture routing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        delete window.GeminiMessageRouter;
    });

    it('hides the floating toolbar before capture when asked by the background', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);

        const sendResponse = vi.fn();
        router.handle({ action: 'HIDE_FOR_CAPTURE', source: 'sidepanel' }, {}, sendResponse);

        expect(toolbar.hideAll).toHaveBeenCalledTimes(1);
        expect(sendResponse).toHaveBeenCalledWith({ status: 'hidden' });
    });

    it('opens quick ask when requested by the browser command', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);
        const sendResponse = vi.fn();

        const handled = router.handle({ action: 'SHOW_QUICK_ASK' }, {}, sendResponse);

        expect(handled).toBe(true);
        expect(toolbar.showGlobalInput).toHaveBeenCalledWith(false);
        expect(sendResponse).toHaveBeenCalledWith({ status: 'ok' });
    });

    it('removes the previous router listener when content scripts are reinjected', async () => {
        const firstRouter = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        firstRouter.init(toolbar, overlay);

        vi.resetModules();
        await import('./messages.js');

        expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(
            firstRouter.handleRuntimeMessage
        );
        expect(window.GeminiMessageRouter).not.toBe(firstRouter);
    });

    function openSelection(router, requestId, source = 'sidepanel') {
        const args = { requestId, source };
        router.handle({ action: 'HIDE_FOR_CAPTURE', ...args }, {}, vi.fn());
        router.handle(
            {
                action: 'START_SELECTION',
                ...args,
                image: 'preview-' + requestId,
                mode: 'ocr',
                targetSidePanelTabId: 123,
            },
            {},
            vi.fn()
        );
    }
    it('crops only the shown preview before forwarding the selected region', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);
        window.GeminiNexusCrop = { cropImage: vi.fn(async () => 'cropped-image') };
        openSelection(router, 'current');
        const area = { x: 2, y: 5, width: 15, height: 10 };
        const [, options] = overlay.start.mock.calls[0];
        await options.onSelect(area);
        await options.onSelect(area);
        expect(window.GeminiNexusCrop.cropImage).toHaveBeenCalledExactlyOnceWith(
            'preview-current',
            area
        );
        expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'CROP_SCREENSHOT',
            image: 'cropped-image',
            requestId: 'current',
            tabId: 123,
            cropped: true,
            mode: 'ocr',
        });
        expect(toolbar.handleCropResult).not.toHaveBeenCalled();
        expect(toolbar.currentMode).toBe('ask');
    });
    it('invalidates old crop callbacks after replacement or cancellation', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);
        const old = Promise.withResolvers();
        window.GeminiNexusCrop = { cropImage: vi.fn(() => old.promise) };
        openSelection(router, 'old');
        const [, previous] = overlay.start.mock.calls[0];
        const pending = previous.onSelect({});
        openSelection(router, 'new');
        previous.onCancel();
        old.resolve('stale-image');
        await pending;
        const [, current] = overlay.start.mock.calls[1];
        current.onCancel();
        await current.onSelect({});
        expect(window.GeminiNexusCrop.cropImage).toHaveBeenCalledOnce();
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'SCREEN_CAPTURE_ERROR',
            cancelled: true,
            tabId: 123,
            requestId: 'old',
        });
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'SCREEN_CAPTURE_ERROR',
            cancelled: true,
            tabId: 123,
            requestId: 'new',
        });
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'CROP_SCREENSHOT' })
        );
        expect(toolbar.handleCropResult).not.toHaveBeenCalled();
    });
    it('reports a failed crop only to its panel', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);
        window.GeminiNexusCrop = { cropImage: vi.fn().mockRejectedValue(new Error('crop failed')) };
        openSelection(router, 'failed');
        await overlay.start.mock.calls[0][1].onSelect({});
        expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
            action: 'SCREEN_CAPTURE_ERROR',
            error: 'crop failed',
            tabId: 123,
            requestId: 'failed',
        });
        expect(toolbar.showExtensionError).not.toHaveBeenCalled();
    });
    it('does not let a late preview replace a newer selection', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        router.init(toolbar, overlay);
        router.handle(
            { action: 'HIDE_FOR_CAPTURE', requestId: 'late', source: 'sidepanel' },
            {},
            vi.fn()
        );
        openSelection(router, 'current');
        router.handle(
            {
                action: 'START_SELECTION',
                requestId: 'late',
                source: 'sidepanel',
                image: 'late-image',
            },
            {},
            vi.fn()
        );
        expect(overlay.start).toHaveBeenCalledExactlyOnceWith('preview-current', expect.anything());
    });
    it('keeps toolbar capture IDs and ignores stale errors', async () => {
        const router = await installMessageRouter();
        const { overlay, toolbar } = createHarness();
        toolbar.isCurrentCapture = vi.fn((id) => id === 'latest');
        toolbar.cancelCapture = vi.fn();
        router.init(toolbar, overlay);
        openSelection(router, 'old', 'toolbar');
        openSelection(router, 'latest', 'toolbar');
        router.handle(
            {
                action: 'SHOW_EXTENSION_ERROR',
                requestId: 'old',
                source: 'toolbar',
                message: 'stale',
            },
            {},
            vi.fn()
        );
        expect(toolbar.showExtensionError).not.toHaveBeenCalled();
        expect(overlay.start).toHaveBeenCalledOnce();
        expect(toolbar.hideAll).toHaveBeenLastCalledWith('latest');
        const area = { x: 2, y: 5, width: 20, height: 20 };
        await overlay.start.mock.calls[0][1].onSelect(area);
        expect(toolbar.handleCropResult).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                requestId: 'latest',
                source: 'toolbar',
                area,
                image: 'preview-latest',
            })
        );
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
});
