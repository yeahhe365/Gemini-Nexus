import { mergeHttpTransportHeaders } from './transport.js';

export const STREAMABLE_HTTP_ACCEPT = 'application/json, text/event-stream';
const STREAMABLE_SESSION_HEADER = 'MCP-Session-Id';
const MAX_STREAMABLE_RESUME_ATTEMPTS = 3;

function extractJsonRpcResult(message) {
    if (message && message.error) throw new Error(message.error.message || 'MCP error');
    if (message && message.result !== undefined) return message.result;
    return message;
}

function parseJsonText(text) {
    const trimmed = (text || '').trim();
    if (!trimmed) return null;

    try {
        return extractJsonRpcResult(JSON.parse(trimmed));
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }

    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        try {
            return extractJsonRpcResult(JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)));
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
        }
    }

    return { content: [{ type: 'text', text: trimmed }] };
}

function isResponseForRequest(message, requestId) {
    return (
        message &&
        typeof message === 'object' &&
        message.id === requestId &&
        (message.result !== undefined || message.error !== undefined)
    );
}

function createStreamEndedError(lastEventId) {
    const error = new Error('MCP Streamable HTTP SSE response ended without a JSON-RPC result');
    if (lastEventId) error.lastEventId = lastEventId;
    return error;
}

function getStreamableSessionId(response) {
    return response.headers.get(STREAMABLE_SESSION_HEADER) || '';
}

export function isStreamableHttpFallbackError(error) {
    // Per MCP spec, 404 indicates the server does not support streamable HTTP.
    // 405 (Method Not Allowed) is also a compatibility signal used by some servers.
    // 400 (Bad Request) is excluded as it likely indicates a genuine error.
    return error && [404, 405].includes(error.status);
}

async function readStreamableHttpError(response) {
    try {
        return await response.text();
    } catch {
        return '';
    }
}

async function parseStreamableHttpResponse(response, requestId, onMessage = () => {}) {
    const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
    if (!contentType.includes('text/event-stream')) {
        return parseJsonText(await response.text());
    }

    if (!response.body) return null;

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let eventType = 'message';
    let dataLines = [];
    let eventId = null;
    let lastEventId = '';

    const dispatch = () => {
        const payload = dataLines.join('\n').trim();
        const type = eventType || 'message';
        const currentEventId = eventId;
        eventType = 'message';
        dataLines = [];
        eventId = null;

        if (currentEventId !== null) lastEventId = currentEventId;

        if (!payload || (type !== 'message' && type !== 'mcp' && type !== 'data')) {
            return undefined;
        }

        let message;
        try {
            message = JSON.parse(payload);
        } catch (parseError) {
            console.warn(
                '[MCP Streamable HTTP] Failed to parse JSON payload:',
                parseError.message,
                payload
            );
            return undefined;
        }
        onMessage(message);
        if (isResponseForRequest(message, requestId)) return extractJsonRpcResult(message);
        return undefined;
    };

    const handleLine = (rawLine) => {
        const line = rawLine.replace(/\r$/, '');
        if (line === '') return dispatch();
        if (line.startsWith(':')) return undefined;
        if (line.startsWith('event:')) {
            eventType = line.slice('event:'.length).trim() || 'message';
            return undefined;
        }
        if (line.startsWith('data:')) {
            dataLines.push(line.slice('data:'.length).trimStart());
            return undefined;
        }
        if (line.startsWith('id:')) {
            eventId = line.slice('id:'.length).trim();
        }
        return undefined;
    };

    let resolved = false;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            let lineBreakIndex;
            while ((lineBreakIndex = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, lineBreakIndex);
                buffer = buffer.slice(lineBreakIndex + 1);

                const result = handleLine(line);
                if (result !== undefined) {
                    resolved = true;
                    return result;
                }
            }
        }

        buffer += decoder.decode();
        if (buffer) {
            const result = handleLine(buffer);
            if (result !== undefined) {
                resolved = true;
                return result;
            }
        }

        if (dataLines.length) {
            const result = dispatch();
            if (result !== undefined) {
                resolved = true;
                return result;
            }
        }
    } finally {
        if (resolved) {
            // The JSON-RPC reply is complete; close the response stream instead
            // of leaving the HTTP connection open until the server ends it.
            try {
                await reader.cancel();
            } catch {
                // The stream may already be closed by the server.
            }
        }
        try {
            reader.releaseLock();
        } catch {
            // 静默降级:reader 释放失败时流已结束或被其他代码释放
        }
    }

    throw createStreamEndedError(lastEventId);
}

export async function sendStreamableHttpRpc(conn, method, params, context) {
    return sendStreamableHttpRpcRequest(conn, method, params, context, true);
}

async function sendStreamableHttpRpcRequest(conn, method, params, context, allowSessionRestart) {
    if (!conn.httpPostUrl) throw new Error('MCP Streamable HTTP not connected');

    const id = context.nextId();
    const rpcRequest = {
        jsonrpc: '2.0',
        id,
        method,
        params: params || {},
    };

    const response = await fetch(conn.httpPostUrl, {
        method: 'POST',
        headers: mergeHttpTransportHeaders(conn, {
            'Content-Type': 'application/json',
            Accept: STREAMABLE_HTTP_ACCEPT,
        }),
        body: JSON.stringify(rpcRequest),
    });

    if (response.status === 404 && conn.sessionId && method !== 'initialize') {
        if (!allowSessionRestart) {
            throw new Error('MCP Streamable HTTP session expired during retry');
        }

        conn.sessionId = null;
        conn.protocolVersion = null;
        conn.initialized = false;
        await context.initializeHandshake();
        return sendStreamableHttpRpcRequest(conn, method, params, context, false);
    }

    const sessionId = getStreamableSessionId(response);
    if (sessionId) conn.sessionId = sessionId;

    if (!response.ok) {
        const text = await readStreamableHttpError(response);
        const error = new Error(
            `MCP Streamable HTTP error (${response.status}): ${text || response.statusText}`
        );
        error.status = response.status;
        throw error;
    }

    try {
        return await parseStreamableHttpResponse(response, id, context.onMessage);
    } catch (error) {
        if (!error?.lastEventId) throw error;
        return resumeStreamableHttpRpc(conn, id, context, error.lastEventId);
    }
}

async function resumeStreamableHttpRpc(conn, requestId, context, lastEventId) {
    let cursor = lastEventId;
    let lastError = null;

    for (let attempt = 0; attempt < MAX_STREAMABLE_RESUME_ATTEMPTS && cursor; attempt++) {
        const response = await fetch(conn.httpPostUrl, {
            method: 'GET',
            headers: mergeHttpTransportHeaders(conn, {
                Accept: 'text/event-stream',
                'Last-Event-ID': cursor,
            }),
        });

        const sessionId = getStreamableSessionId(response);
        if (sessionId) conn.sessionId = sessionId;

        if (!response.ok) {
            const text = await readStreamableHttpError(response);
            const error = new Error(
                `MCP Streamable HTTP resume error (${response.status}): ${
                    text || response.statusText
                }`
            );
            error.status = response.status;
            throw error;
        }

        try {
            return await parseStreamableHttpResponse(response, requestId, context.onMessage);
        } catch (error) {
            lastError = error;
            if (!error?.lastEventId) throw error;
            cursor = error.lastEventId;
        }
    }

    throw lastError || new Error('MCP Streamable HTTP resume exhausted without a JSON-RPC result');
}
