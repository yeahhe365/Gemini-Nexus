import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleFileUploads } from './web.js';
import { uploadFile } from '../upload.js';

vi.mock('../upload.js', () => ({
    uploadFile: vi.fn(async (file) => `/contrib_service/ttl_1d/${file.name}`),
}));

describe('Gemini Web attachment upload', () => {
    afterEach(() => vi.clearAllMocks());

    it('preserves the existing image format and uses document file references for non-images', async () => {
        const files = [
            {
                base64: 'data:image/png;base64,AA==',
                type: 'image/png',
                name: 'figure.png',
            },
            {
                base64: 'data:application/pdf;base64,AA==',
                type: 'application/pdf',
                name: 'paper.pdf',
            },
        ];

        await expect(handleFileUploads(files, undefined, {
            uploadPushId: 'push-id',
            uploadClientPctx: 'client-pctx',
        })).resolves.toEqual([
            [['/contrib_service/ttl_1d/figure.png'], 'figure.png'],
            [['/contrib_service/ttl_1d/paper.pdf', 1], 'paper.pdf'],
        ]);
        expect(uploadFile).toHaveBeenCalledTimes(2);
    });
});
