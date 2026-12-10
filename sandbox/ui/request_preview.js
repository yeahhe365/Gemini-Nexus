import { t } from '../core/i18n.js';
import { copyToClipboard } from '../render/clipboard.js';
import { sendToBackground } from '../../shared/messaging/index.js';
import { generateUUID } from '../../shared/utils/index.js';

export class RequestPreviewController {
    constructor() {
        this.modal = document.getElementById('request-preview-modal');
        this.content = document.getElementById('request-preview-content');
        this.status = document.getElementById('request-preview-status');
        this.copyButton = document.getElementById('request-preview-copy');
        this.closeButton = document.getElementById('request-preview-close');
        this.requestId = null;
        this.timeout = null;
        this.returnFocus = null;
        if (!this.modal) return;

        this.closeButton?.addEventListener('click', () => this.close());
        this.copyButton?.addEventListener('click', () => this.copy());
        this.modal.addEventListener('click', (clickEvent) => {
            if (clickEvent.target === this.modal) this.close();
        });
        this.modal.addEventListener('keydown', (keyEvent) => {
            if (keyEvent.key !== 'Escape') return;
            keyEvent.preventDefault();
            keyEvent.stopPropagation();
            this.close();
        });
    }

    open(payload, returnFocus) {
        if (!this.modal) return;
        clearTimeout(this.timeout);
        this.requestId = generateUUID();
        this.returnFocus = returnFocus;
        this.content.value = '';
        this.status.textContent = t('requestPreviewLoading');
        this.copyButton.disabled = true;
        this.modal.classList.add('visible');
        this.closeButton?.focus();

        const requestId = this.requestId;
        this.timeout = setTimeout(() => {
            if (requestId !== this.requestId) return;
            this.requestId = null;
            this.status.textContent = t('requestTimedOut');
        }, 30000);
        sendToBackground({ ...payload, action: 'PREVIEW_PROMPT', requestId });
    }

    handleResult(payload) {
        if (!this.requestId || payload.requestId !== this.requestId) return;
        clearTimeout(this.timeout);
        this.requestId = null;
        if (payload.status === 'unsupported') {
            if (payload.reason === 'dynamic-tools') {
                this.status.textContent = t('requestPreviewDynamicTools');
            } else if (payload.reason === 'provider') {
                this.status.textContent = t('requestPreviewWebOnly');
            } else {
                this.status.textContent = t('requestPreviewUnavailable');
            }
            return;
        }
        if (payload.status !== 'success' || !payload.preview) {
            this.status.textContent = t('requestPreviewUnavailable');
            return;
        }
        const { text, ...metadata } = payload.preview;
        this.content.value = [
            JSON.stringify(metadata, null, 2),
            t('requestPreviewPrompt'),
            text,
        ].join('\n\n');
        this.status.textContent = metadata.attachments?.some((attachment) => !attachment.supported)
            ? t('requestPreviewUnsupportedAttachments')
            : '';
        this.copyButton.disabled = false;
    }

    async copy() {
        if (this.copyButton.disabled) return;
        try {
            await copyToClipboard(this.content.value);
            if (this.modal.classList.contains('visible')) {
                this.status.textContent = t('requestPreviewCopied');
            }
        } catch {
            if (this.modal.classList.contains('visible')) {
                this.status.textContent = t('requestPreviewCopyFailed');
            }
        }
    }

    close() {
        clearTimeout(this.timeout);
        this.requestId = null;
        this.modal.classList.remove('visible');
        this.content.value = '';
        this.status.textContent = '';
        this.copyButton.disabled = true;
        this.returnFocus?.focus();
        this.returnFocus = null;
    }
}
