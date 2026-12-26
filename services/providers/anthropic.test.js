import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAnthropicMessage } from './anthropic.js';

function makeAnthropicSseStream(events) {
    const encoder = new TextEncoder();
    const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');

    return {
        getReader() {
            return {
                read: vi
                    .fn()
                    .mockResolvedValueOnce({ done: false, value: encoder.encode(payload) })
                    .mockResolvedValueOnce({ done: true }),
            };
        },
    };
}

async function captureRequest(model, thinkingLevel, overrides = {}) {
    await sendAnthropicMessage(
        'Think carefully',
        '',
        [],
        {
            baseUrl: 'https://api.anthropic.com/v1',
            apiKey: 'anthropic-key',
            model,
            thinkingLevel,
            ...overrides,
        },
        [],
        null,
        vi.fn()
    );
    const [, init] = global.fetch.mock.calls[0];
    return { headers: init.headers, payload: JSON.parse(init.body) };
}

describe('sendAnthropicMessage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeAnthropicSseStream([
                {
                    type: 'content_block_delta',
                    delta: { type: 'thinking_delta', thinking: 'thinking...' },
                },
                {
                    type: 'content_block_delta',
                    delta: { type: 'text_delta', text: 'done' },
                },
            ]),
        });
    });

    it('sends native Anthropic messages and streams thinking deltas', async () => {
        const onUpdate = vi.fn();

        await expect(
            sendAnthropicMessage(
                'Hello',
                'system',
                [],
                {
                    baseUrl: 'https://api.anthropic.com/v1',
                    apiKey: 'anthropic-key',
                    model: 'claude-test',
                    thinkingLevel: 'high',
                },
                [],
                null,
                onUpdate
            )
        ).resolves.toEqual({
            text: 'done',
            thoughts: 'thinking...',
            sources: [],
            images: [],
            context: null,
        });

        const [url, init] = global.fetch.mock.calls[0];
        const payload = JSON.parse(init.body);
        expect(url).toBe('https://api.anthropic.com/v1/messages');
        expect(init.headers).toEqual(
            expect.objectContaining({
                'x-api-key': 'anthropic-key',
                'anthropic-version': '2026-10-21',
            })
        );
        expect(payload).toEqual(
            expect.objectContaining({
                model: 'claude-test',
                system: 'system',
                thinking: { type: 'enabled', budget_tokens: 4096 },
                messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
                stream: true,
            })
        );
        expect(onUpdate).toHaveBeenCalledWith('', 'thinking...');
        expect(onUpdate).toHaveBeenCalledWith('done', 'thinking...');
    });

    it('encodes image attachments as Anthropic image content blocks', async () => {
        await sendAnthropicMessage(
            'Describe',
            '',
            [],
            {
                baseUrl: 'https://api.anthropic.com/v1',
                apiKey: 'anthropic-key',
                model: 'claude-test',
            },
            [
                {
                    base64: 'data:image/png;base64,AAAA',
                    type: 'image/png',
                    name: 'capture.png',
                },
            ],
            null,
            vi.fn()
        );

        const [, init] = global.fetch.mock.calls[0];
        const payload = JSON.parse(init.body);
        expect(payload.messages[0].content).toEqual([
            {
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: 'image/png',
                    data: 'AAAA',
                },
            },
            { type: 'text', text: 'Describe' },
        ]);
    });

    it.each([
        'claude-jupiter-v1-p',
        'claude-mythos-preview',
        'claude-opus-4-6',
        'claude-sonnet-4-6',
        'claude-opus-4-7',
        'claude-opus-4-8-20261201',
        'claude-sonnet-5',
        'claude-opus-5',
        'claude-fable-5-1',
        'claude-sonnet-5-5',
        'claude-opus-5-5',
        'claude-fable-5-2',
        'claude-haiku-5-5',
        'claude-sonnet-5-6',
        'claude-opus-5-6',
    ])('requests adaptive thinking summaries for %s', async (model) => {
        const { payload } = await captureRequest(model, 'medium');
        expect(payload.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
        expect(payload.output_config).toEqual({ effort: 'medium' });
    });

    it.each(['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-5'])(
        'keeps the manual budget for %s',
        async (model) => {
            const { payload } = await captureRequest(model, 'low');
            expect(payload.thinking).toEqual({ type: 'enabled', budget_tokens: 1024 });
            expect(payload).not.toHaveProperty('output_config');
        }
    );

    it.each([
        ['claude-sonnet-5-5', 'between_tools'],
        ['claude-opus-5-5', 'adaptive'],
        ['claude-fable-5-2', 'adaptive'],
        ['claude-haiku-5-5', 'disabled'],
        ['claude-opus-5', 'disabled'],
        ['claude-sonnet-5', 'disabled'],
        ['claude-sonnet-5-6', 'adaptive'],
        ['claude-opus-5-6', 'adaptive'],
    ])('uses the minimum supported thinking mode for %s', async (model, type) => {
        const { payload } = await captureRequest(model, 'minimal');
        expect(payload.thinking).toEqual({ type });
        expect(payload.output_config).toEqual({ effort: 'low' });
    });

    it('leaves thinking off for Claude 4 at minimal effort', async () => {
        const { payload } = await captureRequest('claude-opus-4-8', 'minimal');
        expect(payload).not.toHaveProperty('thinking');
        expect(payload).not.toHaveProperty('output_config');
    });

    it.each([{ baseUrl: 'https://example.test/v1' }, { anthropicVersion: '2023-06-01' }])(
        'keeps compatible endpoints and explicit API versions on their original version (%j)',
        async (overrides) => {
            const { headers } = await captureRequest('claude-haiku-4-5', 'minimal', overrides);
            expect(headers['anthropic-version']).toBe('2023-06-01');
        }
    );

    it('throws a truncation error on max_tokens instead of an empty success', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeAnthropicSseStream([
                {
                    type: 'content_block_delta',
                    delta: { type: 'text_delta', text: 'partial' },
                },
                {
                    type: 'message_delta',
                    delta: { stop_reason: 'max_tokens' },
                },
            ]),
        });

        await expect(
            sendAnthropicMessage(
                'Hello',
                '',
                [],
                {
                    baseUrl: 'https://api.anthropic.com/v1',
                    apiKey: 'anthropic-key',
                    model: 'claude-test',
                },
                [],
                null,
                vi.fn()
            )
        ).rejects.toThrow(/truncated/);
    });

    it('surfaces the Anthropic API error message instead of the raw JSON body', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 401,
            text: async () =>
                '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
        });

        await expect(
            sendAnthropicMessage(
                'Hello',
                '',
                [],
                {
                    baseUrl: 'https://api.anthropic.com/v1',
                    apiKey: 'bad',
                    model: 'claude-test',
                },
                [],
                null,
                vi.fn()
            )
        ).rejects.toThrow('API Error (401): invalid x-api-key');
    });
});
