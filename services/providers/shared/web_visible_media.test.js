// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://gemini.google.com/app"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachVisibleGeminiImages } from './web_visible_media.js';
import { prepareWebComposer, stageWebPrompt, submitWebPrompt } from './web_visible_composer.js';

const sample = { base64: 'data:image/png;base64,AAEC', name: 'sample.png', type: 'image/png' };
const attach = Function(`return (${attachVisibleGeminiImages.toString()})`)();
const thumbnail =
    '<uploader-file-preview><div data-test-id="image-preview"></div></uploader-file-preview>';

beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'DataTransfer',
        class {
            files = [];
            items = { add: (file) => this.files.push(file) };
        }
    );
    vi.stubGlobal(
        'ClipboardEvent',
        class extends Event {
            constructor(name, options) {
                super(name, options);
                this.clipboardData = options.clipboardData;
            }
        }
    );
    history.replaceState({}, '', '/app');
    document.body.innerHTML = `<input-area-v2>
        <div role="textbox" contenteditable="true"><p>&nbsp;</p></div>
        <button aria-label="Send message"></button>
        <button class="input-area-switch">Auto</button>
        </input-area-v2><button role="menuitemradio" aria-checked="true" hidden>Auto</button>`;
    const row = document.querySelector('[role=menuitemradio]');
    document.querySelector('.input-area-switch').onclick = () => {
        row.hidden = false;
    };
    row.onkeydown = () => {
        row.hidden = true;
    };
    expect(await prepareWebComposer({ model: 'auto', accountIndex: '0' })).toBe('ready');
    expect(await stageWebPrompt('')).toBe('staged');
});

afterEach(() => {
    delete globalThis.geminiNexusComposer;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

describe('visible Gemini attachment paste', () => {
    it('pastes just the supplied files once and waits for visible upload progress to finish', async () => {
        history.replaceState({}, '', '/u/0/app?hl=en');
        const composer = document.querySelector('input-area-v2');
        const send = composer.querySelector('button');
        const handle = vi.fn((event) => {
            composer.insertAdjacentHTML(
                'beforeend',
                thumbnail.repeat(2) + '<div role="progressbar"></div>'
            );
            send.disabled = true;
            event.preventDefault();
        });
        composer.addEventListener('paste', handle);
        const result = vi.fn();
        const pending = attach([sample, { ...sample, name: '2.png' }]).then(result);
        await vi.advanceTimersByTimeAsync(900);
        expect(result).not.toHaveBeenCalled();
        expect(handle).toHaveBeenCalledOnce();
        const { target, clipboardData } = handle.mock.calls[0][0];
        expect(target).toBe(composer.firstElementChild);
        expect(clipboardData.files.map((file) => [file.name, file.size, file.type])).toEqual([
            ['sample.png', 3, 'image/png'],
            ['2.png', 3, 'image/png'],
        ]);
        composer.querySelector('[role="progressbar"]').remove();
        await vi.advanceTimersByTimeAsync(900);
        expect(result).not.toHaveBeenCalled();
        send.disabled = false;
        await vi.advanceTimersByTimeAsync(900);
        await pending;
        expect(result).toHaveBeenCalledWith(true);
        expect(submitWebPrompt()).toBe('sent');
    });
    it('does not paste if a draft appears on focus or the account changes', async () => {
        const editor = document.querySelector('[role=textbox]');
        const paste = vi.fn();
        editor.onpaste = paste;
        history.replaceState({}, '', '/u/1/app');
        expect(await attach([sample])).toBe(false);
        history.replaceState({}, '', '/app');
        editor.onfocus = () => {
            editor.textContent = 'restored';
        };
        expect(await attach([sample])).toBe(false);
        expect(editor.textContent).toBe('restored');
        expect(paste).not.toHaveBeenCalled();
    });
    it('does not send when a previously verified upload is replaced', async () => {
        const composer = document.querySelector('input-area-v2');
        composer.addEventListener('paste', () =>
            composer.insertAdjacentHTML('beforeend', thumbnail)
        );
        const pending = attach([sample]);
        await vi.advanceTimersByTimeAsync(850);
        expect(await pending).toBe(true);
        composer.querySelector('uploader-file-preview').outerHTML = thumbnail;
        expect(submitWebPrompt()).toBe('attachment');
    });
    it.each([
        [],
        [sample, { ...sample, base64: 'https://example.com/image.png' }],
        [{ ...sample, type: 'text/plain' }],
        [{ ...sample, base64: 'data:image/png;base64,?' }],
        [null],
        Array(11).fill(sample),
    ])('rejects malformed or incomplete image batches before paste %#', async (...items) => {
        const onPaste = vi.fn();
        document.body.addEventListener('paste', onPaste, { once: true });
        expect(await attach(items)).toBe(false);
        expect(onPaste).not.toHaveBeenCalled();
        document.body.removeEventListener('paste', onPaste);
    });
    it('rejects a previous conversation, an invisible editor or a draft attachment', async () => {
        history.replaceState({}, '', '/app/old');
        expect(await attach([sample])).toBe(false);
        history.replaceState({}, '', '/app');
        document.querySelector('input-area-v2').hidden = true;
        expect(await attach([sample])).toBe(false);
        document.querySelector('input-area-v2').hidden = false;
        document.querySelector('input-area-v2').insertAdjacentHTML('beforeend', thumbnail);
        expect(await attach([sample])).toBe(false);
    });
    it('rejects an upload failure even when the page has created a preview', async () => {
        const composer = document.querySelector('input-area-v2');
        composer.addEventListener('paste', () =>
            composer.insertAdjacentHTML('beforeend', thumbnail)
        );
        const pending = attach([sample]);
        await vi.advanceTimersByTimeAsync(210);
        document.body.insertAdjacentHTML('beforeend', '<div role="alert">上传失败</div>');
        await vi.advanceTimersByTimeAsync(250);
        expect(await pending).toBe(false);
    });
    it('times out with a partial batch even when one file has nested preview elements', async () => {
        const composer = document.querySelector('input-area-v2');
        composer.addEventListener('paste', () =>
            composer.insertAdjacentHTML('beforeend', thumbnail)
        );
        const pending = attach([sample, sample]);
        await vi.advanceTimersByTimeAsync(31000);
        expect(await pending).toBe(false);
    });
});
