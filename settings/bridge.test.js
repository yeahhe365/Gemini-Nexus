// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StandaloneSettingsBridge } from './bridge.js';
import { downloadText } from '../sidepanel/core/downloads.js';
import { importHistoryData } from '../sidepanel/core/data_import.js';

vi.mock('../sidepanel/core/downloads.js', () => ({
    downloadText: vi.fn(),
}));

function createController() {
    return {
        defaultShortcuts: {
            quickAsk: 'Alt+Q',
            openPanel: 'Alt+G',
            browserControl: 'Alt+Shift+B',
            ocrCapture: 'Alt+O',
            snipCapture: 'Alt+S',
        },
        updateShortcuts: vi.fn(),
        updateTheme: vi.fn(),
        updateLanguage: vi.fn(),
        updateTextSelection: vi.fn(),
        updateTextSelectionBlacklist: vi.fn(),
        updateCustomSelectionTools: vi.fn(),
        updateImageTools: vi.fn(),
        updateImageToolsBlacklist: vi.fn(),
        updateGeneratedImageWatermarkRemoval: vi.fn(),
        updateSidebarBehavior: vi.fn(),
        updateSidePanelScope: vi.fn(),
        updateAccountIndices: vi.fn(),
        updateContextSettings: vi.fn(),
        updateConnectionSettings: vi.fn(),
        updateAppVersion: vi.fn(),
        refreshGithubMetadata: vi.fn(),
        updateMcpTestResult: vi.fn(),
        updateMcpToolsResult: vi.fn(),
        updateProviderModelsResult: vi.fn(),
        saveLogFile: vi.fn(),
    };
}

describe('StandaloneSettingsBridge', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        globalThis.chrome = {
            runtime: {
                lastError: null,
                getManifest: vi.fn(() => ({ version: '5.0.4' })),
                sendMessage: vi.fn(() =>
                    Promise.resolve({
                        action: 'MCP_TEST_RESULT',
                        ok: true,
                        toolsCount: 2,
                    })
                ),
            },
            storage: {
                local: {
                    get: vi.fn((keys, callback) =>
                        callback({
                            geminiShortcuts: { quickAsk: 'Alt+Q' },
                            geminiTextSelectionEnabled: false,
                            geminiTextSelectionBlacklist: 'github.com',
                            geminiCustomSelectionTools: [
                                {
                                    id: 'formal',
                                    name: 'Formal',
                                    prompt: 'Rewrite: {text}',
                                    enabled: true,
                                },
                            ],
                            geminiImageToolsEnabled: false,
                            geminiGeneratedImageWatermarkRemovalEnabled: false,
                            geminiSidebarBehavior: 'restore',
                            geminiSidePanelScope: 'global',
                            geminiAccountIndices: '0,1',
                            geminiContextMode: 'recent',
                            geminiContextRecentTurns: 5,
                            geminiProvider: 'openai',
                            geminiWebTemporaryChat: true,
                            geminiOpenaiModel: 'gpt-5',
                            geminiOpenaiSelectedModel: 'gpt-5',
                        })
                    ),
                    set: vi.fn(),
                },
            },
        };
    });

    it('ignores a malformed tool list and falls back for an unsupported side panel scope', async () => {
        chrome.storage.local.get.mockImplementation((keys, complete) =>
            complete({ geminiSidePanelScope: 'legacy', geminiCustomSelectionTools: 'broken' })
        );
        const controller = createController();
        await new StandaloneSettingsBridge(controller).restoreInitialState();
        expect(controller.updateSidePanelScope).toHaveBeenCalledWith('remembered_tabs');
        expect(controller.updateCustomSelectionTools).toHaveBeenCalledWith([]);
    });

    it.each([true, false])(
        'acknowledges the whole form only after the storage callback (ok=%s)',
        async (ok) => {
            const bridge = new StandaloneSettingsBridge(createController());
            const reply = { postMessage: vi.fn(), close: vi.fn() };
            const payload = {
                reply,
                general: { accountIndices: '0,3' },
                connection: { provider: 'official' },
                context: {},
                changedKeys: [
                    'geminiAccountIndices',
                    'geminiProvider',
                    'geminiSessions',
                    'geminiWebThinkingLevel',
                ],
            };
            const saved = bridge.handleWindowMessage({
                source: window,
                data: { action: 'SAVE_SETTINGS_FORM', payload },
            });
            expect(chrome.storage.local.set).toHaveBeenCalledOnce();
            const [update, complete] = chrome.storage.local.set.mock.lastCall;
            expect(update).toEqual({ geminiAccountIndices: '0,3', geminiProvider: 'official' });
            expect(reply.postMessage).not.toHaveBeenCalled();
            if (!ok) chrome.runtime.lastError = { message: 'test storage full' };
            complete();
            chrome.runtime.lastError = null;
            await saved;
            expect(reply.postMessage).toHaveBeenCalledWith(ok);
            expect(reply.close).toHaveBeenCalledOnce();
        }
    );

    it('merges only edited shortcuts with the latest stored ones before writing', async () => {
        const bridge = new StandaloneSettingsBridge(createController());
        const reply = { postMessage: vi.fn(), close: vi.fn() };
        const request = vi.fn((_key, write) => write());
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
        try {
            chrome.storage.local.get.mockImplementationOnce((_keys, done) =>
                done({ geminiShortcuts: { quickAsk: 'Ctrl+J' } })
            );
            chrome.storage.local.set.mockImplementationOnce((_data, done) => done());
            const payload = {
                reply,
                general: { shortcuts: { quickAsk: 'Alt+Q', openPanel: 'Alt+K' } },
                changedShortcuts: ['openPanel'],
                changedKeys: ['geminiShortcuts'],
            };
            await bridge.handleWindowMessage({
                source: window,
                data: { action: 'SAVE_SETTINGS_FORM', payload },
            });
            expect(request).toHaveBeenCalledOnce();
            expect(chrome.storage.local.set.mock.calls[0][0].geminiShortcuts).toMatchObject({
                quickAsk: 'Ctrl+J',
                openPanel: 'Alt+K',
            });
            expect(reply.postMessage).toHaveBeenCalledWith(true);
        } finally {
            delete navigator.locks;
        }
    });

    it('does not update the appearance cache when the confirmed write fails', async () => {
        const bridge = new StandaloneSettingsBridge(createController());
        const reply = { postMessage: vi.fn(), close: vi.fn() };
        const payload = { reply, general: { theme: 'dark' }, changedKeys: ['geminiTheme'] };
        const send = () =>
            bridge.handleWindowMessage({
                source: window,
                data: { action: 'SAVE_SETTINGS_FORM', payload },
            });
        chrome.storage.local.set.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce();
        await send();
        expect(reply.postMessage).toHaveBeenCalledWith(false);
        expect(localStorage.getItem('geminiTheme')).toBeNull();
        await send();
        expect(reply.postMessage).toHaveBeenLastCalledWith(true);
        expect(localStorage.getItem('geminiTheme')).toBe('dark');
    });

    it('restores settings directly from extension storage', async () => {
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        await bridge.restoreInitialState();

        expect(controller.updateShortcuts).toHaveBeenCalledWith(
            expect.objectContaining({ quickAsk: 'Alt+Q', openPanel: 'Alt+G' })
        );
        expect(controller.updateTextSelection).toHaveBeenCalledWith(false);
        expect(controller.updateTextSelectionBlacklist).toHaveBeenCalledWith('github.com');
        expect(controller.updateCustomSelectionTools).toHaveBeenCalledWith([
            {
                id: 'formal',
                name: 'Formal',
                prompt: 'Rewrite: {text}',
                enabled: true,
            },
        ]);
        expect(controller.updateImageTools).toHaveBeenCalledWith(false);
        expect(controller.updateGeneratedImageWatermarkRemoval).toHaveBeenCalledWith(false);
        expect(controller.updateSidebarBehavior).toHaveBeenCalledWith('restore');
        expect(controller.updateSidePanelScope).toHaveBeenCalledWith('global');
        expect(controller.updateContextSettings).toHaveBeenCalledWith({
            mode: 'recent',
            recentTurns: 5,
        });
        expect(controller.updateConnectionSettings).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'openai',
                selectedModel: 'gpt-5',
                webTemporaryChat: true,
            })
        );
        expect(controller.refreshGithubMetadata).toHaveBeenCalled();
    });

    it('restores default settings when extension storage cannot be read on startup', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Settings storage unavailable' };
            callback(undefined);
            chrome.runtime.lastError = null;
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        try {
            await bridge.restoreInitialState();

            expect(controller.updateShortcuts).toHaveBeenCalledWith(
                expect.objectContaining({ quickAsk: 'Alt+Q', openPanel: 'Alt+G' })
            );
            expect(controller.updateConnectionSettings).toHaveBeenCalledWith(
                expect.objectContaining({ provider: 'web' })
            );
            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to restore settings from extension storage:',
                expect.any(Error)
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('saves settings messages without the sidepanel iframe bridge', () => {
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'SAVE_TEXT_SELECTION_BLACKLIST',
                payload: 'github.com',
            },
        });

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiTextSelectionBlacklist: 'github.com',
        });
    });

    it('preserves theme and language caches and writes context settings together', () => {
        const bridge = new StandaloneSettingsBridge(createController());
        const send = (action, payload) =>
            bridge.handleWindowMessage({ source: window, data: { action, payload } });
        send('SAVE_THEME', 'invalid');
        send('SAVE_LANGUAGE', ' zh ');
        send('SAVE_CONTEXT_SETTINGS', { mode: 'recent', recentTurns: 999 });
        send('SAVE_MODEL', 'sidepanel-only');
        expect(localStorage.getItem('geminiTheme')).toBe('system');
        expect(localStorage.getItem('geminiLanguage')).toBe('zh');
        expect(chrome.storage.local.set.mock.calls).toEqual([
            [{ geminiTheme: 'system' }],
            [{ geminiLanguage: 'zh' }],
            [{ geminiContextMode: 'recent', geminiContextRecentTurns: 50 }],
        ]);
    });

    it('logs standalone settings save failures', async () => {
        chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage quota exceeded'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        try {
            bridge.handleWindowMessage({
                source: window,
                data: {
                    action: 'SAVE_TEXT_SELECTION_BLACKLIST',
                    payload: 'github.com',
                },
            });
            await Promise.resolve();

            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to save standalone settings:',
                expect.any(Error)
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('saves custom selection tools without the sidepanel iframe bridge', () => {
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'SAVE_CUSTOM_SELECTION_TOOLS',
                payload: [{ id: 'formal', name: 'Formal', prompt: 'Rewrite: {text}' }],
            },
        });

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiCustomSelectionTools: [
                { id: 'formal', name: 'Formal', prompt: 'Rewrite: {text}', enabled: true },
            ],
        });
    });

    it('saves generated image watermark removal without the sidepanel iframe bridge', () => {
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'SAVE_GENERATED_IMAGE_WATERMARK_REMOVAL',
                payload: false,
            },
        });

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiGeneratedImageWatermarkRemovalEnabled: false,
        });
    });

    it('forwards MCP test requests and applies the response to the settings controller', async () => {
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'FORWARD_TO_BACKGROUND',
                payload: { action: 'MCP_TEST_CONNECTION' },
            },
        });

        await vi.waitFor(() =>
            expect(controller.updateMcpTestResult).toHaveBeenCalledWith({
                action: 'MCP_TEST_RESULT',
                ok: true,
                toolsCount: 2,
            })
        );
    });

    it('forwards provider model-list responses to the settings controller', async () => {
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            action: 'PROVIDER_MODELS_RESULT',
            ok: true,
            provider: 'openrouter',
            models: ['openai/gpt-5.2'],
        });
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'FORWARD_TO_BACKGROUND',
                payload: { action: 'GET_PROVIDER_MODELS', provider: 'openrouter' },
            },
        });

        await vi.waitFor(() =>
            expect(controller.updateProviderModelsResult).toHaveBeenCalledWith({
                action: 'PROVIDER_MODELS_RESULT',
                ok: true,
                provider: 'openrouter',
                models: ['openai/gpt-5.2'],
            })
        );
    });

    it('exports settings data without API keys from the standalone settings page', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiTheme: 'dark',
                geminiApiKey: 'official-secret',
                geminiOpenaiApiKey: 'openai-secret',
                geminiMcpServers: [
                    {
                        id: 'srv',
                        headers: {
                            Authorization: 'Bearer local',
                            'X-Workspace': 'docs',
                        },
                        auth: { type: 'bearer', token: 'secret' },
                    },
                ],
            })
        );
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: { action: 'EXPORT_SETTINGS_DATA' },
        });

        await vi.waitFor(() => expect(downloadText).toHaveBeenCalled());
        const exported = JSON.parse(downloadText.mock.calls.at(-1)[0]);

        expect(exported.settings.geminiTheme).toBe('dark');
        expect(exported.settings).not.toHaveProperty('geminiApiKey');
        expect(exported.settings).not.toHaveProperty('geminiOpenaiApiKey');
        expect(exported.settings.geminiMcpServers[0].headers).toEqual({
            'X-Workspace': 'docs',
        });
        expect(exported.settings.geminiMcpServers[0].auth).toEqual({ type: 'bearer' });
    });

    it('logs export read failures without downloading partial settings data', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        try {
            await expect(bridge.exportSettingsData()).resolves.toBeUndefined();

            expect(downloadText).not.toHaveBeenCalled();
            expect(warnSpy).toHaveBeenCalledWith(
                'Unable to export settings data:',
                expect.any(Error)
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('imports history data from the standalone settings page', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [{ id: 'existing', messages: [{ role: 'user' }] }],
                geminiGroups: [],
                geminiDeletedSessionIds: { imported: 1 },
            })
        );
        chrome.storage.local.set.mockImplementation((update, callback) => callback?.());
        const postSpy = vi.spyOn(window, 'postMessage');
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'IMPORT_HISTORY_DATA',
                payload: {
                    type: 'GeminiNexus-History',
                    history: [{ id: 'imported', messages: [{ role: 'ai' }] }],
                },
            },
        });

        await vi.waitFor(() =>
            expect(chrome.storage.local.set).toHaveBeenCalledWith(
                {
                    geminiSessions: [
                        { id: 'existing', messages: [{ role: 'user' }] },
                        { id: 'imported', messages: [{ role: 'ai' }] },
                    ],
                    geminiGroups: [],
                    geminiDeletedSessionIds: {},
                },
                expect.any(Function)
            )
        );
        expect(postSpy).toHaveBeenCalledWith(
            {
                action: 'DATA_IMPORT_RESULT',
                payload: { kind: 'history', ok: true },
            },
            '*'
        );
    });

    it('serializes overlapping imports from settings and the side panel through the write callback', async () => {
        let stored = {};
        let finishFirst;
        chrome.storage.local.get.mockImplementation((keys, callback) => callback(stored));
        chrome.storage.local.set.mockImplementation((...args) => {
            const commit = () => {
                stored = args[0];
                args[1]();
            };
            if (!finishFirst) finishFirst = commit;
            else commit();
        });
        const file = (id) => ({ type: 'GeminiNexus-History', history: [{ id }] });
        const bridge = new StandaloneSettingsBridge(createController());
        const first = bridge.importHistoryData(file('one'));
        const second = importHistoryData({ postMessage: vi.fn() }, file('two'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(chrome.storage.local.get).toHaveBeenCalledOnce();
        finishFirst();
        await Promise.all([first, second]);
        expect(stored.geminiSessions).toEqual([{ id: 'one' }, { id: 'two' }]);
    });

    it('reports history import read failures instead of writing partial data', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) => {
            chrome.runtime.lastError = { message: 'Storage read failed' };
            callback({});
            chrome.runtime.lastError = null;
        });
        const postSpy = vi.spyOn(window, 'postMessage');
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'IMPORT_HISTORY_DATA',
                payload: {
                    type: 'GeminiNexus-History',
                    history: [{ id: 'imported', messages: [{ role: 'ai' }] }],
                },
            },
        });

        await vi.waitFor(() =>
            expect(postSpy).toHaveBeenCalledWith(
                {
                    action: 'DATA_IMPORT_RESULT',
                    payload: {
                        kind: 'history',
                        ok: false,
                        error: 'Storage read failed',
                    },
                },
                '*'
            )
        );
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('waits for the storage callback before restoring imported settings or reporting success', async () => {
        let finish;
        chrome.storage.local.set.mockImplementation((...args) => {
            finish = args[1];
        });
        const post = vi.spyOn(window, 'postMessage');
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);
        const importing = bridge.importSettingsData({
            type: 'GeminiNexus-Settings',
            settings: { geminiWebSelectedModel: 'neon' },
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(chrome.storage.local.get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        chrome.runtime.lastError = { message: 'Storage quota exceeded' };
        finish();
        chrome.runtime.lastError = null;
        await importing;
        expect(post).toHaveBeenCalledExactlyOnceWith(
            {
                action: 'DATA_IMPORT_RESULT',
                payload: { kind: 'settings', ok: false, error: 'Storage quota exceeded' },
            },
            '*'
        );
    });

    it('reports history import write failures from extension storage', async () => {
        chrome.storage.local.get.mockImplementation((keys, callback) =>
            callback({
                geminiSessions: [],
                geminiGroups: [],
                geminiDeletedSessionIds: {},
            })
        );
        chrome.storage.local.set.mockImplementation((update, callback) => {
            chrome.runtime.lastError = { message: 'Storage quota exceeded' };
            callback?.();
            chrome.runtime.lastError = null;
        });
        const postSpy = vi.spyOn(window, 'postMessage');
        const controller = createController();
        const bridge = new StandaloneSettingsBridge(controller);

        bridge.handleWindowMessage({
            source: window,
            data: {
                action: 'IMPORT_HISTORY_DATA',
                payload: {
                    type: 'GeminiNexus-History',
                    history: [{ id: 'imported', messages: [{ role: 'ai' }] }],
                },
            },
        });

        await vi.waitFor(() =>
            expect(postSpy).toHaveBeenCalledWith(
                {
                    action: 'DATA_IMPORT_RESULT',
                    payload: {
                        kind: 'history',
                        ok: false,
                        error: 'Storage quota exceeded',
                    },
                },
                '*'
            )
        );
        expect(postSpy).not.toHaveBeenCalledWith(
            {
                action: 'DATA_IMPORT_RESULT',
                payload: { kind: 'history', ok: true },
            },
            '*'
        );
    });
});
