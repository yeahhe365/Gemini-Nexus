import {
    getDataUrlMime,
    getDataUrlPayload,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import { DEDICATED_API_PROVIDERS } from '../../shared/config/constants.js';
import { debugLog } from '../../shared/logging/debug.js';
import { fetchApiStream, readApiStream } from './sse.js';
import { assertReplyText, throwIfTruncated } from './shared/finish_reason.js';
import {
    getMessageAttachments,
    assertCurrentAttachmentsSupported,
    textWithUnsupportedFileNotice,
} from './shared/attachments.js';
import { normalizeBaseUrl } from './shared/urls.js';

const DEFAULT_MAX_TOKENS = 8192;
const THINKING_BUDGET_BY_LEVEL = Object.freeze({
    low: 1024,
    medium: 2048,
    high: 4096,
});
// Match the major version immediately after the family, so Haiku 4.5 stays on manual budgets.
const CLAUDE_5 = /^claude-[a-z]+-5(?:-|\.|$)/i;
const ADAPTIVE_CLAUDE_4 = /^claude-(?:opus-4-(?:[6-9]|\d{2,})|sonnet-4-6)(?:-|$)/i;
const SPECIAL_ADAPTIVE_MODELS = /^claude-(?:jupiter|mythos)(?:-|$)/i;

function buildUserContent(text, attachments) {
    const normalized = normalizeUserAttachments(attachments);
    const content = [];

    normalized
        .filter((attachment) => attachment.type.startsWith('image/'))
        .forEach((attachment) => {
            content.push({
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: attachment.type || getDataUrlMime(attachment.base64) || 'image/png',
                    data: getDataUrlPayload(attachment.base64),
                },
            });
        });

    const textContent = textWithUnsupportedFileNotice(text, normalized);
    if (textContent) {
        content.push({ type: 'text', text: textContent });
    }

    return content.length > 0 ? content : [{ type: 'text', text: '' }];
}

function buildMessages(prompt, history, files) {
    const messages = [];

    if (Array.isArray(history)) {
        history.forEach((historyMessage) => {
            const role = historyMessage.role === 'ai' ? 'assistant' : 'user';
            const attachments = getMessageAttachments(historyMessage);
            messages.push({
                role,
                content:
                    role === 'user'
                        ? buildUserContent(historyMessage.text, attachments)
                        : [{ type: 'text', text: historyMessage.text || '' }],
            });
        });
    }

    messages.push({
        role: 'user',
        content: buildUserContent(prompt, files),
    });

    return messages;
}

function getThinkingConfig(thinkingLevel, model) {
    const modelId = String(model || '').trim();
    const thinksByDefault = CLAUDE_5.test(modelId) || SPECIAL_ADAPTIVE_MODELS.test(modelId);
    if (thinkingLevel === 'minimal' && thinksByDefault) {
        // Some models require adaptive thinking. Omitting effort would request medium or high.
        // https://platform.claude.com/docs/en/build-with-claude/thinking
        let type = 'adaptive';
        if (/^claude-sonnet-5-5(?:-|$)/i.test(modelId)) type = 'between_tools';
        if (/^claude-(?:haiku-5-5|sonnet-5|opus-5)$/i.test(modelId)) type = 'disabled';
        return { thinking: { type }, outputConfig: { effort: 'low' } };
    }

    const budgetTokens = THINKING_BUDGET_BY_LEVEL[thinkingLevel];
    if (!budgetTokens) return null;
    if (thinksByDefault || ADAPTIVE_CLAUDE_4.test(modelId)) {
        return {
            thinking: { type: 'adaptive', display: 'summarized' },
            outputConfig: { effort: thinkingLevel },
        };
    }
    return {
        thinking: {
            type: 'enabled',
            budget_tokens: budgetTokens,
        },
    };
}

function applyAnthropicStreamEvent(streamEvent, state, onUpdate) {
    if (streamEvent.type === 'message' && streamEvent.role === 'assistant') {
        state.stopReason = streamEvent.stop_reason;
        let text = '';
        let thoughts = '';
        for (const part of streamEvent.content || []) {
            if (part.type === 'text') text += part.text || '';
            if (part.type === 'thinking') thoughts += part.thinking || '';
        }
        if (text.length > state.text.length) state.text = text;
        if (thoughts.length > state.thoughts.length) state.thoughts = thoughts;
        onUpdate(state.text, state.thoughts);
        return;
    }
    if (streamEvent.type === 'content_block_delta') {
        const delta = streamEvent.delta || {};
        if (delta.type === 'text_delta' && delta.text) {
            state.text += delta.text;
            onUpdate(state.text, state.thoughts);
            return;
        }
        if (delta.type === 'thinking_delta' && delta.thinking) {
            state.thoughts += delta.thinking;
            onUpdate(state.text, state.thoughts);
            return;
        }
        if (delta.type === 'redacted_thinking_delta') {
            state.thoughts += state.thoughts ? '\n[redacted thinking]' : '[redacted thinking]';
            onUpdate(state.text, state.thoughts);
        }
        return;
    }

    if (streamEvent.type === 'message_delta' && streamEvent.delta?.stop_reason) {
        state.stopReason = state.stopReason || streamEvent.delta.stop_reason;
    }
}

export async function sendAnthropicMessage(
    prompt,
    systemInstruction,
    history,
    config,
    files,
    signal,
    onUpdate
) {
    const baseUrl = normalizeBaseUrl(config?.baseUrl);
    const apiKey = config?.apiKey || '';
    const model = config?.model || '';

    if (!baseUrl) throw new Error('Base URL is missing.');
    if (!apiKey) throw new Error('API Key is missing.');
    if (!model) throw new Error('Model ID is missing.');

    assertCurrentAttachmentsSupported(files);

    const payload = {
        model,
        messages: buildMessages(prompt, history, files),
        max_tokens: config?.maxTokens || DEFAULT_MAX_TOKENS,
        stream: true,
    };

    if (systemInstruction) {
        payload.system = systemInstruction;
    }

    const thinkingConfig = getThinkingConfig(config?.thinkingLevel, model);
    if (thinkingConfig) {
        payload.thinking = thinkingConfig.thinking;
        if (thinkingConfig.outputConfig) {
            payload.output_config = thinkingConfig.outputConfig;
        }
    }

    const url = `${baseUrl}/messages`;
    debugLog(`[Anthropic API] Requesting ${model} at ${url}...`);

    const response = await fetchApiStream(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version':
                config?.anthropicVersion ||
                (baseUrl === DEDICATED_API_PROVIDERS.anthropic.defaultBaseUrl
                    ? '2026-10-21'
                    : '2023-06-01'),
        },
        body: JSON.stringify(payload),
        signal,
    });

    const state = {
        text: '',
        thoughts: '',
        stopReason: null,
    };

    await readApiStream(
        response,
        (streamEvent) => {
            applyAnthropicStreamEvent(streamEvent, state, onUpdate);
        },
        signal
    );

    throwIfTruncated(state.stopReason);
    assertReplyText(state.text);

    return {
        text: state.text,
        thoughts: state.thoughts || null,
        sources: [],
        images: [],
        context: null,
    };
}
