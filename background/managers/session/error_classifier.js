// Shared provider-error classification and retry helpers.
//
// Provides a machine-readable taxonomy (errorKind + retryable) so the prompt
// loop, Quick Ask, and the UI can agree on whether an error is worth retrying
// without each site re-implementing its own string matching.

function isUnavailableWebAuthError(message = '') {
    return (
        message.includes('未登录') ||
        message.includes('Not logged in') ||
        message.includes('Sign in') ||
        // Covers atValue / blValue / fSid and any future token field name.
        message.includes('Missing Gemini Web auth token:') ||
        message.includes('Gemini Web request tokens unavailable')
    );
}

function isRefreshableWebAuthError(message = '') {
    return /\b40[13]\b/.test(message) || message.includes('Missing Gemini Web upload tokens');
}

function isNetworkError(message = '') {
    return (
        message.includes('fetch failed') ||
        message.includes('Network Error') ||
        message.includes('Failed to fetch') ||
        message.includes('ECONNRESET') ||
        message.includes('ETIMEDOUT') ||
        message.includes('Check network') ||
        message.includes('No valid response found')
    );
}

function isRateLimited(message = '') {
    return /\b429\b|Too Many Requests/i.test(message);
}

function extractHttpStatusCode(message = '') {
    const match = message.match(/API Error \((\d{3})\)/);
    return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * Classifies a provider error message into a machine-readable kind and
 * indicates whether the caller may safely retry the request.
 *
 * @param {string|Error} input - Error message or Error object.
 * @returns {{ kind: string, retryable: boolean }}
 */
export function classifyProviderError(input) {
    // Conversation IDs may contain digits like 429 or 403. Ignore the link
    // when deciding whether the error actually concerns quotas or sign-in.
    const raw = input instanceof Error ? input.message || '' : String(input || '');
    const message = raw.replace(/https:\/\/gemini\.google\.com\/[^\s"'<>]*/gi, '');

    // The provider's HTTP status takes precedence over numbers in the body,
    // including token counts, request IDs and examples of other errors.
    const statusCode = extractHttpStatusCode(message);
    if (statusCode >= 400 && statusCode < 600) {
        if (statusCode >= 500) return { kind: 'server', retryable: true };
        if (statusCode === 408) return { kind: 'network', retryable: true };
        if (statusCode === 429) return { kind: 'rate_limit', retryable: true };
        if (statusCode === 401 || statusCode === 403) return { kind: 'auth', retryable: true };
        return { kind: 'validation', retryable: false };
    }

    // Unavailable web auth (not logged in) cannot be retried automatically;
    // the user must sign in or refresh.
    if (isUnavailableWebAuthError(message)) {
        return { kind: 'auth', retryable: false };
    }

    // Refreshable auth errors (expired tokens, missing upload tokens) are
    // retryable for the Web provider which can force a context refresh.
    if (isRefreshableWebAuthError(message)) {
        return { kind: 'auth', retryable: true };
    }

    if (isRateLimited(message)) {
        return { kind: 'rate_limit', retryable: true };
    }

    if (isNetworkError(message)) {
        return { kind: 'network', retryable: true };
    }

    return { kind: 'unknown', retryable: false };
}

// A read failure after submission must never invite a duplicate send.
export function providerErrorDetails(error, message = error) {
    const { kind: errorKind, retryable } = classifyProviderError(message);
    return error?.webSent === true
        ? { errorKind, webSent: true, retryable: false }
        : { errorKind, retryable: retryable && error?.retryable !== false };
}

function waitForRetry(ms, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        function onAbort() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Runs an async operation with automatic retry on transient (retryable)
 * errors. Mirrors the backoff used by the Web provider: exponential delay
 * (2^attempt * 1000ms) with up to 1s jitter, up to `maxAttempts` total tries.
 *
 * AbortError is never retried and propagates immediately so callers can
 * distinguish cancellation from real failures.
 *
 * Auth errors (401/403, expired tokens) are only retryable when the caller
 * can actually refresh credentials between attempts. The Web provider does
 * this via account rotation + context refresh; dedicated API providers
 * (Official/OpenAI/Anthropic) hold a static key, so a 401/403 is guaranteed
 * to fail again and must NOT be retried. Callers opt into refresh-retries by
 * passing `canRefreshAuth: true`.
 *
 * @param {(emit: Function) => Promise<T>} fn - Run one attempt, reporting output via emit.
 * @param {{ signal?: AbortSignal, onUpdate?: Function, maxAttempts?: number, canRefreshAuth?: boolean }} [options]
 * @returns {Promise<T>}
 * @template T
 */
export async function withProviderRetry(fn, options = {}) {
    const maxAttempts = Number.isInteger(options.maxAttempts) ? options.maxAttempts : 3;
    const canRefreshAuth = options.canRefreshAuth === true;

    let receivedOutput = false;
    const emit = (...args) => {
        if (options.signal?.aborted) return;
        receivedOutput = true;
        options.onUpdate?.(...args);
    };

    let attempt = 0;
    while (true) {
        options.signal?.throwIfAborted();
        attempt++;
        try {
            return await fn(emit);
        } catch (error) {
            if (error?.name === 'AbortError' || error?.webSent === true) throw error;
            options.signal?.throwIfAborted();
            if (error?.retryable === false) throw error;
            // Some adapters emit a partial answer before surfacing a generic
            // network error. Replaying that request could charge for it twice.
            if (receivedOutput) {
                const failure = new Error(error?.message || String(error), { cause: error });
                failure.retryable = false;
                throw failure;
            }

            const { kind, retryable } = classifyProviderError(error);
            // A static-key caller cannot fix an auth error by retrying, so
            // never loop on it — surface it to the user immediately.
            const shouldRetry = retryable && !(kind === 'auth' && !canRefreshAuth);
            if (!shouldRetry || attempt >= maxAttempts) throw error;

            const baseDelay = Math.pow(2, attempt) * 1000;
            const jitter = Math.random() * 1000;
            console.warn(
                `[Gemini Nexus] Retryable provider error (${error.message}), retrying... (Attempt ${attempt}/${maxAttempts})`
            );
            await waitForRetry(baseDelay + jitter, options.signal);
        }
    }
}

export { isRefreshableWebAuthError, isUnavailableWebAuthError };
