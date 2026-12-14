import { describe, expect, it } from 'vitest';
import { createModelOptions, getPreferredModel } from './model_options.js';

describe('model options preferred selection', () => {
    it('upgrades a saved Web hash to the catalog value', () => {
        expect(getPreferredModel({ provider: 'web', selectedModel: 'cf41b0e0dd7d53e5' }, '')).toBe(
            'auto'
        );
        expect(getPreferredModel({ provider: 'web', selectedModel: '95a4c0abcba24364' }, '')).toBe(
            'neon'
        );
        expect(getPreferredModel({ provider: 'web', selectedModel: '56fdd199312815e2' }, '')).toBe(
            'hydrogen'
        );
    });

    it('keeps a current Web selection as-is', () => {
        expect(getPreferredModel({ provider: 'web', selectedModel: 'carbon' }, '')).toBe('carbon');
        expect(getPreferredModel({ provider: 'web', selectedModel: '' }, 'neon')).toBe('neon');
    });

    it('does not rewrite official API model ids that overlap Web aliases', () => {
        expect(
            getPreferredModel(
                { provider: 'official', selectedModel: 'gemini-3.8-flash' },
                'gemini-4-hydrogen'
            )
        ).toBe('gemini-3.8-flash');
    });

    it('keeps the display name separate from each provider-specific request ID', () => {
        expect(createModelOptions({ provider: 'official' })).toContainEqual({
            value: 'gemini-4-neon',
            label: 'Gemini 4 Neon',
        });
        expect(createModelOptions({ provider: 'anthropic' })).toContainEqual({
            value: 'claude-sonnet-5-5',
            label: 'Claude Sonnet 5.5',
        });
        expect(createModelOptions({ provider: 'openrouter' })).toContainEqual({
            value: 'anthropic/claude-sonnet-5.5',
            label: 'Claude Sonnet 5.5',
        });
        expect(createModelOptions({ provider: 'openai', openaiModel: 'custom-model' })).toEqual([
            { value: 'custom-model', label: 'custom-model' },
        ]);
    });
});
