// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindInputEvents } from './input_events.js';

let cleanupInputEvents = null;

function installInputDom() {
    document.body.innerHTML = `
        <div class="model-select-wrapper">
            <select id="model-select" class="model-native-select">
                <option value="a">Gemini A Preview</option>
                <option value="b">Gemini B Preview</option>
                <option value="c">Gemini C Preview</option>
            </select>
            <button id="model-picker-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="model-picker-listbox">
                <span class="model-picker-current"></span>
            </button>
            <div id="model-picker-menu" hidden>
                <div id="model-picker-listbox" role="listbox"></div>
            </div>
        </div>
        <textarea id="prompt"></textarea>
        <button id="send"></button>
    `;
}

function createApp(overrides = {}) {
    return {
        handleModelChange: vi.fn(),
        handleSendMessage: vi.fn(),
        handleCancel: vi.fn(),
        isGenerating: false,
        ...overrides,
    };
}

function bindHarness(overrides = {}) {
    const app = createApp(overrides);
    const inputFn = document.getElementById('prompt');
    const sendBtn = document.getElementById('send');
    const ui = {
        inputFn,
        sendBtn,
        resizeModelSelect: vi.fn(),
    };

    cleanupInputEvents = bindInputEvents(app, ui);

    return {
        app,
        inputFn,
        modelSelect: document.getElementById('model-select'),
        sendBtn,
        ui,
    };
}

function createKeyboardEvent(key, options = {}) {
    return new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
    });
}

function createPasteEvent(text, options = {}) {
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    const clipboardData = {
        files: options.files || [],
        items: options.items || [],
        getData: vi.fn((type) => (type === 'text/plain' ? text : '')),
    };

    Object.defineProperty(pasteEvent, 'clipboardData', {
        value: clipboardData,
    });

    return { pasteEvent, clipboardData };
}

describe('input events', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        installInputDom();
        window.requestAnimationFrame = (callback) => {
            callback();
            return 1;
        };
    });

    afterEach(() => {
        if (cleanupInputEvents) {
            cleanupInputEvents();
            cleanupInputEvents = null;
        }
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('opens the file picker only once on an intentional upload key', () => {
        document.body.insertAdjacentHTML(
            'beforeend',
            '<label id="upload-btn"><input id="image-input" type="file"></label>'
        );
        bindHarness();
        const upload = document.getElementById('upload-btn');
        const choose = vi
            .spyOn(document.getElementById('image-input'), 'click')
            .mockImplementation(() => {});
        for (const options of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, {}]) {
            upload.dispatchEvent(createKeyboardEvent('Enter', options));
        }
        expect(choose).toHaveBeenCalledTimes(1);
    });

    it('keeps shortcuts inside other editors and leaves history search Escape to search', () => {
        const { app } = bindHarness({ isGenerating: true });
        document.body.insertAdjacentHTML(
            'beforeend',
            '<input id="history-search"><button id="new-chat-header-btn"></button>'
        );
        const search = document.getElementById('history-search');
        const newChat = vi.fn();
        document.getElementById('new-chat-header-btn').addEventListener('click', newChat);
        search.dispatchEvent(createKeyboardEvent('Escape'));
        search.dispatchEvent(createKeyboardEvent('n', { altKey: true }));
        expect(app.handleCancel).not.toHaveBeenCalled();
        expect(newChat).not.toHaveBeenCalled();
    });

    it('ignores already handled Enter and prevents prompt actions behind a dialog', () => {
        const { app, inputFn } = bindHarness();
        const handled = createKeyboardEvent('Enter');
        handled.preventDefault();
        inputFn.dispatchEvent(handled);
        document.body.insertAdjacentHTML('beforeend', '<div class="image-viewer visible"></div>');
        inputFn.dispatchEvent(createKeyboardEvent('Enter'));
        inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true }));
        expect(app.handleSendMessage).not.toHaveBeenCalled();
        expect(app.handleModelChange).not.toHaveBeenCalled();
    });

    it('ignores a held Escape or model shortcut and preserves subsequent Tab focus', () => {
        const { app, inputFn, sendBtn } = bindHarness({ isGenerating: true });
        inputFn.focus();
        inputFn.dispatchEvent(createKeyboardEvent('Escape', { repeat: true }));
        inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true }));
        inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true, repeat: true }));
        inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true, altKey: true }));
        sendBtn.focus();
        vi.advanceTimersByTime(60);
        expect(app.handleCancel).not.toHaveBeenCalled();
        expect(app.handleModelChange).toHaveBeenCalledExactlyOnceWith('b');
        expect(document.activeElement).toBe(sendBtn);
    });

    it('matches Mac Option letters once without consuming shifted or composed input', () => {
        const { inputFn } = bindHarness();
        document.body.insertAdjacentHTML('beforeend', '<button id="web-thinking-toggle"></button>');
        const toggle = vi.fn();
        document.getElementById('web-thinking-toggle').addEventListener('click', toggle);
        for (const options of [{}, { repeat: true }, { shiftKey: true }, { isComposing: true }]) {
            inputFn.dispatchEvent(
                createKeyboardEvent('†', { altKey: true, code: 'KeyT', ...options })
            );
        }
        expect(toggle).toHaveBeenCalledTimes(1);
    });

    it('routes printable keys from non-editable targets into the chat input', () => {
        const { inputFn } = bindHarness();
        const inputSpy = vi.fn();
        inputFn.addEventListener('input', inputSpy);

        const keyEvent = createKeyboardEvent('h');
        document.body.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(true);
        expect(inputFn.value).toBe('h');
        expect(inputFn.selectionStart).toBe(1);
        expect(document.activeElement).toBe(inputFn);
        expect(inputSpy).toHaveBeenCalledTimes(1);
    });

    it('leaves other editable targets alone', () => {
        const { inputFn } = bindHarness();
        document.body.insertAdjacentHTML('beforeend', '<input id="other-input">');
        const otherInput = document.getElementById('other-input');

        const keyEvent = createKeyboardEvent('x');
        otherInput.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(false);
        expect(inputFn.value).toBe('');
    });

    it('inserts global pasted text at the saved chat-input cursor', () => {
        const { inputFn } = bindHarness();
        const inputSpy = vi.fn();
        inputFn.addEventListener('input', inputSpy);
        inputFn.value = 'fo';
        inputFn.setSelectionRange(1, 1);

        const { pasteEvent, clipboardData } = createPasteEvent('XX');
        document.body.dispatchEvent(pasteEvent);

        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(clipboardData.getData).toHaveBeenCalledWith('text/plain');
        expect(inputFn.value).toBe('fXXo');
        expect(inputFn.selectionStart).toBe(3);
        expect(document.activeElement).toBe(inputFn);
        expect(inputSpy).toHaveBeenCalledTimes(1);
    });

    it('does not duplicate file pastes handled by the image manager', () => {
        const { inputFn } = bindHarness();
        const { pasteEvent } = createPasteEvent('caption', {
            items: [{ kind: 'file' }],
        });

        document.body.dispatchEvent(pasteEvent);

        expect(pasteEvent.defaultPrevented).toBe(false);
        expect(inputFn.value).toBe('');
    });

    it('does not steal paste events from editable targets', () => {
        const { inputFn } = bindHarness();
        document.body.insertAdjacentHTML('beforeend', '<textarea id="other-textarea"></textarea>');
        const otherTextarea = document.getElementById('other-textarea');

        const { pasteEvent } = createPasteEvent('hello');
        otherTextarea.dispatchEvent(pasteEvent);

        expect(pasteEvent.defaultPrevented).toBe(false);
        expect(inputFn.value).toBe('');
    });

    it('keeps global key and paste focus behavior disabled while a modal is visible', () => {
        const { inputFn } = bindHarness();
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div class="settings-modal visible" role="dialog"></div>'
        );

        const keyEvent = createKeyboardEvent('z');
        document.body.dispatchEvent(keyEvent);

        const { pasteEvent } = createPasteEvent('paste');
        document.body.dispatchEvent(pasteEvent);

        expect(keyEvent.defaultPrevented).toBe(false);
        expect(pasteEvent.defaultPrevented).toBe(false);
        expect(inputFn.value).toBe('');
    });

    it('does not submit while an IME composition event is active', () => {
        const { app, inputFn } = bindHarness();
        inputFn.focus();

        const keyEvent = createKeyboardEvent('Enter', { isComposing: true });
        inputFn.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(false);
        expect(app.handleSendMessage).not.toHaveBeenCalled();
    });

    it('submits Enter from the chat input after composition has ended', () => {
        const { app, inputFn } = bindHarness();
        inputFn.focus();

        const keyEvent = createKeyboardEvent('Enter');
        inputFn.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(true);
        expect(app.handleSendMessage).toHaveBeenCalledTimes(1);
    });

    it('does not submit an auto-repeating Enter after changing focus', () => {
        const { app, inputFn } = bindHarness();
        inputFn.value = 'unsent question';
        const keyEvent = createKeyboardEvent('Enter', { repeat: true });
        inputFn.dispatchEvent(keyEvent);
        expect(keyEvent.defaultPrevented).toBe(true);
        expect(app.handleSendMessage).not.toHaveBeenCalled();
    });

    it('cancels generation with Escape from the chat input', () => {
        const { app, inputFn } = bindHarness({ isGenerating: true });
        inputFn.focus();

        const keyEvent = createKeyboardEvent('Escape');
        inputFn.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(true);
        expect(app.handleCancel).toHaveBeenCalledTimes(1);
    });

    it('does not cancel generation with Escape while a dismissible overlay is open', () => {
        const { app, inputFn } = bindHarness({ isGenerating: true });
        inputFn.focus();
        document.body.insertAdjacentHTML('beforeend', '<div id="capture-menu" role="menu"></div>');

        const keyEvent = createKeyboardEvent('Escape');
        inputFn.dispatchEvent(keyEvent);

        expect(app.handleCancel).not.toHaveBeenCalled();
    });

    it('does not cancel generation with Enter while generating', () => {
        const { app, inputFn, sendBtn } = bindHarness({ isGenerating: true });
        inputFn.focus();
        const clickSpy = vi.fn();
        sendBtn.addEventListener('click', clickSpy);

        const keyEvent = createKeyboardEvent('Enter');
        inputFn.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(true);
        expect(clickSpy).not.toHaveBeenCalled();
        expect(app.handleCancel).not.toHaveBeenCalled();
        expect(app.handleSendMessage).not.toHaveBeenCalled();
    });

    it('still cancels generation when the stop button is clicked', () => {
        const { app, sendBtn } = bindHarness({ isGenerating: true });
        sendBtn.click();
        expect(app.handleCancel).toHaveBeenCalledTimes(1);
        expect(app.handleSendMessage).not.toHaveBeenCalled();
    });

    it('never sends a pending draft while stopping a quiet generation', () => {
        const { app, sendBtn, inputFn } = bindHarness({ isGenerating: true });
        inputFn.value = 'retry me';
        app.prompt = {
            isGenerationLikelyStuck: () => true,
        };
        sendBtn.click();
        expect(app.handleCancel).toHaveBeenCalledTimes(1);
        expect(app.handleSendMessage).not.toHaveBeenCalled();
        expect(inputFn.value).toBe('retry me');
    });

    it.each([false, true])(
        'can cycle from no selection with Shift=%s even if only the last model is enabled',
        (shiftKey) => {
            const { inputFn, modelSelect, app } = bindHarness();
            modelSelect.selectedIndex = -1;
            modelSelect.options[0].disabled = true;
            modelSelect.options[1].disabled = true;
            inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true, shiftKey }));
            expect(modelSelect.value).toBe('c');
            expect(app.handleModelChange).toHaveBeenCalledExactlyOnceWith('c');
        }
    );

    it('cancels pending layout work when input bindings are removed', () => {
        const { ui } = bindHarness();
        cleanupInputEvents();
        cleanupInputEvents = null;
        vi.runAllTimers();
        expect(ui.resizeModelSelect).not.toHaveBeenCalled();
    });

    it('skips disabled models in both directions without saving a fallback', () => {
        const { app, inputFn, modelSelect } = bindHarness();
        inputFn.focus();
        modelSelect.options[1].disabled = true;
        const cycle = (shiftKey) =>
            inputFn.dispatchEvent(createKeyboardEvent('m', { ctrlKey: true, shiftKey }));
        cycle(false);
        expect(modelSelect.value).toBe('c');
        cycle(true);
        expect(modelSelect.value).toBe('a');
        modelSelect.options[2].disabled = true;
        cycle(false);
        expect(app.handleModelChange).toHaveBeenCalledTimes(2);
    });

    it('cycles models with Ctrl+M from the prompt, while keeping Tab free for focus navigation', () => {
        const { app, inputFn, modelSelect } = bindHarness();
        inputFn.focus();

        const inputTabEvent = createKeyboardEvent('Tab');
        inputFn.dispatchEvent(inputTabEvent);

        // Native Tab navigation is preserved (not trapped)
        expect(inputTabEvent.defaultPrevented).toBe(false);

        // Ctrl+M cycles the model
        const inputCycleEvent = createKeyboardEvent('m', { ctrlKey: true });
        inputFn.dispatchEvent(inputCycleEvent);

        expect(inputCycleEvent.defaultPrevented).toBe(true);
        expect(modelSelect.value).toBe('b');
        expect(app.handleModelChange).toHaveBeenLastCalledWith('b');

        const trigger = document.getElementById('model-picker-trigger');
        trigger.focus();
        const pickerTabEvent = createKeyboardEvent('Tab');
        trigger.dispatchEvent(pickerTabEvent);
        vi.advanceTimersByTime(50);

        expect(pickerTabEvent.defaultPrevented).toBe(false);
        expect(modelSelect.value).toBe('b');
        expect(app.handleModelChange).toHaveBeenLastCalledWith('b');

        inputFn.blur();
        const otherBtn = document.createElement('button');
        otherBtn.id = 'other-btn';
        document.body.appendChild(otherBtn);
        otherBtn.focus();
        const globalTabEvent = createKeyboardEvent('Tab');
        otherBtn.dispatchEvent(globalTabEvent);

        expect(globalTabEvent.defaultPrevented).toBe(false);
        expect(modelSelect.value).toBe('b');

        const globalCycleEvent = createKeyboardEvent('m', { ctrlKey: true });
        otherBtn.dispatchEvent(globalCycleEvent);
        expect(globalCycleEvent.defaultPrevented).toBe(true);
        expect(modelSelect.value).toBe('c');
        expect(app.handleModelChange).toHaveBeenLastCalledWith('c');

        const searchInputElement = document.createElement('input');
        document.body.appendChild(searchInputElement);
        searchInputElement.focus();
        const inputCycleEventFromSearch = createKeyboardEvent('m', { ctrlKey: true });
        searchInputElement.dispatchEvent(inputCycleEventFromSearch);
        expect(inputCycleEventFromSearch.defaultPrevented).toBe(false);
        expect(modelSelect.value).toBe('c');
    });

    it('leaves Space activation on buttons out of the composer draft', () => {
        const { inputFn, sendBtn } = bindHarness();
        const space = createKeyboardEvent(' ');
        sendBtn.dispatchEvent(space);
        expect(space.defaultPrevented).toBe(false);
        expect(inputFn.value).toBe('');
    });

    it('triggers new chat, thinking toggle, and history drawer shortcuts', () => {
        bindHarness();
        document.body.insertAdjacentHTML(
            'beforeend',
            `
            <button id="new-chat-header-btn"></button>
            <button id="web-thinking-toggle"></button>
            <button id="history-toggle"></button>
            <button id="snip-btn"></button>
            `
        );

        const newChatSpy = vi.fn();
        const thinkingSpy = vi.fn();
        const historySpy = vi.fn();
        const snipSpy = vi.fn();

        document.getElementById('new-chat-header-btn').addEventListener('click', newChatSpy);
        document.getElementById('web-thinking-toggle').addEventListener('click', thinkingSpy);
        document.getElementById('history-toggle').addEventListener('click', historySpy);
        document.getElementById('snip-btn').addEventListener('click', snipSpy);

        // Alt+N
        const newChatAltEvent = createKeyboardEvent('n', { altKey: true });
        document.body.dispatchEvent(newChatAltEvent);
        expect(newChatAltEvent.defaultPrevented).toBe(true);
        expect(newChatSpy).toHaveBeenCalledTimes(1);

        // Ctrl+Shift+O
        const newChatCtrlEvent = createKeyboardEvent('o', { ctrlKey: true, shiftKey: true });
        document.body.dispatchEvent(newChatCtrlEvent);
        expect(newChatCtrlEvent.defaultPrevented).toBe(true);
        expect(newChatSpy).toHaveBeenCalledTimes(2);

        // Alt+T
        const thinkingEvent = createKeyboardEvent('t', { altKey: true });
        document.body.dispatchEvent(thinkingEvent);
        expect(thinkingEvent.defaultPrevented).toBe(true);
        expect(thinkingSpy).toHaveBeenCalledTimes(1);

        // Alt+H
        const historyEvent = createKeyboardEvent('h', { altKey: true });
        document.body.dispatchEvent(historyEvent);
        expect(historyEvent.defaultPrevented).toBe(true);
        expect(historySpy).toHaveBeenCalledTimes(1);

        // Alt+S
        const snipEvent = createKeyboardEvent('s', { altKey: true });
        document.body.dispatchEvent(snipEvent);
        expect(snipEvent.defaultPrevented).toBe(true);
        expect(snipSpy).toHaveBeenCalledTimes(1);
    });

    it('focuses the chat input at the end with the explicit focus shortcut', () => {
        const { inputFn } = bindHarness();
        inputFn.value = 'draft';
        inputFn.setSelectionRange(1, 1);

        const keyEvent = createKeyboardEvent('p', { metaKey: true });
        document.body.dispatchEvent(keyEvent);

        expect(keyEvent.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(inputFn);
        expect(inputFn.selectionStart).toBe(5);
    });
});
