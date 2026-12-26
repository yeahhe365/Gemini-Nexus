// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://gemini.google.com/u/2/app/current"}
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
        expect(readVisibleGeminiReply()).toEqual({ ...empty, hasImage: true });
        document.body.innerHTML = turn(image) + '<button aria-label="停止生成"></button>';
        expect(readVisibleGeminiReply()).toEqual({ ...empty, hasImage: true });
        document.body.lastElementChild.remove();
        expect(readVisibleGeminiReply()).toMatchObject({
            ...empty,
            done: true,
            hasImage: true,
            images: [expect.stringContaining('googleusercontent.com')],
        });
    });

    it('ignores previous images, hidden images, busy placeholders and unrelated icons', () => {
        const image =
            '<generated-image><img src="https://lh3.googleusercontent.com/output"></generated-image>';
        document.body.innerHTML =
            turn(image) + turn(`<div hidden>${image}</div><img src="avatar.png">`);
        expect(readVisibleGeminiReply()).toEqual(empty);
        document.body.innerHTML = turn(`<div aria-busy="true">${image}</div>`);
        expect(readVisibleGeminiReply()).toEqual({ ...empty, hasImage: true });
        document.body.innerHTML = turn(
            '<img src="https://example.org/gg-dl/output"><img src="https://lh3.googleusercontent.com/avatar">'
        );
        expect(readVisibleGeminiReply()).toEqual(empty);
    });

    it.each(['Copy response', 'Good response', '复制回答', '赞同', '答得好', '答得不好'])(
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

    it('finishes when audio is playing and the response toolbar is waiting for hover', () => {
        const footer =
            '<message-actions style="opacity:0"><copy-button><button aria-label="复制回复内容"></button></copy-button></message-actions>';
        document.body.innerHTML =
            turn('finished', footer) + '<button aria-label="停止收听"></button>';
        expect(readVisibleGeminiReply()).toEqual({ ...empty, done: true, text: 'finished' });
        document.querySelector('message-actions').hidden = true;
        expect(readVisibleGeminiReply().done).toBe(false);
        document.body.innerHTML =
            turn('partial', footer) + '<button aria-label="停止回答"></button>';
        expect(readVisibleGeminiReply().done).toBe(false);
        document.querySelector('model-response').style.opacity = '0';
        expect(readVisibleGeminiReply()).toEqual(empty);
    });

    it('recognizes Chinese model usage notices before a response', () => {
        const message = '您已达到 4 Hydrogen 使用上限';
        document.body.innerHTML = `<div class="response-error">${message}</div>`;
        expect(readVisibleGeminiReply()).toEqual({ ...empty, error: message });
    });

    it('verifies only the query paragraphs after a tab switch and pins the chat URL', () => {
        const read = Function(`return (${readVisibleGeminiReply.toString()})`)();
        const expected = { prompt: 'first\n\nlast line', accountIndex: '2' };
        const path = '/u/2/app/current';
        const question = `<user-query><div class="query-text"><h5 class="cdk-visually-hidden">screen reader copy</h5>
            <p class="query-text-line">first</p><p class="query-text-line"><br></p><p class="query-text-line">last&nbsp;line</p>
            <button>收起</button></div></user-query>`;
        document.body.innerHTML = question + turn('translated');
        expect(read(expected)).toEqual({ ...empty, text: 'translated', done: true, path });
        expect(read({ ...expected, prompt: 'different' })).toBeNull();
        expect(read({ ...expected, path: '/u/2/app/another' })).toBeNull();
        expect(read({ ...expected, accountIndex: '1' })).toBeNull();
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div role="textbox" contenteditable="true">new draft</div>'
        );
        expect(read(expected)).toBeNull();
        document.body.innerHTML = question + turn('translated') + question + turn('other');
        expect(read(expected)).toBeNull();
        document.body.innerHTML = question + `<div>${turn('other')}</div>`;
        expect(read(expected)).toBeNull();
        document.body.innerHTML = turn('unrelated');
        expect(read(expected)).toBeNull();
        document.body.innerHTML = '';
        expect(read(expected)).toEqual({ ...empty, path });
    });

    it('waits for the saved question before returning a reply rendered first', () => {
        const path = '/u/2/app/current';
        const expected = { accountIndex: '2', path, prompt: 'match me' };
        document.body.innerHTML =
            '<user-query><div class="query-text"></div></user-query>' + turn('ready');
        expect(readVisibleGeminiReply(expected)).toEqual({ ...empty, path });
        document.querySelector('.query-text').innerHTML = '<p class="query-text-line">match me</p>';
        expect(readVisibleGeminiReply(expected)).toEqual({
            ...empty,
            path,
            text: 'ready',
            done: true,
        });
        expect(readVisibleGeminiReply({ ...expected, prompt: 'different' })).toBeNull();
    });
    it('flags temporary and mixed image answers during a prompt-verified read', () => {
        const expected = { accountIndex: '2', path: '/u/2/app/current', prompt: 'draw' };
        document.body.innerHTML =
            '<temporary-chat-header></temporary-chat-header><user-query><div class="query-text"><p class="query-text-line">draw</p></div></user-query>' +
            turn(
                'caption<generated-image><img src="https://lh3.googleusercontent.com/output"></generated-image>'
            );
        expect(readVisibleGeminiReply(expected)).toMatchObject({
            text: 'caption',
            done: true,
            hasImage: true,
            temporary: true,
        });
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

describe('visible generated images', () => {
    const base = 'https://lh3.googleusercontent.com/';
    const read = () => readVisibleGeminiReply().images || [];
    it('excludes image processing overlays but keeps the same words in the actual answer', () => {
        document.body.innerHTML = turn(
            '<p>Processing...</p><generated-image><img src="https://lh3.googleusercontent.com/output"><div data-gwr-processing-overlay="true">Processing...</div></generated-image>'
        );
        expect(readVisibleGeminiReply()).toEqual({
            ...empty,
            done: true,
            text: 'Processing...',
            hasImage: true,
            images: [base + 'output'],
        });
    });
    it('waits for the image URL even after the caption and buttons appear', () => {
        const injected = Function(`return (${readVisibleGeminiReply.toString()})`)();
        document.body.innerHTML = turn('caption<generated-image><img></generated-image>');
        expect(injected()).toEqual({ ...empty, text: 'caption', hasImage: true });
        document.querySelector('img').src = base + 'output';
        expect(injected()).toEqual({
            ...empty,
            done: true,
            text: 'caption',
            hasImage: true,
            images: [base + 'output'],
        });
    });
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
        ${copy}</model-response><model-response hidden>${thumb(base + 'gg-dl/ignored')}</model-response>`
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
        document.body.innerHTML = `<model-response><div class="generated-image-container">${sources.map(thumb).join('')}</div>${copy}</model-response>`;
        expect(read()).toEqual([base + 'normal']);
    });
    it('reads the section-based turn markup used by the current Gemini UI', () => {
        document.body.innerHTML = `
            <section data-test-id="user-query"><div data-testid="user-prompt-content"><p>你好</p></div></section>
            <section data-test-id="model-response" data-turn-status="settled">
                <div data-inline-copy-host=""><div><p>第一段</p></div><div><p>第二段</p></div></div>
                <div role="toolbar" data-testid="chat-response-action-bar" style="opacity:0">
                    <button aria-label="答得好"></button><button aria-label="复制回答"></button>
                </div>
            </section>`;
        expect(readVisibleGeminiReply()).toEqual({
            ...empty,
            text: '第一段\n\n第二段',
            done: true,
        });
        document.querySelector('[data-turn-status]').removeAttribute('data-turn-status');
        expect(readVisibleGeminiReply()).toEqual({
            ...empty,
            text: '第一段\n\n第二段',
            done: true,
        });
    });
    it('keeps reading the current turn while data-turn-status is not settled', () => {
        document.body.innerHTML = `
            <section data-test-id="user-query"><div data-testid="user-prompt-content"><p>你好</p></div></section>
            <section data-test-id="model-response" data-turn-status="streaming">
                <div data-inline-copy-host=""><p>部分</p></div>
            </section>`;
        expect(readVisibleGeminiReply()).toEqual({ ...empty, text: '部分' });
    });
    it('verifies the displayed prompt paragraphs of the current Gemini UI', () => {
        const expected = {
            accountIndex: '2',
            path: '/u/2/app/current',
            prompt: 'first\n- item\n\nlast line',
        };
        document.body.innerHTML = `
            <section data-test-id="user-query"><div data-testid="user-prompt-content">
                <p>first</p><p>\u200b- item</p><p>&nbsp;</p><p>last&nbsp;line</p>
            </div></section>
            <section data-test-id="model-response" data-turn-status="settled">
                <div data-inline-copy-host=""><p>answer</p></div>
                <div role="toolbar" data-testid="chat-response-action-bar"><button aria-label="复制回答"></button></div>
            </section>`;
        expect(readVisibleGeminiReply(expected)).toEqual({
            ...empty,
            path: expected.path,
            text: 'answer',
            done: true,
        });
        expect(
            readVisibleGeminiReply({ ...expected, prompt: 'first\n- item\nlast line' })
        ).toBeNull();
    });
});
