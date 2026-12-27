import { afterEach, describe, expect, it, vi } from 'vitest';
import { getUiLanguage } from './ui_language.js';

describe('getUiLanguage', () => {
    afterEach(() => {
        delete globalThis.chrome;
    });

    it('prefers the stored extension language over the browser language', async () => {
        globalThis.chrome = {
            i18n: { getUILanguage: () => 'en-US' },
            storage: { local: { get: vi.fn(async () => ({ geminiLanguage: 'zh-CN' })) } },
        };

        await expect(getUiLanguage()).resolves.toBe('zh');
        expect(chrome.storage.local.get).toHaveBeenCalledWith(['geminiLanguage']);
    });

    it('falls back to the browser UI language when the preference is system or missing', async () => {
        globalThis.chrome = {
            i18n: { getUILanguage: () => 'zh-CN' },
            storage: { local: { get: vi.fn(async () => ({ geminiLanguage: 'system' })) } },
        };

        await expect(getUiLanguage()).resolves.toBe('zh');
    });

    it('falls back to English when storage is unavailable', async () => {
        globalThis.chrome = { i18n: { getUILanguage: () => 'fr-FR' } };

        await expect(getUiLanguage()).resolves.toBe('en');
    });

    it('uses the browser language when the storage read fails', async () => {
        globalThis.chrome = {
            i18n: { getUILanguage: () => 'zh-TW' },
            storage: {
                local: {
                    get: vi.fn(async () => {
                        throw new Error('unavailable');
                    }),
                },
            },
        };

        await expect(getUiLanguage()).resolves.toBe('zh');
    });
});
