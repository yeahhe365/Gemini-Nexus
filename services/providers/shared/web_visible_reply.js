/** Runs in the extension's isolated world via chrome.scripting.executeScript. */
export function readVisibleGeminiReply() {
    const visibility = new WeakMap();
    function visible(el) {
        if (!el) return true;
        if (visibility.has(el)) return visibility.get(el);
        const style = getComputedStyle(el);
        const shown =
            !el.matches(
                '[hidden], [inert], [aria-hidden="true"], .visually-hidden, .cdk-visually-hidden'
            ) &&
            style.display !== 'none' &&
            !['hidden', 'collapse'].includes(style.visibility) &&
            style.contentVisibility !== 'hidden' &&
            style.opacity !== '0' &&
            !(el.parentElement?.matches('details:not([open])') && !el.matches('summary')) &&
            visible(el.parentElement);
        visibility.set(el, shown);
        return shown;
    }
    const shown = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
    const empty = { text: '', done: false, error: null };
    const lastTurn = shown(document, 'user-query, model-response').at(-1);
    const reply = lastTurn?.matches('model-response') ? lastTurn : null;
    const answer =
        'message-content, .model-response-text, .markdown, .markdown-main-panel, [data-test-id="model-response-text"]';
    const controls =
        'button, [role="button"], message-actions, .message-actions, .response-container-footer';
    const ignored = `${controls}, mat-icon, svg, style, script, noscript, template, model-thoughts, thoughts-container`;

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
                `user-query, model-thoughts, thoughts-container, ${answer}, [contenteditable="true"]`
            )
        )
            continue;
        const owner = notice.closest('model-response');
        if (owner && owner !== reply) continue;
        const message = render(notice).replace(/\s+/g, ' ').trim();
        if (
            /^(?:something went wrong|an error occurred|couldn.t generate|you.ve (?:reached|hit)|too many requests|please try again|gemini (?:is unavailable|is at capacity)|出了点问题|发生错误|发生了错误|你已达到|已达到|请求过于频繁|请稍后重试|无法生成)/i.test(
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
        '[data-test-id="stop-button"], [data-test-id="stop-response-button"], [data-test-id="stop-generation-button"], button.stop, button.stop-response, button[aria-label^="Stop response" i], button[aria-label^="Stop generating" i], button[aria-label="Stop" i], button[aria-label^="停止"]';
    const hasGeneratedImage = () =>
        shown(reply, 'img').some((image) => {
            if (
                image.closest(
                    'model-thoughts, thoughts-container, .avatar, [data-test-id*="avatar"]'
                )
            )
                return false;
            if (
                image.closest(
                    'generated-image, .generated-image-container, [data-test-id="generated-image"]'
                )
            )
                return true;
            return /^https:\/\/[\w.-]+\.googleusercontent\.com\/(?:gg-dl|image_generation_content)\//i.test(
                image.currentSrc || image.src
            );
        });
    if (
        (!text && !hasGeneratedImage()) ||
        shown(document, stop).length ||
        reply.matches('[aria-busy="true"], .is-generating') ||
        shown(reply, '[aria-busy="true"], .is-generating').length
    ) {
        return { ...empty, text };
    }

    // A code block's own Copy control can appear long before the answer ends.
    const actions =
        'button, [role="button"], [data-test-id="copy-button"], [data-test-id="copy-response-button"]';
    const done = shown(reply, actions).some((action) => {
        if (
            action.closest(
                `pre, code, code-block, ${answer}, model-thoughts, thoughts-container, [disabled], [aria-disabled="true"]`
            )
        )
            return false;
        const id = action.getAttribute('data-test-id') || '';
        const label = action.getAttribute('aria-label') || action.title || '';
        return (
            /^(?:copy(?:-response)?|thumbs?-(?:up|down)|(?:good|bad)-response)-button$/.test(id) ||
            /^(?:copy(?: response| answer| text)?|(?:good|bad) response|thumbs (?:up|down)|复制(?:回答|回复|文本|内容)?|回答得[好差]|赞同|不赞同)$/i.test(
                label.trim()
            )
        );
    });
    return { text, done, error: null };
}
