import { describe, expect, it, vi } from 'vitest';
import { extractOfficialResponseData, sendOfficialMessage } from './official.js';

function makeSseStream(text = 'ok') {
    const encoder = new TextEncoder();
    const payload = `data: ${JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text }] } }],
    })}\n\ndata: [DONE]\n\n`;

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

describe('extractOfficialResponseData', () => {
    it('extracts visible text, thoughts, signatures, and function calls', () => {
        const duplicateFunctionCallPart = {
            functionCall: {
                id: 'call-1',
                name: 'take_snapshot',
                args: { uid: 'root' },
            },
        };

        const result = extractOfficialResponseData({
            content: {
                role: 'model',
                parts: [
                    { text: 'Thinking...', thought: true, thoughtSignature: 'sig-1' },
                    { text: 'Visible answer.' },
                    duplicateFunctionCallPart,
                    duplicateFunctionCallPart,
                    { thought: 'More reasoning.' },
                ],
            },
            groundingMetadata: {
                groundingChunks: [{ web: { uri: 'https://example.com/source', title: 'Example' } }],
            },
        });

        expect(result).toEqual({
            text: 'Visible answer.',
            thoughts: 'Thinking...More reasoning.',
            thoughtSignature: 'sig-1',
            officialContent: {
                role: 'model',
                parts: [
                    { text: 'Thinking...', thought: true, thoughtSignature: 'sig-1' },
                    { text: 'Visible answer.' },
                    duplicateFunctionCallPart,
                    duplicateFunctionCallPart,
                    { thought: 'More reasoning.' },
                ],
            },
            functionCalls: [
                {
                    id: 'call-1',
                    name: 'take_snapshot',
                    args: { uid: 'root' },
                    partIndex: 2,
                },
            ],
        });
    });

    it('returns an empty result for malformed candidates', () => {
        expect(extractOfficialResponseData({})).toEqual({
            text: '',
            thoughts: '',
            thoughtSignature: null,
            officialContent: null,
            functionCalls: [],
        });
    });

    it('replays stored non-image user attachments as inline data', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeSseStream('done'),
        });

        await sendOfficialMessage(
            'Continue',
            '',
            [
                {
                    role: 'user',
                    text: 'Review spec',
                    attachments: [
                        {
                            base64: 'data:application/pdf;base64,BBBB',
                            type: 'application/pdf',
                            name: 'spec.pdf',
                        },
                    ],
                },
            ],
            {
                baseUrl: 'https://api.example.test/v1beta',
                apiKey: 'key',
                model: 'gemini-test',
            },
            null,
            [],
            false,
            null,
            vi.fn()
        );

        const [, init] = global.fetch.mock.calls[0];
        const payload = JSON.parse(init.body);
        expect(payload.contents[0]).toEqual({
            role: 'user',
            parts: [
                { text: 'Review spec' },
                {
                    inlineData: {
                        mimeType: 'application/pdf',
                        data: 'BBBB',
                    },
                },
            ],
        });
    });

    it('skips missing history rows and keeps the native parts intact before the current turn', async () => {
        global.fetch = vi.fn().mockResolvedValue({ ok: true, body: makeSseStream() });
        const native = {
            role: 'model',
            parts: [{ text: 'Stored', thoughtSignature: 'stored-signature' }],
        };
        const history = [
            null,
            { role: 'user', text: 'Earlier' },
            undefined,
            { role: 'ai', officialContent: native },
            {
                kind: 'tool-output',
                officialFunctionResponseBatchId: 'batch',
                text: 'Already stored',
            },
        ];
        await sendOfficialMessage(
            'Next',
            '',
            history,
            { apiKey: 'example', configuredModels: ' ,custom,other' },
            null,
            [],
            false,
            null,
            vi.fn()
        );
        const [url, options] = global.fetch.mock.calls[0];
        expect(url).toContain('/models/custom:streamGenerateContent');
        expect(JSON.parse(options.body).contents).toEqual([
            { role: 'user', parts: [{ text: 'Earlier' }] },
            native,
            { role: 'user', parts: [{ text: 'Next' }] },
        ]);
        expect(native.parts).toEqual([{ text: 'Stored', thoughtSignature: 'stored-signature' }]);
    });

    const screenshot = {
        base64: 'data:image/png;base64,AABB',
        type: 'image/png',
        name: 'screenshot.png',
    };
    const imagePart = { inlineData: { mimeType: 'image/png', data: 'AABB' } };
    const nativeParts = [
        { functionResponse: { name: 'click', response: { status: 'completed' } } },
    ];

    it.each([
        ['text and image', 'Continue', undefined, [{ text: 'Continue' }, imagePart]],
        ['image alone', '', undefined, [imagePart]],
        ['empty native parts', 'Continue', [], [{ text: 'Continue' }, imagePart]],
        ['native response and image', '', nativeParts, [...nativeParts, imagePart]],
        ['pre-attached native image', '', [...nativeParts, imagePart], [...nativeParts, imagePart]],
        ['explicit text parts', 'Continue', [{ text: 'Native' }], [{ text: 'Native' }]],
    ])(
        'builds the current Gemini API turn with %s',
        async (_, prompt, officialUserParts, parts) => {
            global.fetch = vi.fn().mockResolvedValue({ ok: true, body: makeSseStream() });
            await sendOfficialMessage(
                prompt,
                '',
                [],
                {
                    baseUrl: 'https://api.example.test/v1beta',
                    apiKey: 'key',
                    model: 'gemini-test',
                    officialUserParts,
                },
                null,
                [screenshot],
                false,
                null,
                vi.fn()
            );
            const [, init] = global.fetch.mock.calls[0];
            expect(JSON.parse(init.body).contents).toEqual([{ role: 'user', parts }]);
        }
    );

    it('preserves native call order and appends each missing screenshot once', async () => {
        global.fetch = vi.fn().mockResolvedValue({ ok: true, body: makeSseStream() });
        const officialUserParts = [
            ...nativeParts,
            { functionResponse: { name: 'take_screenshot', id: '2', response: { output: 'ok' } } },
            imagePart,
        ];
        await sendOfficialMessage(
            'Continue',
            '',
            [],
            {
                baseUrl: 'https://api.example.test/v1beta',
                apiKey: 'key',
                model: 'gemini-test',
                officialUserParts,
            },
            null,
            [screenshot, { ...screenshot, base64: 'data:image/png;base64,CCDD' }],
            false,
            null,
            vi.fn()
        );

        const [, init] = global.fetch.mock.calls[0];
        expect(officialUserParts).toHaveLength(3);
        expect(JSON.parse(init.body).contents).toEqual([
            {
                role: 'user',
                parts: [
                    ...officialUserParts,
                    { inlineData: { mimeType: 'image/png', data: 'CCDD' } },
                ],
            },
        ]);
    });

    it('sends requests to the configured official model id', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeSseStream('done'),
        });

        await sendOfficialMessage(
            'Hello',
            '',
            [],
            {
                baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                apiKey: 'key',
                model: 'gemini-3.8-flash',
            },
            'low',
            [],
            false,
            null,
            vi.fn()
        );

        const [url] = global.fetch.mock.calls[0];
        expect(url).toContain('/models/gemini-3.8-flash:streamGenerateContent');
    });

    it('resolves retired official model ids through the alias table', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeSseStream('done'),
        });

        await sendOfficialMessage(
            'Hello',
            '',
            [],
            {
                baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                apiKey: 'key',
                model: 'gemini-3.1-pro',
            },
            'low',
            [],
            false,
            null,
            vi.fn()
        );

        const [url] = global.fetch.mock.calls[0];
        expect(url).toContain('/models/gemini-3.1-pro-preview:streamGenerateContent');
    });

    it.each([
        ['gemini-4-neon', 'minimal', 'low'],
        ['gemini-4-hydrogen', 'minimal', 'low'],
        ['gemini-4-carbon', 'minimal', 'low'],
        ['gemini-4-argon', 'minimal', 'low'],
        ['gemini-4-neon', 'low', 'low'],
        ['gemini-4-neon', 'medium', 'medium'],
        ['gemini-4-neon', 'high', 'high'],
        ['gemini-3.5-flash-lite', 'minimal', 'minimal'],
        ['custom-model', 'minimal', 'minimal'],
    ])('streams %s with %s mapped to %s', async (model, requested, expected) => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: makeSseStream('done'),
        });

        const onUpdate = vi.fn();
        const result = await sendOfficialMessage(
            'Hello',
            '',
            [],
            {
                baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                apiKey: 'key',
                model,
            },
            requested,
            [],
            false,
            null,
            onUpdate
        );

        const [url, init] = global.fetch.mock.calls[0];
        expect(url).toContain(':streamGenerateContent?alt=sse');
        const payload = JSON.parse(init.body);
        expect(payload.generationConfig.thinkingConfig).toEqual({
            includeThoughts: true,
            thinkingLevel: expected,
        });
        expect(onUpdate).toHaveBeenCalledWith('done', '');
        expect(result.text).toBe('done');
    });

    it('throws a blocked error on SAFETY finish instead of an empty success', async () => {
        const encoder = new TextEncoder();
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            body: {
                getReader() {
                    return {
                        read: vi
                            .fn()
                            .mockResolvedValueOnce({
                                done: false,
                                value: encoder.encode(
                                    'data: {"candidates":[{"finishReason":"SAFETY"}]}\n\n'
                                ),
                            })
                            .mockResolvedValueOnce({ done: true }),
                    };
                },
            },
        });

        await expect(
            sendOfficialMessage(
                'Hello',
                '',
                [],
                {
                    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                    apiKey: 'key',
                    model: 'gemini-3-pro',
                },
                'minimal',
                [],
                false,
                null,
                vi.fn()
            )
        ).rejects.toThrow(/blocked/);
    });

    it('surfaces the Gemini API error message instead of the raw JSON body', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 400,
            text: async () =>
                '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}',
        });

        await expect(
            sendOfficialMessage(
                'Hello',
                '',
                [],
                {
                    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                    apiKey: 'bad-key',
                    model: 'gemini-3-pro',
                },
                'low',
                [],
                false,
                null,
                vi.fn()
            )
        ).rejects.toThrow('API Error (400): API key not valid. Please pass a valid API key.');
    });
});
