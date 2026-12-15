// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { ImageManager } from './image_manager.js';

function createHarness(callbacks) {
    document.body.innerHTML = `
        <input id="image-input" type="file">
        <div id="image-preview"></div>
        <div id="input-wrapper"></div>
        <textarea id="prompt"></textarea>
    `;

    const manager = new ImageManager(
        {
            imageInput: document.getElementById('image-input'),
            imagePreview: document.getElementById('image-preview'),
            inputWrapper: document.getElementById('input-wrapper'),
            inputFn: document.getElementById('prompt'),
        },
        callbacks
    );

    vi.spyOn(manager.inputFn, 'focus').mockImplementation(() => {});
    return manager;
}

describe('ImageManager', () => {
    it.each(['paste', 'drop'])(
        'leaves rich %s in an editor or a dialog out of the main draft',
        (type) => {
            const manager = createHarness();
            const transfer = {
                items: [],
                files: [],
                getData: (format) =>
                    format === 'text/html' ? '<img src="data:image/png;base64,AAAA">' : 'caption',
            };
            const dispatch = (target) => {
                const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
                    dataTransfer: transfer,
                    clipboardData: transfer,
                });
                target.dispatchEvent(event);
                expect(event.defaultPrevented).toBe(false);
            };
            const editor = document.createElement('textarea');
            document.body.appendChild(editor);
            dispatch(editor);
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div role="dialog" class="visible"></div>'
            );
            dispatch(document.body);
            expect(manager.getFiles()).toEqual([]);
            expect(manager.inputFn.value).toBe('');
        }
    );

    it('keeps small pasted images, filters dropped spacers and preserves the right text', () => {
        const onUrlDrop = vi.fn();
        const manager = createHarness({ onUrlDrop });
        const url = 'https://example.org/image.png';
        const html = `<img width="1" height="1" src="data:image/png;base64,AAAA"><img src="${url}">`;
        const transfer = {
            items: [],
            files: [],
            getData: (type) => (type === 'text/html' ? html : url),
        };
        const drop = Object.assign(new Event('drop'), { dataTransfer: transfer });
        document.body.dispatchEvent(drop);
        expect(onUrlDrop).toHaveBeenCalledExactlyOnceWith(url, expect.any(String));
        expect(manager.getFiles()).toEqual([]);
        expect(manager.inputFn.value).toBe('');
        const paste = Object.assign(new Event('paste', { cancelable: true }), {
            clipboardData: transfer,
        });
        document.dispatchEvent(paste);
        expect(paste.defaultPrevented).toBe(true);
        expect(manager.getFiles()).toEqual([
            { base64: 'data:image/png;base64,AAAA', type: 'image/png', name: 'pasted_image.png' },
        ]);
        expect(manager.inputFn.value).toBe(url);
    });

    it('prefers a dropped file to its HTML copy', () => {
        const manager = createHarness();
        manager.handleFile = vi.fn();
        const file = new File(['test'], 'image.png');
        const dataTransfer = {
            files: [file],
            getData: (type) =>
                type === 'text/html' ? '<img src="data:image/png;base64,AAAA">' : 'caption',
        };
        document.body.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer }));
        expect(manager.handleFile).toHaveBeenCalledExactlyOnceWith(file);
        expect(manager.getFiles()).toEqual([]);
        expect(manager.inputFn.value).toBe('caption');
    });

    it('renders non-image file names as text, not HTML', () => {
        const manager = createHarness();

        manager.addFile(
            'data:application/pdf;base64,AAAA',
            'application/pdf',
            '<img src=x onerror=alert(1)>spec.pdf'
        );

        const card = document.querySelector('.file-item-card');
        expect(card).toBeTruthy();
        expect(card.querySelector('img')).toBeNull();
        expect(card.querySelector('span').textContent).toBe('<img src=x onerror=alert(1)>spec.pdf');
    });

    it('renders preview remove controls as accessible composer buttons', () => {
        const manager = createHarness();

        manager.addFile('data:image/png;base64,AAAA', 'image/png', 'sample.png');

        const removeButton = document.querySelector('.preview-remove-btn');
        expect(removeButton.tagName).toBe('BUTTON');
        expect(removeButton.type).toBe('button');
        expect(removeButton.getAttribute('aria-label')).toBe('Remove attachment');
    });

    it('lets a user remove a pending read and preserves selection order for the rest', () => {
        const manager = createHarness();
        const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(() => {});
        try {
            for (const name of ['1.png', '2.png', '3.png'])
                manager.handleFile(new File(['x'], name, { type: 'image/png' }));
            expect(manager.imagePreview.children.length).toBe(3);
            manager.imagePreview.children[1].querySelector('.preview-remove-btn').click();
            for (const reader of [...read.mock.contexts].reverse())
                reader.onload({ target: { result: 'data:image/png;base64,AAAA' } });
            expect(manager.getFiles().map((file) => file.name)).toEqual(['1.png', '3.png']);
        } finally {
            read.mockRestore();
        }
    });

    it('keeps in-flight file reads out of a new draft', async () => {
        const manager = createHarness();
        const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(() => {});
        try {
            manager.handleFile(new File(['x'], 'pending.png', { type: 'image/png' }));
            const reader = read.mock.contexts[0];
            manager.clearFile();
            reader.onload({ target: { result: 'data:image/png;base64,AAAA' } });
            expect(manager.getFiles()).toEqual([]);
        } finally {
            read.mockRestore();
        }
    });

    it('notifies when attachment list changes', () => {
        const onFilesChanged = vi.fn();
        const manager = createHarness({ onFilesChanged });

        manager.addFile('data:image/png;base64,AAAA', 'image/png', 'sample.png');
        expect(onFilesChanged).toHaveBeenLastCalledWith(true, expect.any(Array));

        manager.clearFile();
        expect(onFilesChanged).toHaveBeenLastCalledWith(false, []);
    });
});
