// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import './input_manager.js';

describe('Toolbar selection editing', () => {
    afterEach(() => {
        document.body.replaceChildren();
        delete document.execCommand;
    });

    it.each([
        [true, 'abc', 2],
        [false, 'aXXbc', 4],
    ])('edits the captured selection and moves the caret (replace %s)', (replace, value, caret) => {
        const input = document.createElement('textarea');
        document.body.append(input);
        input.value = 'aXXc';
        input.focus();
        input.setSelectionRange(1, 3);
        const manager = new window.GeminiInputManager();
        manager.capture();
        input.setSelectionRange(0, 0);
        const onInput = vi.fn();
        input.addEventListener('input', onInput);

        expect(manager.insert('b', replace)).toBe(true);
        expect(input.value).toBe(value);
        expect(input.selectionStart).toBe(caret);
        expect(input.selectionEnd).toBe(caret);
        expect(onInput).toHaveBeenCalledTimes(1);
    });

    it.each([true, false])(
        'restores the editable range before insertText (replace %s)',
        (replace) => {
            const editor = document.createElement('div');
            document.body.append(editor);
            editor.textContent = 'aXXc';
            Object.defineProperty(editor, 'isContentEditable', { value: true });
            const selection = window.getSelection();
            selection.setBaseAndExtent(editor.firstChild, 1, editor.firstChild, 3);
            const manager = new window.GeminiInputManager();
            manager.capture();
            selection.removeAllRanges();
            document.execCommand = vi.fn();

            expect(manager.insert('b', replace)).toBe(true);
            expect(document.execCommand).toHaveBeenCalledExactlyOnceWith('insertText', false, 'b');
            expect(selection.anchorOffset).toBe(replace ? 1 : 3);
            expect(selection.focusOffset).toBe(3);
        }
    );
});
