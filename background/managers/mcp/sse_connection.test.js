import { afterEach, describe, expect, it, vi } from 'vitest';

import { connectSse } from './sse_connection.js';

function makeConn() {
    return {
        initialized: false,
        transport: null,
        configKey: null,
        sseAbort: null,
        ssePostUrl: null,
        _sseEndpointTimer: null,
        _resolveSseEndpoint: null,
        headers: {},
    };
}

describe('connectSse', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('rejects cleanly when the SSE endpoint returns an error status', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
        }));
        const conn = makeConn();

        await expect(
            connectSse(conn, 'http://localhost/sse', {
                onRpcMessage: vi.fn(),
                clearPending: vi.fn(),
            })
        ).rejects.toThrow('MCP SSE connect failed (500)');

        expect(conn._sseEndpointTimer).toBeNull();
        delete globalThis.fetch;
    });

    it('aborts the open stream when the endpoint handshake times out', async () => {
        vi.useFakeTimers();
        let streamController;
        const body = new ReadableStream({
            start(controller) {
                streamController = controller;
            },
        });
        globalThis.fetch = vi.fn(async () => ({ ok: true, body }));
        const clearPending = vi.fn();
        const conn = makeConn();

        const pending = connectSse(conn, 'http://localhost/sse', {
            onRpcMessage: vi.fn(),
            clearPending,
        });
        const rejection = expect(pending).rejects.toThrow('MCP SSE endpoint handshake timeout');
        await vi.advanceTimersByTimeAsync(10000);
        await rejection;

        expect(conn.sseAbort.signal.aborted).toBe(true);

        streamController.close();
        await Promise.resolve();
        await Promise.resolve();
        expect(clearPending).toHaveBeenCalledWith(conn, expect.any(Error));
        expect(conn.transport).toBeNull();
        expect(conn.sseAbort).toBeNull();
        delete globalThis.fetch;
    });
});
