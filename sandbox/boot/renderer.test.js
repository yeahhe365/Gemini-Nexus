// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Marked } from 'marked';
import katex from 'katex';
import renderMathInElement from 'katex/contrib/auto-render';
import { initRendererMode } from './renderer.js';
import { ensureMarkdownDependencies } from './loader.js';

const mockIds = vi.hoisted(() => ({
    next: 1,
}));

vi.mock('./loader.js', () => ({
    ensureMarkdownDependencies: vi.fn(),
    loadLibs: vi.fn(),
}));

vi.mock('../../shared/utils/index.js', () => ({
    createPrefixedId: (prefix) => `${prefix}_${mockIds.next++}`,
    getHighResImageUrl: (url) => `${url}?highres=1`,
}));

describe('renderer mode', () => {
    beforeEach(() => {
        mockIds.next = 1;
        document.body.innerHTML = '<p>old ui</p>';
        vi.clearAllMocks();
        ensureMarkdownDependencies.mockResolvedValue(true);
    });

    async function flushRenderer() {
        await Promise.resolve();
        await Promise.resolve();
    }

    it('renders every generated image and returns a fetch task for each one', async () => {
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        const event = new MessageEvent('message', {
            data: {
                action: 'RENDER',
                reqId: 7,
                text: 'done',
                images: [
                    { url: 'https://example.test/one.png', alt: 'one' },
                    {
                        url: 'https://example.test/two.png',
                        alt: 'two" onerror="alert(1)',
                    },
                ],
            },
        });
        Object.defineProperty(event, 'source', {
            value: window.parent,
        });

        initRendererMode();
        window.dispatchEvent(event);
        await flushRenderer();

        expect(postMessage).toHaveBeenCalledTimes(1);
        const [payload] = postMessage.mock.calls[0];
        const html = document.createElement('div');
        html.innerHTML = payload.html;

        expect(payload.reqId).toBe(7);
        expect(html.querySelectorAll('.generated-image')).toHaveLength(2);
        expect(html.querySelector('.generated-image[onerror]')).toBeNull();
        expect(payload.fetchTasks).toEqual([
            {
                reqId: expect.stringMatching(/^gen_img_/),
                url: 'https://example.test/one.png?highres=1',
            },
            {
                reqId: expect.stringMatching(/^gen_img_/),
                url: 'https://example.test/two.png?highres=1',
            },
        ]);
        postMessage.mockRestore();
    });

    it('renders math in prose while leaving toolbar code and links intact', async () => {
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        vi.stubGlobal('marked', new Marked());
        vi.stubGlobal('katex', katex);
        vi.stubGlobal('renderMathInElement', renderMathInElement);
        try {
            initRendererMode();
            const text = '`$A $B`\n\n$$a < b$$\n\n[link](https://example.test/$list/$id)';
            window.dispatchEvent(
                new MessageEvent('message', {
                    source: window.parent,
                    data: { action: 'RENDER', reqId: 11, text },
                })
            );
            await flushRenderer();
            const content = document.createElement('div');
            content.innerHTML = postMessage.mock.calls[0][0].html;
            expect(content.querySelector('code').textContent).toBe('$A $B');
            expect(content.querySelector('.katex-display annotation').textContent).toBe('a < b');
            expect(content.querySelector('a').href).toBe('https://example.test/$list/$id');
        } finally {
            postMessage.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it('ignores non-object renderer messages', () => {
        initRendererMode();

        expect(() => {
            window.dispatchEvent(new MessageEvent('message', { data: null }));
        }).not.toThrow();
    });

    it('waits for Markdown dependencies before rendering toolbar results', async () => {
        let resolveDependencies;
        ensureMarkdownDependencies.mockReturnValue(
            new Promise((resolve) => {
                resolveDependencies = resolve;
            })
        );
        globalThis.marked = {
            parse: vi.fn(() => '<h3>Rendered</h3>'),
        };
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        const event = new MessageEvent('message', {
            data: {
                action: 'RENDER',
                reqId: 8,
                text: '### Rendered',
            },
        });
        Object.defineProperty(event, 'source', {
            value: window.parent,
        });

        initRendererMode();
        window.dispatchEvent(event);
        await flushRenderer();

        expect(postMessage).not.toHaveBeenCalled();

        resolveDependencies(true);
        await flushRenderer();
        await flushRenderer();

        expect(postMessage).toHaveBeenCalledTimes(1);
        expect(postMessage.mock.calls[0][0]).toMatchObject({
            action: 'RENDER_RESULT',
            html: '<h3>Rendered</h3>',
            reqId: 8,
        });

        postMessage.mockRestore();
        delete globalThis.marked;
    });

    it('ignores renderer messages from a foreign source', async () => {
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        const event = new MessageEvent('message', {
            data: { action: 'RENDER', reqId: 9, text: 'hello' },
        });
        Object.defineProperty(event, 'source', {
            value: {},
        });

        initRendererMode();
        window.dispatchEvent(event);
        await flushRenderer();

        expect(postMessage).not.toHaveBeenCalled();
        postMessage.mockRestore();
    });

    it('returns escaped text when rendering fails instead of raw html', async () => {
        globalThis.marked = {
            parse: () => {
                throw new Error('boom');
            },
        };
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        const event = new MessageEvent('message', {
            data: {
                action: 'RENDER',
                reqId: 10,
                text: '<img src=x onerror="alert(1)">',
            },
        });
        Object.defineProperty(event, 'source', {
            value: window.parent,
        });

        initRendererMode();
        window.dispatchEvent(event);
        await flushRenderer();
        await flushRenderer();

        expect(postMessage).toHaveBeenCalledTimes(1);
        const [payload] = postMessage.mock.calls[0];
        expect(payload.reqId).toBe(10);
        const html = document.createElement('div');
        html.innerHTML = payload.html;
        expect(html.querySelector('[onerror]')).toBeNull();
        expect(payload.html).toContain('&lt;img');

        postMessage.mockRestore();
        errorSpy.mockRestore();
        delete globalThis.marked;
    });
});
