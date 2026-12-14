import { describe, expect, it } from 'vitest';
import {
    DEFAULT_WEB_MODEL,
    normalizeWebModel,
    createWebModelOptionMarkup,
    createWebModelOptions,
    getSupportedWebModelValues,
    getWebModelHeaderConfig,
} from './web_models.js';

describe('web model metadata', () => {
    const expected = [
        { value: 'auto', label: 'Auto' },
        { value: 'hydrogen', label: '4 Hydrogen' },
        { value: 'neon', label: '4 Neon' },
        { value: 'carbon', label: '4 Carbon' },
    ];
    it('lists all four current web choices and defaults to Auto', () => {
        expect(DEFAULT_WEB_MODEL).toBe('auto');
        expect(createWebModelOptions()).toEqual(expected);
        expect(getSupportedWebModelValues()).toEqual(expected.map(({ value }) => value));
        expect(createWebModelOptionMarkup()).toBe(
            expected
                .map(({ value, label }) => `<option value="${value}">${label}</option>`)
                .join('')
        );
    });
    it.each([
        ['', 'auto'],
        ['4-neon', 'neon'],
        ['gemini-4-carbon', 'carbon'],
        ['gemini-4-hydrogen', 'hydrogen'],
        ['argon', 'neon'],
        ['95a4c0abcba24364', 'neon'],
        ['gemini-3.1-pro', 'auto'],
        ['8c46e95b1a07cecc', 'auto'],
        ['56fdd199312815e2', 'hydrogen'],
        ['custom-api', 'custom-api'],
    ])('migrates the stored Web preference %s', (saved, expectedValue) => {
        expect(normalizeWebModel(saved)).toBe(expectedValue);
        expect(normalizeWebModel(expectedValue)).toBe(expectedValue);
    });
    it('does not support removed image-preview models through header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-3.1-flash-image-preview')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-pro-image-preview-11-2025')).toBeNull();
    });

    it('normalizes legacy model aliases through the public header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-4-argon')).toEqual(getWebModelHeaderConfig('argon'));
        expect(getWebModelHeaderConfig('gemini-4')).toEqual(getWebModelHeaderConfig('argon'));
        expect(getWebModelHeaderConfig('95a4c0abcba24364')).toEqual(
            getWebModelHeaderConfig('argon')
        );
        expect(getWebModelHeaderConfig('gemini-4-hydrogen')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.8-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.7-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.5-flash-lite')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('cf41b0e0dd7d53e5')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('gemini-3.1-pro')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-3.1-pro-preview')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-3.6-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-flash-thinking')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3.5-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3.1-flash-lite')).toBeNull();
    });
});
