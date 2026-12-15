// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

function installControllerDependencies() {
    const uiInstance = {
        build: vi.fn(),
        setCallbacks: vi.fn(),
        updateModelList: vi.fn(),
        updateWebModelLocks: vi.fn(),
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
        stop: vi.fn(),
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
        await import('../../shared/utils/id_global.js');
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

    it('updates only Web locks on account and availability changes and expires them in place', async () => {
        vi.useFakeTimers();
        try {
            const snapshot = {
                accountIndex: '1',
                checkedAt: Date.now(),
                models: { carbon: false },
            };
            chrome.storage.local.get.mockResolvedValueOnce({
                geminiAccountIndices: ' 1, 2',
                geminiWebModelAvailability: snapshot,
                geminiToolbarWebSelectedModel: 'carbon',
            });
            new window.GeminiToolbarController();
            await Promise.resolve();
            const listener = chrome.storage.onChanged.addListener.mock.calls[0][0];
            expect(ui.updateWebModelLocks).toHaveBeenCalledExactlyOnceWith(['carbon']);
            listener({ geminiAccountPointer: { newValue: 1 } }, 'local');
            expect(ui.updateWebModelLocks).toHaveBeenLastCalledWith([]);
            listener(
                {
                    geminiWebModelAvailability: {
                        newValue: { ...snapshot, accountIndex: '2', models: { neon: false } },
                    },
                },
                'local'
            );
            expect(ui.updateWebModelLocks).toHaveBeenLastCalledWith(['neon']);
            vi.advanceTimersByTime(600000);
            expect(ui.updateWebModelLocks).toHaveBeenLastCalledWith([]);
            expect(ui.updateModelList).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ provider: 'web' }),
                'carbon'
            );
            expect(chrome.storage.local.set).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('ignores a late Web model read after switching to an API provider', async () => {
        let resolveWeb;
        chrome.storage.local.get
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    resolveWeb = resolve;
                })
            )
            .mockResolvedValueOnce({ geminiToolbarProvider: 'official' });
        new window.GeminiToolbarController();
        const listener = chrome.storage.onChanged.addListener.mock.calls[0][0];
        listener({ geminiToolbarProvider: { newValue: 'official' } }, 'local');
        await Promise.resolve();
        resolveWeb({
            geminiToolbarProvider: 'web',
            geminiWebModelAvailability: {
                accountIndex: '0',
                checkedAt: Date.now(),
                models: { carbon: false },
            },
        });
        await Promise.resolve();
        expect(ui.updateModelList).toHaveBeenCalledTimes(1);
        expect(ui.updateModelList.mock.calls[0][0].provider).toBe('official');
        expect(ui.updateWebModelLocks).not.toHaveBeenCalled();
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

    it('keeps the original selection for follow-ups and drops a pending image on a new page chat', async () => {
        await import('../../shared/utils/id_global.js');
        await import('./actions.js');
        await import('./dispatch.js');
        ui.showLoading = vi.fn();
        ui.setInputValue = vi.fn();
        ui.showAskWindow.mockImplementation((_, context) =>
            ui.setCallbacks.mock.calls[0][0].onResetConversation(context)
        );
        const controller = new window.GeminiToolbarController();
        controller.currentSelection = 'first selection';
        controller.lastSessionId = 'old';
        await controller.dispatcher.dispatch('ask');
        controller.currentSelection = 'different selection';
        await controller.dispatcher.dispatch('submit_ask', 'Question');
        const first = chrome.runtime.sendMessage.mock.lastCall[0];
        expect(first.text).toContain('first selection');
        expect(first.text).not.toContain('different selection');
        expect(first.sessionId).toBeNull();
        await controller.actions.handleImageChat('image', {}, 'Chat');
        controller.showGlobalInput(true);
        await controller.dispatcher.dispatch('submit_ask', 'Page question');
        expect(chrome.runtime.sendMessage.mock.lastCall[0]).toMatchObject({
            action: 'QUICK_ASK',
            text: 'Page question',
            includePageContext: true,
        });
        controller.showGlobalInput(false);
        await controller.dispatcher.dispatch('submit_ask', 'Plain question');
        expect(chrome.runtime.sendMessage.mock.lastCall[0]).toMatchObject({
            action: 'QUICK_ASK',
            text: 'Plain question',
            includePageContext: false,
        });
    });

    it('refocuses the same quick ask shortcut without clearing the pending draft or conversation', () => {
        const controller = new window.GeminiToolbarController();
        ui.setInputValue = vi.fn();
        const askInput = { focus: vi.fn(), value: 'My draft' };
        ui.view = { elements: { askInput } };
        controller.showGlobalInput();
        ui.isWindowVisible.mockReturnValue(true);
        controller.lastSessionId = 'current';
        controller.showGlobalInput();
        expect(ui.showAskWindow).toHaveBeenCalledOnce();
        expect(controller.lastSessionId).toBe('current');
        expect(askInput.focus).toHaveBeenCalledOnce();
        controller.showGlobalInput(true);
        expect(ui.showAskWindow).toHaveBeenCalledTimes(2);
    });

    it('defers a language rebuild until the window closes to preserve the running request', () => {
        const controller = new window.GeminiToolbarController();
        ui.rebuildForLanguageChange = vi.fn();
        ui.isWindowVisible.mockReturnValue(true);
        controller.onLanguageChanged();
        expect(ui.rebuildForLanguageChange).not.toHaveBeenCalled();
        ui.isWindowVisible.mockReturnValue(false);
        ui.setCallbacks.mock.calls[0][0].onWindowClosed();
        expect(ui.rebuildForLanguageChange).toHaveBeenCalledOnce();
    });

    it('opens a lightweight input window for extension errors', async () => {
        const controller = new window.GeminiToolbarController();

        await controller.showExtensionError('Cannot open side panel');

        expect(ui.showAskWindow).toHaveBeenCalled();
        expect(ui.showError).toHaveBeenCalledWith('Cannot open side panel');
    });

    it('shows the error only after the window has finished clearing its previous contents', async () => {
        const controller = new window.GeminiToolbarController();
        const delayed = Promise.withResolvers();
        ui.showAskWindow.mockReturnValueOnce(delayed.promise);
        const showing = controller.showExtensionError('Offline');
        expect(ui.showError).not.toHaveBeenCalled();
        delayed.resolve();
        await showing;
        expect(ui.showError).toHaveBeenCalledWith('Offline');
    });

    it('disposes stream, language and storage listeners and outstanding settings reads', async () => {
        const delayed = Promise.withResolvers();
        chrome.storage.local.get.mockReturnValueOnce(delayed.promise);
        chrome.storage.onChanged.removeListener = vi.fn();
        const destroy = vi.fn();
        window.GeminiStreamHandler.mockReturnValueOnce({ init: vi.fn(), destroy });
        ui.destroy = vi.fn();
        const remove = vi.spyOn(window, 'removeEventListener');
        try {
            const controller = new window.GeminiToolbarController();
            controller.destroy();
            delayed.resolve({ geminiProvider: 'web' });
            await delayed.promise;
            expect(ui.updateModelList).not.toHaveBeenCalled();
            expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(
                chrome.storage.onChanged.addListener.mock.calls[0][0]
            );
            expect(destroy).toHaveBeenCalledOnce();
            expect(controller.speechReader.stop).toHaveBeenCalledOnce();
            expect(ui.destroy).toHaveBeenCalledOnce();
            expect(remove).toHaveBeenCalledWith(
                'gemini-toolbar-language-changed',
                expect.any(Function)
            );
        } finally {
            remove.mockRestore();
        }
    });

    it('shows an extension error when screenshot capture cannot be initiated', async () => {
        chrome.runtime.sendMessage.mockRejectedValueOnce(
            new Error('Extension context invalidated')
        );
        const controller = new window.GeminiToolbarController();

        controller.handleContextAction('ocr');

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
            action: 'INITIATE_CAPTURE',
            source: 'toolbar',
            requestId: expect.stringMatching(/^capture_/),
            mode: 'ocr',
        });
        await vi.waitFor(() => {
            expect(ui.showAskWindow).toHaveBeenCalled();
            expect(ui.showError).toHaveBeenCalledWith('Extension context invalidated');
        });
    });

    function startCapture(controller, mode) {
        controller.handleContextAction(mode);
        return chrome.runtime.sendMessage.mock.lastCall[0].requestId;
    }

    it.each(['cropper', 'area'])(
        'displays a crop error and never sends the full image when the %s is missing',
        async (missing) => {
            const controller = new window.GeminiToolbarController();
            controller.actions.handleImagePrompt = vi.fn();
            window.GeminiImageCropper =
                missing === 'cropper' ? null : { crop: async () => 'result' };
            const requestId = startCapture(controller, 'ocr');
            await controller.handleCropResult({
                requestId,
                area: missing === 'area' ? undefined : {},
                image: 'full',
            });
            expect(controller.actions.handleImagePrompt).not.toHaveBeenCalled();
            expect(ui.showAskWindow).toHaveBeenCalledOnce();
            expect(ui.showError).toHaveBeenCalledOnce();
        }
    );

    it('does not send a screenshot to another provider when switching during crop', async () => {
        const controller = new window.GeminiToolbarController();
        controller.actions.handleImagePrompt = vi.fn();
        const delayed = Promise.withResolvers();
        window.GeminiImageCropper = { crop: () => delayed.promise };
        const requestId = startCapture(controller, 'ocr');
        const crop = controller.handleCropResult({ requestId, area: {}, image: 'full' });
        ui.getProvider.mockReturnValue('official');
        delayed.resolve('cropped');
        await crop;
        expect(controller.actions.handleImagePrompt).not.toHaveBeenCalled();
    });

    it('keeps a second capture when the original crop finishes late', async () => {
        const controller = new window.GeminiToolbarController();
        controller.actions.handleImagePrompt = vi.fn();
        const delayed = Promise.withResolvers();
        window.GeminiImageCropper = { crop: () => delayed.promise };
        const requestId = startCapture(controller, 'ocr');
        const old = controller.handleCropResult({ requestId, area: {}, image: 'old' });
        const next = startCapture(controller, 'screenshot_translate');
        delayed.resolve('cropped');
        await old;
        window.GeminiImageCropper = { crop: async (image) => image };
        await controller.handleCropResult({ requestId: next, image: 'new', area: {} });
        await controller.handleCropResult({ requestId: next, image: 'duplicate', area: {} });
        expect(controller.actions.handleImagePrompt).toHaveBeenCalledExactlyOnceWith(
            'new',
            expect.anything(),
            'translate',
            'neon'
        );
    });

    it('ignores late capture errors and crops after a new ask', async () => {
        const controller = new window.GeminiToolbarController();
        controller.actions.handleCancel = vi.fn();
        controller.actions.handleImagePrompt = vi.fn();
        controller.dispatcher.cancelPendingImageAction = vi.fn();
        const delayed = Promise.withResolvers();
        chrome.runtime.sendMessage.mockReturnValueOnce(delayed.promise);
        const requestId = startCapture(controller, 'ocr');
        ui.setCallbacks.mock.calls[0][0].onResetConversation('Current selection');
        delayed.resolve({ status: 'error', error: 'Previous capture' });
        await controller.handleCropResult({ requestId, image: 'old' });
        expect(ui.showAskWindow).not.toHaveBeenCalled();
        expect(controller.actions.handleImagePrompt).not.toHaveBeenCalled();
    });

    it('keeps the matching capture across routing, retries and local shortcuts', async () => {
        await import('../messages.js');
        const router = window.GeminiMessageRouter;
        const controller = new window.GeminiToolbarController();
        controller.actions.handleCancel = vi.fn();
        controller.actions.handleImagePrompt = vi.fn();
        controller.dispatcher.cancelPendingImageAction = vi.fn();
        ui.hideAll = () => ui.setCallbacks.mock.calls[0][0].onResetConversation();
        window.GeminiImageCropper = { crop: async (image) => image + '-crop' };
        router.toolbarController = controller;
        const start = vi.fn();
        router.selectionOverlay = { start };
        const route = (request) => {
            router.handle({ ...request, action: 'HIDE_FOR_CAPTURE' }, {}, vi.fn());
            router.handle({ ...request, action: 'START_SELECTION' }, {}, vi.fn());
            return start.mock.lastCall[1];
        };
        const previous = startCapture(controller, 'ocr');
        route({ source: 'toolbar', requestId: previous, mode: 'ocr', image: 'ignored' }).onCancel();
        expect(controller.isCurrentCapture(previous)).toBe(false);
        const requestId = startCapture(controller, 'ocr');
        const first = route({ source: 'toolbar', requestId, mode: 'ocr', image: 'first' });
        expect(controller.isCurrentCapture(requestId)).toBe(true);
        await first.onSelect({});
        expect(controller.isCurrentCapture(requestId)).toBe(false);
        await route({ source: 'local', mode: 'screenshot_translate', image: 'second' }).onSelect(
            {}
        );
        expect(
            controller.actions.handleImagePrompt.mock.calls.map(([image, , mode]) => [image, mode])
        ).toEqual([
            ['first-crop', 'ocr'],
            ['second-crop', 'translate'],
        ]);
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
