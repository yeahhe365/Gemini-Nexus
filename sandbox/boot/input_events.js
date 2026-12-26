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
    initModelPicker(modelSelect);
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

    if (!modelSelect) return { modelSelect, cleanup() {} };

    const handleModelChange = () => {
        app.handleModelChange(modelSelect.value);
        resizeModelSelect();
        focusInputAtEnd(inputFn);
    };
    modelSelect.addEventListener('change', handleModelChange);
    const initialResize = setTimeout(resizeModelSelect, 50);
    return {
        modelSelect,
        cleanup() {
            modelSelect.removeEventListener('change', handleModelChange);
            clearTimeout(initialResize);
            if (resizeModelSelectFrame !== null)
                window.cancelAnimationFrame(resizeModelSelectFrame);
        },
    };
}

function cycleModelSelect(select, backwards) {
    if (!select?.length) return;
    const { selectedIndex, length } = select;
    const direction = backwards ? -1 : 1;
    // With no selection, start just outside the list so both ends are reachable.
    const start = selectedIndex < 0 && backwards ? length : selectedIndex;
    for (let step = 1; step <= length; step++) {
        const index = (start + step * direction + length) % length;
        if (index === selectedIndex || select.options[index].disabled) continue;
        select.selectedIndex = index;
        select.dispatchEvent(new Event('change', { bubbles: true }));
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

function resolveShortcut(event, inputFn, modelSelect) {
    // Option on macOS can produce a symbol such as † for the physical T key.
    const key =
        event.altKey && /^Key[A-Z]$/.test(event.code)
            ? event.code.slice(3).toLowerCase()
            : event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (key === 'p' && !event.shiftKey) return () => focusInputAtEnd(inputFn);
        if (key === 'm') return () => cycleModelSelect(modelSelect, event.shiftKey);
    }
    const button = getShortcutButton(event, key);
    if (button) return () => button.click();
}

function shouldTypeIntoPrompt(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return false;
    // Keep Space activation on the focused control, including menu items.
    return (
        event.key !== ' ' || !event.target?.closest?.('button, [role="button"], summary, a[href]')
    );
}

function handleComposerKey(event, { app, inputFn, sendBtn, modelSelect }) {
    if (event.defaultPrevented || isImeEvent(event) || hasActiveModal()) return;
    const inPrompt = event.target === inputFn;
    if (!inPrompt && isEditableTarget(event.target)) return;
    if (inPrompt && event.key === 'Dead') return;

    if (inPrompt && sendBtn && event.key === 'Enter' && !event.shiftKey) {
        // Enter while drafting a follow-up must not activate the Stop button.
        event.preventDefault();
        if (!app.isGenerating && !event.repeat) sendBtn.click();
        return;
    }
    if (event.key === 'Escape') {
        if (
            !app.isGenerating ||
            event.repeat ||
            document.querySelector(DISMISSIBLE_OVERLAY_SELECTOR)
        )
            return;
        event.preventDefault();
        app.handleCancel();
        return;
    }
    const shortcut = resolveShortcut(event, inputFn, modelSelect);
    if (shortcut) {
        event.preventDefault();
        if (!event.repeat) shortcut();
        return;
    }
    if (!inPrompt && shouldTypeIntoPrompt(event)) {
        event.preventDefault();
        appendTypedKey(inputFn, event.key);
    }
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

    const composer = { app, inputFn, sendBtn, modelSelect };
    const handleGlobalKeyDown = (event) => handleComposerKey(event, composer);

    document.addEventListener('paste', handleGlobalPaste);
    document.addEventListener('keydown', handleGlobalKeyDown);
    cleanupHandlers.push(() => document.removeEventListener('paste', handleGlobalPaste));
    cleanupHandlers.push(() => document.removeEventListener('keydown', handleGlobalKeyDown));

    return () => {
        cleanupHandlers.forEach((cleanup) => cleanup());
    };
}
