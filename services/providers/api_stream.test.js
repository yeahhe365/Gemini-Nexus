import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEventListeners } from 'node:events';
import { sendAnthropicMessage } from './anthropic.js';
import { sendOfficialMessage } from './official.js';
import { sendOpenAIMessage } from './openai_compatible.js';

const config = { baseUrl: 'https://example.test', model: 'test', apiKey: 'fake' };
const chat = { choices: [{ delta: { content: 'partial' } }] };
const responses = { type: 'response.output_text.delta', delta: 'partial' };
const gemini = { candidates: [{ content: { parts: [{ text: 'partial' }] } }] };
const anthropic = { type: 'content_block_delta', delta: { type: 'text_delta', text: 'partial' } };

function send(provider, events, update, signal) {
    const payload = events.map((event) => `data: ${JSON.stringify(event)}`).join('\n\n');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload)));
    return request(provider, update, signal);
}

function request(provider, update, signal) {
    const args = ['Hello', '', []];
    if (provider === 'Gemini') {
        return sendOfficialMessage(...args, config, null, [], false, signal, update);
    }
    if (provider === 'Anthropic') {
        return sendAnthropicMessage(...args, config, [], signal, update);
    }
    return sendOpenAIMessage(
        ...args,
        { ...config, useResponsesApi: provider === 'Responses' },
        [],
        signal,
        update
    );
}

describe('API stream completion', () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ['Chat', chat, { error: { message: 'stream failed' } }],
        [
            'Responses',
            responses,
            { type: 'response.failed', response: { error: { message: 'stream failed' } } },
        ],
        ['Responses', responses, { type: 'error', message: 'stream failed' }],
        ['Gemini', gemini, { error: { message: 'stream failed' } }],
        ['Anthropic', anthropic, { type: 'error', error: { message: 'stream failed' } }],
    ])(
        'surfaces %s errors immediately and discards later events (%#)',
        async (provider, delta, error) => {
            const update = vi.fn();
            await expect(send(provider, [delta, error, delta], update)).rejects.toThrow(
                'stream failed'
            );
            expect(update).toHaveBeenCalledTimes(1);
        }
    );

    it.each([
        ['Chat', chat],
        ['Responses', responses],
        ['Gemini', gemini],
        ['Anthropic', anthropic],
    ])('never returns cancelled %s text as a complete reply', async (provider, delta) => {
        const controller = new AbortController();
        const update = vi.fn(() => controller.abort());
        await expect(
            send(provider, [delta, delta], update, controller.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(update).toHaveBeenCalledTimes(1);
    });

    it('surfaces blocked Gemini prompts with no candidates', async () => {
        await expect(
            send('Gemini', [{ promptFeedback: { blockReason: 'SAFETY' } }], vi.fn())
        ).rejects.toThrow(/blocked/);
    });

    it('rejects partial text on the Responses API incomplete event', async () => {
        const incomplete = {
            type: 'response.incomplete',
            response: { incomplete_details: { reason: 'max_output_tokens' } },
        };
        await expect(send('Responses', [responses, incomplete], vi.fn())).rejects.toThrow(
            /truncated/
        );
    });

    it('uses Chat message content once when the server sends no delta', async () => {
        const complete = { choices: [{ message: { content: 'partial' } }] };
        for (const events of [[complete], [chat, complete]]) {
            await expect(send('Chat', events, vi.fn())).resolves.toMatchObject({ text: 'partial' });
        }
    });

    it('fills in the missing Chat suffix from a final message without duplicating its prefix', async () => {
        const update = vi.fn();
        const last = {
            choices: [{ finish_reason: 'stop', message: { content: 'partial answer' } }],
        };
        await expect(send('Chat', [chat, last], update)).resolves.toMatchObject({
            text: 'partial answer',
        });
        expect(update).toHaveBeenLastCalledWith('partial answer', '');
    });

    it('recovers missing middle deltas and reasoning from the final Responses snapshot', async () => {
        const update = vi.fn();
        const last = {
            type: 'response.completed',
            response: {
                output: [
                    { type: 'reasoning', summary: [{ text: 'full reasoning' }] },
                    {
                        type: 'message',
                        content: [{ type: 'output_text', text: 'partial and final' }],
                    },
                ],
            },
        };
        const events = [
            { type: 'response.reasoning_summary_text.delta', delta: 'full' },
            responses,
            { ...responses, delta: ' final' },
            last,
        ];
        await expect(send('Responses', events, update)).resolves.toMatchObject({
            text: 'partial and final',
            thoughts: 'full reasoning',
        });
        expect(update).toHaveBeenLastCalledWith('partial and final', 'full reasoning');
    });

    it.each([
        { type: 'response.cancelled' },
        { type: 'response.completed', response: { status: 'cancelled' } },
    ])('rejects Responses cancellation even after text has arrived (%#)', async (end) => {
        await expect(send('Responses', [responses, end], vi.fn())).rejects.toMatchObject({
            message: expect.stringMatching(/cancelled/i),
            retryable: false,
        });
    });

    it.each([
        ['Gemini', gemini, { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }],
        ['Gemini', gemini, { candidates: [{ finishReason: 'IMAGE_SAFETY' }] }],
        ['Anthropic', anthropic, { type: 'message_delta', delta: { stop_reason: 'pause_turn' } }],
    ])('rejects unfinished %s replies (%#)', async (provider, delta, end) => {
        await expect(send(provider, [delta, end], vi.fn())).rejects.toThrow(/incomplete|blocked/i);
    });

    it.each(['Gemini', 'Responses', 'Chat', 'Anthropic'])(
        'rejects empty %s replies even with HTTP 200',
        async (provider) => {
            await expect(send(provider, [], vi.fn())).rejects.toThrow(/empty response/i);
        }
    );

    it('accepts a Gemini function call even if there is no text', async () => {
        const functionCall = { name: 'get_time', args: {} };
        const event = { candidates: [{ content: { parts: [{ functionCall }] } }] };
        await expect(send('Gemini', [event], vi.fn())).resolves.toMatchObject({
            functionCalls: [functionCall],
        });
    });

    it('reports simultaneous text and reasoning deltas in a single Chat update', async () => {
        const update = vi.fn();
        const event = {
            choices: [{ delta: { content: 'answer', reasoning: 'summary' }, message: null }],
        };
        await send('Chat', [event], update);
        expect(update).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith('answer', 'summary');
    });

    it('uses the complete Responses text when the provider omits a delta', async () => {
        const complete = {
            type: 'response.completed',
            response: {
                output: [
                    { type: 'message', content: [{ type: 'output_text', text: 'partial answer' }] },
                ],
            },
        };
        await expect(send('Responses', [responses, complete], vi.fn())).resolves.toMatchObject({
            text: 'partial answer',
        });
    });

    it.each([
        { type: 'response.output_text.done', text: 'partial reply' },
        {
            type: 'response.content_part.done',
            part: { type: 'output_text', text: 'partial reply' },
        },
        {
            type: 'response.output_item.done',
            item: { type: 'message', content: [{ type: 'output_text', text: 'partial reply' }] },
        },
    ])('recovers a missing suffix from $type when the completion omits output', async (done) => {
        const update = vi.fn();
        const completed = { type: 'response.completed', response: { status: 'completed' } };
        await expect(
            send('Responses', [responses, done, completed], update)
        ).resolves.toMatchObject({ text: 'partial reply' });
        expect(update).toHaveBeenLastCalledWith('partial reply', '');
    });

    it('combines Responses text by output and content index without duplicating snapshots', async () => {
        const events = [
            { ...responses, output_index: 0, content_index: 0, delta: 'one ' },
            { ...responses, output_index: 0, content_index: 1, delta: 't' },
            { type: 'response.output_text.done', output_index: 0, content_index: 1, text: 'two ' },
            {
                type: 'response.output_item.done',
                output_index: 0,
                item: {
                    type: 'message',
                    content: [
                        { type: 'output_text', text: 'one ' },
                        { type: 'output_text', text: 'two ' },
                    ],
                },
            },
            {
                type: 'response.content_part.done',
                output_index: 2,
                content_index: 0,
                part: { type: 'output_text', text: 'three' },
            },
            { type: 'response.completed', response: { status: 'completed' } },
        ];
        await expect(send('Responses', events, vi.fn())).resolves.toMatchObject({
            text: 'one two three',
        });
    });

    it('does not treat a finished part as a completed response after an interrupted stream', async () => {
        const events = [
            { type: 'response.created' },
            responses,
            { type: 'response.output_text.done', text: 'partial reply' },
        ];
        await expect(send('Responses', events, vi.fn())).rejects.toMatchObject({
            message: expect.stringMatching(/incomplete/i),
            retryable: false,
        });
    });

    it('keeps longer Responses deltas when an intermediate snapshot is stale', async () => {
        const events = [
            responses,
            { type: 'response.output_text.done', text: 'par' },
            { type: 'response.completed', response: { status: 'completed', output: [] } },
        ];
        await expect(send('Responses', events, vi.fn())).resolves.toMatchObject({
            text: 'partial',
        });
    });

    it('keeps Gemini source order and native parts while deduplicating tool call IDs across events', async () => {
        const functionCall = { id: 'call-1', name: 'get_time', args: {} };
        const source = { web: { uri: 'https://example.test/s' } };
        const first = {
            candidates: [
                {
                    content: { parts: [{ text: 'ok' }, { functionCall }] },
                    groundingMetadata: { groundingChunks: [source] },
                },
            ],
        };
        const last = {
            candidates: [
                {
                    content: { parts: [{ functionCall }, { thoughtSignature: 'sig' }] },
                    groundingMetadata: {
                        groundingChunks: [
                            source,
                            { web: { uri: 'https://other.test', title: 'Other' } },
                        ],
                    },
                    finishReason: 'STOP',
                },
            ],
        };
        const reply = await send('Gemini', [first, last], vi.fn());
        expect(reply.functionCalls).toEqual([{ ...functionCall, partIndex: 1 }]);
        expect(reply.officialContent.parts).toHaveLength(4);
        expect(reply.thoughtSignature).toBe('sig');
        expect(reply.sources).toEqual([
            { url: 'https://example.test/s', title: 'example.test' },
            { url: 'https://other.test', title: 'Other' },
        ]);
    });

    it('keeps each Chat source only once across deltas and the final message', async () => {
        const first = { type: 'url_citation', url: 'https://first.test', title: 'First' };
        const last = {
            type: 'url_citation',
            url_citation: { url: 'https://last.test', title: 'Last' },
        };
        const events = [
            { choices: [{ delta: { content: 'reply', annotations: [first] } }] },
            {
                choices: [
                    {
                        message: { content: 'reply', annotations: [first, last] },
                        finish_reason: 'stop',
                    },
                ],
            },
        ];
        const reply = await send('Chat', events, vi.fn());
        expect(reply.sources).toEqual([
            { title: 'First', url: 'https://first.test' },
            { title: 'Last', url: 'https://last.test' },
        ]);
    });

    it.each([
        [
            { ...responses, output_index: 2, content_index: 0 },
            { type: 'response.output_text.done', text: 'partial reply' },
        ],
        [
            responses,
            {
                type: 'response.output_text.done',
                output_index: 2,
                content_index: 0,
                text: 'partial reply',
            },
        ],
    ])(
        'does not concatenate indexed and unindexed versions of the same text (%#)',
        async (delta, snapshot) => {
            const complete = { type: 'response.completed', response: { status: 'completed' } };
            await expect(
                send('Responses', [delta, snapshot, complete], vi.fn())
            ).resolves.toMatchObject({ text: 'partial reply' });
        }
    );

    it('retains citations delivered only with a completed content part', async () => {
        const citation = { type: 'url_citation', url: 'https://example.test/part', title: 'Part' };
        const end = {
            type: 'response.content_part.done',
            part: { type: 'output_text', text: 'partial', annotations: [citation] },
        };
        const complete = { type: 'response.completed', response: { status: 'completed' } };
        const reply = await send('Responses', [responses, end, complete], vi.fn());
        expect(reply.sources).toEqual([{ url: citation.url, title: citation.title }]);
    });

    it('rejects an interrupted indexed stream after a text part finishes', async () => {
        const events = [
            { ...responses, item_id: 'msg_1', output_index: 0, content_index: 0 },
            {
                type: 'response.output_text.done',
                item_id: 'msg_1',
                output_index: 0,
                content_index: 0,
                text: 'partial',
            },
        ];
        await expect(send('Responses', events, vi.fn())).rejects.toMatchObject({
            message: expect.stringMatching(/incomplete/i),
            retryable: false,
        });
    });

    it('reports a truncated Anthropic context window', async () => {
        const end = {
            type: 'message_delta',
            delta: { stop_reason: 'model_context_window_exceeded' },
        };
        await expect(send('Anthropic', [anthropic, end], vi.fn())).rejects.toThrow(
            /context window/
        );
    });
});

describe('interrupted API requests', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it.each(['Chat', 'Responses', 'Anthropic', 'Gemini'])(
        'bounds %s header waits before the SSE reader exists',
        async (provider) => {
            vi.useFakeTimers();
            const fetchMock = vi.fn(
                (_, { signal }) =>
                    new Promise((_, reject) => {
                        signal?.addEventListener('abort', () => reject(signal.reason));
                    })
            );
            vi.stubGlobal('fetch', fetchMock);
            const result = request(provider, vi.fn()).catch((error) => error);
            await vi.advanceTimersByTimeAsync(120_000);
            expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
            expect(await result).toMatchObject({ name: 'TimeoutError' });
            expect(fetchMock).toHaveBeenCalledTimes(1);
        }
    );

    it('preserves cancellation while waiting for the headers and clears the timer', async () => {
        vi.useFakeTimers();
        const abort = new AbortController();
        vi.stubGlobal(
            'fetch',
            vi.fn(
                (_, { signal }) =>
                    new Promise((_, reject) => {
                        signal.addEventListener('abort', () => reject(signal.reason));
                    })
            )
        );
        const result = request('Chat', vi.fn(), abort.signal);
        abort.abort();
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(vi.getTimerCount()).toBe(0);
    });

    it('releases the abort listener and the header timer after successful completion', async () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        await send('Chat', [chat], vi.fn(), controller.signal);
        expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('separates a timed-out HTTP error body from manual cancellation', async () => {
        vi.useFakeTimers();
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_, { signal }) => ({
                ok: false,
                status: 503,
                text: () =>
                    new Promise((_, reject) => {
                        signal.addEventListener('abort', () =>
                            reject(new DOMException('interrupted', 'AbortError'))
                        );
                    }),
            }))
        );
        const result = request('Chat', vi.fn()).catch((error) => error);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(await result).toMatchObject({ name: 'TimeoutError' });
    });

    it('keeps the actual Gemini finish reason after an unspecified initial value', async () => {
        const first = {
            candidates: [{ ...gemini.candidates[0], finishReason: 'FINISH_REASON_UNSPECIFIED' }],
        };
        const last = { candidates: [{ finishReason: 'SAFETY' }] };
        await expect(send('Gemini', [first, last], vi.fn())).rejects.toThrow(/blocked/);
    });

    it('accepts [DONE] as a terminal marker for a native chat stream', async () => {
        const start = { ...chat, object: 'chat.completion.chunk' };
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(new Response(`data: ${JSON.stringify(start)}\n\ndata: [DONE]`))
        );
        await expect(request('Chat', vi.fn())).resolves.toMatchObject({ text: 'partial' });
    });

    it.each([
        ['Chat', chat, { choices: [{ finish_reason: 'stop' }] }],
        ['Gemini', gemini, { candidates: [{ finishReason: 'STOP' }] }],
        ['Anthropic', anthropic, { type: 'message_stop' }],
        [
            'Anthropic',
            anthropic,
            {
                type: 'message',
                role: 'assistant',
                stop_reason: 'end_turn',
                content: [{ type: 'text', text: 'partial' }],
            },
        ],
        ['Anthropic', anthropic, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
        ['Responses', responses, { type: 'response.completed', response: { status: 'completed' } }],
    ])(
        'stops at the %s completion event without waiting for a closed socket',
        async (provider, delta, end) => {
            const payload = [delta, end]
                .map((event) => `data: ${JSON.stringify(event)}\n\n`)
                .join('');
            const read = vi
                .fn()
                .mockResolvedValueOnce({ value: new TextEncoder().encode(payload) })
                .mockRejectedValue(new Error('unexpected read'));
            const cancel = vi.fn();
            vi.stubGlobal(
                'fetch',
                vi
                    .fn()
                    .mockResolvedValue({ ok: true, body: { getReader: () => ({ read, cancel }) } })
            );
            await expect(request(provider, vi.fn())).resolves.toMatchObject({ text: 'partial' });
            expect(cancel).toHaveBeenCalledOnce();
        }
    );

    it.each([
        ['Chat', { ...chat, object: 'chat.completion.chunk' }],
        ['Gemini', { ...gemini, responseId: 'test' }],
        ['Anthropic', { type: 'message_start' }, anthropic],
        ['Responses', { type: 'response.created' }, responses],
    ])('reports a %s stream closed without a native end marker', async (provider, ...events) => {
        const update = vi.fn();
        await expect(send(provider, events, update)).rejects.toMatchObject({
            retryable: false,
            message: expect.stringMatching(/incomplete/i),
        });
        expect(update).toHaveBeenCalledWith('partial', '');
    });

    it('rejects a partial final JSON event instead of accepting earlier text as complete', async () => {
        const update = vi.fn();
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(
                    new Response(`data: ${JSON.stringify(chat)}\n\ndata: {"choices":`)
                )
        );
        await expect(request('Chat', update)).rejects.toMatchObject({
            retryable: false,
            message: expect.stringMatching(/incomplete/i),
        });
        expect(update).toHaveBeenCalledWith('partial', '');
    });

    it('rejects truncated raw JSON after a valid reply fragment', async () => {
        const raw = JSON.stringify(chat) + '\n{"choices":';
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(raw)));
        await expect(request('Chat', vi.fn())).rejects.toMatchObject({
            message: expect.stringMatching(/incomplete/i),
            retryable: false,
        });
    });

    it.each([
        ['Chat', { choices: [{ message: { content: 'full reply' } }] }],
        [
            'Gemini',
            {
                candidates: [
                    { content: { parts: [{ text: 'full reply' }] }, finishReason: 'STOP' },
                ],
            },
        ],
        [
            'Responses',
            {
                object: 'response',
                status: 'completed',
                output: [
                    { type: 'message', content: [{ type: 'output_text', text: 'full reply' }] },
                ],
            },
        ],
        [
            'Anthropic',
            {
                type: 'message',
                role: 'assistant',
                content: [
                    { type: 'text', text: 'full ' },
                    { type: 'text', text: 'reply' },
                ],
                stop_reason: 'end_turn',
            },
        ],
    ])(
        'handles a pretty-printed %s JSON reply from a compatible endpoint',
        async (provider, body) => {
            const raw = JSON.stringify(body, null, 2);
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(raw)));
            await expect(request(provider, vi.fn())).resolves.toMatchObject({ text: 'full reply' });
        }
    );

    it.each([
        ['Responses', { object: 'response', status: 'cancelled' }, /cancelled/i],
        [
            'Responses',
            {
                object: 'response',
                status: 'incomplete',
                incomplete_details: { reason: 'max_output_tokens' },
            },
            /truncated/i,
        ],
        [
            'Anthropic',
            {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'text', text: 'partial' }],
                stop_reason: 'max_tokens',
            },
            /truncated/i,
        ],
    ])('checks the stop status in a plain %s JSON reply (%#)', async (provider, body, message) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
        await expect(request(provider, vi.fn())).rejects.toThrow(message);
    });

    it('completes a line-delimited stream with no blank separator before an idle socket', async () => {
        const end = { choices: [{ finish_reason: 'stop' }] };
        const raw = [chat, end].map((event) => 'data: ' + JSON.stringify(event) + '\n').join('');
        const read = vi
            .fn()
            .mockResolvedValueOnce({ value: new TextEncoder().encode(raw) })
            .mockRejectedValue(new Error('unexpected read'));
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({ ok: true, body: { getReader: () => ({ read }) } })
        );
        await expect(request('Chat', vi.fn())).resolves.toMatchObject({ text: 'partial' });
        expect(read).toHaveBeenCalledOnce();
    });

    it('does not invite another POST after an accepted response fails on the network', async () => {
        const update = vi.fn();
        const read = vi
            .fn()
            .mockResolvedValueOnce({
                value: new TextEncoder().encode(`data: ${JSON.stringify(chat)}\n\n`),
            })
            .mockRejectedValue(new TypeError('Failed to fetch'));
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({ ok: true, body: { getReader: () => ({ read }) } })
        );
        await expect(request('Chat', update)).rejects.toMatchObject({
            retryable: false,
            message: 'Failed to fetch',
        });
        expect(update).toHaveBeenCalledWith('partial', '');
    });
});
