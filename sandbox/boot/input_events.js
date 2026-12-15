import { resizeSelectToSelectedOption } from '../ui/model_select_width.js';
import { initModelPicker, syncModelPicker } from '../ui/model_picker.js';

import {
    hasActiveModal,
    isEditableTarget,
    isImeEvent,
    insertTextAtCursor,
} from '../core/input_helpers.js';

// Overlays that should consume Escape before canceling generation.
const DISMISSIBLE_OVERLAY_SELECTOR = [
    '.msg.editing',
    '.history-item.menu-open',
    '.history-group.menu-open',
    '#capture-menu:not([hidden])',
    '#model-picker-menu:not([hidden])',
    '#collapsed-recent-popover:not([hidden])',
].join(', ');

function focusInputAtEnd(inputFn) {
    if (!inputFn) return;
    inputFn.focus();
    const textLength = inputFn.value.length;
    inputFn.setSelectionRange?.(textLength, textLength);
    inputFn.scrollTop = inputFn.scrollHeight;
}

function appendTypedKey(inputFn, key) {
    if (!inputFn || !key) return;

    inputFn.focus();
    inputFn.value += key;
    inputFn.dispatchEvent(new Event('input', { bubbles: true }));
    focusInputAtEnd(inputFn);
}

function clipboardHasFiles(clipboardData) {
    if (!clipboardData) return false;

    if (clipboardData.files && clipboardData.files.length > 0) {
        return true;
    }

    return Array.from(clipboardData.items || []).some((item) => item.kind === 'file');
}

function bindModelSelect(app, ui, setResizeRef, inputFn) {
    const modelSelect = document.getElementById('model-select');
    const modelPicker = initModelPicker(modelSelect);
    let resizeModelSelectFrame = null;
    const resizeModelSelect = () => {
        if (resizeModelSelectFrame !== null) return;

        resizeModelSelectFrame = window.requestAnimationFrame(() => {
            resizeModelSelectFrame = null;

            if (ui?.resizeModelSelect) {
                ui.resizeModelSelect();
                return;
            }

            resizeSelectToSelectedOption(modelSelect);
            syncModelPicker(modelSelect);
        });
    };

    if (setResizeRef) setResizeRef(resizeModelSelect);

    let cleanup = () => {};
    if (modelSelect) {
        const handleModelChange = (changeEvent) => {
            app.handleModelChange(changeEvent.target.value);
            modelPicker?.sync();
            resizeModelSelect();
            focusInputAtEnd(inputFn);
        };

        modelSelect.addEventListener('change', handleModelChange);
        setTimeout(resizeModelSelect, 50);
        cleanup = () => modelSelect.removeEventListener('change', handleModelChange);
    }

    return { modelSelect, cleanup };
}

function cycleModelSelect(modelSelect, keyEvent) {
    if (!modelSelect || modelSelect.length === 0) return;
    const direction = keyEvent.shiftKey ? -1 : 1;
    const { selectedIndex, length } = modelSelect;
    for (let step = 1; step < length; step++) {
        const index = (selectedIndex + step * direction + length) % length;
        if (modelSelect.options[index].disabled) continue;
        modelSelect.selectedIndex = index;
        modelSelect.dispatchEvent(new Event('change', { bubbles: true }));
        return;
    }
}

function getShortcutButton(event, key) {
    const primary = event.ctrlKey || event.metaKey;
    const alt = event.altKey && !primary && !event.shiftKey;
    if ((alt && key === 'n') || (primary && !event.altKey && event.shiftKey && key === 'o')) {
        return (
            document.getElementById('new-chat-header-btn') ||
            document.getElementById('new-chat-sidebar-btn') ||
            document.getElementById('collapsed-new-chat-btn')
        );
    }
    if (!alt) return;
    if (key === 't') {
        const toggle = document.getElementById('web-thinking-toggle');
        if (toggle && !toggle.hidden) return toggle;
    }
    if (key === 'h') return document.getElementById('history-toggle');
    if (key === 's') return document.getElementById('snip-btn');
}

export function bindInputEvents(app, ui, setResizeRef) {
    const inputFn = ui?.inputFn || document.getElementById('prompt');
    const sendBtn = ui?.sendBtn || document.getElementById('send');
    const { modelSelect, cleanup: cleanupModelSelect } = bindModelSelect(
        app,
        ui,
        setResizeRef,
        inputFn
    );
    const cleanupHandlers = [cleanupModelSelect];

    if (inputFn && sendBtn) {
        const handleSendClick = () => {
            if (app.isGenerating) {
                // Stop never submits an unfinished follow-up, even after a long pause.
                app.handleCancel();
                return;
            }
            app.handleSendMessage();
        };

        sendBtn.addEventListener('click', handleSendClick);
        cleanupHandlers.push(() => sendBtn.removeEventListener('click', handleSendClick));
    }

    // Keyboard-accessible file upload (label is not focusable by default).
    const uploadBtn = document.getElementById('upload-btn');
    const imageInput = document.getElementById('image-input');
    if (uploadBtn && imageInput) {
        const handleUploadKeyDown = (keyEvent) => {
            if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return;
            if (keyEvent.defaultPrevented || isImeEvent(keyEvent) || hasActiveModal()) return;
            keyEvent.preventDefault();
            if (!keyEvent.repeat) imageInput.click();
        };
        uploadBtn.addEventListener('keydown', handleUploadKeyDown);
        cleanupHandlers.push(() => uploadBtn.removeEventListener('keydown', handleUploadKeyDown));
    }

    const handleGlobalPaste = (pasteEvent) => {
        if (
            pasteEvent.defaultPrevented ||
            hasActiveModal() ||
            isEditableTarget(pasteEvent.target)
        ) {
            return;
        }

        const clipboardData = pasteEvent.clipboardData || pasteEvent.originalEvent?.clipboardData;
        if (!clipboardData || clipboardHasFiles(clipboardData)) {
            return;
        }

        const pastedText = clipboardData.getData('text/plain');
        if (!pastedText) {
            return;
        }

        pasteEvent.preventDefault();
        pasteEvent.stopPropagation();
        insertTextAtCursor(inputFn, pastedText);
    };

    const handleGlobalKeyDown = (keyEvent) => {
        if (keyEvent.defaultPrevented || isImeEvent(keyEvent) || hasActiveModal()) return;
        const inPrompt = keyEvent.target === inputFn;
        if (!inPrompt && isEditableTarget(keyEvent.target)) return;

        if (inPrompt && sendBtn && keyEvent.key === 'Enter' && !keyEvent.shiftKey) {
            // Enter while drafting a follow-up must not activate the Stop button.
            keyEvent.preventDefault();
            if (!app.isGenerating && !keyEvent.repeat) sendBtn.click();
            return;
        }
        if (keyEvent.key === 'Escape') {
            if (
                app.isGenerating &&
                !keyEvent.repeat &&
                !document.querySelector(DISMISSIBLE_OVERLAY_SELECTOR)
            ) {
                keyEvent.preventDefault();
                app.handleCancel();
            }
            return;
        }

        // Option on macOS produces symbols such as † for the physical T key.
        if (inPrompt && keyEvent.key === 'Dead') return;
        const key =
            keyEvent.altKey && /^Key[A-Z]$/.test(keyEvent.code)
                ? keyEvent.code.slice(3).toLowerCase()
                : keyEvent.key.toLowerCase();
        if ((keyEvent.ctrlKey || keyEvent.metaKey) && !keyEvent.altKey) {
            if (key === 'p' && !keyEvent.shiftKey) {
                keyEvent.preventDefault();
                if (!keyEvent.repeat) focusInputAtEnd(inputFn);
                return;
            }
            if (key === 'm') {
                keyEvent.preventDefault();
                if (!keyEvent.repeat) cycleModelSelect(modelSelect, keyEvent);
                return;
            }
        }
        const button = getShortcutButton(keyEvent, key);
        if (button) {
            keyEvent.preventDefault();
            if (!keyEvent.repeat) button.click();
            return;
        }

        // A focused button owns its Space activation, including menu items.
        if (
            keyEvent.key === ' ' &&
            keyEvent.target?.closest?.('button, [role="button"], summary, a[href]')
        )
            return;

        if (
            inPrompt ||
            keyEvent.ctrlKey ||
            keyEvent.metaKey ||
            keyEvent.altKey ||
            keyEvent.key.length !== 1
        ) {
            return;
        }

        keyEvent.preventDefault();
        appendTypedKey(inputFn, keyEvent.key);
    };

    document.addEventListener('paste', handleGlobalPaste);
    document.addEventListener('keydown', handleGlobalKeyDown);
    cleanupHandlers.push(() => document.removeEventListener('paste', handleGlobalPaste));
    cleanupHandlers.push(() => document.removeEventListener('keydown', handleGlobalKeyDown));

    return () => {
        cleanupHandlers.forEach((cleanup) => cleanup());
    };
}
