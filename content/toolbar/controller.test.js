// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

function installControllerDependencies() {
    const uiInstance = {
        build: vi.fn(),
        setCallbacks: vi.fn(),
        updateModelList: vi.fn(),
        updateWebThinkingToggle: vi.fn(),
        getProvider: vi.fn(() => 'web'),
        getSelectedModel: vi.fn(() => 'neon'),
        getWebThinkingLevel: vi.fn(() => 'high'),
        setWebThinkingLevel: vi.fn(),
        showAskWindow: vi.fn(),
        showError: vi.fn(),
        setCustomSelectionTools: vi.fn(),
        restoreTranslationTargets: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
        isHost: vi.fn(() => false),
        isWindowVisible: vi.fn(() => false),
        showGrammarButton: vi.fn(),
    };

    window.GeminiToolbarUI = vi.fn(() => uiInstance);
    window.GeminiToolbarActions = vi.fn();
    window.GeminiSpeechReader = vi.fn(() => ({
        readSelection: vi.fn(),
        readPage: vi.fn(),
    }));
    window.GeminiImageDetector = vi.fn(() => ({
        init: vi.fn(),
        cancelHide: vi.fn(),
        scheduleHide: vi.fn(),
        setEnabled: vi.fn(),
    }));
    window.GeminiStreamHandler = vi.fn(() => ({ init: vi.fn() }));
    window.GeminiInputManager = vi.fn(() => ({
        capture: vi.fn(),
        reset: vi.fn(),
        hasSource: vi.fn(() => false),
    }));
    window.GeminiToolbarDispatcher = vi.fn();
    window.GeminiSelectionObserver = vi.fn();

    return uiInstance;
}

async function importController() {
    await import('./controller.js');
}

describe('GeminiToolbarController model persistence', () => {
    let ui;

    beforeEach(async () => {
        vi.resetModules();
        ui = installControllerDependencies();
        await import('../../shared/models/web_model_catalog.js');
        await import('../../shared/models/web_thinking_global.js');
        await import('../../shared/config/constants_global.js');
        globalThis.chrome = {
            storage: {
                local: {
                    get: vi.fn(async () => ({
                        geminiProvider: 'web',
                        geminiModel: 'sidepanel-model',
                        geminiToolbarModel: 'toolbar-model',
                        geminiWebThinkingLevel: 'high',
                    })),
                    set: vi.fn(),
                },
                onChanged: {
                    addListener: vi.fn(),
                },
            },
            runtime: {
                sendMessage: vi.fn(),
            },
        };
        await importController();
    });

    it('restores the toolbar-specific model instead of the sidepanel model', async () => {
        new window.GeminiToolbarController();
        await Promise.resolve();

        expect(ui.updateModelList).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'web' }),
            'toolbar-model'
        );
    });

    it('restores the toolbar-specific provider instead of the sidepanel provider', async () => {
        chrome.storage.local.get.mockResolvedValueOnce({
            geminiProvider: 'openai',
            geminiToolbarProvider: 'official',
            geminiModel: 'sidepanel-model',
            geminiToolbarModel: 'toolbar-api-model',
            geminiOfficialModel: 'toolbar-api-model, other-api-model',
        });

        new window.GeminiToolbarController();
        await Promise.resolve();

        expect(ui.updateModelList).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'official',
                officialModel: 'toolbar-api-model, other-api-model',
            }),
            'toolbar-api-model'
        );
    });

    it('keeps the current toolbar model UI when provider settings cannot be read', async () => {
        chrome.storage.local.get.mockRejectedValueOnce(new Error('Storage unavailable'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

        try {
            new window.GeminiToolbarController();
            await Promise.resolve();

            expect(ui.updateModelList).not.toHaveBeenCalled();
            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to sync toolbar provider/model settings:',
                'Storage unavailable'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('saves toolbar model changes without overwriting the sidepanel model key', () => {
        const controller = new window.GeminiToolbarController();

        controller.handleModelChange('toolbar-model-2');

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiToolbarWebSelectedModel: 'toolbar-model-2',
        });
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiModel: 'toolbar-model-2',
        });
    });

    it('logs toolbar setting save failures', async () => {
        chrome.storage.local.set.mockRejectedValueOnce(new Error('Storage quota exceeded'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const controller = new window.GeminiToolbarController();

        try {
            controller.handleModelChange('toolbar-model-2');
            await Promise.resolve();

            expect(warnSpy).toHaveBeenCalledWith(
                'Failed to save toolbar settings:',
                'Storage quota exceeded'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('saves toolbar provider changes without overwriting sidepanel provider keys', () => {
        const controller = new window.GeminiToolbarController();

        controller.handleProviderChange('official');

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiToolbarProvider: 'official',
        });
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiProvider: 'official',
        });
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiUseOfficialApi: true,
        });
    });

    it('separates official toolbar preferences from Web and panel preferences', async () => {
        ui.getProvider.mockReturnValue('official');
        chrome.storage.local.get.mockResolvedValueOnce({
            geminiToolbarProvider: 'official',
            geminiToolbarWebSelectedModel: 'argon',
            geminiToolbarOfficialSelectedModel: 'gemini-4-neon',
            geminiOfficialSelectedModel: 'gemini-4-carbon',
        });
        const controller = new window.GeminiToolbarController();
        await Promise.resolve();
        expect(ui.updateModelList).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'official' }),
            'gemini-4-neon'
        );
        controller.handleModelChange('gemini-3.5-flash-lite');
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiToolbarOfficialSelectedModel: 'gemini-3.5-flash-lite',
        });
    });

    it('saves OpenAI toolbar model changes in an OpenAI toolbar-specific key', () => {
        ui.getProvider.mockReturnValue('openai');
        const controller = new window.GeminiToolbarController();

        controller.handleModelChange('gpt-5.1');

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiToolbarOpenaiSelectedModel: 'gpt-5.1',
        });
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiOpenaiSelectedModel: 'gpt-5.1',
        });
    });

    it('saves dedicated provider toolbar model changes in a provider-specific key', () => {
        ui.getProvider.mockReturnValue('deepseek');
        const controller = new window.GeminiToolbarController();

        controller.handleModelChange('deepseek-v4-pro');

        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiDeepseekSelectedModel: 'deepseek-v4-pro',
        });
        expect(chrome.storage.local.set).not.toHaveBeenCalledWith({
            geminiToolbarModel: 'deepseek-v4-pro',
        });
    });

    it('restores dedicated provider model options from dedicated storage', async () => {
        chrome.storage.local.get.mockResolvedValueOnce({
            geminiToolbarProvider: 'deepseek',
            geminiDeepseekModel: 'deepseek-v4-pro, deepseek-chat',
            geminiDeepseekSelectedModel: 'deepseek-chat',
        });

        new window.GeminiToolbarController();
        await Promise.resolve();

        const [keys] = chrome.storage.local.get.mock.calls[0];
        expect(keys).toContain('geminiDeepseekBaseUrl');
        expect(keys).toContain('geminiDeepseekModel');
        expect(keys).toContain('geminiDeepseekSelectedModel');
        expect(keys.some((key) => /ApiKey|WebSearch|ProviderRouting/.test(key))).toBe(false);

        expect(ui.updateModelList).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'deepseek',
                dedicatedApiProviders: {
                    deepseek: {
                        model: 'deepseek-v4-pro, deepseek-chat',
                        selectedModel: 'deepseek-chat',
                    },
                },
            }),
            'deepseek-chat'
        );
    });

    it.each([
        ['low', 'medium'],
        ['medium', 'high'],
        ['high', 'low'],
    ])('changes toolbar thinking from %s to %s', (from, to) => {
        ui.getSelectedModel.mockReturnValue('neon');
        ui.getWebThinkingLevel.mockReturnValue(from);
        const controller = new window.GeminiToolbarController();
        controller.handleWebThinkingToggle();
        expect(ui.setWebThinkingLevel).toHaveBeenCalledWith(to);
        expect(chrome.storage.local.set).toHaveBeenCalledWith({ geminiWebThinkingLevel: to });
    });

    it('does not overwrite manual thinking settings in Auto', () => {
        ui.getSelectedModel.mockReturnValue('auto');
        ui.getWebThinkingLevel.mockReturnValue('medium');
        const controller = new window.GeminiToolbarController();
        controller.handleModelChange('auto');
        controller.handleWebThinkingToggle();
        expect(ui.setWebThinkingLevel).not.toHaveBeenCalled();
        expect(chrome.storage.local.set).toHaveBeenCalledExactlyOnceWith({
            geminiToolbarWebSelectedModel: 'auto',
        });
    });

    it('normalizes unsupported minimal thinking when switching to a model requiring low thinking', () => {
        ui.getProvider.mockReturnValue('web');
        ui.getWebThinkingLevel.mockReturnValue('minimal');
        const controller = new window.GeminiToolbarController();

        controller.handleModelChange('carbon');

        expect(ui.setWebThinkingLevel).toHaveBeenCalledWith('low');
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiWebThinkingLevel: 'low',
        });
        expect(chrome.storage.local.set).toHaveBeenCalledWith({
            geminiToolbarWebSelectedModel: 'carbon',
        });
    });

    it('restores toolbar translation targets when imported settings update storage', () => {
        new window.GeminiToolbarController();
        const listener = chrome.storage.onChanged.addListener.mock.calls[0][0];

        listener(
            {
                geminiTranslationTargets: {
                    oldValue: ['auto'],
                    newValue: ['ja'],
                },
            },
            'local'
        );

        expect(ui.restoreTranslationTargets).toHaveBeenCalled();
    });

    it('opens a lightweight input window for extension errors', () => {
        const controller = new window.GeminiToolbarController();

        controller.showExtensionError('Cannot open side panel');

        expect(ui.showAskWindow).toHaveBeenCalled();
        expect(ui.showError).toHaveBeenCalledWith('Cannot open side panel');
    });

    it('shows an extension error when screenshot capture cannot be initiated', async () => {
        chrome.runtime.sendMessage.mockRejectedValueOnce(
            new Error('Extension context invalidated')
        );
        const controller = new window.GeminiToolbarController();

        controller.handleContextAction('ocr');

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'INITIATE_CAPTURE' });
        await vi.waitFor(() => {
            expect(ui.showAskWindow).toHaveBeenCalled();
            expect(ui.showError).toHaveBeenCalledWith('Extension context invalidated');
        });
    });

    it('passes custom selection tools through to the toolbar UI', () => {
        const controller = new window.GeminiToolbarController();
        const tools = [{ id: 'formal', name: 'Formal', prompt: 'Rewrite: {text}' }];

        controller.setCustomSelectionTools(tools);

        expect(ui.setCustomSelectionTools).toHaveBeenCalledWith(tools);
    });

    it('suppresses re-opening the toolbar for the same selection after clicking outside', () => {
        const controller = new window.GeminiToolbarController();
        controller.setSelectionEnabled(true);

        const selectionData = {
            text: '25509',
            rect: { top: 100, left: 200, width: 40, height: 20 },
            mousePoint: { x: 210, y: 110 },
            isDrag: false,
        };

        // 1. Initial selection shows the toolbar
        controller.handleSelection(selectionData);
        expect(ui.show).toHaveBeenCalledTimes(1);

        // 2. User clicks outside
        controller.handleClick({ target: document.body });
        expect(ui.hide).toHaveBeenCalledTimes(1);

        // 3. Selection settle event reports the still-selected text without drag
        ui.show.mockClear();
        controller.handleSelection(selectionData);
        // Toolbar should remain hidden!
        expect(ui.show).not.toHaveBeenCalled();

        // 4. User makes a different selection
        const newSelectionData = {
            text: 'SERVER_PORT',
            rect: { top: 100, left: 260, width: 80, height: 20 },
            mousePoint: { x: 270, y: 110 },
            isDrag: false,
        };
        controller.handleSelection(newSelectionData);
        expect(ui.show).toHaveBeenCalledTimes(1);
    });

    it('re-shows the toolbar if the user actively drags to re-select the same text', () => {
        const controller = new window.GeminiToolbarController();
        controller.setSelectionEnabled(true);

        const selectionData = {
            text: '25509',
            rect: { top: 100, left: 200, width: 40, height: 20 },
            mousePoint: { x: 210, y: 110 },
            isDrag: false,
        };

        controller.handleSelection(selectionData);
        controller.handleClick({ target: document.body });

        ui.show.mockClear();
        // User actively drags to select the same text again
        controller.handleSelection({ ...selectionData, isDrag: true });
        expect(ui.show).toHaveBeenCalledTimes(1);
    });

    it('resets selection suppression when selection is cleared', () => {
        const controller = new window.GeminiToolbarController();
        controller.setSelectionEnabled(true);

        const selectionData = {
            text: '25509',
            rect: { top: 100, left: 200, width: 40, height: 20 },
            mousePoint: { x: 210, y: 110 },
            isDrag: false,
        };

        controller.handleSelection(selectionData);
        controller.handleClick({ target: document.body });

        // Selection is cleared
        controller.handleSelectionClear();

        ui.show.mockClear();
        // Same text selected again
        controller.handleSelection(selectionData);
        expect(ui.show).toHaveBeenCalledTimes(1);
    });

    it('suppresses re-opening for the same selection when hidden via onHide callback (e.g. Escape)', () => {
        const controller = new window.GeminiToolbarController();
        controller.setSelectionEnabled(true);

        const selectionData = {
            text: '25509',
            rect: { top: 100, left: 200, width: 40, height: 20 },
            mousePoint: { x: 210, y: 110 },
            isDrag: false,
        };

        controller.handleSelection(selectionData);
        expect(ui.show).toHaveBeenCalledTimes(1);

        // Escape triggers onHide callback
        const callbacks = ui.setCallbacks.mock.calls[0][0];
        callbacks.onHide();

        ui.show.mockClear();
        controller.handleSelection(selectionData);
        expect(ui.show).not.toHaveBeenCalled();
    });

    it('refreshes saved API defaults without changing the toolbar provider', async () => {
        chrome.storage.local.get.mockResolvedValueOnce({
            geminiProvider: 'web',
            geminiToolbarProvider: 'official',
            geminiOfficialModel:
                'gemini-4-hydrogen, gemini-4-argon, gemini-4-carbon, gemini-3.5-flash-lite',
            geminiToolbarModel: 'gemini-4-argon',
        });
        new window.GeminiToolbarController();
        await Promise.resolve();
        expect(ui.updateModelList).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'official',
                officialModel: expect.stringContaining('gemini-4-neon'),
            }),
            'gemini-4-carbon'
        );
    });
});
