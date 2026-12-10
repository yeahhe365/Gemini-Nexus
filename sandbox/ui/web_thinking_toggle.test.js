// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { syncWebThinkingToggle } from './web_thinking_toggle.js';

function installButton() {
    document.body.innerHTML = `
        <button id="web-thinking-toggle" hidden aria-pressed="false"></button>
    `;
    return document.getElementById('web-thinking-toggle');
}

describe('web thinking toggle UI', () => {
    let button;

    beforeEach(() => {
        button = installButton();
    });

    it('defaults Hydrogen to the active fast state when no thinking level is stored', () => {
        syncWebThinkingToggle(button, { provider: 'web' }, '56fdd199312815e2');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(true);
        expect(button.dataset.thinkingLevel).toBe('low');
        expect(button.dataset.fastThinkingLevel).toBe('low');
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.title).toBe('Thinking: Low (Fast Mode)');
        expect(button.textContent).toBe('Low');
    });

    it('shows the actual medium state rather than labeling it high', () => {
        syncWebThinkingToggle(
            button,
            { provider: 'web', webThinkingLevel: 'medium' },
            '56fdd199312815e2'
        );

        expect(button.dataset.thinkingLevel).toBe('medium');
        expect(button.title).toBe('Thinking: Medium');
        expect(button.textContent).toBe('Mid');
        expect(button.classList.contains('is-fast')).toBe(false);
    });

    it('shows the fast active state for Gemini Web Flash models', () => {
        syncWebThinkingToggle(
            button,
            { provider: 'web', webThinkingLevel: 'minimal' },
            '8c46e95b1a07cecc'
        );

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(true);
        expect(button.dataset.thinkingLevel).toBe('minimal');
        expect(button.dataset.fastThinkingLevel).toBe('minimal');
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.title).toBe('Thinking: Minimal (Fast Mode)');
    });

    it('shows the fast active state for Gemini 4 Argon', () => {
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'minimal' }, 'argon');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(true);
        expect(button.dataset.thinkingLevel).toBe('low');
        expect(button.dataset.fastThinkingLevel).toBe('low');
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.title).toBe('Thinking: Low (Fast Mode)');
    });

    it('uses deep mode wording for the high state', () => {
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'high' }, 'argon');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(false);
        expect(button.dataset.thinkingLevel).toBe('high');
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(button.title).toBe('Thinking: High (Deep Mode)');
    });

    it('hides outside the Gemini Web reverse provider', () => {
        syncWebThinkingToggle(
            button,
            { provider: 'official', webThinkingLevel: 'minimal' },
            '8c46e95b1a07cecc'
        );

        expect(button.hidden).toBe(true);
        expect(button.classList.contains('is-fast')).toBe(false);
        expect(button.getAttribute('aria-pressed')).toBe('false');
    });
});
