import { describe, expect, it } from 'vitest';

import {
    buildConnectionSettingsForSave,
    buildContextSettingsForSave,
    normalizeAccountIndices,
} from './settings_save.js';
import {
    createConnectionSettingsPayload,
    createConnectionStorageUpdate,
} from '../../../shared/settings/connection.js';
import { DEFAULT_CONTEXT_RECENT_TURNS } from '../../../shared/config/constants.js';

describe('settings save helpers', () => {
    it('normalizes comma-separated account indices before saving', () => {
        expect(normalizeAccountIndices('0, abc, 2, ,03')).toBe('0,2,03');
        expect(normalizeAccountIndices('abc')).toBe('0');
    });

    it('clamps context recent turns to the supported settings range', () => {
        expect(
            buildContextSettingsForSave({ contextMode: 'recent', contextRecentTurns: 99 })
        ).toEqual({
            mode: 'recent',
            recentTurns: 50,
        });
        expect(
            buildContextSettingsForSave({ contextMode: 'summary', contextRecentTurns: 'bad' })
        ).toMatchObject({
            mode: 'summary',
            recentTurns: DEFAULT_CONTEXT_RECENT_TURNS,
        });
    });

    it('preserves the currently selected OpenAI model while saving connection form data', () => {
        expect(
            buildConnectionSettingsForSave(
                {
                    provider: 'openai',
                    webTemporaryChat: true,
                    openaiModel: 'gpt-5,gpt-5-mini',
                    openaiUseResponsesApi: true,
                    openaiWebSearch: true,
                    mcpServers: [{ id: 'srv-1', url: 'http://localhost/mcp' }],
                },
                { openaiSelectedModel: 'gpt-5-mini', webThinkingLevel: 'minimal' }
            )
        ).toMatchObject({
            provider: 'openai',
            webThinkingLevel: 'minimal',
            webTemporaryChat: true,
            openaiModel: 'gpt-5,gpt-5-mini',
            openaiSelectedModel: 'gpt-5-mini',
            openaiUseResponsesApi: true,
            openaiWebSearch: true,
            mcpServers: [{ id: 'srv-1', url: 'http://localhost/mcp' }],
        });
    });

    it('normalizes dedicated provider settings while saving connection form data', () => {
        expect(
            buildConnectionSettingsForSave(
                {
                    provider: 'deepseek',
                    dedicatedApiProviders: {
                        deepseek: {
                            baseUrl: 'https://api.deepseek.com',
                            apiKey: 'deepseek-key',
                            model: 'deepseek-v4-pro',
                            selectedModel: 'deepseek-v4-pro',
                            thinkingLevel: 'high',
                        },
                    },
                },
                { webThinkingLevel: 'high' }
            )
        ).toMatchObject({
            provider: 'deepseek',
            dedicatedApiProviders: expect.objectContaining({
                deepseek: expect.objectContaining({
                    apiKey: 'deepseek-key',
                    selectedModel: 'deepseek-v4-pro',
                    thinkingLevel: 'high',
                }),
            }),
        });
    });

    it.each([
        ['official', 'gemini-4-neon', 'geminiOfficialSelectedModel'],
        ['web', 'neon', 'geminiWebSelectedModel'],
        ['deepseek', 'deepseek-v4-pro', 'geminiDeepseekSelectedModel'],
        ['openai', 'private-b', 'geminiOpenaiSelectedModel'],
    ])('persists the requested %s model when changing providers', (provider, model, key) => {
        const stored = { geminiProvider: 'web', geminiOpenaiModel: 'private-a, private-b' };
        const current = createConnectionSettingsPayload(stored);
        const next = buildConnectionSettingsForSave({ ...current, provider }, current, {
            provider,
            model,
        });
        expect(next.selectedModel).toBe(model);
        const update = createConnectionStorageUpdate(next);
        expect(update[key]).toBe(model);
        expect(createConnectionSettingsPayload({ ...stored, ...update }).selectedModel).toBe(model);
    });

    it('keeps old API preferences while switching from a legacy installation and back', () => {
        let stored = { geminiProvider: 'official', geminiModel: 'gemini-4-argon' };
        const apply = (provider, pending) => {
            const current = createConnectionSettingsPayload(stored);
            const next = buildConnectionSettingsForSave({ ...current, provider }, current, pending);
            stored = { ...stored, ...createConnectionStorageUpdate(next) };
            expect(createConnectionSettingsPayload(stored).selectedModel).toBe(next.selectedModel);
            return next.selectedModel;
        };
        expect(apply('web', { provider: 'web', model: 'carbon' })).toBe('carbon');
        expect(apply('official')).toBe('gemini-4-carbon');
        expect(apply('web')).toBe('carbon');
        expect(apply('official', { provider: 'official', model: 'gemini-4-neon' })).toBe(
            'gemini-4-neon'
        );
        expect(apply('web')).toBe('carbon');
        expect(apply('official')).toBe('gemini-4-neon');
    });

    it('does not overwrite newer picker choices from a stale settings page', () => {
        const stored = {
            geminiProvider: 'deepseek',
            geminiDeepseekSelectedModel: 'deepseek-v4-pro',
            geminiOpenaiModel: 'first, second',
            geminiOpenaiSelectedModel: 'second',
        };
        const current = createConnectionSettingsPayload(stored);
        for (const pending of [
            null,
            { provider: 'web', model: 'argon' },
            { provider: 'deepseek', model: 'missing' },
        ]) {
            const update = createConnectionStorageUpdate(
                buildConnectionSettingsForSave(current, current, pending)
            );
            expect(Object.keys(update).filter((key) => key.endsWith('SelectedModel'))).toEqual([]);
        }
    });

    it('replaces a deleted model with the first configured option immediately and after reload', () => {
        const stored = {
            geminiProvider: 'official',
            geminiOfficialModel: 'custom-a, custom-b',
            geminiOfficialSelectedModel: 'custom-b',
        };
        const current = createConnectionSettingsPayload(stored);
        const next = buildConnectionSettingsForSave(
            { ...current, officialModel: 'custom-c, custom-a' },
            current
        );
        const update = createConnectionStorageUpdate(next);
        expect(next.selectedModel).toBe('custom-c');
        expect(update.geminiOfficialSelectedModel).toBe('custom-c');
        expect(createConnectionSettingsPayload({ ...stored, ...update }).selectedModel).toBe(
            'custom-c'
        );
    });

    it('keeps an upgraded OpenRouter selection after saving settings and reopening', () => {
        const stored = {
            geminiProvider: 'openrouter',
            geminiOpenrouterModel:
                'openai/gpt-5.6-terra, anthropic/claude-sonnet-5, google/gemini-3.1-pro, deepseek/deepseek-v4-flash',
            geminiOpenrouterSelectedModel: 'google/gemini-3.1-pro',
        };
        const current = createConnectionSettingsPayload(stored);
        const update = createConnectionStorageUpdate(
            buildConnectionSettingsForSave(current, current)
        );
        expect(update).not.toHaveProperty('geminiOpenrouterSelectedModel');
        expect(createConnectionSettingsPayload({ ...stored, ...update }).selectedModel).toBe(
            'google/gemini-3.1-pro-preview'
        );
        expect(
            createConnectionSettingsPayload({
                ...stored,
                ...update,
                geminiOpenrouterSelectedModel: 'qwen/qwen4-max',
            }).selectedModel
        ).toBe('qwen/qwen4-max');
    });
});
