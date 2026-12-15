// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('ToolbarUI renderer bridge lifecycle', () => {
    let bridgeInstances;

    beforeEach(async () => {
        vi.resetModules();
        document.body.innerHTML = '';
        bridgeInstances = [];

        window.GeminiToolbarDOM = class {
            create() {
                const host = document.createElement('div');
                host.id = 'gemini-nexus-toolbar-host';
                document.body.appendChild(host);
                const shadow = host.attachShadow({ mode: 'open' });
                this.host = host;
                this.shadow = shadow;
                return { host, shadow };
            }

            rerender() {
                if (!this.shadow) return;
                this.shadow.innerHTML = '';
            }
        };

        window.GeminiToolbarView = class {
            constructor(shadow) {
                this.shadow = shadow;
                this.elements = {
                    askWindow: document.createElement('div'),
                    askHeader: document.createElement('div'),
                    toolbar: document.createElement('div'),
                    toolbarDrag: document.createElement('div'),
                };
            }

            setSelectedTranslationTargets() {}
        };

        window.GeminiUIGrammar = class {
            constructor() {}
        };

        window.GeminiRendererBridge = class {
            constructor(host) {
                this.host = host;
                this.destroyed = false;
                bridgeInstances.push(this);
            }

            destroy() {
                this.destroyed = true;
            }
        };

        window.GeminiToolbarUIActions = class {
            constructor() {}
        };

        window.GeminiCodeCopyHandler = class {
            constructor() {}
        };

        window.GeminiCustomSelectionToolsUI = class {
            constructor() {}
            render() {}
            getTools() {
                return [];
            }
            setTools() {}
        };

        window.GeminiTranslationTargetStore = class {
            getTargets() {
                return ['auto'];
            }
            setTargets(targets) {
                return targets;
            }
            restore() {
                return Promise.resolve(['auto']);
            }
            normalizeTargets() {}
        };

        window.GeminiDragController = class {
            constructor() {}
        };

        window.GeminiToolbarEvents = class {
            bind() {}
            disconnect() {}
        };

        window.GeminiViewLayout = {
            rememberOffsetFromDrag() {},
            resetOffset() {},
        };

        await import('../../../shared/config/constants_global.js');
        await import('../../../shared/models/web_model_catalog.js');
        await import('../../../shared/models/web_thinking_global.js');
        await import('../model_options.js');
        await import('./renderer.js');
        await import('./toolbar_ui.js');
    });

    afterEach(() => {
        document.body.innerHTML = '';
        delete window.GeminiToolbarUI;
        delete window.GeminiToolbarDOM;
        delete window.GeminiToolbarView;
        delete window.GeminiUIGrammar;
        delete window.GeminiRendererBridge;
        delete window.GeminiUIRenderer;
        delete window.GeminiToolbarUIActions;
        delete window.GeminiCodeCopyHandler;
        delete window.GeminiCustomSelectionToolsUI;
        delete window.GeminiTranslationTargetStore;
        delete window.GeminiDragController;
        delete window.GeminiToolbarEvents;
        delete window.GeminiViewLayout;
        delete window.GeminiNexusWebThinking;
        delete window.GeminiNexusConfig;
        delete window.GeminiNexusWebModelCatalog;
        delete window.GeminiWebModels;
    });

    it('creates a Markdown renderer bridge on first build', () => {
        const ui = new window.GeminiToolbarUI();
        ui.build();

        expect(bridgeInstances).toHaveLength(1);
        expect(bridgeInstances[0].destroyed).toBe(false);
        expect(ui.bridge).toBe(bridgeInstances[0]);
        expect(ui.renderer.bridge).toBe(bridgeInstances[0]);
    });

    it('recreates the Markdown renderer bridge after language rebuild', () => {
        const ui = new window.GeminiToolbarUI();
        ui.build();
        const firstBridge = bridgeInstances[0];

        ui.rebuildForLanguageChange();

        expect(firstBridge.destroyed).toBe(true);
        expect(bridgeInstances).toHaveLength(2);
        expect(bridgeInstances[1].destroyed).toBe(false);
        expect(ui.bridge).toBe(bridgeInstances[1]);
        expect(ui.renderer.bridge).toBe(bridgeInstances[1]);
    });

    it('tears down the preview belonging to the previous window when changing language', () => {
        const ui = new window.GeminiToolbarUI();
        ui.build();
        const destroy = vi.fn();
        ui.view.windowView = { imagePreview: { destroy } };
        ui.rebuildForLanguageChange();
        expect(destroy).toHaveBeenCalledOnce();
    });

    it('ends both active drags when hiding and preserves the image setting across a language rebuild', () => {
        const ui = new window.GeminiToolbarUI();
        ui.build();
        ui.setGeneratedImageWatermarkRemovalEnabled(false);
        ui.toolbarDragController.cancelDrag = vi.fn();
        ui.dragController.cancelDrag = vi.fn();
        ui.view.hideToolbar = vi.fn();
        ui.view.hideAskWindow = vi.fn();
        ui.view.hideImageButton = vi.fn();
        ui.grammarManager.reset = vi.fn();
        ui.hideAll();
        expect(ui.toolbarDragController.cancelDrag).toHaveBeenCalledOnce();
        expect(ui.dragController.cancelDrag).toHaveBeenCalledOnce();
        ui.rebuildForLanguageChange();
        expect(ui.renderer.generatedImageWatermarkRemovalEnabled).toBe(false);
    });

    function buildDelayedRenderer() {
        const ui = new window.GeminiToolbarUI();
        ui.build();
        const pending = Promise.withResolvers();
        ui.bridge.render = vi.fn().mockReturnValueOnce(pending.promise);
        ui.view.showResult = vi.fn();
        ui.view.updateStreamingState = vi.fn();
        ui.grammarManager.updateResultActions = vi.fn();
        ui.grammarManager.reset = vi.fn();
        return { ui, pending };
    }

    it('keeps the final render when a partial update arrives after stream completion', async () => {
        const { ui, pending } = buildDelayedRenderer();
        const partial = ui.showResult('partial', null, true);
        ui.bridge.render.mockResolvedValueOnce({ html: '<p>complete</p>' });
        const done = ui.showResult('complete', null, false);
        // The stream handler clears the spinner without waiting for the final Markdown.
        ui.stopLoading();
        await done;
        pending.resolve({ html: 'partial' });
        await partial;

        expect(ui.view.showResult).toHaveBeenCalledExactlyOnceWith('<p>complete</p>', null, false);
        expect(ui.renderer.currentText).toBe('complete');
        expect(ui.grammarManager.updateResultActions).not.toHaveBeenCalledWith(true);
    });

    it.each(['showError', 'showLoading', 'hideAskWindow', 'showAskWindow'])(
        'discards an outstanding render on %s',
        async (transition) => {
            const { ui, pending } = buildDelayedRenderer();
            ui.view[transition] = vi.fn();
            const reply = ui.showResult('old reply', null, transition === 'showError');
            ui[transition]();
            pending.resolve({ html: 'old reply' });
            await reply;

            expect(ui.view[transition]).toHaveBeenCalledOnce();
            expect(ui.view.showResult).not.toHaveBeenCalled();
            expect(ui.grammarManager.updateResultActions).not.toHaveBeenCalled();
            expect(ui.renderer.currentText).toBe('');
        }
    );

    it('keeps only the visible partial text available to copy after stopping', async () => {
        const { ui, pending } = buildDelayedRenderer();
        ui.bridge.render
            .mockReset()
            .mockResolvedValueOnce({ html: 'visible' })
            .mockReturnValueOnce(pending.promise);
        await ui.showResult('visible', null, true);
        const next = ui.showResult('unseen', null, true);
        ui.stopLoading();
        pending.resolve({ html: 'unseen' });
        await next;

        expect(ui.renderer.currentText).toBe('visible');
        expect(ui.view.showResult).toHaveBeenCalledExactlyOnceWith('visible', null, true);
        expect(ui.grammarManager.updateResultActions).toHaveBeenLastCalledWith(false);
    });

    it('ignores an old bridge rejection during a language rebuild', async () => {
        const { ui, pending } = buildDelayedRenderer();
        const oldView = ui.view;
        const oldReply = ui.showResult('old reply', null, false);
        ui.rebuildForLanguageChange();
        ui.grammarManager.updateResultActions = vi.fn();
        pending.reject(new Error('Renderer bridge destroyed'));
        await oldReply;

        expect(oldView.showResult).not.toHaveBeenCalled();
        expect(ui.grammarManager.updateResultActions).not.toHaveBeenCalled();
    });

    it('coalesces rapid window-size saves into one trailing write', () => {
        vi.useFakeTimers();
        const set = vi.fn(() => Promise.resolve());
        globalThis.chrome = { storage: { local: { set } } };
        try {
            const ui = new window.GeminiToolbarUI();

            ui.saveWindowDimensions(100, 100);
            ui.saveWindowDimensions(200, 200);
            ui.saveWindowDimensions(640, 520);
            expect(set).not.toHaveBeenCalled();

            vi.advanceTimersByTime(300);

            expect(set).toHaveBeenCalledTimes(1);
            expect(set).toHaveBeenCalledWith({ gemini_nexus_window_size: { w: 640, h: 520 } });
        } finally {
            vi.useRealTimers();
            delete globalThis.chrome;
        }
    });

    it('flushes the pending window size on dispose', () => {
        const set = vi.fn(() => Promise.resolve());
        globalThis.chrome = { storage: { local: { set } } };
        try {
            const ui = new window.GeminiToolbarUI();

            ui.saveWindowDimensions(640, 520);
            expect(set).not.toHaveBeenCalled();

            ui.flushWindowDimensions();

            expect(set).toHaveBeenCalledTimes(1);
            expect(set).toHaveBeenCalledWith({ gemini_nexus_window_size: { w: 640, h: 520 } });
        } finally {
            delete globalThis.chrome;
        }
    });

    it('restores a saved Web choice using the current catalog value', () => {
        const ui = Object.create(window.GeminiToolbarUI.prototype);
        ui.view = {
            elements: {},
            getSelectedModel: () => 'neon',
            setSelectedProvider: vi.fn(),
            updateModelOptions: vi.fn(),
        };

        ui.updateModelList({ provider: 'web' }, '95a4c0abcba24364');
        expect(ui.view.updateModelOptions).toHaveBeenCalledWith(
            window.GeminiWebModels.createOptions(),
            'neon'
        );
    });

    it('shows each configured model once and preserves the saved selection', () => {
        const ui = new window.GeminiToolbarUI();
        ui.view = {
            elements: {},
            getSelectedModel: () => 'second',
            setSelectedProvider: vi.fn(),
            updateModelOptions: vi.fn(),
        };
        ui.updateModelList({ provider: 'openai', openaiModel: 'first, second, first' }, 'second');
        expect(ui.view.updateModelOptions).toHaveBeenCalledWith(
            [
                { value: 'first', label: 'first' },
                { value: 'second', label: 'second' },
            ],
            'second'
        );
    });

    it('distinguishes medium from high in the icon-only toolbar and hides the toggle in Auto', () => {
        const ui = Object.create(window.GeminiToolbarUI.prototype);
        const button = document.createElement('button');
        button.innerHTML = '<svg></svg>';
        ui.provider = 'web';
        ui.view = {
            elements: { askThinkingToggle: button },
            getSelectedModel: vi.fn(() => 'neon'),
        };
        ui.setWebThinkingLevel('medium');
        expect(button.hidden).toBe(false);
        expect(button.dataset.thinkingLevel).toBe('medium');
        expect(button.getAttribute('aria-label')).toContain('Medium');
        expect(button.querySelector('svg').getAttribute('fill-opacity')).toBe('0.4');
        ui.setWebThinkingLevel('high');
        expect(button.getAttribute('aria-label')).toContain('High');
        expect(button.querySelector('svg').getAttribute('fill')).toBe('none');
        ui.view.getSelectedModel.mockReturnValue('auto');
        ui.updateWebThinkingToggle();
        expect(button.hidden).toBe(true);
        expect(ui.getWebThinkingLevel()).toBe('high');
    });
});
