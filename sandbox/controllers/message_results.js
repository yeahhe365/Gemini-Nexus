import { WatermarkRemover } from '../../shared/media/watermark_remover.js';
import { localizeError, t } from '../core/i18n.js';

export function handleImageFetchResult(request, { ui, imageManager, app }) {
    const { requestId, base64, type, name } = request;
    const draft = app.sessionFlow.findRequestDraft(requestId)?.attachments;
    if (!draft) return;
    const file = base64 && !request.error ? { base64, type, name } : null;
    if (draft.capture?.requestId === requestId && draft.capture.mode === 'screen_capture') {
        delete draft.capture;
        if (file) imageManager.addFile(base64, type, name, draft);
    } else if (!imageManager.finishRead(draft, requestId, file) || file) {
        return;
    }
    if (draft !== imageManager.draft) return;
    ui.updateStatus(file ? '' : t('failedLoadImage'));
    if (!file) setTimeout(() => ui.updateStatus(''), 3000);
}

async function prepareGeneratedImageBase64(base64Image, { removeWatermark = true } = {}) {
    if (removeWatermark === false) return base64Image;

    try {
        return await WatermarkRemover.process(base64Image);
    } catch (error) {
        console.warn('Generated image watermark removal failed:', error);
        return base64Image;
    }
}

export async function handleGeneratedImageFetchResult(request, options = {}) {
    const imageElement = document.querySelector(`img[data-req-id="${request.reqId}"]`);
    if (!imageElement) return;

    if (request.base64) {
        imageElement.src = await prepareGeneratedImageBase64(request.base64, options);
        imageElement.classList.remove('loading');
        return;
    }

    imageElement.classList.remove('loading');
    imageElement.classList.add('load-error');
    imageElement.alt = 'Failed to load image';
    console.warn('Generated image load failed:', request.error);
}

export async function handleCropScreenshotResult(request, { ui, imageManager, app }) {
    const draft = app.sessionFlow.findRequestDraft(request.requestId)?.attachments;
    const capture = draft?.capture;
    if (!capture || capture.requestId !== request.requestId || capture.mode === 'screen_capture')
        return;
    delete draft.capture;
    const active = draft === imageManager.draft && !app.isGenerating;
    if (
        request.cropped !== true ||
        !request.image ||
        (request.mode && request.mode !== capture.mode)
    ) {
        if (active) ui.updateStatus(t('errorScreenshot'));
        return;
    }
    if (active) ui.updateStatus('');
    const { mode } = capture;
    if (active && !capture.interrupted && (mode === 'ocr' || mode === 'screenshot_translate')) {
        // Send only the selected region, keeping the original composer intact.
        const prompt = mode === 'ocr' ? t('ocrPrompt') : t('screenshotTranslatePrompt');
        await app.prompt.sendPromptText(prompt, [
            { base64: request.image, type: 'image/png', name: 'snip.png' },
        ]);
        return;
    }
    imageManager.addFile(request.image, 'image/png', 'snip.png', draft);
}

export function handleSelectionTextResult(request, { ui, app, imageManager }) {
    const draft = app.sessionFlow.findRequestDraft(request.requestId);
    if (!draft || draft.attachments.selectionId !== request.requestId) return;
    delete draft.attachments.selectionId;
    const active = draft.attachments === imageManager.draft;
    if (request.text && request.text.trim()) {
        const quote = `> ${request.text.trim()}\n\n`;
        const input = ui.inputFn;
        const previous = active ? input.value : draft.text;
        const text = previous ? previous + '\n\n' + quote : quote;
        if (!active) {
            draft.text = text;
            return;
        }
        input.value = text;
        input.focus();
        input.dispatchEvent(new Event('input'));
        return;
    }

    if (!active) return;
    ui.updateStatus(localizeError(request.error) || t('noTextSelected'));
    setTimeout(() => ui.updateStatus(''), 2000);
}
