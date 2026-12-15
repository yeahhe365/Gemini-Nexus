// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import './crop_global.js';

describe('crop utilities', () => {
    it('exposes the shared crop global for classic content scripts', () => {
        expect(globalThis.GeminiNexusCrop).toEqual(
            expect.objectContaining({
                cropImage: expect.any(Function),
            })
        );
    });

    it('rejects empty rectangles before decoding the preview', async () => {
        await expect(
            globalThis.GeminiNexusCrop.cropImage('preview', { x: 0, y: 0, width: 0, height: 12 })
        ).rejects.toThrow('width/height');
    });
});
