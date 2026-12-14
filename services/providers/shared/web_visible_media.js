// Each function is injected independently into a Gemini tab using chrome.scripting.
export async function attachVisibleGeminiImages(files) {
    const newChat = () =>
        window === window.top &&
        location.origin === 'https://gemini.google.com' &&
        /^\/(?:u\/\d+\/)?app\/?$/.test(location.pathname);
    if (!newChat() || !Array.isArray(files) || !files.length || files.length > 10) return false;

    function visible(node) {
        if (node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
        if (node.checkVisibility && getComputedStyle(node).display !== 'contents')
            return node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        for (let el = node; el; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
                return false;
        }
        return true;
    }
    const editors = Array.from(
        document.querySelectorAll('[role="textbox"][contenteditable="true"]')
    ).filter(visible);
    if (
        editors.length !== 1 ||
        editors[0].matches('[aria-disabled="true"], [aria-readonly="true"]')
    )
        return false;
    const editor = editors[0];
    const composer =
        editor.closest('input-area-v2, input-area, .input-area-container, form') ||
        editor.parentElement;
    const shown = (selector) => Array.from(composer.querySelectorAll(selector)).filter(visible);
    const previews =
        'uploader-file-preview, [data-test-id="image-preview"], .attachment-preview-wrapper, .file-preview-container, .attachment-preview';
    const failure =
        'mat-error, .upload-error, .file-error, [data-test-id="upload-error"], [data-status="error"], [data-status="failed"]';
    const busy =
        'progress, [role="progressbar"], mat-spinner, mat-progress-spinner, [aria-busy="true"], .uploading, [data-status="uploading"], [data-status="pending"]';
    const send =
        'button.send-button, button[aria-label="Send message" i], button[aria-label="发送"], button[data-test-id="send-button"]';
    if (shown(previews).length || shown(busy).length || shown(failure).length) return false;

    try {
        // Build one paste payload exclusively from the explicitly supplied images.
        const transfer = new DataTransfer();
        for (const { base64, name, type } of files) {
            const header = /^data:(image\/[\w.+-]+);base64,/i.exec(base64);
            if (!header || (type && type.toLowerCase() !== header[1].toLowerCase())) return false;
            const encoded = base64.slice(header[0].length);
            const maxBytes = 20 * 1024 * 1024;
            if (!encoded || encoded.length > Math.ceil(maxBytes / 3) * 4) return false;
            let buffer;
            if (Uint8Array.fromBase64) buffer = Uint8Array.fromBase64(encoded);
            else {
                const bytes = atob(encoded);
                buffer = new Uint8Array(bytes.length);
                for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
            }
            if (!buffer.length || buffer.length > maxBytes) return false;
            transfer.items.add(new File([buffer], name || 'image', { type: header[1] }));
        }
        if (transfer.files.length !== files.length) return false;
        editor.focus({ preventScroll: true });
        editor.dispatchEvent(
            new ClipboardEvent('paste', {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            })
        );
    } catch {
        return false;
    }

    // A thumbnail may be present before the site's upload progress indicator starts.
    const deadline = Date.now() + 30000;
    let readySince = null;
    while (Date.now() < deadline) {
        if (!newChat() || !editor.isConnected || !visible(editor) || shown(failure).length)
            return false;
        if (
            Array.from(document.querySelectorAll('[role="alert"], mat-snack-bar-container')).some(
                (el) =>
                    visible(el) &&
                    /failed|unable|couldn.t|can.t|error|too (?:many|large)|unsupported|失败|不支持|过大|无法|错误|超出/i.test(
                        el.innerText || el.textContent
                    )
            )
        )
            return false;
        // Count a nested wrapper, preview and thumbnail as one attachment.
        const items = shown(previews).filter(
            (item) => !Array.from(item.querySelectorAll(previews)).some(visible)
        );
        if (items.length > files.length) return false;
        const waiting =
            composer.matches('[aria-busy="true"]') ||
            shown(busy).length ||
            shown(send).some((button) => button.matches(':disabled, [aria-disabled="true"]'));
        if (items.length === files.length && !waiting) {
            readySince ??= Date.now();
            if (Date.now() - readySince >= 600) return true;
        } else readySince = null;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return false;
}

export function readVisibleGeminiImages() {
    if (window !== window.top || location.origin !== 'https://gemini.google.com') return [];
    function visible(node) {
        if (node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
        for (let el = node; el; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
                return false;
        }
        return true;
    }
    const last = Array.from(document.querySelectorAll('user-query, model-response'))
        .filter(visible)
        .at(-1);
    if (!last?.matches('model-response')) return [];
    const images = new Set();
    for (const image of last.querySelectorAll('img')) {
        if (
            !visible(image) ||
            (image.checkVisibility &&
                !image.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ||
            image.closest(
                'model-thoughts, thoughts-container, .avatar, [data-test-id*="avatar"], .generated-image-controls, uploader-file-preview, .attachment-preview-wrapper, [data-test-id="image-preview"]'
            )
        )
            continue;
        const source = image.currentSrc || image.getAttribute('src');
        if (!URL.canParse(source)) continue;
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
            !image.closest(
                'generated-image, .generated-image-container, [data-test-id="generated-image"]'
            ) &&
            !/^\/(?:gg-dl|image_generation_content)\//.test(url.pathname)
        )
            continue;
        images.add(url.href);
    }
    return [...images];
}
