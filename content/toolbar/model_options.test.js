import { beforeAll, describe, expect, it } from 'vitest';

describe('toolbar web model helper', () => {
    beforeAll(async () => {
        globalThis.window = {};
        await import('../../shared/models/web_model_catalog.js');
        window.GeminiNexusWebModelCatalog = globalThis.GeminiNexusWebModelCatalog;
        await import('./model_options.js');
    });

    it('uses the same current models for quick asks and image actions', () => {
        const helper = window.GeminiWebModels;
        expect(helper.createOptions().map((option) => option.value)).toEqual([
            'auto',
            'hydrogen',
            'neon',
            'carbon',
        ]);
        expect(helper.createOptionMarkup()).not.toMatch(/argon|3\.5|3\.1/i);
        for (const { value } of helper.createOptions())
            expect(helper.resolveImagePromptModel(value)).toBe(value);
        expect(helper.resolveImagePromptModel('argon')).toBe('neon');
        expect(helper.resolveImagePromptModel('')).toBe('auto');
        expect(helper.normalizeModel('95a4c0abcba24364')).toBe('neon');
        expect(helper.normalizeModel('cf41b0e0dd7d53e5')).toBe('auto');
        expect(helper.normalizeModel('gemini-3.8-flash')).toBe('hydrogen');
    });
});
