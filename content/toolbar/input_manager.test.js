// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import './input_manager.js';
import './dispatch.js';

describe('Toolbar selection editing', () => {
    afterEach(() => {
        document.body.replaceChildren();
        delete document.execCommand;
    });

    function selectText(input) {
        document.body.append(input);
        input.value = 'aXXc';
        input.focus();
        input.setSelectionRange(1, 3);
    }

    it.each(['edited', 'disabled', 'readOnly', 'removed', 'edited on focus', 'disabled fieldset'])(
        'does not overwrite the original field when it is %s',
        (state) => {
            const input = document.createElement('textarea');
            selectText(input);
            const manager = new window.GeminiInputManager();
            manager.capture();
            input.blur();
            if (state === 'edited') input.value = 'unrelated';
            else if (state === 'disabled fieldset') {
                const fieldset = document.createElement('fieldset');
                document.body.append(fieldset);
                fieldset.append(input);
                fieldset.disabled = true;
            } else if (state === 'removed') input.remove();
            else if (state === 'edited on focus')
                input.onfocus = () => {
                    input.value = 'new';
                };
            else input[state] = true;
            const changed = vi.fn();
            input.addEventListener('input', changed);
            expect(manager.insert('b', true)).toBe(false);
            expect(changed).not.toHaveBeenCalled();
            expect(input.value).not.toContain('b');
        }
    );

    it('applies a correction to its own field after selecting the same text elsewhere', async () => {
        const original = document.createElement('textarea');
        const next = document.createElement('textarea');
        const inputManager = new window.GeminiInputManager();
        selectText(original);
        inputManager.capture();
        const ui = {
            setGrammarMode: vi.fn(),
            getSelectedModel: () => 'auto',
            resetGrammarMode: vi.fn(),
        };
        const dispatcher = new window.GeminiToolbarDispatcher({
            currentSelection: 'XX',
            inputManager,
            ui,
            actions: { handleQuickAction: vi.fn() },
        });
        await dispatcher.dispatch('grammar');
        selectText(next);
        inputManager.capture();
        await dispatcher.dispatch('replace_result', 'b');
        expect(next.value).toBe('aXXc');
        expect(original.value).toBe('abc');
    });

    it('refuses a contenteditable range after the page has replaced its text', () => {
        const editor = document.createElement('div');
        document.body.append(editor);
        editor.textContent = 'aXXc';
        Object.defineProperty(editor, 'isContentEditable', { value: true });
        window.getSelection().setBaseAndExtent(editor.firstChild, 1, editor.firstChild, 3);
        const manager = new window.GeminiInputManager();
        manager.capture();
        editor.textContent = 'new';
        document.execCommand = vi.fn();
        expect(manager.insert('b', true)).toBe(false);
        expect(document.execCommand).not.toHaveBeenCalled();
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
            const onInput = vi.fn();
            editor.addEventListener('input', onInput);
            document.execCommand = vi.fn(() =>
                editor.dispatchEvent(new Event('input', { bubbles: true }))
            );

            expect(manager.insert('b', replace)).toBe(true);
            expect(onInput).toHaveBeenCalledOnce();
            expect(document.execCommand).toHaveBeenCalledExactlyOnceWith('insertText', false, 'b');
            expect(selection.anchorOffset).toBe(replace ? 1 : 3);
            expect(selection.focusOffset).toBe(3);
        }
    );
});
