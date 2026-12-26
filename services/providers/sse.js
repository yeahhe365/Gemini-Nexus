import { assertResponseOk } from './openai_response_extractors.js';
import { withFetchTimeout } from './shared/fetch_timeout.js';

const DEFAULT_SSE_IDLE_TIMEOUT_MS = 120000;
const MAX_BUFFER_LENGTH = 5 * 1024 * 1024;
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

function createLineDecoder() {
    const decoder = new TextDecoder('utf-8');
    let remainder = '';
    let previousCR = false;

    return (value, done) => {
        const chunk = decoder.decode(value, { stream: !done });
        // CRLF is one break even when split across reads, including empty chunks.
        remainder += previousCR && chunk.startsWith('\n') ? chunk.slice(1) : chunk;
        if (chunk) previousCR = chunk.endsWith('\r');
        if (remainder.length > MAX_BUFFER_LENGTH) throw new Error('SSE buffer overflow');

        const lines = remainder.split(/\r\n|\n|\r/);
        // At EOF the final line is complete even without a trailing newline.
        remainder = done ? '' : lines.pop() || '';
        return lines;
    };
}

// A JSON event may span several lines, independently of the network chunk boundaries.
class JsonEventStream {
    stopped = false;
    rawJson = false;
    pending = '';

    constructor(reader, onEvent, options) {
        this.reader = reader;
        this.onEvent = onEvent;
        this.options = options;
    }

    stop = () => {
        if (this.stopped) return;
        this.stopped = true;
        try {
            this.reader.cancel?.()?.catch?.(() => {});
        } catch {
            // Cancellation is best effort after a reader failure.
        }
    };

    reset() {
        this.pending = '';
        this.rawJson = false;
    }

    append(line) {
        this.pending += (this.pending ? '\n' : '') + line;
        if (this.pending.length > MAX_BUFFER_LENGTH) throw new Error('SSE buffer overflow');
    }

    async emit(text) {
        if (this.stopped || !text) return false;
        let payload;
        try {
            payload = JSON.parse(text);
        } catch {
            return false;
        }
        // Callback failures must propagate even when malformed JSON is tolerated.
        const { onEvent } = this;
        if ((await onEvent(payload)) === STREAM_END) this.stop();
        return true;
    }

    async flush() {
        const text = this.pending;
        if (!text) return;
        this.reset();
        if (await this.emit(text)) return;
        if (this.stopped || !text.trim()) return;
        if (this.options.strict) throw new Error('Incomplete API stream event.');
        // Recover valid lines following a malformed event with no blank separator.
        if (text.includes('\n')) {
            for (const line of text.split('\n')) await this.emit(line);
        }
    }
}

export async function readSseJson(response, onEvent, signal, options = {}) {
    if (!response?.body) throw new Error('Empty response body: cannot read SSE stream');
    const reader = response.body.getReader();
    const decodeLines = createLineDecoder();
    // Every read resets the clock, including comments and incomplete lines.
    const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_SSE_IDLE_TIMEOUT_MS;
    const stream = new JsonEventStream(reader, onEvent, options);
    if (signal) {
        if (signal.aborted) stream.stop();
        else signal.addEventListener('abort', stream.stop, { once: true });
    }

    try {
        while (!stream.stopped) {
            const { done, value } = await readWithIdleTimeout(reader, idleTimeoutMs, stream.stop);
            if (stream.stopped) return;

            for (const line of decodeLines(value, done)) {
                if (stream.stopped) return;
                let lineData = line.trim();
                if (!lineData) {
                    // Blank lines delimit SSE events but may occur inside raw JSON.
                    if (!stream.rawJson) await stream.flush();
                    continue;
                }
                if (lineData.startsWith('data:')) {
                    if (stream.rawJson) await stream.flush();
                    lineData = lineData.slice(5).trimStart();
                    if (lineData === '[DONE]') {
                        await stream.flush();
                        stream.stop();
                        return STREAM_END;
                    }
                } else if (!stream.rawJson) {
                    if (!lineData.startsWith('{')) continue; // SSE comments and metadata
                    await stream.flush();
                    stream.rawJson = true;
                }

                // Some endpoints omit separators or leave the socket open after the last event.
                stream.append(lineData);
                if (stream.pending.startsWith('{') && !lineData.endsWith('}')) continue;
                if (await stream.emit(stream.pending)) stream.reset();
            }
            if (done) {
                await stream.flush();
                return;
            }
        }
    } catch (error) {
        stream.stop();
        throw error;
    } finally {
        if (signal) signal.removeEventListener('abort', stream.stop);
        try {
            reader.releaseLock();
        } catch {
            // The reader may have already released the lock during cancellation.
        }
    }
}

function normalizeApiEvent(payload) {
    // Relays may return a plain Responses object despite stream: true.
    const event =
        payload.object === 'response' && payload.status
            ? { type: 'response.' + payload.status, response: payload }
            : payload;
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
    return event;
}

// Native streams announce their format. Minimal compatible endpoints may send
// only deltas followed by a clean EOF.
function requiresEndMarker(event) {
    return (
        event.type === 'response.created' ||
        event.type === 'response.in_progress' ||
        event.type === 'response.queued' ||
        // A native part completion alone cannot confirm the full reply.
        (event.type === 'response.output_text.done' &&
            event.item_id &&
            Number.isInteger(event.output_index)) ||
        event.type === 'message_start' ||
        event.object === 'chat.completion.chunk' ||
        (event.responseId && event.candidates)
    );
}

function isTerminalEvent(event) {
    const reason = event.candidates?.[0]?.finishReason;
    return (
        event.type === 'response.completed' ||
        event.type === 'message_stop' ||
        (event.type === 'message' && event.role === 'assistant' && event.stop_reason) ||
        (event.type === 'message_delta' && event.delta?.stop_reason) ||
        event.choices?.[0]?.finish_reason ||
        (reason && reason !== 'FINISH_REASON_UNSPECIFIED')
    );
}

// Never let an aborted or failed stream complete with a partial answer.
export async function readApiStream(response, onEvent, signal) {
    let received = false;
    let expectsEnd = false;
    const handleEvent = async (payload) => {
        if (!payload || typeof payload !== 'object') return;
        received = true;
        const event = normalizeApiEvent(payload);
        await onEvent(event);
        if (requiresEndMarker(event)) expectsEnd = true;
        if (isTerminalEvent(event)) {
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
