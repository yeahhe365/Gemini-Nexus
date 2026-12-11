// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestPreviewController } from './request_preview.js';
import { RequestPreviewTemplate } from './templates/request_preview.js';
import { sendToBackground } from '../../shared/messaging/index.js';
import { copyToClipboard } from '../render/clipboard.js';

vi.mock('../../shared/messaging/index.js', () => ({
    sendToBackground: vi.fn(),
}));
vi.mock('../render/clipboard.js', () => ({
    copyToClipboard: vi.fn(async () => {}),
}));
vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

describe('RequestPreviewController', () => {
    let controller;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        document.body.innerHTML = '<textarea id="prompt"></textarea>' + RequestPreviewTemplate;
        controller = new RequestPreviewController();
    });

    afterEach(() => {
        controller.close();
        vi.useRealTimers();
    });

    it('previews rather than sends the draft, then copies the actual input text', async () => {
        const input = document.getElementById('prompt');
        input.value = 'User draft';
        controller.open({ action: 'SEND_PROMPT', text: input.value }, input);
        const payload = sendToBackground.mock.calls[0][0];
        expect(payload).toMatchObject({ action: 'PREVIEW_PROMPT', text: 'User draft' });
        expect(controller.copyButton.disabled).toBe(true);

        controller.handleResult({
            requestId: payload.requestId,
            status: 'success',
            preview: {
                provider: 'web',
                attachments: [],
                text: 'Exact prompt <img src=x onerror=alert(1)>',
            },
        });

        expect(controller.content.value).toContain('Exact prompt <img src=x onerror=alert(1)>');
        expect(controller.copyButton.disabled).toBe(false);
        expect(document.querySelector('#request-preview-modal img')).toBeNull();
        await controller.copy();
        expect(copyToClipboard).toHaveBeenCalledWith(controller.content.value);
        controller.close();
        expect(input.value).toBe('User draft');
        expect(controller.content.value).toBe('');
        expect(document.activeElement).toBe(input);
        expect(sendToBackground).toHaveBeenCalledTimes(1);
    });

    it('ignores responses from closed or superseded previews', () => {
        controller.open({ text: 'first' });
        const first = controller.requestId;
        controller.open({ text: 'second' });
        const second = controller.requestId;

        controller.handleResult({
            requestId: first,
            status: 'success',
            preview: { text: 'stale' },
        });
        expect(controller.content.value).toBe('');
        controller.close();
        controller.handleResult({
            requestId: second,
            status: 'success',
            preview: { text: 'closed' },
        });
        expect(controller.content.value).toBe('');
    });

    it('reports a timeout locally and does not enable copying', () => {
        controller.open({ text: 'draft' });
        vi.advanceTimersByTime(30000);
        expect(controller.status.textContent).toBe('requestTimedOut');
        expect(controller.copyButton.disabled).toBe(true);
    });
});
