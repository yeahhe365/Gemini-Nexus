/** Runs in the extension's isolated world via chrome.scripting.executeScript. */
export function readVisibleGeminiReply(expected = null) {
    const visibility = new WeakMap();
    // The answer toolbar can stay transparent until hover in a background tab.
    // Ignore only its animation, never opacity on the actual answer or on its ancestors.
    const toolbarVisibility = new WeakMap();
    const visible = (el) => isShown(el, false);
    function isShown(el, toolbar) {
        if (!el) return true;
        const cache = toolbar ? toolbarVisibility : visibility;
        if (cache.has(el)) return cache.get(el);
        const style = getComputedStyle(el);
        const shown =
            !el.matches(
                '[hidden], [inert], [aria-hidden="true"], .visually-hidden, .cdk-visually-hidden'
            ) &&
            style.display !== 'none' &&
            !['hidden', 'collapse'].includes(style.visibility) &&
            style.contentVisibility !== 'hidden' &&
            (style.opacity !== '0' ||
                (toolbar &&
                    el.closest(
                        'message-actions, .message-actions, [data-testid="chat-response-action-bar"]'
                    ))) &&
            !(el.parentElement?.matches('details:not([open])') && !el.matches('summary')) &&
            isShown(el.parentElement, toolbar);
        cache.set(el, shown);
        return shown;
    }
    // Gemini moved from <user-query>/<model-response> elements to sections that
    // carry the same names as data-test-id values. Accept both.
    const querySelector = 'user-query, [data-test-id="user-query"]';
    const responseSelector = 'model-response, [data-test-id="model-response"]';
    const turnSelector = `${querySelector}, ${responseSelector}`;
    const shown = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
    const empty = { text: '', done: false, error: null };
    // SPA navigation can change the chat without changing the document. A second
    // tab or a user-activated translation must also match the exact submitted turn.
    if (expected) {
        const path = location.pathname.replace(/\/$/, '');
        const route = path.match(/^\/(?:u\/(\d+)\/)?app(?:\/([\w-]+))?$/);
        if (
            window !== window.top ||
            location.origin !== 'https://gemini.google.com' ||
            !route ||
            (route[1] || '0') !== expected.accountIndex ||
            (expected.path && expected.path !== path)
        )
            return null;

        if (route[2]) empty.path = path;
        if (shown(document, 'temporary-chat-header, [data-test-id="temporary-chat-header"]').length)
            empty.temporary = true;
    }
    if (expected?.prompt) {
        const turns = document.querySelectorAll(turnSelector);
        const [query, response] = turns;
        if (
            turns.length > 2 ||
            (query && !query.matches(querySelector)) ||
            (response &&
                (!response.matches(responseSelector) || response.parentNode !== query.parentNode))
        )
            return null;
        if (query) {
            // Gemini repeats the entire prompt in a screen-reader heading and adds
            // expand/copy buttons. Only the displayed paragraphs belong to the prompt.
            const normalize = (s) =>
                s
                    .replace(/\r\n?/g, '\n')
                    .replace(/\u00a0/g, ' ')
                    .replace(/\u200b/g, '')
                    .split('\n')
                    .map((line) => line.replace(/[ \t]+$/, ''))
                    .join('\n');
            // The current UI renders each line as its own paragraph, turning blank
            // lines into &nbsp; and prefixing list-like lines with a zero-width
            // space. The older Quill UI used .query-text-line elements.
            const content = query.querySelector('[data-testid="user-prompt-content"]');
            const lines = content
                ? Array.from(content.querySelectorAll('p'))
                : Array.from(query.querySelectorAll('.query-text .query-text-line'));
            const text = lines.map((line) => line.textContent).join('\n');
            // The saved answer may render before the question's paragraphs.
            if (!text) return empty;
            if (normalize(text) !== normalize(expected.prompt)) return null;
            if (!visible(query)) return empty;
            const editor = document.querySelector('[role="textbox"][contenteditable="true"]');
            if (editor && /[^\s\u200b]/.test(editor.textContent)) return null;
        } else return empty;
    }
    const lastTurn = shown(document, turnSelector).at(-1);
    const reply = lastTurn?.matches(responseSelector) ? lastTurn : null;
    const answer =
        'message-content, .model-response-text, .markdown, .markdown-main-panel, [data-test-id="model-response-text"], [data-inline-copy-host]';
    const controls =
        'button, [role="button"], message-actions, .message-actions, .response-container-footer';
    const ignored = `${controls}, mat-icon, svg, style, script, noscript, template, model-thoughts, thoughts-container, [data-gwr-processing-overlay]`;

    function render(node, literal = false) {
        if (node.nodeType === Node.TEXT_NODE) {
            if (literal) return node.nodeValue;
            return /^\s*[\r\n]\s*$/.test(node.nodeValue) ? '' : node.nodeValue;
        }
        if (!(node instanceof Element) || node.matches(ignored) || !visible(node)) return '';
        const tag = node.localName;
        if (tag === 'br') return '\n';
        if (tag === 'table' && !literal) {
            const rows = Array.from(node.rows)
                .filter(visible)
                .map((row) =>
                    Array.from(row.cells)
                        .filter(visible)
                        .map((cell) =>
                            render(cell).trim().replace(/\n+/g, '<br>').replaceAll('|', '\\|')
                        )
                );
            if (!rows[0]?.length) return '';
            rows.splice(
                1,
                0,
                rows[0].map(() => '---')
            );
            return `\n\n${rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n')}\n\n`;
        }
        const content = Array.from(node.childNodes, (child) =>
            render(child, literal || tag === 'pre')
        ).join('');
        if (literal || !content.trim()) return content;
        const value = content.trim();
        if (tag === 'pre') {
            const language =
                shown(node, 'code')[0]?.className.match(/(?:language-|lang-)([\w-]+)/)?.[1] || '';
            let fence = '```';
            for (const [ticks] of content.matchAll(/`{3,}/g)) {
                if (ticks.length >= fence.length) fence = ticks + '`';
            }
            return `\n\n${fence}${language}\n${content.trimEnd()}\n${fence}\n\n`;
        }
        if (tag === 'code') return `\`${value}\``;
        if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${value}\n\n`;
        if (tag === 'strong' || tag === 'b') return `**${value}**`;
        if (tag === 'em' || tag === 'i') return `*${value}*`;
        if (tag === 'li') {
            const list = node.parentElement;
            const index =
                list?.localName === 'ol'
                    ? list.start + Array.from(list.children).indexOf(node)
                    : null;
            return `\n${index == null ? '-' : index + '.'} ${value}`;
        }
        if (tag === 'ul' || tag === 'ol') return `\n\n${value}\n\n`;
        if (tag === 'a' && node.getAttribute('href') && /^https?:$/.test(node.protocol)) {
            return `[${value}](<${node.href}>)`;
        }
        if (tag === 'blockquote') return `\n\n> ${value.replaceAll('\n', '\n> ')}\n\n`;
        if (tag === 'p' || tag === 'div') return `\n\n${value}\n\n`;
        return content;
    }

    // Error notices may appear before Gemini inserts the response element. Never
    // interpret a prompt or generated prose, including quoted errors, as UI status.
    const notices =
        '[role="alert"], mat-error, .response-error, .error-message, [data-test-id="error-message"], [data-test-id="response-error"]';
    for (const notice of shown(document, notices)) {
        if (
            notice.closest(
                `${querySelector}, model-thoughts, thoughts-container, ${answer}, [contenteditable="true"]`
            )
        )
            continue;
        const owner = notice.closest(responseSelector);
        if (owner && owner !== reply) continue;
        const message = render(notice).replace(/\s+/g, ' ').trim();
        if (
            /^(?:something went wrong|an error occurred|couldn.t generate|you.ve (?:reached|hit)|too many requests|please try again|gemini (?:is unavailable|is at capacity)|出了点问题|发生错误|发生了错误|(?:您|你)?(?:已经|已)达到|请求过于频繁|请稍后重试|无法生成)/i.test(
                message
            )
        ) {
            return { ...empty, error: message.slice(0, 300) };
        }
    }
    if (!reply) return empty;
    const bodies = shown(reply, answer).filter(
        (el) =>
            !el.parentElement.closest(answer) && !el.closest('model-thoughts, thoughts-container')
    );
    const rendered = (bodies.length ? bodies : [reply])
        .map((el) => render(el).trim())
        .filter(Boolean)
        .join('\n\n');
    // Normalize gaps from adjacent block elements while keeping source code intact.
    const text = rendered.replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1$|\n{3,}/gm, (match) =>
        match.startsWith('`') ? match : '\n\n'
    );
    const stop =
        '[data-test-id="stop-button"], [data-test-id="stop-response-button"], [data-test-id="stop-generation-button"], button.stop, button.stop-response, button[aria-label^="Stop response" i], button[aria-label^="Stop generating" i], button[aria-label="Stop" i], button[aria-label="停止"], button[aria-label^="停止生成"], button[aria-label^="停止回答"], button[aria-label^="停止回复"], button[aria-label^="停止响应"]';
    // Read the text and generated images from the same turn in one DOM snapshot.
    // Gemini can paint the caption and action bar before the image has a URL.
    const container =
        'generated-image, .generated-image-container, [data-test-id="generated-image"]';
    const excluded =
        'model-thoughts, thoughts-container, .avatar, [data-test-id*="avatar"], .generated-image-controls, uploader-file-preview, .attachment-preview-wrapper, [data-test-id="image-preview"]';
    const images = new Set();
    const pending = new Set(shown(reply, container).filter((el) => !el.closest(excluded)));
    for (const image of shown(reply, 'img')) {
        if (image.closest(excluded)) continue;
        const source = image.currentSrc || image.getAttribute('src');
        if (!source || !URL.canParse(source)) continue;
        const url = new URL(source);
        if (
            url.protocol !== 'https:' ||
            !url.hostname.endsWith('.googleusercontent.com') ||
            url.port ||
            url.username ||
            url.password
        )
            continue;
        if (
            !image.closest(container) &&
            !/^\/(?:gg-dl|image_generation_content)\//.test(url.pathname)
        )
            continue;
        images.add(url.href);
        for (const wrapper of pending) {
            if (wrapper.contains(image)) pending.delete(wrapper);
        }
    }
    if (pending.size || images.size) empty.hasImage = true;
    // The current UI marks a finished turn explicitly.
    const turnStatus = reply.getAttribute('data-turn-status');
    const settled = turnStatus === 'settled';
    if (
        pending.size ||
        (!text && !images.size) ||
        shown(document, stop).length ||
        reply.matches('[aria-busy="true"], .is-generating') ||
        shown(reply, '[aria-busy="true"], .is-generating').length ||
        (turnStatus && !settled)
    ) {
        return { ...empty, text };
    }

    // A code block's own Copy control can appear long before the answer ends.
    const actions =
        'button, [role="button"], [data-test-id="copy-button"], [data-test-id="copy-response-button"]';
    const done =
        settled ||
        Array.from(reply.querySelectorAll(actions)).some((action) => {
            if (!isShown(action, true)) return false;
            if (
                action.closest(
                    `pre, code, code-block, ${answer}, model-thoughts, thoughts-container, [disabled], [aria-disabled="true"]`
                )
            )
                return false;
            const id = action.getAttribute('data-test-id') || '';
            const label = action.getAttribute('aria-label') || action.title || '';
            return (
                /^(?:copy(?:-response)?|thumbs?-(?:up|down)|(?:good|bad)-response)-button$/.test(
                    id
                ) ||
                /^(?:copy(?: response| answer| text)?|(?:good|bad) response|thumbs (?:up|down)|复制(?:(?:回答|回复)(?:内容)?|文本|内容)?|回答得[好差]|答得不?好|赞同|不赞同)$/i.test(
                    label.trim()
                )
            );
        });
    if (done && images.size && !expected?.prompt) empty.images = [...images];
    return { ...empty, text, done };
}
