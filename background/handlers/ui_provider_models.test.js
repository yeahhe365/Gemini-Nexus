import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleProviderModelList } from './ui_provider_models.js';

function requestModels(provider, overrides = {}) {
    return new Promise((resolve) =>
        handleProviderModelList(
            {
                action: 'GET_PROVIDER_MODELS',
                requestId: 'req1',
                provider,
                apiKey: 'test-key',
                ...overrides,
            },
            resolve
        )
    );
}

function page(payload) {
    return { ok: true, json: async () => payload };
}

function gemini(name, methods = ['generateContent']) {
    return { name: `models/${name}`, supportedGenerationMethods: methods };
}

describe('handleProviderModelList', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('fetches OpenRouter text models, preserving order and removing duplicates', async () => {
        fetch.mockResolvedValue(
            page({
                data: [
                    { id: 'openai/gpt-6.1-terra' },
                    {
                        id: 'anthropic/claude-sonnet-5.5',
                        architecture: { output_modalities: ['text'] },
                    },
                    { id: 'openai/gpt-6.1-terra' },
                    { id: 'other/visual', architecture: { output_modalities: ['image'] } },
                ],
            })
        );
        expect(
            await requestModels('openrouter', { baseUrl: 'https://openrouter.ai/api/v1/' })
        ).toEqual({
            action: 'PROVIDER_MODELS_RESULT',
            requestId: 'req1',
            ok: true,
            provider: 'openrouter',
            models: ['openai/gpt-6.1-terra', 'anthropic/claude-sonnet-5.5'],
            modelText: 'openai/gpt-6.1-terra, anthropic/claude-sonnet-5.5',
        });
        expect(fetch).toHaveBeenCalledWith(
            'https://openrouter.ai/api/v1/models',
            expect.objectContaining({
                method: 'GET',
                redirect: 'error',
                credentials: 'omit',
                cache: 'no-store',
                headers: {
                    Accept: 'application/json',
                    'X-Title': 'Gemini Nexus',
                    Authorization: 'Bearer test-key',
                },
            })
        );
    });

    it('pages through Gemini generateContent models with a single key in a header', async () => {
        fetch
            .mockResolvedValueOnce(
                page({
                    models: [
                        gemini('gemini-4-hydrogen'),
                        gemini('gemini-embedding-001', ['embedContent']),
                        gemini('gemini-live'),
                        gemini('gemini-tts'),
                        gemini('gemini-image-preview'),
                    ],
                    nextPageToken: 'a+/b&c',
                })
            )
            .mockResolvedValueOnce(
                page({ models: [gemini('gemini-4-hydrogen'), gemini('gemini-4-neon')] })
            );
        const result = await requestModels('official', { apiKey: ' , test-key, test-second' });
        expect(result.models).toEqual(['gemini-4-hydrogen', 'gemini-4-neon']);
        expect(fetch).toHaveBeenCalledTimes(2);
        const [[url, options], [nextUrl]] = fetch.mock.calls;
        expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=500');
        expect(options.headers).toEqual({
            Accept: 'application/json',
            'x-goog-api-key': 'test-key',
        });
        expect(new URL(nextUrl).searchParams.get('pageToken')).toBe('a+/b&c');
        expect(nextUrl).toContain('pageSize=500');
    });

    it('uses the native Anthropic endpoint, version and cursor, and skips retired models', async () => {
        fetch
            .mockResolvedValueOnce(
                page({
                    data: [{ id: 'claude-sonnet-5-5' }, { id: 'retired', lifecycle: 'retired' }],
                    has_more: true,
                    last_id: 'next',
                })
            )
            .mockResolvedValueOnce(page({ data: [{ id: 'claude-haiku-5-5' }], has_more: false }));
        expect((await requestModels('anthropic')).models).toEqual([
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ]);
        expect(fetch).toHaveBeenCalledTimes(2);
        const [[url, options], [nextUrl]] = fetch.mock.calls;
        expect(url).toBe('https://api.anthropic.com/v1/models?limit=500');
        expect(options.headers).toEqual({
            Accept: 'application/json',
            'x-api-key': 'test-key',
            'anthropic-version': '2026-10-21',
        });
        expect(nextUrl).toBe(`${url}&after_id=next`);
    });

    it('filters non-conversational OpenAI models without discarding new families', async () => {
        fetch.mockResolvedValue(
            page({
                data: [
                    'gpt-6.2-sol',
                    'tts-1',
                    'whisper-1',
                    'gpt-image-1',
                    'omni-moderation-latest',
                    'gpt-4o-audio-preview',
                    'text-embedding-3-small',
                    'o3',
                    'gpt-realtime-mini',
                    'sora-2',
                    'dall-e-3',
                ].map((id) => ({ id })),
            })
        );
        expect((await requestModels('openai_official')).models).toEqual(['gpt-6.2-sol', 'o3']);
        expect(fetch.mock.calls[0][0]).toBe('https://api.openai.com/v1/models');
        expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');
    });

    it('checks DeepSeek input and output modalities', async () => {
        fetch.mockResolvedValue(
            page({
                data: [
                    { id: 'deepseek-flash', output_modalities: ['text'] },
                    { id: 'voice', output_modalities: ['audio'] },
                    { id: 'vision', input_modalities: ['image'] },
                ],
            })
        );
        expect((await requestModels('deepseek')).models).toEqual(['deepseek-flash']);
        expect(fetch.mock.calls[0][0]).toBe('https://api.deepseek.com/models');
    });

    it('accepts compatible local servers with no key and ignores malformed IDs', async () => {
        fetch.mockResolvedValue(
            page([' test/model:latest ', 'bad,id', 'test/model:latest', {}, 12, '<bad>', null])
        );
        const result = await requestModels('openai', {
            baseUrl: 'http://localhost:1234/v1///',
            apiKey: '',
        });
        expect(result.models).toEqual(['test/model:latest']);
        expect(fetch.mock.calls[0][0]).toBe('http://localhost:1234/v1/models');
        expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
    });

    it.each(['web', 'dashscope', 'zhipu', 'unknown'])(
        'does not fetch for unsupported provider %s',
        async (provider) => {
            expect(await requestModels(provider)).toMatchObject({
                ok: false,
                requestId: 'req1',
                provider,
                models: [],
                modelText: '',
                errorCode: 'unsupported',
            });
            expect(fetch).not.toHaveBeenCalled();
        }
    );

    it.each(['official', 'openai_official', 'deepseek', 'anthropic'])(
        'checks for a key before fetching %s',
        async (provider) => {
            expect((await requestModels(provider, { apiKey: '  ' })).errorCode).toBe('missingKey');
            expect(fetch).not.toHaveBeenCalled();
        }
    );

    it.each([
        '',
        'file:///a',
        'https://user:pass@example.org',
        'bad url',
        'https://example.org?key=bad',
    ])('rejects an invalid base URL %s', async (baseUrl) => {
        expect((await requestModels('openai', { baseUrl })).errorCode).toBe('invalidUrl');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('uses the configured dedicated endpoint without changing its API version', async () => {
        fetch.mockResolvedValue(page({ data: [{ id: 'private-deployment' }] }));
        const result = await requestModels('anthropic', {
            baseUrl: 'https://example.test/api/v1/',
        });
        expect(result.models).toEqual(['private-deployment']);
        expect(fetch.mock.calls[0][0]).toBe('https://example.test/api/v1/models?limit=500');
        expect(fetch.mock.calls[0][1].headers['anthropic-version']).toBe('2023-06-01');
    });

    it('rejects oversized lists without returning a partial result', async () => {
        fetch.mockResolvedValue(
            page({ data: Array.from({ length: 5001 }, (_, i) => `model-${i}`) })
        );
        expect(await requestModels('openrouter', { apiKey: '' })).toMatchObject({
            ok: false,
            errorCode: 'invalidResponse',
            models: [],
            modelText: '',
        });
        expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
    });

    it('discards partial results when a cursor repeats', async () => {
        fetch.mockResolvedValue(page({ data: [{ id: 'item' }], has_more: true, last_id: 'item' }));
        expect(await requestModels('anthropic')).toMatchObject({
            ok: false,
            errorCode: 'invalidResponse',
            models: [],
        });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('does not expose raw provider responses or request errors', async () => {
        fetch
            .mockResolvedValueOnce({
                ok: false,
                status: 401,
                json: async () => ({ message: 'hidden test-key' }),
            })
            .mockRejectedValueOnce(new Error('hidden test-key'));
        const denied = await requestModels('deepseek');
        const failed = await requestModels('openai_official');
        expect(denied).toMatchObject({
            ok: false,
            requestId: 'req1',
            errorCode: 'http',
            error: 'HTTP 401',
        });
        expect(failed.errorCode).toBe('network');
        expect(JSON.stringify([denied, failed])).not.toContain('test-key');
    });

    it('distinguishes empty model lists from invalid responses', async () => {
        fetch
            .mockResolvedValueOnce(page({ data: [] }))
            .mockResolvedValueOnce(page({}))
            .mockResolvedValueOnce({ ok: true, json: async () => JSON.parse('not json') });
        expect((await requestModels('openrouter')).errorCode).toBe('empty');
        expect((await requestModels('openrouter')).errorCode).toBe('invalidResponse');
        expect((await requestModels('openrouter')).errorCode).toBe('invalidResponse');
    });

    it('aborts slow requests after the overall deadline and returns no partial list', async () => {
        vi.useFakeTimers();
        fetch
            .mockResolvedValueOnce(
                page({ models: [gemini('gemini-4-neon')], nextPageToken: 'next' })
            )
            .mockImplementationOnce(
                (url, { signal }) =>
                    new Promise((resolve, reject) =>
                        signal.addEventListener('abort', () => reject(signal.reason))
                    )
            );
        const pending = requestModels('official');
        await vi.advanceTimersByTimeAsync(15000);
        expect(await pending).toMatchObject({ ok: false, errorCode: 'timeout', models: [] });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
