import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendStreamableHttpRpc } from './streamable_http.js';

describe('sendStreamableHttpRpc', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('cancels the SSE response stream once the JSON-RPC reply arrives', async () => {
        const encoder = new TextEncoder();
        let cancelled = false;
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(
                    encoder.encode(
                        'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}\n\n'
                    )
                );
            },
            cancel() {
                cancelled = true;
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(stream, {
                        status: 200,
                        headers: { 'Content-Type': 'text/event-stream' },
                    })
            )
        );
        const conn = {
            transport: 'streamable-http',
            httpPostUrl: 'http://127.0.0.1:3006/mcp',
            headers: {},
        };

        const result = await sendStreamableHttpRpc(
            conn,
            'tools/list',
            {},
            {
                nextId: () => 1,
                initializeHandshake: async () => {},
                onMessage: () => {},
            }
        );

        expect(result).toEqual({ tools: [] });
        expect(cancelled).toBe(true);
    });

    it('parses a final SSE data line that has no trailing newline', async () => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(
                    encoder.encode(
                        'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}'
                    )
                );
                controller.close();
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(stream, {
                        status: 200,
                        headers: { 'Content-Type': 'text/event-stream' },
                    })
            )
        );
        const conn = {
            transport: 'streamable-http',
            httpPostUrl: 'http://127.0.0.1:3006/mcp',
            headers: {},
        };

        const result = await sendStreamableHttpRpc(
            conn,
            'tools/list',
            {},
            {
                nextId: () => 1,
                initializeHandshake: async () => {},
                onMessage: () => {},
            }
        );

        expect(result).toEqual({ tools: [] });
    });
});
