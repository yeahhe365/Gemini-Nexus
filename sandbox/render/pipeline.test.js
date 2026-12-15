// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Marked } from 'marked';
import hljs from 'highlight.js/lib/common';
import renderMathInElement from 'katex/contrib/auto-render';
import { configureMarkdown } from './config.js';
import { renderContent } from './content.js';
import { transformMarkdown } from './pipeline.js';

describe('transformMarkdown sanitization', () => {
    afterEach(() => {
        delete globalThis.marked;
    });

    it('removes scriptable HTML emitted by Markdown rendering', () => {
        globalThis.marked = {
            parse() {
                return [
                    '<p>hello</p>',
                    '<img src="x" onerror="alert(1)">',
                    '<a href="javascript:alert(1)" onclick="alert(2)">bad</a>',
                    '<script>alert(3)</script>',
                ].join('');
            },
        };

        const html = transformMarkdown('ignored');

        expect(html).toContain('<p>hello</p>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('onerror');
        expect(html).not.toContain('onclick');
        expect(html).not.toContain('javascript:');
    });

    it('escapes raw text while Markdown dependencies are unavailable', () => {
        const html = transformMarkdown('<img src=x onerror=alert(1)>');

        expect(html).toBe('&lt;img src=x onerror=alert(1)&gt;');
    });

    it('falls back to escaped text when Markdown parsing throws', () => {
        globalThis.marked = {
            parse() {
                throw new Error('boom');
            },
        };
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        const html = transformMarkdown('<img src=x onerror=alert(1)>');

        expect(html).toBe('&lt;img src=x onerror=alert(1)&gt;');
        errorSpy.mockRestore();
    });
});

describe('mixed Markdown and math', () => {
    afterEach(() => vi.unstubAllGlobals());

    function render(text) {
        vi.stubGlobal('marked', new Marked());
        vi.stubGlobal('hljs', hljs);
        vi.stubGlobal('renderMathInElement', renderMathInElement);
        configureMarkdown();
        const content = document.createElement('div');
        renderContent(content, text, 'ai');
        return content;
    }

    it('keeps block math in display mode and inline formulas in the paragraph', () => {
        const content = render(
            '$$a < b$$\n\n\\[x_i^2\\]\n\n\\$$z\\$$\n\n$y$ and \\(x\\) and \\$e\\$'
        );
        expect(content.querySelectorAll('.katex-display')).toHaveLength(3);
        expect([...content.querySelectorAll('annotation')].map((node) => node.textContent)).toEqual(
            ['a < b', 'x_i^2', 'z', 'y', 'x', 'e']
        );
    });

    it('does not merge separate code spans or alter highlighted and unfinished code fences', () => {
        const source = String.raw`const match = /\[x\]/;`;
        const content = render(
            ['`$A` and `$B`', '```js', source, '```', '~~~js', source].join('\n')
        );
        expect([...content.querySelectorAll('code')].map((node) => node.textContent)).toEqual([
            '$A',
            '$B',
            source,
            source,
        ]);
    });

    it('keeps multi-line formulas together after prose and a price next to code literal', () => {
        const content = render('Cost $10 in `$A`\n$$\nx\n- y\n$$');
        expect(content.querySelector('code')?.textContent).toBe('$A');
        expect(content.querySelector('.katex-display annotation')?.textContent.trim()).toBe(
            'x\n- y'
        );
        expect(content.querySelector('ul')).toBeNull();
    });

    it.each(['$10 and $20', '$9.99–$15.50', '$1,000、$2,000、$3,000'])(
        'keeps prices literal in example %#',
        (text) => {
            const content = render(text);
            expect(content.querySelector('.katex')).toBeNull();
            expect(content.textContent.trim()).toBe(text);
        }
    );

    it('keeps price ranges separate from nearby formulas and code', () => {
        const content = render('$10 至 $20，方程 $x+1$，$2 + 3 = 5$，$10$，`$10 and $20`');
        expect(content.textContent.startsWith('$10 至 $20，方程 ')).toBe(true);
        expect([...content.querySelectorAll('annotation')].map((node) => node.textContent)).toEqual(
            ['x+1', '2 + 3 = 5', '10']
        );
        expect(content.querySelector('code')?.textContent).toBe('$10 and $20');
    });

    it('recognizes Chinese price punctuation without spaces and keeps numeric math', () => {
        const content = render('$10至$20，方程$x+1$，$2 + 3 $，$1,2,3$。');
        expect(content.textContent.startsWith('$10至$20，方程')).toBe(true);
        expect(
            [...content.querySelectorAll('annotation')].map((node) => node.textContent.trim())
        ).toEqual(['x+1', '2 + 3', '1,2,3']);
    });

    it('does not overwrite literal placeholder examples in long answers', () => {
        const text =
            '@@MATH_BLOCK_0@@ ' + Array.from({ length: 300 }, (_, i) => `$x_{${i}}$`).join(' ');
        vi.stubGlobal('marked', new Marked());
        expect(transformMarkdown(text)).toContain(text);
    });
});
