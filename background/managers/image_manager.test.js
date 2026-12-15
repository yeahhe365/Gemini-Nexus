import { describe, expect, it, vi, afterEach } from 'vitest';
import { ImageManager } from './image_manager.js';

describe('ImageManager', () => {
    it('normalizes generic image data URLs before returning fetched image metadata', async () => {
        const manager = new ImageManager();

        await expect(
            manager.fetchImage('data:application/octet-stream;base64,iVBORw0KGgoAAA')
        ).resolves.toEqual({
            action: 'FETCH_IMAGE_RESULT',
            base64: 'data:image/png;base64,iVBORw0KGgoAAA',
            type: 'image/png',
            name: 'dropped_image.png',
        });
    });
});

describe('ImageManager area preview', () => {
    afterEach(() => vi.unstubAllGlobals());
    it.each(['before', 'during', 'moved', 'navigated', 'closed'])(
        'discards the preview if the active tab changes %s capture',
        async (mode) => {
            const tab = { id: 8, active: true, windowId: 3, url: 'https://example.test/' };
            const get = vi.fn().mockResolvedValueOnce({ ...tab, active: mode !== 'before' });
            if (mode === 'closed') get.mockRejectedValueOnce(new Error('Tab closed'));
            else
                get.mockResolvedValueOnce({
                    ...tab,
                    active: mode !== 'during',
                    windowId: mode === 'moved' ? 4 : 3,
                    url: mode === 'navigated' ? 'https://other.test/' : tab.url,
                });
            vi.stubGlobal('chrome', { tabs: { get } });
            const manager = new ImageManager();
            manager._captureTab = vi.fn(async () => 'wrong-tab');
            const result = await manager.captureScreenshot(tab);
            expect(result.error).toBeTruthy();
            expect(result.base64).toBeUndefined();
            expect(manager._captureTab).toHaveBeenCalledTimes(mode === 'before' ? 0 : 1);
        }
    );
    it('takes a single preview for the selected tab', async () => {
        const tab = { id: 8, active: true, windowId: 3 };
        vi.stubGlobal('chrome', { tabs: { get: vi.fn(async () => tab) } });
        const manager = new ImageManager();
        manager._captureTab = vi.fn(async () => 'preview');
        await expect(manager.captureScreenshot(tab)).resolves.toMatchObject({ base64: 'preview' });
        expect(manager._captureTab).toHaveBeenCalledExactlyOnceWith(3);
    });
});
