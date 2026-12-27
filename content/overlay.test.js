// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function installOverlay() {
    vi.resetModules();
    globalThis.chrome = {
        runtime: {
            sendMessage: vi.fn(),
        },
    };
    await import('./overlay.js');
    return window.GeminiNexusOverlay;
}

function createPointerEvent(overrides = {}) {
    return {
        button: 0,
        clientX: 10,
        clientY: 10,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...overrides,
    };
}

function setSelectionRect(overlay, rect) {
    overlay.selectionBox.getBoundingClientRect = () => rect;
}

describe('SelectionOverlay capture lifecycle', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '';
        delete window.GeminiNexusOverlay;
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        document.getElementById('gemini-nexus-overlay')?.remove();
    });

    it('notifies cancellation when Escape closes an active selection overlay', async () => {
        const Overlay = await installOverlay();
        const onCancel = vi.fn();
        const overlay = new Overlay();

        overlay.start('data:image/png;base64,SCREEN', { onCancel });
        overlay.onKeyDown(createPointerEvent({ key: 'Escape' }));

        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(document.getElementById('gemini-nexus-overlay')).toBeNull();
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('treats tiny selections as cancellation instead of sending an area', async () => {
        const Overlay = await installOverlay();
        const onCancel = vi.fn();
        const overlay = new Overlay();

        overlay.start('data:image/png;base64,SCREEN', { onCancel });
        overlay.onMouseDown(createPointerEvent({ clientX: 10, clientY: 10 }));
        setSelectionRect(overlay, { left: 10, top: 10, width: 3, height: 20 });
        overlay.onMouseUp(createPointerEvent({ clientX: 13, clientY: 30 }));
        await vi.advanceTimersByTimeAsync(60);

        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('returns the selected rectangle once without asking for another screenshot', async () => {
        const Overlay = await installOverlay();
        const onCancel = vi.fn();
        const onSelect = vi.fn();
        const overlay = new Overlay();
        overlay.start('data:image/png;base64,SCREEN', { onCancel, onSelect });
        overlay.onMouseDown(createPointerEvent());
        setSelectionRect(overlay, { left: 10, top: 10, width: 30, height: 40 });
        overlay.onMouseUp(createPointerEvent({ clientX: 40, clientY: 50 }));
        overlay.cancel();
        await vi.advanceTimersByTimeAsync(60);
        expect(onCancel).not.toHaveBeenCalled();
        expect(onSelect).toHaveBeenCalledExactlyOnceWith({
            x: 10,
            y: 10,
            width: 30,
            height: 40,
            pixelRatio: window.devicePixelRatio,
        });
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
        expect(document.getElementById('gemini-nexus-overlay')).toBeNull();
    });
    it('does not finish a previous drag inside a replacement selection', async () => {
        const Overlay = await installOverlay();
        const overlay = new Overlay();
        const onSelect = vi.fn();
        overlay.start('first');
        overlay.onMouseDown(createPointerEvent());
        overlay.start('second', { onSelect });
        setSelectionRect(overlay, { left: 10, top: 10, width: 30, height: 40 });
        overlay.onMouseUp(createPointerEvent());
        await vi.advanceTimersByTimeAsync(60);
        expect(onSelect).not.toHaveBeenCalled();
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
        expect(overlay.overlay).not.toBeNull();
        overlay.cancel();
    });

    it('releases the preview and cancels selection when the viewport changes', async () => {
        const Overlay = await installOverlay();
        const overlay = new Overlay();
        const onCancel = vi.fn();
        overlay.start('data:image/png;base64,SCREEN', { onCancel });
        window.dispatchEvent(new Event('resize'));
        expect(onCancel).toHaveBeenCalledOnce();
        expect(overlay.overlay).toBeNull();
        expect(overlay.hint).toBeNull();
    });

    it('keeps the new session listeners when restarting inside the cleanup window', async () => {
        const Overlay = await installOverlay();
        const overlay = new Overlay();

        overlay.start(null, {});
        overlay.cancel();
        overlay.start(null, {});
        await vi.advanceTimersByTimeAsync(150);

        const click = new MouseEvent('click', { bubbles: true, cancelable: true });
        window.dispatchEvent(click);

        expect(click.defaultPrevented).toBe(true);
        expect(document.getElementById('gemini-nexus-overlay')).not.toBeNull();
    });
});
