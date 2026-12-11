import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeWebRpc, parseWebBatchExecuteResponse } from './web_rpc.js';

describe('Gemini Web batch RPC', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('parses requested RPC responses and ignores unrelated rows', () => {
        const response = [
            ")]}'",
            JSON.stringify([
                ['wrb.fr', 'otAQ7b', '{"15":[["0123456789abcdef","Hydrogen"]]}', null, null, null],
                ['wrb.fr', 'unrelated', '{"ignored":true}', null, null, null],
            ]),
        ].join('\n');

        expect(parseWebBatchExecuteResponse(response, ['otAQ7b'])).toEqual([
            { rpcid: 'otAQ7b', body: { 15: [['0123456789abcdef', 'Hydrogen']] } },
        ]);
    });

    it('rejects a server-declared expired login session', () => {
        const response = JSON.stringify([
            ['wrb.fr', 'cCSu7', null, null, null, [7]],
        ]);
        expect(() => parseWebBatchExecuteResponse(`\n${response}`, ['cCSu7'])).toThrow(
            /NEEDS_LOGIN/
        );
    });

    it('sends the exact batch envelope using the selected Google account', async () => {
        const fetchMock = vi.fn(async () => ({
            ok: true,
            status: 200,
            type: 'basic',
            text: async () => JSON.stringify([['wrb.fr', 'otAQ7b', '{"15":[]}', null, null, null]]),
        }));
        vi.stubGlobal('fetch', fetchMock);

        const context = {
            atValue: 'csrf-token',
            blValue: 'build-label',
            locale: 'en-US',
            authUser: '2',
        };
        const result = await executeWebRpc(
            context,
            [{ rpcid: 'otAQ7b', payload: '[]' }],
            { timeoutMs: 5000 }
        );

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toContain('/u/2/_/BardChatUi/data/batchexecute?');
        expect(url).toContain('rpcids=otAQ7b');
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Goog-AuthUser']).toBe('2');
        const form = new URLSearchParams(init.body);
        expect(JSON.parse(form.get('f.req'))).toEqual([
            [['otAQ7b', '[]', null, 'generic']],
        ]);
        expect(form.get('at')).toBe('csrf-token');
        expect(result[0].body).toEqual({ 15: [] });
    });

    it('rejects an account that has expired its Gemini session', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: false,
            status: 403,
            type: 'basic',
            text: async () => 'Sign in',
        })));
        await expect(
            executeWebRpc(
                { atValue: 'at', blValue: 'bl', authUser: '0' },
                [{ rpcid: 'cCSu7', payload: '[]' }]
            )
        ).rejects.toThrow(/NEEDS_LOGIN/);
    });
});
