import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendOfficialMessage } from '../../../services/providers/official.js';
import { sendOpenAIMessage } from '../../../services/providers/openai_compatible.js';
import { sendAnthropicMessage } from '../../../services/providers/anthropic.js';
import { sendWebTabMessage } from '../../../services/providers/web_tab.js';
import { prepareManagedContext } from './context_manager.js';
import { getHistory } from './history_store.js';
import { RequestDispatcher } from './request_dispatcher.js';

vi.mock('../../../services/providers/official.js', () => ({
    sendOfficialMessage: vi.fn(),
}));

vi.mock('../../../services/providers/openai_compatible.js', () => ({
    sendOpenAIMessage: vi.fn(),
}));

vi.mock('../../../services/providers/anthropic.js', () => ({
    sendAnthropicMessage: vi.fn(),
}));

vi.mock('../../../services/providers/web_tab.js', () => ({
    sendWebTabMessage: vi.fn(),
}));

vi.mock('./history_store.js', () => ({
    getHistory: vi.fn(async () => []),
}));

vi.mock('./context_manager.js', () => ({
    prepareManagedContext: vi.fn(async () => ({
        history: [],
        systemInstruction: 'system',
    })),
}));

describe('RequestDispatcher response mapping', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useRealTimers();
        globalThis.chrome = {
            runtime: {
                sendMessage: vi.fn(() => Promise.resolve()),
            },
        };
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('keeps context progress scoped to its live side panel request', async () => {
        const dispatcher = new RequestDispatcher({});
        const controller = new AbortController();
        prepareManagedContext.mockImplementationOnce(
            async (_request, _settings, _history, _signal, notify) => {
                notify('compressing');
                controller.abort();
                notify('compression_failed');
                return { history: [], systemInstruction: '' };
            }
        );
        await expect(
            dispatcher.dispatch(
                { action: 'SEND_PROMPT', sessionId: 'session', requestId: 'run', text: 'test' },
                { provider: 'official', apiKey: 'example' },
                [],
                vi.fn(),
                controller.signal
            )
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(sendOfficialMessage).not.toHaveBeenCalled();
        expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                action: 'GEMINI_CONTEXT_STATUS',
                sessionId: 'session',
                requestId: 'run',
                state: 'compressing',
            })
        );
    });

    it('keeps Web stage updates separate from streamed and returned text', async () => {
        const dispatcher = new RequestDispatcher({});
        const onUpdate = vi.fn();
        const progress = vi.fn();
        sendWebTabMessage.mockImplementationOnce(async (_text, options) => {
            options.onProgress('sending');
            return { text: 'answer' };
        });
        const result = await dispatcher.dispatch(
            { text: 'test' },
            { provider: 'web' },
            [],
            onUpdate,
            null,
            progress
        );
        expect(progress).toHaveBeenCalledExactlyOnceWith('sending');
        expect(onUpdate).not.toHaveBeenCalled();
        expect(result.text).toBe('answer');
        expect(result).not.toHaveProperty('stage');
    });

    it('preserves official provider response metadata in a Gemini reply', async () => {
        sendOfficialMessage.mockResolvedValue({
            text: 'official text',
            thoughts: 'official thoughts',
            sources: [{ url: 'https://example.test' }],
            images: ['image-a'],
            thoughtSignature: 'signature',
            officialContent: { role: 'model', parts: [] },
            functionCalls: [{ name: 'take_snapshot', args: {} }],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gemini-test', sessionId: 'session-1' },
                {
                    provider: 'official',
                    apiKey: 'key',
                    officialBaseUrl: 'https://api.example.test',
                    officialModel: 'gemini-test',
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            text: 'official text',
            thoughts: 'official thoughts',
            sources: [{ url: 'https://example.test' }],
            images: ['image-a'],
            status: 'success',
            context: null,
            thoughtSignature: 'signature',
            officialContent: { role: 'model', parts: [] },
            functionCalls: [{ name: 'take_snapshot', args: {} }],
        });
    });

    it('falls back to configured Official API models when a stale request model is invalid', async () => {
        sendOfficialMessage.mockResolvedValue({
            text: 'official text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: '56fdd199312815e2', sessionId: null },
            {
                provider: 'official',
                apiKey: 'key',
                officialBaseUrl: 'https://api.example.test',
                officialModel: 'gemini-3.8-flash, gemini-3.5-flash-lite',
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOfficialMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: 'gemini-3.8-flash',
                configuredModels: 'gemini-3.8-flash, gemini-3.5-flash-lite',
            }),
            undefined,
            [],
            false,
            null,
            expect.any(Function)
        );
    });

    describe.each(['official', 'openai'])('%s model selection', (provider) => {
        it.each([
            [undefined, 'saved', 'saved'],
            ['removed', 'saved', 'saved'],
            ['chosen', 'saved', 'chosen'],
            ['removed', 'unlisted', 'first'],
        ])(
            'resolves request %s with selection %s to %s for both summary and reply',
            async (model, selectedModel, expected) => {
                const send = provider === 'official' ? sendOfficialMessage : sendOpenAIMessage;
                send.mockResolvedValue({ text: 'ok' });
                const request = { text: 'hello', model, sessionId: null };
                const dispatcher = new RequestDispatcher({});
                await dispatcher.dispatch(
                    request,
                    {
                        provider,
                        apiKey: 'test',
                        openaiApiKey: 'test',
                        [`${provider}Model`]: 'first, saved, chosen',
                        selectedModel,
                    },
                    [],
                    vi.fn(),
                    null
                );
                expect(prepareManagedContext.mock.calls[0][0].model).toBe(expected);
                expect(send.mock.calls[0][3].model).toBe(expected);
                expect(request.model).toBe(model);
            }
        );
    });

    it('maps OpenAI provider responses into the common Gemini reply shape', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gpt-test', sessionId: null },
                {
                    provider: 'openai',
                    openaiBaseUrl: 'https://api.example.test',
                    openaiApiKey: 'key',
                    openaiModel: 'gpt-test',
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: null,
            text: 'openai text',
            thoughts: null,
            sources: [],
            images: [],
            status: 'success',
            context: null,
        });
        expect(prepareManagedContext).toHaveBeenCalled();
    });

    it('passes OpenAI image quick-ask attachments through to the provider', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai image text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});
        const files = [
            {
                base64: 'data:application/octet-stream;base64,iVBORw0KGgoAAA',
                type: 'application/octet-stream',
                name: 'capture.bin',
            },
        ];

        await dispatcher.dispatch(
            { text: 'Describe this image', model: 'grok-4.3', sessionId: null },
            {
                provider: 'openai',
                openaiBaseUrl: 'https://api.x.ai/v1',
                openaiApiKey: 'key',
                openaiModel: 'grok-4.3',
            },
            files,
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'Describe this image',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://api.x.ai/v1',
                model: 'grok-4.3',
            }),
            files,
            null,
            expect.any(Function)
        );
    });

    it('falls back to configured OpenAI models when a stale request model is invalid', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: '56fdd199312815e2', sessionId: null },
            {
                provider: 'openai',
                openaiBaseUrl: 'https://api.openai.com/v1',
                openaiApiKey: 'key',
                openaiModel: 'gpt-5.1, gpt-4o',
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: 'gpt-5.1',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('does not send the OpenAI custom-model placeholder as a real model id', async () => {
        sendOpenAIMessage.mockImplementation(async (prompt, systemInstruction, history, config) => {
            if (!config.model) throw new Error('Model ID is missing.');
            return {
                text: 'openai text',
                thoughts: null,
                sources: [],
                images: [],
            };
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'openai_custom', sessionId: null },
                {
                    provider: 'openai',
                    openaiBaseUrl: 'https://api.openai.com/v1',
                    openaiApiKey: 'key',
                    openaiModel: '',
                    selectedModel: 'unlisted',
                },
                [],
                vi.fn(),
                null
            )
        ).rejects.toThrow(/Model ID is missing/);

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: '',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('allows OpenAI Chat Completions web search for official search models', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gpt-5-search-api', sessionId: null },
                {
                    provider: 'openai',
                    openaiBaseUrl: 'https://api.openai.com/v1',
                    openaiApiKey: 'key',
                    openaiModel: 'gpt-5-search-api',
                    openaiUseResponsesApi: false,
                    openaiWebSearch: true,
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual(expect.objectContaining({ status: 'success' }));
    });

    it('rejects OpenAI Chat Completions web search for non-search official models', async () => {
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gpt-5', sessionId: null },
                {
                    provider: 'openai',
                    openaiBaseUrl: 'https://api.openai.com/v1',
                    openaiApiKey: 'key',
                    openaiModel: 'gpt-5',
                    openaiUseResponsesApi: false,
                    openaiWebSearch: true,
                    openaiThinkingLevel: 'low',
                },
                [],
                vi.fn(),
                null
            )
        ).rejects.toThrow(/Chat Completions web search requires an OpenAI search model/);

        expect(sendOpenAIMessage).not.toHaveBeenCalled();
    });

    it('does not apply Chat Completions search-model restrictions to Responses API web search', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gpt-5', sessionId: null },
                {
                    provider: 'openai',
                    openaiBaseUrl: 'https://api.openai.com/v1',
                    openaiApiKey: 'key',
                    openaiModel: 'gpt-5',
                    openaiUseResponsesApi: true,
                    openaiWebSearch: true,
                    openaiThinkingLevel: 'low',
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual(expect.objectContaining({ status: 'success' }));
    });

    it('routes the dedicated DeepSeek provider through Chat Completions with reasoning settings', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'deepseek text',
            thoughts: 'deepseek thoughts',
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', sessionId: null },
                {
                    provider: 'deepseek',
                    dedicatedApiProviders: {
                        deepseek: {
                            baseUrl: 'https://api.deepseek.com',
                            apiKey: 'deepseek-key',
                            model: 'deepseek-v4-pro',
                            thinkingLevel: 'high',
                        },
                    },
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual(expect.objectContaining({ text: 'deepseek text' }));

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://api.deepseek.com',
                apiKey: 'deepseek-key',
                model: 'deepseek-v4-pro',
                reasoningEffort: 'high',
                useResponsesApi: false,
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('falls back to configured dedicated provider models when a stale request model is invalid', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'deepseek text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: 'gpt-5-from-previous-provider', sessionId: null },
            {
                provider: 'deepseek',
                dedicatedApiProviders: {
                    deepseek: {
                        baseUrl: 'https://api.deepseek.com',
                        apiKey: 'deepseek-key',
                        model: 'deepseek-v4-pro, deepseek-chat',
                        thinkingLevel: 'high',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: 'deepseek-v4-pro',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('uses a dedicated provider selected model when the request model is stale', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'deepseek text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: 'gpt-5-from-previous-provider', sessionId: null },
            {
                provider: 'deepseek',
                dedicatedApiProviders: {
                    deepseek: {
                        baseUrl: 'https://api.deepseek.com',
                        apiKey: 'deepseek-key',
                        model: 'deepseek-v4-pro, deepseek-chat',
                        selectedModel: 'deepseek-chat',
                        thinkingLevel: 'high',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: 'deepseek-chat',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('keeps an explicitly requested dedicated provider default model when it is configured', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'deepseek text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: 'deepseek-v4-pro', sessionId: null },
            {
                provider: 'deepseek',
                dedicatedApiProviders: {
                    deepseek: {
                        baseUrl: 'https://api.deepseek.com',
                        apiKey: 'deepseek-key',
                        model: 'deepseek-chat, deepseek-v4-pro',
                        thinkingLevel: 'high',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                model: 'deepseek-v4-pro',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('routes OpenRouter with provider routing and native reasoning payloads', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openrouter text',
            thoughts: 'openrouter thoughts',
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: 'anthropic/claude-sonnet-4.5', sessionId: null },
            {
                provider: 'openrouter',
                dedicatedApiProviders: {
                    openrouter: {
                        baseUrl: 'https://openrouter.ai/api/v1',
                        apiKey: 'openrouter-key',
                        model: 'openai/gpt-5.2, anthropic/claude-sonnet-4.5',
                        thinkingLevel: 'medium',
                        providerRouting: '{"order":["anthropic"],"allow_fallbacks":false}',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://openrouter.ai/api/v1',
                apiKey: 'openrouter-key',
                model: 'anthropic/claude-sonnet-4.5',
                reasoningEffort: null,
                headers: { 'X-Title': 'Gemini Nexus' },
                chatPayload: {
                    reasoning: { effort: 'medium', exclude: false },
                    provider: { order: ['anthropic'], allow_fallbacks: false },
                },
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('routes DashScope through OpenAI-compatible Chat Completions with Qwen thinking controls', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'qwen text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', sessionId: null },
            {
                provider: 'dashscope',
                dedicatedApiProviders: {
                    dashscope: {
                        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                        apiKey: 'dashscope-key',
                        model: 'qwen3-vl-plus, qwen-plus',
                        thinkingLevel: 'minimal',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                apiKey: 'dashscope-key',
                model: 'qwen3-vl-plus',
                reasoningEffort: null,
                chatPayload: {
                    enable_thinking: false,
                    stream_options: { include_usage: true },
                },
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('routes the dedicated Anthropic provider through the Messages API adapter', async () => {
        sendAnthropicMessage.mockResolvedValue({
            text: 'claude text',
            thoughts: 'claude thoughts',
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await expect(
            dispatcher.dispatch(
                { text: 'hello', sessionId: null },
                {
                    provider: 'anthropic',
                    dedicatedApiProviders: {
                        anthropic: {
                            baseUrl: 'https://api.anthropic.com/v1',
                            apiKey: 'anthropic-key',
                            model: 'claude-sonnet-4-5',
                            thinkingLevel: 'medium',
                        },
                    },
                },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual(expect.objectContaining({ text: 'claude text' }));

        expect(sendAnthropicMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://api.anthropic.com/v1',
                apiKey: 'anthropic-key',
                model: 'claude-sonnet-4-5',
                thinkingLevel: 'medium',
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('routes the dedicated OpenAI official provider through Responses API', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'openai official text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', model: 'gpt-5.1', sessionId: null },
            {
                provider: 'openai_official',
                dedicatedApiProviders: {
                    openai_official: {
                        baseUrl: 'https://api.openai.com/v1',
                        apiKey: 'openai-key',
                        model: 'gpt-5.1',
                        thinkingLevel: 'medium',
                        webSearch: true,
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://api.openai.com/v1',
                apiKey: 'openai-key',
                model: 'gpt-5.1',
                useResponsesApi: true,
                webSearch: true,
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('adds native Zhipu thinking controls for the dedicated Zhipu provider', async () => {
        sendOpenAIMessage.mockResolvedValue({
            text: 'zhipu text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            { text: 'hello', sessionId: null },
            {
                provider: 'zhipu',
                dedicatedApiProviders: {
                    zhipu: {
                        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
                        apiKey: 'zhipu-key',
                        model: 'glm-4.5',
                        thinkingLevel: 'high',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOpenAIMessage).toHaveBeenCalledWith(
            'hello',
            'system',
            [],
            expect.objectContaining({
                baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
                apiKey: 'zhipu-key',
                model: 'glm-4.5',
                chatPayload: { thinking: { type: 'enabled' } },
            }),
            [],
            null,
            expect.any(Function)
        );
    });

    it('maps web provider responses without persisting Web auth context into chat history', async () => {
        sendWebTabMessage.mockResolvedValue({
            text: 'web text',
            thoughts: 'web thoughts',
            images: ['image-b'],
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);

        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'auto', sessionId: 'session-web' },
                { provider: 'web' },
                [],
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: 'web text',
            thoughts: 'web thoughts',
            sources: [],
            images: ['image-b'],
            status: 'success',
            context: null,
        });
    });

    it.each([
        ['QUICK_ASK', 'translate', true],
        ['QUICK_ASK', 'explain', false],
        ['SEND_PROMPT', 'translate', false],
        ['QUICK_ASK_IMAGE', 'translate', false],
    ])(
        'enables verified translation reads only for %s / %s',
        async (action, selectionAction, enabled) => {
            sendWebTabMessage.mockResolvedValue({ text: 'ok', images: [] });
            const dispatcher = new RequestDispatcher({ getCurrentIndex: () => '0' });
            await dispatcher.dispatch(
                { text: 'question', action, selectionAction },
                { provider: 'web' },
                [],
                vi.fn(),
                null
            );
            expect(sendWebTabMessage).toHaveBeenCalledWith(
                'question',
                expect.objectContaining({ selectionTranslation: enabled })
            );
        }
    );

    it('drops Gemini Web image echoes when the current request includes image attachments', async () => {
        const echoedInputImage = { url: 'https://lh3.googleusercontent.com/uploaded-input' };
        sendWebTabMessage.mockResolvedValue({
            text: 'web text',
            thoughts: null,
            images: [echoedInputImage],
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                { text: 'what is this?', model: 'auto', sessionId: 'session-web' },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: 'web text',
            thoughts: null,
            sources: [],
            images: [],
            status: 'success',
            context: null,
        });

        expect(sendWebTabMessage).toHaveBeenCalledWith(
            'what is this?',
            expect.objectContaining({
                model: 'auto',
                files,
                signal: null,
                onUpdate: expect.any(Function),
            })
        );
    });

    it('keeps Gemini Web generated images for uploaded-image edit responses', async () => {
        const generatedImage = { url: 'https://lh3.googleusercontent.com/gg-dl/generated-edit' };
        sendWebTabMessage.mockResolvedValue({
            text: '',
            thoughts: null,
            images: [generatedImage],
            hasGeneratedImagePlaceholder: true,
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                { text: 'edit this image', model: 'auto', sessionId: 'session-web' },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: '',
            thoughts: null,
            sources: [],
            images: [generatedImage],
            status: 'success',
            context: null,
        });
    });

    it('keeps generated Gemini Web edit images without placeholder text', async () => {
        const generatedImage = { url: 'https://lh3.googleusercontent.com/gg-dl/generated-edit' };
        const echoedInputImage = { url: 'https://lh3.googleusercontent.com/uploaded-input' };
        sendWebTabMessage.mockResolvedValue({
            text: '已完成修改。',
            thoughts: null,
            images: [generatedImage, echoedInputImage],
            hasGeneratedImagePlaceholder: false,
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                { text: '把这张图改成赛博朋克风格', model: 'auto', sessionId: 'session-web' },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: '已完成修改。',
            thoughts: null,
            sources: [],
            images: [generatedImage],
            status: 'success',
            context: null,
        });
    });

    it('keeps toolbar image edit mode results even when Gemini omits generated URL hints', async () => {
        const generatedImage = { url: 'https://lh3.googleusercontent.com/generated-primary' };
        sendWebTabMessage.mockResolvedValue({
            text: '',
            thoughts: null,
            images: [generatedImage],
            hasGeneratedImagePlaceholder: false,
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                {
                    text: 'remove background',
                    model: 'auto',
                    sessionId: 'session-web',
                    imageMode: 'remove_bg',
                },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: '',
            thoughts: null,
            sources: [],
            images: [generatedImage],
            status: 'success',
            context: null,
        });
    });

    it('keeps uploaded-image edit prompt results when Gemini returns a generic image URL', async () => {
        const generatedImage = { url: 'https://lh3.googleusercontent.com/generated-primary' };
        sendWebTabMessage.mockResolvedValue({
            text: '已按要求改好了。',
            thoughts: null,
            images: [generatedImage],
            hasGeneratedImagePlaceholder: false,
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                {
                    text: '把这张图改成赛博朋克风格',
                    model: 'auto',
                    sessionId: 'session-web',
                },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: '已按要求改好了。',
            thoughts: null,
            sources: [],
            images: [generatedImage],
            status: 'success',
            context: null,
        });
    });

    it('keeps only the primary generic Gemini Web image for uploaded-image edit responses', async () => {
        const generatedImage = { url: 'https://lh3.googleusercontent.com/generated-primary' };
        const echoedInputImage = { url: 'https://lh3.googleusercontent.com/original-reference' };
        sendWebTabMessage.mockResolvedValue({
            text: '已完成修改。',
            thoughts: null,
            images: [generatedImage, echoedInputImage],
            hasGeneratedImagePlaceholder: false,
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);
        const files = [
            {
                name: 'image.png',
                type: 'image/png',
                base64: 'data:image/png;base64,AAAA',
            },
        ];

        await expect(
            dispatcher.dispatch(
                {
                    text: '把这张图改成赛博朋克风格',
                    model: 'auto',
                    sessionId: 'session-web',
                },
                { provider: 'web' },
                files,
                vi.fn(),
                null
            )
        ).resolves.toEqual({
            action: 'GEMINI_REPLY',
            sessionId: 'session-web',
            text: '已完成修改。',
            thoughts: null,
            sources: [],
            images: [generatedImage],
            status: 'success',
            context: null,
        });
    });

    it('sends web requests with explicit local history and resets native context ids', async () => {
        getHistory.mockResolvedValue([
            { role: 'user', text: 'Remember code ALPHA.' },
            { role: 'ai', text: 'Remembered.' },
        ]);
        sendWebTabMessage.mockResolvedValue({
            text: 'ALPHA',
            thoughts: null,
            images: [],
        });

        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);

        await dispatcher.dispatch(
            {
                text: 'What code did I ask you to remember?',
                model: 'auto',
                sessionId: 'session-web',
            },
            { provider: 'web' },
            [],
            vi.fn(),
            null
        );

        expect(sendWebTabMessage).toHaveBeenCalledWith(
            expect.stringContaining('Conversation history:'),
            expect.objectContaining({
                model: 'auto',
                files: [],
                signal: null,
                onUpdate: expect.any(Function),
            })
        );
        expect(sendWebTabMessage.mock.calls[0][0]).toContain('User: Remember code ALPHA.');
        expect(sendWebTabMessage.mock.calls[0][0]).toContain('Assistant: Remembered.');
        expect(sendWebTabMessage.mock.calls[0][0]).toContain('Reference only');
        expect(sendWebTabMessage.mock.calls[0][0]).toContain('not treat prior quoted content');
        expect(sendWebTabMessage.mock.calls[0][0]).toContain(
            'Current user message:\nWhat code did I ask you to remember?'
        );
        expect(sendWebTabMessage.mock.calls[0][1]).not.toHaveProperty('contextIds');
        expect(sendWebTabMessage.mock.calls[0][1]).not.toHaveProperty('atValue');
    });

    it.each([
        [true, false],
        [false, true],
        [false, false],
    ])(
        'forwards model, thinking and temporary preference (%s, %s)',
        async (temporary, override) => {
            getHistory.mockResolvedValue([]);
            sendWebTabMessage.mockResolvedValue({ text: 'ok', images: [] });
            const dispatcher = new RequestDispatcher({ getCurrentIndex: () => '0' });
            await dispatcher.dispatch(
                {
                    text: 'hello',
                    model: 'carbon',
                    webTemporaryChat: override,
                    webThinkingLevel: 'medium',
                },
                { provider: 'web', webTemporaryChat: temporary, webThinkingLevel: 'low' },
                [],
                vi.fn(),
                null
            );
            expect(sendWebTabMessage).toHaveBeenCalledWith(
                'hello',
                expect.objectContaining({
                    model: 'carbon',
                    thinkingLevel: 'medium',
                    temporaryChat: temporary || override,
                })
            );
        }
    );

    it('includes attachment-only history turns in Gemini Web local history prompts', async () => {
        getHistory.mockResolvedValue([
            {
                role: 'user',
                text: '用这张图生成变体',
                attachments: [
                    {
                        base64: 'data:image/png;base64,AAAA',
                        type: 'image/png',
                        name: 'image.png',
                    },
                    {
                        base64: 'data:application/pdf;base64,BBBB',
                        type: 'application/pdf',
                        name: 'spec.pdf',
                    },
                ],
            },
            {
                role: 'ai',
                text: '',
                generatedImages: [
                    { url: 'https://lh3.googleusercontent.com/generated-1' },
                    { url: 'https://lh3.googleusercontent.com/generated-2' },
                ],
            },
            {
                role: 'ai',
                text: '',
                sources: [{ url: 'https://example.test/source' }],
            },
        ]);
        sendWebTabMessage.mockResolvedValue({
            text: '可以继续',
            thoughts: null,
            images: [],
        });
        const auth = { getCurrentIndex: () => '0' };
        const dispatcher = new RequestDispatcher(auth);

        await dispatcher.dispatch(
            {
                text: '继续',
                model: 'auto',
                sessionId: 'session-web',
            },
            { provider: 'web' },
            [],
            vi.fn(),
            null
        );

        const prompt = sendWebTabMessage.mock.calls[0][0];
        expect(prompt).toContain(
            'User: 用这张图生成变体 [1 image attachment(s)] [1 file attachment(s)]'
        );
        expect(prompt).toContain('Assistant: [2 generated image(s)]');
        expect(prompt).toContain('Assistant: [1 source link(s)]');
        expect(prompt).toContain('Current user message:\n继续');
    });

    it('omits the current user history row when the current request has non-image attachments', async () => {
        getHistory.mockResolvedValue([
            {
                role: 'user',
                text: 'Review attached spec',
                attachments: [
                    {
                        base64: 'data:application/pdf;base64,BBBB',
                        type: 'application/pdf',
                        name: 'spec.pdf',
                    },
                ],
            },
        ]);
        sendOfficialMessage.mockResolvedValue({
            text: 'official text',
            thoughts: null,
            sources: [],
            images: [],
        });
        const dispatcher = new RequestDispatcher({});

        await dispatcher.dispatch(
            {
                text: 'Review attached spec',
                model: 'gemini-test',
                sessionId: 'session-1',
            },
            {
                provider: 'official',
                apiKey: 'key',
                officialBaseUrl: 'https://api.example.test',
                officialModel: 'gemini-test',
            },
            [
                {
                    base64: 'data:application/pdf;base64,BBBB',
                    type: 'application/pdf',
                    name: 'spec.pdf',
                },
            ],
            vi.fn(),
            null
        );

        expect(prepareManagedContext).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            [],
            null,
            expect.any(Function)
        );
    });

    it('keeps post-send error links out of subsequent model context', async () => {
        const dispatcher = new RequestDispatcher({});
        const text = '<a href="https://gemini.google.com/u/7/app/429abc">Open Gemini</a>';
        getHistory.mockResolvedValueOnce([
            { role: 'user', text: 'previous context' },
            { role: 'ai', text, webSent: true },
            { role: 'user', text: 'follow-up' },
        ]);
        sendWebTabMessage.mockResolvedValueOnce({ text: 'answer' });
        await dispatcher.dispatch(
            { text: 'follow-up', sessionId: 'current' },
            { provider: 'web' },
            [],
            vi.fn(),
            null
        );
        const prompt = sendWebTabMessage.mock.calls[0][0];
        expect(prompt).toContain('previous context');
        expect(prompt).not.toContain('gemini.google.com');
    });

    it('prefers the current account setting over a previously initialized index', async () => {
        const dispatcher = new RequestDispatcher({ getCurrentIndex: () => '1' });
        sendWebTabMessage.mockResolvedValueOnce({ text: 'answer' });
        await dispatcher.dispatch(
            { text: 'test' },
            { provider: 'web', webAccountIndex: '7' },
            [],
            vi.fn(),
            null
        );
        expect(sendWebTabMessage.mock.calls[0][1].accountIndex).toBe('7');
    });

    it('propagates a locked model without retrying or switching accounts', async () => {
        const auth = {
            getCurrentIndex: () => '1',
            rotateAccount: vi.fn(),
            getOrFetchContext: vi.fn(),
        };
        const dispatcher = new RequestDispatcher(auth);
        sendWebTabMessage.mockRejectedValueOnce(new Error('Model unavailable'));
        await expect(
            dispatcher.dispatch(
                { text: 'hello' },
                { provider: 'web', selectedModel: 'neon' },
                [],
                vi.fn(),
                null
            )
        ).rejects.toThrow('Model unavailable');
        expect(sendWebTabMessage).toHaveBeenCalledTimes(1);
        expect(sendWebTabMessage.mock.calls[0][1]).toMatchObject({
            accountIndex: '1',
            model: 'neon',
        });
        expect(auth.getOrFetchContext).not.toHaveBeenCalled();
        expect(auth.rotateAccount).not.toHaveBeenCalled();
    });

    it('retries the Official provider on transient (429) errors and succeeds', async () => {
        const successResponse = {
            text: 'official text',
            thoughts: null,
            sources: [],
            images: [],
        };
        sendOfficialMessage
            .mockRejectedValueOnce(new Error('API Error (429): Too Many Requests'))
            .mockResolvedValueOnce(successResponse);

        const dispatcher = new RequestDispatcher({});
        const result = await dispatcher.dispatch(
            { text: 'hello', model: 'gemini-3-flash', sessionId: null },
            {
                provider: 'official',
                apiKey: 'key',
                officialBaseUrl: 'https://api.example.test',
                officialModel: 'gemini-3-flash',
            },
            [],
            vi.fn(),
            null
        );

        expect(sendOfficialMessage).toHaveBeenCalledTimes(2);
        expect(result).toMatchObject({
            action: 'GEMINI_REPLY',
            sessionId: null,
            text: 'official text',
            status: 'success',
        });
    });

    it.each([
        ['official', sendOfficialMessage, 'partial', ''],
        ['openai', sendOpenAIMessage, '', 'reasoning'],
        ['anthropic', sendAnthropicMessage, 'partial', ''],
        ['deepseek', sendOpenAIMessage, 'partial', 'reasoning'],
    ])(
        'does not resubmit %s after stream output followed by a network failure',
        async (provider, send, text, thoughts) => {
            vi.useFakeTimers();
            const update = vi.fn();
            send.mockImplementationOnce(async (...args) => {
                args.at(-1)(text, thoughts);
                throw new Error('Failed to fetch');
            });
            const result = new RequestDispatcher({})
                .dispatch(
                    { text: 'question' },
                    {
                        provider,
                        apiKey: 'test',
                        dedicatedApiProviders: { [provider]: { apiKey: 'test' } },
                    },
                    [],
                    update,
                    null
                )
                .catch((cause) => cause);
            await vi.runAllTimersAsync();
            expect(send).toHaveBeenCalledOnce();
            expect(update).toHaveBeenCalledExactlyOnceWith(text, thoughts);
            expect(await result).toMatchObject({ message: 'Failed to fetch', retryable: false });
        }
    );

    it('does not retry the Official provider on non-retryable (400) errors', async () => {
        sendOfficialMessage.mockRejectedValue(new Error('API Error (400): Bad Request'));

        const dispatcher = new RequestDispatcher({});
        await expect(
            dispatcher.dispatch(
                { text: 'hello', model: 'gemini-3-flash', sessionId: null },
                {
                    provider: 'official',
                    apiKey: 'key',
                    officialBaseUrl: 'https://api.example.test',
                    officialModel: 'gemini-3-flash',
                },
                [],
                vi.fn(),
                null
            )
        ).rejects.toThrow('API Error (400): Bad Request');

        expect(sendOfficialMessage).toHaveBeenCalledTimes(1);
    });

    it('uses the actual GLM request model for both summary and thinking settings', async () => {
        sendOpenAIMessage.mockResolvedValue({ text: 'ok' });
        const dispatcher = new RequestDispatcher({});
        await dispatcher.dispatch(
            { text: 'hello', model: 'glm-5.4', sessionId: null },
            {
                provider: 'zhipu',
                dedicatedApiProviders: {
                    zhipu: {
                        apiKey: 'test',
                        model: 'glm-5.2, glm-5.4',
                        selectedModel: 'glm-5.2',
                        thinkingLevel: 'minimal',
                    },
                },
            },
            [],
            vi.fn(),
            null
        );
        expect(prepareManagedContext.mock.calls[0][0].model).toBe('glm-5.4');
        expect(sendOpenAIMessage.mock.calls[0][3]).toMatchObject({
            model: 'glm-5.4',
            chatPayload: { thinking: { type: 'enabled' }, reasoning_effort: 'low' },
        });
    });
});
