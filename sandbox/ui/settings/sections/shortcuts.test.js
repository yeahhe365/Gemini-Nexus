// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutsSettingsTemplate } from '../../templates/settings/shortcuts.js';
import { ShortcutsSection } from './shortcuts.js';

describe('ShortcutsSection', () => {
    beforeEach(() => {
        document.body.innerHTML = ShortcutsSettingsTemplate;
    });

    it.each([
        ['+', 'NumpadAdd', 'Plus'],
        [' ', 'Space', 'Space'],
    ])('records %s as an unambiguous key name', (key, code, name) => {
        new ShortcutsSection();
        const input = document.getElementById('shortcut-quick-ask');
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code, altKey: true }));
        expect(input.value).toBe('Alt+' + name);
    });

    it('does not overwrite a binding during IME composition or keyboard repeat', () => {
        new ShortcutsSection();
        const input = document.getElementById('shortcut-quick-ask');
        for (const options of [
            { key: 'Process' },
            { key: 'Enter', keyCode: 229 },
            { key: 'a', isComposing: true },
            { key: 'x', repeat: true },
        ]) {
            const event = new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                ...options,
            });
            input.dispatchEvent(event);
            expect(input.value).toBe('Alt+Q');
            expect(event.defaultPrevented).toBe(false);
        }
    });

    it('restores and saves the OCR and snip capture shortcuts', () => {
        const section = new ShortcutsSection();

        section.setData({
            quickAsk: 'Alt+Q',
            openPanel: 'Alt+G',
            browserControl: 'Ctrl+B',
            ocrCapture: 'Ctrl+Shift+O',
            snipCapture: 'Ctrl+Shift+S',
        });

        expect(document.getElementById('shortcut-ocr-capture').value).toBe('Ctrl+Shift+O');
        expect(document.getElementById('shortcut-snip-capture').value).toBe('Ctrl+Shift+S');
        expect(section.getData()).toEqual({
            quickAsk: 'Alt+Q',
            openPanel: 'Alt+G',
            browserControl: 'Ctrl+B',
            ocrCapture: 'Ctrl+Shift+O',
            snipCapture: 'Ctrl+Shift+S',
        });
    });

    it.each([
        ['Tab', false],
        ['Tab', true],
        ['Escape', false],
    ])('leaves %s (shift=%s) available for keyboard navigation', (key, shiftKey) => {
        new ShortcutsSection();
        const input = document.getElementById('shortcut-quick-ask');
        const event = new KeyboardEvent('keydown', {
            key,
            shiftKey,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        expect(input.value).toBe('Alt+Q');
    });

    it('records option-modified letter shortcuts by physical key', () => {
        new ShortcutsSection();

        const input = document.getElementById('shortcut-quick-ask');
        input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'œ',
                code: 'KeyQ',
                altKey: true,
                bubbles: true,
                cancelable: true,
            })
        );

        expect(input.value).toBe('Alt+Q');
    });

    it('renders informative static rows for built-in application hotkeys', () => {
        const staticRows = document.querySelectorAll('.setting-shortcut-static-row');
        const shortcuts = Array.from(staticRows).map((row) => ({
            i18nKey: row.querySelector('.setting-shortcut-title')?.getAttribute('data-i18n'),
            value: row.querySelector('.shortcut-input')?.value,
        }));

        expect(shortcuts).toEqual([
            { i18nKey: 'shortcutFocusInput', value: 'Ctrl+P' },
            { i18nKey: 'shortcutSwitchModel', value: 'Ctrl+M' },
            { i18nKey: 'shortcutNewChat', value: 'Alt+N' },
            { i18nKey: 'shortcutToggleThinking', value: 'Alt+T' },
            { i18nKey: 'shortcutToggleHistory', value: 'Alt+H' },
        ]);
    });
});
