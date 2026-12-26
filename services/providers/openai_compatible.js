import { debugLog } from '../../shared/logging/debug.js';
import { assertCurrentAttachmentsSupported } from './shared/attachments.js';
import { normalizeBaseUrl } from './shared/urls.js';
import {
    buildChatMessages,
    buildResponsesInput,
    hasImageAttachmentsInRequest,
} from './openai_payloads.js';
import {
    ResponseTextParts,
    extractReasoningSummaryFromCompletedResponse,
    extractReasoningSummaryFromResponseItem,
    extractSourcesFromAnnotation,
    extractSourcesFromResponseItem,
    extractTextFromCompletedResponse,
} from './openai_response_extractors.js';
import { fetchApiStream, readApiStream } from './sse.js';
import { assertReplyText, throwIfTruncated } from './shared/finish_reason.js';

function isXAIBaseUrl(baseUrl) {
    try {
        const hostname = new URL(baseUrl).hostname.toLowerCase();
        return hostname === 'x.ai' || hostname.endsWith('.x.ai');
    } catch {
        return false;
    }
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Keys owned by the provider: user extras ride along but must never silently
// replace the request shape (e.g. { stream: false } would turn the SSE read
// into an empty "success").
const PROTECTED_CHAT_KEYS = new Set(['model', 'messages', 'stream']);
const PROTECTED_RESPONSES_KEYS = new Set(['model', 'input', 'stream']);
const PROTECTED_HEADER_NAMES = new Set(['authorization', 'content-type']);

function mergeUserPayload(target, source, protectedKeys) {
    if (!isPlainObject(source)) return target;
    for (const [key, value] of Object.entries(source)) {
        if (protectedKeys.has(key)) {
            debugLog(`[OpenAI Compatible] Ignoring protected payload key: ${key}`);
            continue;
        }
        target[key] = value;
    }
    return target;
}

function mergeUserHeaders(target, source) {
    if (!isPlainObject(source)) return target;
    for (const [name, value] of Object.entries(source)) {
        if (PROTECTED_HEADER_NAMES.has(String(name).trim().toLowerCase())) {
            debugLog(`[OpenAI Compatible] Ignoring protected header: ${name}`);
            continue;
        }
        target[name] = value;
    }
    return target;
}

function extractReasoningText(container) {
    if (!container) return '';
    if (typeof container.reasoning_content === 'string') return container.reasoning_content;
    if (typeof container.reasoning === 'string') return container.reasoning;
    if (!Array.isArray(container.reasoning_details)) return '';

    return container.reasoning_details
        .map((detail) => detail?.text || detail?.summary || '')
        .filter(Boolean)
        .join('');
}

function mergeChatText(previous, delta, message) {
    const streamed = previous + (typeof delta === 'string' ? delta : '');
    return typeof message === 'string' && message.startsWith(streamed) ? message : streamed;
}

function chatPayload(prompt, systemInstruction, history, files, config) {
    const payload = {
        model: config.model,
        messages: buildChatMessages(prompt, systemInstruction, history, files),
        stream: true,
    };
    if (config.reasoningEffort) payload.reasoning_effort = config.reasoningEffort;
    if (config.webSearch === true) payload.web_search_options = {};
    return mergeUserPayload(payload, config.chatPayload, PROTECTED_CHAT_KEYS);
}

function responsesPayload(prompt, systemInstruction, history, files, config) {
    const payload = {
        model: config.model,
        input: buildResponsesInput(prompt, history, files),
        stream: true,
    };
    if (hasImageAttachmentsInRequest(history, files) && isXAIBaseUrl(config.baseUrl)) {
        payload.store = false;
    }
    if (config.webSearch === true) {
        payload.tools = [{ type: 'web_search' }];
        payload.include = ['web_search_call.action.sources'];
    }
    if (systemInstruction) payload.instructions = systemInstruction;
    if (config.reasoningEffort) {
        payload.reasoning = { effort: config.reasoningEffort, summary: 'detailed' };
    }
    return mergeUserPayload(payload, config.responsesPayload, PROTECTED_RESPONSES_KEYS);
}

function applyChatEvent(state, event) {
    const choice = event.choices?.[0];
    if (!choice) return;
    state.finishReason ||= choice.finish_reason;
    const { delta, message } = choice;
    const text = mergeChatText(state.text, delta?.content, message?.content);
    const thoughts = mergeChatText(
        state.thoughts,
        extractReasoningText(delta),
        extractReasoningText(message)
    );
    if (text !== state.text || thoughts !== state.thoughts) {
        state.text = text;
        state.thoughts = thoughts;
        state.update(text, thoughts);
    }
    for (const annotations of [delta?.annotations, message?.annotations]) {
        if (!Array.isArray(annotations)) continue;
        for (const annotation of annotations) {
            extractSourcesFromAnnotation(annotation, state.sources, state.seenSourceUrls);
        }
    }
}

function checkResponseStatus({ type, response }) {
    if (type === 'response.cancelled' || response?.status === 'cancelled') {
        throw new Error('Response cancelled by the provider.');
    }
    if (type === 'response.incomplete' || response?.status === 'incomplete') {
        const reason = response?.incomplete_details?.reason;
        throwIfTruncated(reason);
        throw new Error('Response incomplete' + (reason ? ': ' + reason : '.'));
    }
}

function finishOutputItem(state, event) {
    const { item } = event;
    extractSourcesFromResponseItem(item, state.sources, state.seenSourceUrls);
    if (item?.type === 'message' && Array.isArray(item.content)) {
        item.content.forEach((part, index) => {
            if (part?.type === 'output_text') {
                state.parts.finish(
                    { output_index: event.output_index, content_index: index },
                    part.text
                );
            }
        });
    }
    if (!state.thoughts) {
        const summary = extractReasoningSummaryFromResponseItem(item);
        if (summary) {
            state.thoughts = summary;
            state.update(state.text, state.thoughts);
        }
    }
}

function completeResponse(state, response) {
    if (!response) return;
    if (Array.isArray(response.output)) {
        for (const item of response.output) {
            extractSourcesFromResponseItem(item, state.sources, state.seenSourceUrls);
        }
    }
    const summary = extractReasoningSummaryFromCompletedResponse(response);
    if (summary.length > state.thoughts.length) state.thoughts = summary;
    // Keep the most complete version without appending the same delta twice.
    const fullText = extractTextFromCompletedResponse(response);
    if (fullText.length > state.text.length) state.text = fullText;
    const recovered = state.parts.completedText();
    if (recovered.length > state.text.length) state.text = recovered;
    state.update(state.text, state.thoughts);
}

function applyResponsesEvent(state, event) {
    checkResponseStatus(event);
    switch (event.type) {
        case 'response.output_text.delta':
            if (!event.delta) return;
            state.parts.append(event);
            state.text += event.delta;
            break;
        case 'response.output_text.done':
            state.parts.finish(event, event.text);
            return;
        case 'response.content_part.done':
            if (event.part?.type === 'output_text') {
                state.parts.finish(event, event.part.text);
                extractSourcesFromResponseItem(
                    { content: [event.part] },
                    state.sources,
                    state.seenSourceUrls
                );
            }
            return;
        case 'response.reasoning_summary_text.delta':
        case 'response.reasoning_text.delta':
            if (!event.delta) return;
            state.thoughts += event.delta;
            break;
        case 'response.reasoning_summary_text.done':
        case 'response.reasoning_text.done':
            if (!event.text || state.thoughts) return;
            state.thoughts = event.text;
            break;
        case 'response.output_text.annotation.added':
            extractSourcesFromAnnotation(event.annotation, state.sources, state.seenSourceUrls);
            return;
        case 'response.output_item.done':
            return finishOutputItem(state, event);
        case 'response.completed':
            return completeResponse(state, event.response);
        default:
            return;
    }
    state.update(state.text, state.thoughts);
}

export async function sendOpenAIMessage(
    prompt,
    systemInstruction,
    history,
    config,
    files,
    signal,
    onUpdate
) {
    const { baseUrl, model, apiKey } = config;
    if (!baseUrl) throw new Error('Base URL is missing.');
    if (!model) throw new Error('Model ID is missing.');
    const base = normalizeBaseUrl(baseUrl);
    assertCurrentAttachmentsSupported(files);

    const responses = config.useResponsesApi === true;
    const endpoint = responses ? 'responses' : 'chat/completions';
    const url = base + '/' + endpoint;
    const payload = responses
        ? responsesPayload(prompt, systemInstruction, history, files, { ...config, baseUrl: base })
        : chatPayload(prompt, systemInstruction, history, files, config);
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    mergeUserHeaders(headers, config.headers);

    const provider = responses ? 'OpenAI Responses' : 'OpenAI Compatible';
    const search = responses ? ' with web search' : ' with Chat web search';
    debugLog(
        `[${provider}] Requesting ${model} at ${url}${config.webSearch === true ? search : ''}...`
    );
    const response = await fetchApiStream(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal,
    });
    const state = {
        text: '',
        thoughts: '',
        sources: [],
        seenSourceUrls: new Set(),
        finishReason: null,
        parts: responses ? new ResponseTextParts() : null,
        update: onUpdate,
    };
    const apply = responses ? applyResponsesEvent : applyChatEvent;
    await readApiStream(response, (event) => apply(state, event), signal);
    throwIfTruncated(state.finishReason);
    assertReplyText(state.text);
    return {
        text: state.text,
        thoughts: state.thoughts || null,
        sources: state.sources,
        images: [],
        context: null,
    };
}
