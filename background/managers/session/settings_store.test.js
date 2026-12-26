import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getConnectionSettings } from './settings_store.js';

describe('getConnectionSettings', () => {
    let storedSettings;

    beforeEach(() => {
        storedSettings = {};
        globalThis.chrome = {
            storage: {
                local: {
                    get: vi.fn(async () => storedSettings),
                    set: vi.fn(async () => {}),
                },
            },
        };
    });

    afterEach(() => {
        delete globalThis.chrome;
        vi.restoreAllMocks();
    });

    it('reads the saved model for the requested provider, ignoring the shared legacy key', async () => {
        storedSettings = {
            geminiProvider: 'web',
            geminiModel: 'argon',
            geminiWebSelectedModel: '8c46e95b1a07cecc',
            geminiOfficialSelectedModel: 'gemini-4-neon',
        };
        expect((await getConnectionSettings()).selectedModel).toBe('auto');
        expect((await getConnectionSettings({ provider: 'official' })).selectedModel).toBe(
            'gemini-4-neon'
        );
        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            expect.arrayContaining(['geminiOfficialSelectedModel', 'geminiWebSelectedModel'])
        );
    });

    it('rotates official API keys from the stored pointer and wraps to the first key', async () => {
        storedSettings = {
            geminiProvider: 'official',
            geminiApiKey: ' key-a, key-b, key-c ',
            geminiApiKeyPointer: 2,
        };

        const settings = await getConnectionSettings();

        expect(settings.apiKey).toBe('key-c');
        expect(chrome.storage.local.set).toHaveBeenCalledWith({ geminiApiKeyPointer: 0 });
    });

    it('resets an out-of-bounds official API key pointer before advancing it', async () => {
        storedSettings = {
            geminiProvider: 'official',
            geminiApiKey: 'key-a,key-b',
            geminiApiKeyPointer: 9,
        };

        const settings = await getConnectionSettings();

        expect(settings.apiKey).toBe('key-a');
        expect(chrome.storage.local.set).toHaveBeenCalledWith({ geminiApiKeyPointer: 1 });
    });

    it('continues with the selected official API key when pointer persistence fails', async () => {
        storedSettings = {
            geminiProvider: 'official',
            geminiApiKey: 'key-a,key-b',
            geminiApiKeyPointer: 0,
        };
        chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage quota exceeded'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

        try {
            const settings = await getConnectionSettings();

            expect(settings.apiKey).toBe('key-a');
            expect(warnSpy).toHaveBeenCalledWith(
                '[Gemini Nexus] Failed to persist Official API key rotation pointer:',
                expect.any(Error)
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('gives concurrent requests different official API keys', async () => {
        storedSettings = {
            geminiProvider: 'official',
            geminiApiKey: 'key-a, key-b, key-c',
            geminiApiKeyPointer: 0,
        };
        chrome.storage.local.get = vi.fn(async () => ({ ...storedSettings }));
        chrome.storage.local.set = vi.fn(async (update) => {
            Object.assign(storedSettings, update);
        });

        const [first, second] = await Promise.all([
            getConnectionSettings(),
            getConnectionSettings(),
        ]);

        expect([first.apiKey, second.apiKey]).toEqual(['key-a', 'key-b']);
        expect(storedSettings.geminiApiKeyPointer).toBe(2);
    });

    it('restores Gemini Web thinking level with a fast default', async () => {
        storedSettings = {
            geminiProvider: 'web',
            geminiWebThinkingLevel: 'minimal',
        };

        await expect(getConnectionSettings()).resolves.toEqual(
            expect.objectContaining({
                provider: 'web',
                webThinkingLevel: 'minimal',
            })
        );

        storedSettings = { geminiProvider: 'web' };
        await expect(getConnectionSettings()).resolves.toEqual(
            expect.objectContaining({
                webThinkingLevel: 'minimal',
            })
        );
    });

    it('reads the current Web account for each request after account settings change', async () => {
        storedSettings = { geminiAccountIndices: '2,3', geminiAccountPointer: 1 };
        expect((await getConnectionSettings()).webAccountIndex).toBe('3');
        expect(chrome.storage.local.get).toHaveBeenCalledWith(
            expect.arrayContaining(['geminiAccountIndices', 'geminiAccountPointer'])
        );
        storedSettings.geminiAccountIndices = '7';
        expect((await getConnectionSettings()).webAccountIndex).toBe('7');
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('restores the Gemini Web temporary chat switch', async () => {
        storedSettings = {
            geminiProvider: 'web',
            geminiWebTemporaryChat: true,
        };

        await expect(getConnectionSettings()).resolves.toEqual(
            expect.objectContaining({
                provider: 'web',
                webTemporaryChat: true,
            })
        );

        storedSettings = { geminiProvider: 'web' };
        await expect(getConnectionSettings()).resolves.toEqual(
            expect.objectContaining({
                webTemporaryChat: false,
            })
        );
    });

    it('lets routed toolbar requests override the stored provider for one request', async () => {
        storedSettings = {
            geminiProvider: 'web',
            geminiOpenaiBaseUrl: 'https://api.x.ai/v1',
            geminiOpenaiApiKey: 'xai-key',
            geminiOpenaiModel: 'grok-4.3',
        };

        await expect(getConnectionSettings({ provider: 'openai' })).resolves.toEqual(
            expect.objectContaining({
                provider: 'openai',
                openaiBaseUrl: 'https://api.x.ai/v1',
                openaiApiKey: 'xai-key',
                openaiModel: 'grok-4.3',
            })
        );
    });

    it('restores dedicated provider credentials and allows provider overrides', async () => {
        storedSettings = {
            geminiProvider: 'web',
            geminiDeepseekApiKey: 'deepseek-key',
            geminiDeepseekModel: 'deepseek-v4-pro',
            geminiDeepseekThinkingLevel: 'high',
        };

        await expect(getConnectionSettings({ provider: 'deepseek' })).resolves.toEqual(
            expect.objectContaining({
                provider: 'deepseek',
                dedicatedApiProviders: expect.objectContaining({
                    deepseek: expect.objectContaining({
                        apiKey: 'deepseek-key',
                        model: 'deepseek-v4-pro',
                        thinkingLevel: 'high',
                    }),
                }),
            })
        );
    });

    it('returns safe defaults and does not throw when storage rejects', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.storage.local.get.mockRejectedValue(new Error('storage quota exceeded'));

        const settings = await getConnectionSettings();

        expect(settings.provider).toBe('web');
        expect(settings.webAccountIndex).toBeUndefined();
        expect(settings.openaiBaseUrl).toBe('');
        expect(settings.openaiApiKey).toBe('');
        expect(settings.openaiModel).toBe('');
        expect(warnSpy).toHaveBeenCalled();
    });
});
