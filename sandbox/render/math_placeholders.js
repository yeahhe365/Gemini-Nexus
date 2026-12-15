import { escapeHtml } from '../../shared/utils/escape.js';

// Tokenize formulas inside Markdown prose. Marked consumes code spans, fences and
// link URLs separately, so their source reaches highlighting and copy unchanged.
const DISPLAY_MATH = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\$\$([\s\S]+?)\\\$\$)/;
const INLINE_MATH = /^(?:\$([^$\n`]+?)(?<!\\)\$|\\\(([\s\S]+?)\\\)|\\\$([^$`]+?)\\\$)/;

function mathToken(source, block = false) {
    const display = DISPLAY_MATH.exec(source);
    const match = display || (!block && INLINE_MATH.exec(source));
    if (!match) return;
    const [raw, ...groups] = match;
    if (block && raw.length < source.length && source[raw.length] !== '\n') return;
    // A dollar before the next price or formula is its opener. Keep the
    // amount in a separate text node so KaTeX cannot pair the dollars again.
    const amount = !display && /^\\?\$\d+(?:,\d{3})*(?:\.\d+)?/.exec(raw)?.[0];
    if (
        amount &&
        /[a-z0-9(\\{+-]/i.test(source[raw.length] || '') &&
        /^\s*(?:[，。；、,;:.：\p{Script=Han}]|[-–—~]\s*\\?\$$|(?:and|or|to|through)\b)/iu.test(
            raw.slice(amount.length)
        )
    ) {
        return { type: 'price', raw: amount, text: amount.replace('\\', '') };
    }
    const delimiter = display ? '$$' : '$';
    return { type: 'math', raw, text: delimiter + groups.find(Boolean) + delimiter };
}

export const MathPlaceholderProtector = {
    block: [(source) => mathToken(source, true)],
    inline: [(source) => mathToken(source)],
    startBlock: [(source) => source.search(/(?<=\n)(?:\\?\$\$|\\\[)/)],
    startInline: [(source) => source.search(/[$\\]/)],
    renderers: {
        math: ({ text }) => escapeHtml(text),
        price: ({ text }) => '<span>' + escapeHtml(text) + '</span>',
    },
    childTokens: {},
};

export function renderMessageMath(element) {
    if (typeof renderMathInElement !== 'function' || !/[$\\]/.test(element.textContent || ''))
        return;
    try {
        renderMathInElement(element, {
            delimiters: [
                { left: '$$', right: '$$', display: true },
                { left: '$', right: '$', display: false },
                { left: '\\(', right: '\\)', display: false },
                { left: '\\[', right: '\\]', display: true },
            ],
            throwOnError: false,
        });
    } catch (error) {
        // Keep the rendered message if KaTeX cannot enhance it.
        console.error('[Gemini Nexus] Math rendering failed', error);
    }
}
