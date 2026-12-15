import { hasActiveModal, isEditableTarget, insertTextAtCursor } from './input_helpers.js';
import { createPrefixedId } from '../../shared/utils/index.js';
import { t } from './i18n.js';

function createAttachmentDraft() {
    return { files: [] };
}

export class ImageManager {
    constructor(elements, callbacks = {}) {
        this.imageInput = elements.imageInput;
        this.imagePreview = elements.imagePreview;
        this.inputWrapper = elements.inputWrapper;
        this.inputFn = elements.inputFn;

        this.onUrlDrop = callbacks.onUrlDrop;
        this.onFilesChanged =
            typeof callbacks.onFilesChanged === 'function' ? callbacks.onFilesChanged : null;

        this.draft = createAttachmentDraft();

        this.initListeners();
    }

    initListeners() {
        const acceptsTransfer = (event) =>
            this.inputFn?.isConnected &&
            !event.defaultPrevented &&
            !hasActiveModal() &&
            (event.target === this.inputFn || !isEditableTarget(event.target));
        this.imageInput.addEventListener('change', (changeEvent) => {
            const files = changeEvent.target.files;
            if (files && files.length > 0) {
                Array.from(files).forEach((file) => this.handleFile(file));
                // Reset input so same file can be selected again
                this.imageInput.value = '';
            }
        });

        // Paste can provide real files, HTML image references, and plain text together.
        document.addEventListener('paste', (pasteEvent) => {
            if (!acceptsTransfer(pasteEvent)) return;
            const clipboardData =
                pasteEvent.clipboardData || pasteEvent.originalEvent?.clipboardData;
            if (!clipboardData) return;
            const items = clipboardData.items;
            const html = clipboardData.getData('text/html');
            const text = clipboardData.getData('text/plain');

            let handledFiles = false;
            for (const clipboardItem of items) {
                if (clipboardItem.kind === 'file') {
                    const file = clipboardItem.getAsFile();
                    if (file) {
                        this.handleFile(file);
                        handledFiles = true;
                    }
                }
            }

            const handledHtmlImages = !handledFiles && this._addHtmlImages(html, 'paste');

            // Preserve pasted text manually when image handling requires preventDefault().
            if (handledFiles || handledHtmlImages) {
                pasteEvent.preventDefault();
                if (text) {
                    insertTextAtCursor(this.inputFn, text);
                }
            }
        });

        const dropZone = document.body;
        let dragCounter = 0;

        dropZone.addEventListener('dragenter', (dragEvent) => {
            if (!acceptsTransfer(dragEvent)) return;
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
            dragCounter++;
            this.inputWrapper.classList.add('dragging');
        });

        dropZone.addEventListener('dragleave', (dragEvent) => {
            if (!dragCounter || !acceptsTransfer(dragEvent)) return;
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
            dragCounter--;
            if (dragCounter === 0) {
                this.inputWrapper.classList.remove('dragging');
            }
        });

        dropZone.addEventListener('dragover', (dragEvent) => {
            if (!acceptsTransfer(dragEvent)) return;
            dragEvent.preventDefault();
            dragEvent.stopPropagation();
        });

        dropZone.addEventListener('drop', (dropEvent) => {
            dragCounter = 0;
            this.inputWrapper.classList.remove('dragging');
            if (!acceptsTransfer(dropEvent) || !dropEvent.dataTransfer) return;
            dropEvent.preventDefault();
            dropEvent.stopPropagation();

            const dt = dropEvent.dataTransfer;
            const files = Array.from(dt.files || []);
            files.forEach((file) => this.handleFile(file));
            const handled =
                files.length > 0 || this._addHtmlImages(dt.getData('text/html'), 'drop');

            // Dragged images often include their own URL as text/plain.
            const text = dt.getData('text/plain');
            if (text && !(handled && /^(?:https?:\/\/|data:)/.test(text))) {
                insertTextAtCursor(this.inputFn, text);
            }
        });
    }

    _addHtmlImages(html, source) {
        if (!html) return false;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        let handled = false;
        for (const image of doc.querySelectorAll('img')) {
            if (!image.src) continue;
            // Skip tiny spacers on web page drops, but keep explicitly pasted small images.
            if (
                source === 'drop' &&
                image.width > 0 &&
                image.width < 50 &&
                image.height > 0 &&
                image.height < 50
            )
                continue;
            const match = image.src.match(/^data:(.+);base64,(.+)$/);
            if (match) {
                this.addFile(
                    image.src,
                    match[1],
                    source === 'drop' ? 'dragged_image.png' : 'pasted_image.png'
                );
                handled = true;
            } else if (image.src.startsWith('http') && this.onUrlDrop) {
                this.onUrlDrop(image.src, this.beginRead());
                handled = true;
            }
        }
        return handled;
    }

    // Reserve a visible slot before the asynchronous read. A removed slot must
    // never be recreated by a late result, even if other reads are still pending.
    beginRead(name, draft = this.draft) {
        const requestId = createPrefixedId('attachment');
        draft.files.push({ requestId, name });
        if (draft === this.draft) this._render();
        return requestId;
    }

    finishRead(draft, requestId, file) {
        const index = draft.files.findIndex((entry) => entry.requestId === requestId);
        if (index < 0) return false;
        if (file) draft.files[index] = file;
        else draft.files.splice(index, 1);
        if (draft === this.draft) this._render();
        return true;
    }

    hasPendingFiles() {
        return this.draft.files.some((file) => file.requestId);
    }

    handleFile(file) {
        if (!file) return;
        const draft = this.draft;
        const requestId = this.beginRead(file.name);
        const reader = new FileReader();
        reader.onerror = reader.onabort = () => this.finishRead(draft, requestId, null);
        reader.onload = (event) => {
            this.finishRead(draft, requestId, {
                base64: event.target.result,
                type: file.type,
                name: file.name,
            });
        };
        reader.readAsDataURL(file);
    }

    addFile(base64, type, name, draft = this.draft) {
        draft.files.push({ base64, type, name });
        if (draft !== this.draft) return;
        this._render();
        this.inputFn.focus();
    }

    removeFile(index) {
        this.draft.files.splice(index, 1);
        this._render();
    }

    clearFile() {
        this.restoreDraft();
    }

    restoreDraft(draft = createAttachmentDraft()) {
        this.draft = draft;
        this._render();
    }

    getFiles() {
        return this.draft.files.filter((file) => !file.requestId);
    }

    _notifyFilesChanged() {
        if (this.onFilesChanged) {
            this.onFilesChanged(this.draft.files.length > 0, this.getFiles());
        }
    }

    _render() {
        this.imagePreview.innerHTML = '';

        if (this.draft.files.length === 0) {
            this.imagePreview.classList.remove('has-image');
            this._notifyFilesChanged();
            return;
        }

        this.imagePreview.classList.add('has-image');

        this.draft.files.forEach((file, index) => {
            const previewItem = document.createElement('div');
            previewItem.className = 'preview-item';

            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.className = 'preview-remove-btn';
            removeButton.textContent = '✕';
            removeButton.setAttribute('aria-label', 'Remove attachment');
            removeButton.onclick = (clickEvent) => {
                clickEvent.stopPropagation();
                this.removeFile(index);
            };
            previewItem.appendChild(removeButton);

            if (file.type && file.type.startsWith('image/')) {
                const imageElement = document.createElement('img');
                imageElement.src = file.base64;
                previewItem.appendChild(imageElement);
            } else {
                const card = document.createElement('div');
                card.className = 'file-item-card';

                const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                Object.entries({
                    viewBox: '0 0 24 24',
                    fill: 'none',
                    stroke: 'currentColor',
                    'stroke-width': '2',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                }).forEach(([key, value]) => icon.setAttribute(key, value));

                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.setAttribute(
                    'd',
                    'M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z'
                );
                const fold = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
                fold.setAttribute('points', '14 2 14 8 20 8');
                icon.append(path, fold);

                const name = document.createElement('span');
                if (file.requestId) {
                    previewItem.setAttribute('aria-busy', 'true');
                    previewItem.title = file.name || t('loadingAttachment');
                    name.textContent = t('loadingAttachment');
                } else {
                    name.textContent = file.name || 'attachment';
                }

                card.append(icon, name);
                previewItem.appendChild(card);
            }

            this.imagePreview.appendChild(previewItem);
        });

        this._notifyFilesChanged();
    }
}
