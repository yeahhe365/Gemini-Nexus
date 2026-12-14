// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLanguagePreference } from '../core/i18n.js';
import { syncWebThinkingToggle } from './web_thinking_toggle.js';

function installButton() {
    document.body.innerHTML = `
        <button id="web-thinking-toggle" hidden aria-pressed="false"><span class="thinking-label"></span></button>
    `;
    return document.getElementById('web-thinking-toggle');
}

describe('web thinking toggle UI', () => {
    let button;

    beforeEach(() => {
        button = installButton();
    });

    afterEach(() => setLanguagePreference('system'));

    it('defaults Hydrogen to the active fast state when no thinking level is stored', () => {
        syncWebThinkingToggle(button, { provider: 'web' }, 'hydrogen');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(true);
        expect(button.dataset.thinkingLevel).toBe('low');
        expect(button.dataset.fastThinkingLevel).toBe('low');
        expect(button.hasAttribute('aria-pressed')).toBe(false);
        expect(button.title).toBe('Thinking: Low (Fast Mode)');
        expect(button.textContent).toBe('Fast');
    });

    it('hides the button on Auto after a manual choice', () => {
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'medium' }, 'neon');
        expect(
            syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'medium' }, 'auto')
        ).toBe(false);
        expect(button.hidden).toBe(true);
        expect(button.dataset.thinkingLevel).toBeUndefined();
    });

    it.each([
        ['zh', '均衡', '思考：中（均衡模式）'],
        ['en', 'Mid', 'Thinking: Medium (Balanced Mode)'],
    ])('displays the medium state in %s', (lang, label, title) => {
        setLanguagePreference(lang);
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'medium' }, 'carbon');
        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(false);
        expect(button.textContent).toBe(label);
        expect(button.title).toBe(title);
        expect(button.getAttribute('aria-label')).toContain(label);
        expect(button.hasAttribute('aria-pressed')).toBe(false);
        expect(button.dataset.thinkingLevel).toBe('medium');
    });

    it('shows the fast active state for Gemini 4 Neon', () => {
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'minimal' }, 'neon');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(true);
        expect(button.dataset.thinkingLevel).toBe('low');
        expect(button.dataset.fastThinkingLevel).toBe('low');
        expect(button.hasAttribute('aria-pressed')).toBe(false);
        expect(button.title).toBe('Thinking: Low (Fast Mode)');
        expect(button.textContent).toBe('Fast');
    });

    it('uses deep mode wording for the high state', () => {
        syncWebThinkingToggle(button, { provider: 'web', webThinkingLevel: 'high' }, 'neon');

        expect(button.hidden).toBe(false);
        expect(button.classList.contains('is-fast')).toBe(false);
        expect(button.dataset.thinkingLevel).toBe('high');
        expect(button.hasAttribute('aria-pressed')).toBe(false);
        expect(button.title).toBe('Thinking: High (Deep Mode)');
        expect(button.textContent).toBe('Deep');
    });

    it('hides outside the Gemini Web reverse provider', () => {
        syncWebThinkingToggle(
            button,
            { provider: 'official', webThinkingLevel: 'minimal' },
            'neon'
        );

        expect(button.hidden).toBe(true);
        expect(button.classList.contains('is-fast')).toBe(false);
        expect(button.getAttribute('aria-pressed')).toBe('false');
    });
});
