// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { readVisibleGeminiReply } from './web_visible_reply.js';

const empty = { text: '', done: false, error: null };
const copy = '<button data-test-id="copy-button">Copy</button>';
function turn(body, footer = copy) {
    return `<model-response><message-content><div class="markdown">${body}</div></message-content>${footer}</model-response>`;
}

describe('reading the visible Gemini answer', () => {
    beforeEach(() => {
        document.body.replaceChildren();
    });

    it('runs without module scope and returns no data before a response', () => {
        const injected = Function(`return (${readVisibleGeminiReply.toString()})`)();
        expect(injected()).toEqual(empty);
        document.body.innerHTML = turn('old') + '<user-query>new question</user-query>';
        expect(injected()).toEqual(empty);
    });

    it('only uses the most recent visible response and its own action bar', () => {
        document.body.innerHTML =
            turn('old') + turn('new', '') + `<aside hidden>${turn('hidden')}</aside>`;
        expect(readVisibleGeminiReply()).toEqual({ ...empty, text: 'new' });
        document.querySelectorAll('model-response')[1].insertAdjacentHTML('beforeend', copy);
        expect(readVisibleGeminiReply()).toEqual({ text: 'new', done: true, error: null });
    });

    it('does not expose hidden body content, thought panels or local toolbars', () => {
        document.body.innerHTML = `<model-response><model-thoughts><message-content>thinking</message-content></model-thoughts>
            <message-content><p>Hello<span hidden>hidden</span><span aria-hidden="true">hidden</span></p>
            <p style="display:none">draft</p><pre><code>ok<span hidden>draft</span></code></pre>
            <button>Copy</button><details><div>secret</div></details></message-content>
            <message-content aria-hidden="true">another</message-content>${copy}</model-response>`;
        expect(readVisibleGeminiReply()).toEqual({
            text: 'Hello\n\n```\nok\n```',
            done: true,
            error: null,
        });
    });

    it.each([
        '<button data-test-id="stop-button"></button>',
        '<button aria-label="Stop response"></button>',
        '<button aria-label="停止生成"></button>',
        '<button class="stop-response"></button>',
    ])('keeps streaming with a visible stop control %s', (stop) => {
        document.body.innerHTML = turn('partial') + stop;
        expect(readVisibleGeminiReply()).toEqual({ ...empty, text: 'partial' });
        document.body.lastElementChild.hidden = true;
        expect(readVisibleGeminiReply().done).toBe(true);
    });

    it('rejects busy, empty and actionless response states', () => {
        document.body.innerHTML = turn('');
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = turn('<div aria-busy="true">partial</div>');
        expect(readVisibleGeminiReply().done).toBe(false);
        document.body.innerHTML = turn(
            `<code-block>${copy}<pre>code</pre></code-block>`,
            '<button aria-label="Copy response" disabled></button>'
        );
        expect(readVisibleGeminiReply().done).toBe(false);
    });

    it.each([
        '<generated-image><img src="https://lh3.googleusercontent.com/output"></generated-image>',
        '<div class="generated-image-container"><img src="https://lh3.googleusercontent.com/output"></div>',
        '<div data-test-id="generated-image"><img src="https://lh3.googleusercontent.com/output"></div>',
        '<img src="https://lh3.googleusercontent.com/gg-dl/output">',
        '<img src="https://lh3.googleusercontent.com/image_generation_content/output">',
    ])('completes an image-only answer after generation stops and actions appear %s', (image) => {
        document.body.innerHTML = turn(image, '');
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = turn(image) + '<button aria-label="停止生成"></button>';
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.lastElementChild.remove();
        expect(readVisibleGeminiReply()).toEqual({ ...empty, done: true });
    });

    it('ignores previous images, hidden images, busy placeholders and unrelated icons', () => {
        const image =
            '<generated-image><img src="https://lh3.googleusercontent.com/output"></generated-image>';
        document.body.innerHTML =
            turn(image) + turn(`<div hidden>${image}</div><img src="avatar.png">`);
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = turn(`<div aria-busy="true">${image}</div>`);
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = turn(
            '<img src="https://example.org/gg-dl/output"><img src="https://lh3.googleusercontent.com/avatar">'
        );
        expect(readVisibleGeminiReply()).toEqual(empty);
    });

    it.each(['Copy response', 'Good response', '复制回答', '赞同'])(
        'recognizes a visible feedback/copy action %s',
        (label) => {
            document.body.innerHTML = turn('finished', `<button aria-label="${label}"></button>`);
            expect(readVisibleGeminiReply()).toEqual({ text: 'finished', done: true, error: null });
        }
    );

    it('distinguishes visible errors from examples in answers or prompts', () => {
        document.body.innerHTML = `<user-query><div role="alert">Something went wrong</div></user-query>${turn('<div role="alert">出了点问题</div>')}`;
        expect(readVisibleGeminiReply()).toEqual({ text: '出了点问题', error: null, done: true });
        document.body.innerHTML =
            '<div hidden role="alert">Something went wrong</div><div role="alert">Copied</div>';
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = '<div role="alert">Something went wrong. Please try again.</div>';
        expect(readVisibleGeminiReply()).toEqual({
            ...empty,
            error: 'Something went wrong. Please try again.',
        });
        document.body.innerHTML =
            '<model-response><div class="response-error">发生了错误，请稍后重试。</div></model-response>';
        expect(readVisibleGeminiReply()).toEqual({ ...empty, error: '发生了错误，请稍后重试。' });
    });

    it('leaves blank lines and nested fences in source code intact', () => {
        document.body.innerHTML = turn('<pre>line 1\n\n\nline 4\n```</pre>');
        expect(readVisibleGeminiReply().text).toBe('````\nline 1\n\n\nline 4\n```\n````');
    });

    it('retains readable lists, code, safe links and tables in Markdown', () => {
        document.body.innerHTML = turn(
            '<h3>Title</h3><ol start="2"><li>A</li><li>B</li></ol><pre><code class="language-js">x\n  y</code></pre><p><a href="https://example.org">docs</a> <a href="javascript:void(0)">label</a></p><table><tr><th>X</th><th>Y</th></tr><tr><td>A</td><td>B</td></tr></table>'
        );
        expect(readVisibleGeminiReply().text).toBe(
            '### Title\n\n2. A\n3. B\n\n```js\nx\n  y\n```\n\n[docs](<https://example.org/>) label\n\n| X | Y |\n| --- | --- |\n| A | B |'
        );
    });
});
