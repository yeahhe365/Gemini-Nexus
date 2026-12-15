// Finish/stop reasons that mean the reply must NOT be treated as success.
// An empty (or cut-off) reply pinned into history poisons conversation
// continuity, so providers throw a descriptive error instead.
const LENGTH_REASONS = new Set(['length', 'max_tokens', 'max_output_tokens', 'incomplete']);
const FILTER_REASONS = new Set([
    'content_filter',
    'refusal',
    'safety',
    'recitation',
    'blocklist',
    'prohibited_content',
    'spii',
    'image_safety',
    'image_prohibited_content',
    'image_recitation',
]);
const INCOMPLETE_REASONS = new Set([
    'pause_turn',
    'malformed_function_call',
    'unexpected_tool_call',
    'too_many_tool_calls',
]);

/**
 * Maps a provider finish/stop reason to a user-facing error, or null when the
 * reason is a normal completion (stop/end_turn/tool calls) or unknown.
 *
 * @param {unknown} reason
 * @returns {string|null}
 */
export function describeFinishReason(reason) {
    if (!reason || typeof reason !== 'string') return null;
    const normalized = reason.trim().toLowerCase();
    if (normalized === 'model_context_window_exceeded') {
        return 'Response truncated: the model context window was exceeded. Please shorten the conversation.';
    }
    if (LENGTH_REASONS.has(normalized)) {
        return 'Response truncated: the output token limit was reached. Please retry with a shorter request or a higher limit.';
    }
    if (FILTER_REASONS.has(normalized)) {
        return 'Response blocked: the request or response was flagged by content filters. Please rephrase and retry.';
    }
    if (INCOMPLETE_REASONS.has(normalized)) {
        return `Response incomplete: the provider stopped generation (${normalized}).`;
    }
    return null;
}

/**
 * Throws when the reason indicates truncation or filtering.
 *
 * @param {unknown} reason
 */
export function throwIfTruncated(reason) {
    const message = describeFinishReason(reason);
    if (message) throw new Error(message);
}

export function assertReplyText(text) {
    if (!text.trim()) throw new Error('Empty response: the provider returned no text.');
}
