// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WatermarkRemover } from '../../shared/media/watermark_remover.js';
import {
    handleCropScreenshotResult,
    handleGeneratedImageFetchResult,
    handleImageFetchResult,
    handleSelectionTextResult,
} from './message_results.js';

vi.mock('../../shared/media/watermark_remover.js', () => ({
    WatermarkRemover: {
        process: vi.fn((base64Image) =>
            Promise.resolve(base64Image.replace('raw-image', 'clean-image'))
        ),
    },
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
    localizeError: (message) => message || '',
}));

function createUiHarness() {
    return {
        inputFn: document.createElement('textarea'),
        updateStatus: vi.fn(),
    };
}

function createRequestHarness(attachments) {
    const imageManager = { draft: attachments, addFile: vi.fn() };
    const app = { sessionFlow: { findRequestDraft: () => ({ attachments }) } };
    return { ui: createUiHarness(), app, imageManager };
}

describe('message result helpers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    it('stores fetched user images on success', () => {
        const { ui, app, imageManager } = createRequestHarness({
            capture: { mode: 'screen_capture', requestId: 'screen' },
        });

        handleImageFetchResult(
            {
                requestId: 'screen',
                base64: 'data:image/png;base64,abc',
                type: 'image/png',
                name: 'shot.png',
            },
            { ui, app, imageManager }
        );

        expect(ui.updateStatus).toHaveBeenCalledWith('');
        expect(imageManager.addFile).toHaveBeenCalledWith(
            'data:image/png;base64,abc',
            'image/png',
            'shot.png',
            imageManager.draft
        );
    });

    it('auto-cleans fetched generated images and removes their loading state', async () => {
        document.body.innerHTML = '<img data-req-id="req-1" class="generated-image loading">';

        await handleGeneratedImageFetchResult({
            reqId: 'req-1',
            base64: 'data:image/png;base64,raw-image',
        });

        const imageElement = document.querySelector('img[data-req-id="req-1"]');
        expect(WatermarkRemover.process).toHaveBeenCalledWith('data:image/png;base64,raw-image');
        expect(imageElement.src).toContain('data:image/png;base64,clean-image');
        expect(imageElement.classList.contains('loading')).toBe(false);
        expect(imageElement.hasAttribute('style')).toBe(false);
    });

    it('keeps generated image pixels untouched when auto-clean is disabled', async () => {
        document.body.innerHTML = '<img data-req-id="req-1" class="generated-image loading">';

        await handleGeneratedImageFetchResult(
            {
                reqId: 'req-1',
                base64: 'data:image/png;base64,raw-image',
            },
            { removeWatermark: false }
        );

        const imageElement = document.querySelector('img[data-req-id="req-1"]');
        expect(WatermarkRemover.process).not.toHaveBeenCalled();
        expect(imageElement.src).toContain('data:image/png;base64,raw-image');
        expect(imageElement.classList.contains('loading')).toBe(false);
    });

    it('runs OCR captures through the cropped image and sends the prompt', async () => {
        const { ui, app, imageManager } = createRequestHarness({
            capture: { mode: 'ocr', requestId: 'ocr' },
        });
        app.prompt = { sendPromptText: vi.fn() };

        await handleCropScreenshotResult(
            { requestId: 'ocr', image: 'cropped-image', cropped: true },
            { ui, imageManager, app }
        );

        expect(ui.inputFn.value).toBe('');
        expect(app.prompt.sendPromptText).toHaveBeenCalledWith('ocrPrompt', [
            { base64: 'cropped-image', type: 'image/png', name: 'snip.png' },
        ]);
    });

    it('quotes selected text into the input', () => {
        const { ui, app, imageManager } = createRequestHarness({ selectionId: 'selection' });
        ui.inputFn.value = 'Existing prompt';
        const focus = vi.spyOn(ui.inputFn, 'focus');
        const dispatch = vi.spyOn(ui.inputFn, 'dispatchEvent');

        handleSelectionTextResult(
            { requestId: 'selection', text: ' selected text ' },
            { ui, app, imageManager }
        );

        expect(ui.inputFn.value).toBe('Existing prompt\n\n> selected text\n\n');
        expect(focus).toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledWith(expect.any(Event));
    });
});
