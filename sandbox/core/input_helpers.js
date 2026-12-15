const IME_PROCESS_KEY_CODE = 229;
const ACTIVE_MODAL_SELECTOR = [
    '.settings-modal.visible',
    '.settings-page.visible',
    '.image-viewer.visible',
    '[role="dialog"].visible',
    '[aria-modal="true"].visible',
].join(', ');

export function isEditableTarget(target) {
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;

    const element = target;
    const tagName = element.tagName;

    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
        return true;
    }

    if (element.isContentEditable) {
        return true;
    }

    return Boolean(
        element.closest?.(
            '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
        )
    );
}

export function isImeEvent(keyEvent) {
    return (
        keyEvent.isComposing ||
        keyEvent.key === 'Process' ||
        keyEvent.keyCode === IME_PROCESS_KEY_CODE ||
        keyEvent.which === IME_PROCESS_KEY_CODE
    );
}

export function hasActiveModal() {
    return Boolean(document.querySelector(ACTIVE_MODAL_SELECTOR));
}

export function insertTextAtCursor(inputFn, text) {
    if (!inputFn || !text) return;

    const startPos =
        typeof inputFn.selectionStart === 'number' ? inputFn.selectionStart : inputFn.value.length;
    const endPos = typeof inputFn.selectionEnd === 'number' ? inputFn.selectionEnd : startPos;

    inputFn.value =
        inputFn.value.slice(0, startPos) + text + inputFn.value.slice(endPos, inputFn.value.length);

    const nextPosition = startPos + text.length;
    inputFn.setSelectionRange?.(nextPosition, nextPosition);
    inputFn.dispatchEvent(new Event('input', { bubbles: true }));
    inputFn.focus();
}
