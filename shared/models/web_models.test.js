import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEB_MODEL,
    createWebModelOptionMarkup,
    createWebModelOptions,
    getWebModelHeaderConfig,
} from './web_models.js';

describe('web model metadata', () => {
    it('lists current chat models with stable values', () => {
        expect(DEFAULT_WEB_MODEL).toBe('56fdd199312815e2');

        expect(createWebModelOptions()).toEqual([
            { value: '56fdd199312815e2', label: '4 Hydrogen' },
            { value: 'gemini-4-neon', label: '4 Neon' },
            { value: 'gemini-4-carbon', label: '4 Carbon' },
            { value: 'e6fa609c3fa255c0', label: '3.1 Pro' },
            { value: '95a4c0abcba24364', label: '4 Argon' },
        ]);
    });

    it('renders option markup from the same shared model list', () => {
        const markup = createWebModelOptionMarkup();

        expect(markup).toContain('<option value="56fdd199312815e2">4 Hydrogen</option>');
        expect(markup).toContain('<option value="gemini-4-neon">4 Neon</option>');
        expect(markup).toContain('<option value="gemini-4-carbon">4 Carbon</option>');
        expect(markup).toContain('<option value="e6fa609c3fa255c0">3.1 Pro</option>');
        expect(markup).toContain('<option value="95a4c0abcba24364">4 Argon</option>');
        expect(markup).not.toContain('3.5 Flash-Lite');
        expect(markup).not.toContain('3.8 Flash');
        expect(markup).not.toContain('gemini-3.1-flash-image-preview');
        expect(markup).not.toContain('gemini-3-pro-image-preview-11-2025');
    });

    it('does not support removed image-preview models through header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-3.1-flash-image-preview')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-pro-image-preview-11-2025')).toBeNull();
    });

    it('normalizes legacy model aliases through the public header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-2.5-flash')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('gemini-3.1-flash-lite')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('gemini-3.5-flash-lite')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('gemini-3.8-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.7-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3-flash-thinking')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3-pro')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-4-argon')).toEqual({
            hash: '95a4c0abcba24364',
            legacyMode: 1,
            mode: 8,
            fastThinkingLevel: 'low',
        });
        expect(getWebModelHeaderConfig('gemini-4-hydrogen')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-4-neon')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-4-carbon')).toEqual(
            getWebModelHeaderConfig('95a4c0abcba24364')
        );
    });
});
