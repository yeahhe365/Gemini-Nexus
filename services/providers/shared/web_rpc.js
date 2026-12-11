import { withFetchTimeout } from './fetch_timeout.js';

const BATCH_EXEC_MODEL_HEADER =
    '[1,null,null,null,null,null,null,null,[4,5,6,8],null,null,null,null,null,null,null]';
let nextRequestId = 100000;

function createRequestId() {
    nextRequestId = nextRequestId >= 999999 ? 100000 : nextRequestId + 1;
    return nextRequestId;
}

export function parseWebBatchExecuteResponse(responseText, requestedRpcIds = []) {
    const requested = new Set(requestedRpcIds);
    const parts = [];

    for (const rawLine of String(responseText || '').split('\n')) {
        const line = rawLine.trim();
        if (!line.startsWith('[')) continue;

        let rows;
        try {
            rows = JSON.parse(line);
        } catch {
            continue;
        }
        if (!Array.isArray(rows)) continue;

        for (const row of rows) {
            if (!Array.isArray(row)) continue;
            if (row[0] === 'er') {
                parts.push({
                    rpcid: requested.has(row[1]) ? row[1] : undefined,
                    error: JSON.stringify(row),
                });
                continue;
            }
            if (row[0] !== 'wrb.fr' || !requested.has(row[1])) continue;
            if (row[5]?.[0] === 7) {
                throw new Error('NEEDS_LOGIN: Gemini Web rejected the current session.');
            }
            if (Array.isArray(row[5]) && row[5].length > 0) {
                parts.push({
                    rpcid: row[1],
                    error: JSON.stringify(row[5]),
                    errorCode: row[5][0],
                });
                continue;
            }
            if (row[2] !== null && typeof row[2] !== 'string') continue;
            try {
                parts.push({
                    rpcid: row[1],
                    body: row[2] === null ? null : JSON.parse(row[2]),
                });
            } catch {
                // Ignore malformed inner JSON and let the caller report a missing RPC result.
            }
        }
    }

    return parts;
}

export async function executeWebRpc(context, rpcs, { signal, timeoutMs = 15000 } = {}) {
    if (!context?.atValue || !context?.blValue) {
        throw new Error('Gemini Web capability request requires fresh account credentials.');
    }
    if (!Array.isArray(rpcs) || rpcs.length === 0) {
        throw new Error('At least one Gemini Web RPC is required.');
    }

    const authUser = String(context.authUser || '0');
    const accountPrefix = authUser !== '0' ? `/u/${authUser}` : '';
    const rpcIds = [...new Set(rpcs.map((rpc) => rpc.rpcid))];
    const query = new URLSearchParams({
        rpcids: rpcIds.join(','),
        'source-path': '/app',
        bl: context.blValue,
        hl: context.locale || 'en-US',
        _reqid: String(createRequestId()),
        rt: 'c',
    });
    const endpoint = `https://gemini.google.com${accountPrefix}/_/BardChatUi/data/batchexecute?${query.toString()}`;
    const envelope = [rpcs.map((rpc) => [rpc.rpcid, rpc.payload || '[]', null, rpc.identifier || 'generic'])];
    const body = new URLSearchParams({
        'f.req': JSON.stringify(envelope),
        at: context.atValue,
    });
    const requestTimeout = withFetchTimeout(signal, timeoutMs);

    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            credentials: 'include',
            redirect: 'manual',
            signal: requestTimeout.signal,
            headers: {
                Accept: '*/*',
                Referer: 'https://gemini.google.com/app',
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                'X-Same-Domain': '1',
                'x-goog-ext-525001261-jspb': BATCH_EXEC_MODEL_HEADER,
                'x-goog-ext-73010989-jspb': '[0]',
                ...(authUser !== '0' ? { 'X-Goog-AuthUser': authUser } : {}),
            },
            body: body.toString(),
        });

        if (
            response.type === 'opaqueredirect' ||
            (response.status >= 300 && response.status < 400) ||
            response.status === 401 ||
            response.status === 403
        ) {
            throw new Error('NEEDS_LOGIN: Gemini Web account session expired during capability discovery.');
        }

        const responseText = await response.text();
        if (response.status === 400) {
            throw new Error('WEB_RPC_HTTP_400: Gemini Web rejected the capability request; refresh account credentials and retry.');
        }
        if (!response.ok) {
            throw new Error(`Gemini Web capability request failed (HTTP ${response.status}).`);
        }

        const parts = parseWebBatchExecuteResponse(responseText, rpcIds);
        if (parts.length === 0) {
            throw new Error('Gemini Web returned an unrecognized capability response.');
        }
        return parts;
    } finally {
        requestTimeout.dispose();
    }
}
