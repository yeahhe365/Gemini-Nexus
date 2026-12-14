// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://gemini.google.com/app"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachVisibleGeminiImages, readVisibleGeminiImages } from './web_visible_media.js';

const sample = { base64: 'data:image/png;base64,AAEC', name: 'sample.png', type: 'image/png' };
const attach = Function(`return (${attachVisibleGeminiImages.toString()})`)();
const read = Function(`return (${readVisibleGeminiImages.toString()})`)();
const thumbnail =
    '<uploader-file-preview><div data-test-id="image-preview"></div></uploader-file-preview>';

beforeEach(() => {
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
    document.body.innerHTML =
        '<input-area-v2><div role="textbox" contenteditable="true"></div><button aria-label="Send message"></button></input-area-v2>';
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

describe('visible Gemini attachment paste', () => {
    it('pastes just the supplied files once and waits for visible upload progress to finish', async () => {
        history.replaceState({}, '', '/u/1/app?hl=en');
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

describe('visible generated images', () => {
    const base = 'https://lh3.googleusercontent.com/';
    const thumb = (source) => `<img src="${source}">`;
    it('ignores history, collapsed replies, controls and uploaded thumbnails', () => {
        document.body.innerHTML = `<model-response>${thumb(base + 'gg-dl/old')}</model-response><user-query>new</user-query>`;
        expect(read()).toEqual([]);
        document.body.insertAdjacentHTML(
            'beforeend',
            `<model-response>
          ${thumb(base + 'avatar')}
          <generated-image>${thumb(base + 'output')}${thumb(base + 'output')}<div class="generated-image-controls">${thumb(base + 'controls')}</div></generated-image>
          <div class="avatar">${thumb(base + 'gg-dl/avatar')}</div>
          <uploader-file-preview>${thumb(base + 'gg-dl/input')}</uploader-file-preview>
          <div style="display:none">${thumb(base + 'gg-dl/hidden')}</div>
          ${thumb(base + 'image_generation_content/photo')}
        </model-response><model-response hidden>${thumb(base + 'gg-dl/ignored')}</model-response>`
        );
        expect(read()).toEqual([base + 'output', base + 'image_generation_content/photo']);
    });
    it('only accepts secure Google user content destinations', () => {
        const sources = [
            'http://lh3.googleusercontent.com/gg-dl/demo',
            'https://lh3.googleusercontent.com.evil.test/x',
            'https://evilgoogleusercontent.com/x',
            'https://name@lh3.googleusercontent.com/x',
            'https://lh3.googleusercontent.com:8080/x',
            'data:image/png;base64,AAEC',
            'blob:https://gemini.google.com/example',
            '/app/relative',
            base + 'normal',
        ];
        document.body.innerHTML = `<model-response><div class="generated-image-container">${sources.map(thumb).join('')}</div></model-response>`;
        expect(read()).toEqual([base + 'normal']);
    });
});
