import { assertResponseOk } from './openai_response_extractors.js';
import { withFetchTimeout } from './shared/fetch_timeout.js';

const DEFAULT_SSE_IDLE_TIMEOUT_MS = 120000;
const STREAM_END = Symbol('stream end');

// Bound the initial wait for headers and non-2xx error bodies. Successful
// streams have their own inactivity timer, so long replies can keep going.
export async function fetchApiStream(url, init) {
    const deadline = withFetchTimeout(null, DEFAULT_SSE_IDLE_TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, deadline.signal]) : deadline.signal;
    try {
        signal.throwIfAborted();
        const response = await fetch(url, { ...init, signal });
        await assertResponseOk(response);
        return response;
    } catch (error) {
        // Reading an error body can reject with AbortError even on timeout.
        signal.throwIfAborted();
        throw error;
    } finally {
        deadline.dispose();
    }
}

async function readWithIdleTimeout(reader, idleTimeoutMs, onIdleTimeout) {
    const readPromise = reader.read();
    if (!(idleTimeoutMs > 0)) return readPromise;
    let idleTimer = null;
    try {
        await Promise.race([
            readPromise.then(
                () => 'settled',
                () => 'settled'
            ),
            new Promise((_, reject) => {
                idleTimer = setTimeout(() => {
                    onIdleTimeout();
                    reject(new Error(`SSE stream stalled: no data for ${idleTimeoutMs}ms`));
                }, idleTimeoutMs);
            }),
        ]);
        return await readPromise;
    } finally {
        if (idleTimer) clearTimeout(idleTimer);
    }
}

export async function readSseJson(response, onEvent, signal, options = {}) {
    if (!response?.body) {
        throw new Error('Empty response body: cannot read SSE stream');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const MAX_BUFFER = 5 * 1024 * 1024;
    // Streams may legitimately run for minutes (long reasoning), so only
    // silence counts as a stall. Any received bytes reset the idle clock,
    // including keep-alive comments and incomplete lines.
    const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_SSE_IDLE_TIMEOUT_MS;
    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        try {
            reader.cancel?.()?.catch?.(() => {});
        } catch {}
    };
    if (signal) {
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
    }
    // Some compatible endpoints send one object per line or one pretty-printed
    // JSON document. Preserve incomplete objects across network reads.
    let pendingData = '';
    let rawJson = false;
    const emitJsonLine = async (text) => {
        if (stopped || !text) return false;
        let eventPayload;
        try {
            eventPayload = JSON.parse(text);
        } catch {
            return false;
        }
        if ((await onEvent(eventPayload)) === STREAM_END) stop();
        return true;
    };
    const flush = async () => {
        if (!pendingData) return;
        const dataStr = pendingData;
        pendingData = '';
        rawJson = false;
        if (await emitJsonLine(dataStr)) return;
        if (stopped || !dataStr.trim()) return;
        if (options.strict) throw new Error('Incomplete API stream event.');
        // Best effort: one malformed line must not poison a valid event
        // buffered after it without a blank separator — retry line by line.
        if (dataStr.includes('\n')) {
            for (const line of dataStr.split('\n')) await emitJsonLine(line);
        }
    };
    let previousCR = false;
    try {
        while (!stopped) {
            const { done, value } = await readWithIdleTimeout(reader, idleTimeoutMs, stop);
            if (stopped) return;

            const chunk = decoder.decode(value, { stream: !done });
            // A CR and LF may arrive in separate reads. Count them as one line break.
            buffer += previousCR && chunk.startsWith('\n') ? chunk.slice(1) : chunk;
            if (chunk) previousCR = chunk.endsWith('\r');
            if (buffer.length > MAX_BUFFER) {
                throw new Error('SSE buffer overflow');
            }

            const lines = buffer.split(/\r\n|\n|\r/);
            // At EOF the last line belongs to the same event, even without a newline.
            buffer = done ? '' : lines.pop() || '';

            for (const line of lines) {
                if (stopped) return;
                let lineData = line.trim();
                if (!lineData) {
                    if (!rawJson) await flush();
                    continue;
                }
                if (lineData.startsWith('data:')) {
                    if (rawJson) await flush();
                    lineData = lineData.slice(5).trimStart();
                    if (lineData === '[DONE]') {
                        await flush();
                        stop();
                        return STREAM_END;
                    }
                } else if (!rawJson) {
                    if (!lineData.startsWith('{')) continue; // SSE comments and metadata
                    await flush();
                    rawJson = true;
                }
                pendingData += (pendingData ? '\n' : '') + lineData;
                if (pendingData.length > MAX_BUFFER) throw new Error('SSE buffer overflow');
                // Do not wait for another read after a complete terminal event.
                if (
                    (!pendingData.startsWith('{') || lineData.endsWith('}')) &&
                    (await emitJsonLine(pendingData))
                ) {
                    pendingData = '';
                    rawJson = false;
                }
            }
            if (done) {
                await flush();
                return;
            }
        }
    } catch (error) {
        stop();
        throw error;
    } finally {
        if (signal) signal.removeEventListener('abort', stop);
        try {
            reader.releaseLock();
        } catch {}
    }
}

// A successful HTTP handshake can still be followed by a provider error.
// Never let an aborted or failed stream complete with a partial answer.
export async function readApiStream(response, onEvent, signal) {
    let received = false;
    let expectsEnd = false;
    const handleEvent = async (event) => {
        if (!event || typeof event !== 'object') return;
        received = true;
        // Relays may return a plain Responses object despite stream: true.
        if (event.object === 'response' && event.status) {
            event = { type: 'response.' + event.status, response: event };
        }
        const error = event.error || event.response?.error;
        if (
            error ||
            event.type === 'error' ||
            event.type === 'response.failed' ||
            event.response?.status === 'failed'
        ) {
            throw new Error(
                error?.message ||
                    event.message ||
                    (typeof error === 'string' && error) ||
                    'API stream failed.'
            );
        }
        await onEvent(event);
        // Native streams announce their format. Minimal compatible endpoints
        // sometimes send only deltas followed by a clean EOF.
        if (
            event.type === 'response.created' ||
            event.type === 'response.in_progress' ||
            event.type === 'response.queued' ||
            event.type === 'message_start' ||
            event.object === 'chat.completion.chunk' ||
            (event.responseId && event.candidates)
        ) {
            expectsEnd = true;
        }
        const reason = event.candidates?.[0]?.finishReason;
        if (
            event.type === 'response.completed' ||
            event.type === 'message_stop' ||
            (event.type === 'message' && event.role === 'assistant' && event.stop_reason) ||
            (event.type === 'message_delta' && event.delta?.stop_reason) ||
            event.choices?.[0]?.finish_reason ||
            (reason && reason !== 'FINISH_REASON_UNSPECIFIED')
        ) {
            expectsEnd = false;
            return STREAM_END;
        }
    };
    try {
        const result = await readSseJson(response, handleEvent, signal, { strict: true });
        signal?.throwIfAborted();
        if (expectsEnd && result !== STREAM_END)
            throw new Error(
                'Incomplete API stream: the connection closed before the reply finished.'
            );
    } catch (error) {
        signal?.throwIfAborted();
        if (received && error instanceof Error) error.retryable = false;
        throw error;
    }
}
