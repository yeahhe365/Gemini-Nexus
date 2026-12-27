import { describe, expect, it } from 'vitest';
import { normalizeLanguagePreference, resolveUiLanguage } from './language.js';

describe('ui language preference', () => {
    it.each([
        ['zh', 'zh'],
        ['zh-CN', 'zh'],
        [' ZH_Hant_TW ', 'zh'],
        ['en', 'en'],
        ['en-US', 'en'],
        ['system', 'system'],
        ['fr-FR', 'system'],
        ['', 'system'],
        [null, 'system'],
        [undefined, 'system'],
        [42, 'system'],
    ])('normalizes %j to %s', (value, expected) => {
        expect(normalizeLanguagePreference(value)).toBe(expected);
    });

    it.each([
        ['zh', 'en-US', 'zh'],
        ['en', 'zh-CN', 'en'],
        ['system', 'zh-CN', 'zh'],
        ['system', 'ZH-Hant', 'zh'],
        ['system', 'en-US', 'en'],
        ['system', 'fr-FR', 'en'],
        ['unknown', 'zh-TW', 'zh'],
        [null, '', 'en'],
    ])('resolves preference %j with browser %j to %s', (preference, browser, expected) => {
        expect(resolveUiLanguage(preference, browser)).toBe(expected);
    });
});
