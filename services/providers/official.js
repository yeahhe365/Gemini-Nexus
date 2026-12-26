import {
    DEFAULT_OFFICIAL_BASE_URL,
    DEFAULT_OFFICIAL_MODEL,
    parseConfiguredModels,
} from '../../shared/config/constants.js';
import {
    attachmentToInlineData,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';
import { debugLog } from '../../shared/logging/debug.js';
import { fetchApiStream, readApiStream } from './sse.js';
import { assertReplyText, throwIfTruncated } from './shared/finish_reason.js';
import { normalizeBaseUrl } from './shared/urls.js';
import { normalizeOfficialModelId } from '../../shared/models/aliases.js';

function sourceTitle(web) {
    if (web.title) return web.title;
    try {
        return new URL(web.uri).hostname;
    } catch {
        return web.uri;
    }
}

function addGroundingSources(sources, chunks) {
    if (!Array.isArray(chunks)) return;
    for (const chunk of chunks) {
        const web = chunk?.web;
        if (!web?.uri || sources.has(web.uri)) continue;
        sources.set(web.uri, { title: sourceTitle(web), url: web.uri });
    }
}

function isPlainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
    if (value === undefined) return undefined;
    try {
        return JSON.parse(JSON.stringify(value));
    } catch {
        return value;
    }
}

function hasNativePart(part) {
    return (
        isPlainObject(part) &&
        (part.text !== undefined ||
            isPlainObject(part.functionCall) ||
            isPlainObject(part.functionResponse) ||
            isPlainObject(part.inlineData) ||
            part.thought !== undefined ||
            part.thoughtSignature !== undefined)
    );
}

function cloneOfficialParts(parts) {
    if (!Array.isArray(parts)) return [];
    return parts
        .filter(hasNativePart)
        .map((part) => cloneJson(part))
        .filter(Boolean);
}

function normalizeFunctionCall(part, partIndex) {
    const functionCall = part && isPlainObject(part.functionCall) ? part.functionCall : null;
    const name = typeof functionCall?.name === 'string' ? functionCall.name.trim() : '';
    if (!name) return null;

    return {
        id: typeof functionCall.id === 'string' ? functionCall.id : null,
        name,
        args: isPlainObject(functionCall.args) ? cloneJson(functionCall.args) : {},
        partIndex,
    };
}

function addAttachmentParts(parts, attachments) {
    const embedded = parts.filter((part) => part.inlineData);
    normalizeUserAttachments(attachments).forEach((attachment) => {
        const inlineData = attachmentToInlineData(attachment);
        if (!inlineData) return;
        // A native response may already contain the screenshot as a sibling part.
        const index = embedded.findIndex(
            (part) =>
                part.inlineData.mimeType === inlineData.mimeType &&
                part.inlineData.data === inlineData.data
        );
        if (index >= 0) embedded.splice(index, 1);
        else parts.push({ inlineData });
    });
}

function buildMessageContent(message) {
    if (!isPlainObject(message)) return null;
    if (message.kind === 'tool-output' && message.officialFunctionResponseBatchId) return null;

    const role = message.role === 'ai' ? 'model' : 'user';
    // Keep signatures and native function calls attached to their original parts.
    const native = isPlainObject(message.officialContent) ? message.officialContent : null;
    const parts = cloneOfficialParts(native ? native.parts : message.officialParts);
    if (parts.length) {
        const nativeRole = native?.role;
        return { role: nativeRole === 'model' || nativeRole === 'user' ? nativeRole : role, parts };
    }

    if (role === 'model') {
        if (message.text !== undefined) parts.push({ text: message.text });
    } else {
        if (message.text) parts.push({ text: message.text });
        const attachments =
            Array.isArray(message.attachments) && message.attachments.length
                ? message.attachments
                : message.image;
        if (Array.isArray(attachments)) addAttachmentParts(parts, attachments);
    }
    return parts.length ? { role, parts } : null;
}

function buildContents(history, prompt, userParts, files) {
    const contents = Array.isArray(history) ? history.map(buildMessageContent).filter(Boolean) : [];
    const parts = cloneOfficialParts(userParts);
    const usePrompt = !parts.length;
    if (usePrompt && prompt) parts.push({ text: prompt });
    if (files?.length && (usePrompt || parts.some((part) => part.functionResponse))) {
        addAttachmentParts(parts, files);
    }
    if (parts.length) contents.push({ role: 'user', parts });
    return contents;
}

function generationConfig(model, thinkingLevel) {
    const config = { temperature: 1.0 };
    if (!thinkingLevel) return config;
    // Gemini 4 chat models reject minimal. Keep the saved level for Flash-Lite.
    const needsLow =
        thinkingLevel === 'minimal' && /^gemini-4-(hydrogen|neon|carbon|argon)$/.test(model);
    config.thinkingConfig = {
        includeThoughts: true,
        thinkingLevel: needsLow ? 'low' : thinkingLevel,
    };
    return config;
}

export function extractOfficialResponseData(candidate) {
    const modelParts = [];
    const functionCalls = [];
    const seenFunctionCallIds = new Set();
    let text = '';
    let thoughts = '';
    let thoughtSignature = null;

    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) {
        return { text, thoughts, thoughtSignature, officialContent: null, functionCalls };
    }

    parts.forEach((part, partIndex) => {
        if (!isPlainObject(part)) return;

        modelParts.push(cloneJson(part));

        if (part.thought === true && part.text) {
            thoughts += part.text;
        } else if (typeof part.thought === 'string') {
            thoughts += part.thought;
        } else if (part.text) {
            text += part.text;
        }

        const functionCall = normalizeFunctionCall(part, partIndex);
        // Calls without IDs remain distinct, even when their arguments match.
        if (functionCall && (!functionCall.id || !seenFunctionCallIds.has(functionCall.id))) {
            if (functionCall.id) seenFunctionCallIds.add(functionCall.id);
            functionCalls.push(functionCall);
        }

        if (part.thoughtSignature) {
            thoughtSignature = part.thoughtSignature;
        }
    });

    return {
        text,
        thoughts,
        thoughtSignature,
        officialContent:
            modelParts.length > 0
                ? { role: candidate.content.role || 'model', parts: modelParts }
                : null,
        functionCalls,
    };
}

function applyOfficialEvent(state, event, onUpdate) {
    const feedback = event.promptFeedback;
    if (feedback?.blockReason && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
        throw new Error('Prompt blocked: ' + (feedback.blockReasonMessage || feedback.blockReason));
    }
    const candidate = event.candidates?.[0];
    if (!candidate) return;
    if (candidate.finishReason) state.finishReason = candidate.finishReason;
    addGroundingSources(state.sources, candidate.groundingMetadata?.groundingChunks);
    if (!candidate.content) return;

    const parsed = extractOfficialResponseData(candidate);
    if (parsed.officialContent) state.parts.push(...parsed.officialContent.parts);
    for (const call of parsed.functionCalls) {
        if (call.id && state.seenCallIds.has(call.id)) continue;
        if (call.id) state.seenCallIds.add(call.id);
        state.functionCalls.push(call);
    }
    state.text += parsed.text;
    state.thoughts += parsed.thoughts;
    if (parsed.thoughtSignature) state.thoughtSignature = parsed.thoughtSignature;
    if (state.text || state.thoughts) onUpdate(state.text, state.thoughts);
}

function finishOfficialResponse(state) {
    const { text, thoughts, parts, sources, thoughtSignature, functionCalls, finishReason } = state;
    throwIfTruncated(finishReason);
    if (!functionCalls.length && !parts.some((part) => part.inlineData)) assertReplyText(text);
    return {
        text,
        thoughts: thoughts || null,
        sources: [...sources.values()],
        images: [],
        context: null,
        thoughtSignature,
        officialContent: parts.length ? { role: 'model', parts } : null,
        functionCalls,
    };
}

export async function sendOfficialMessage(
    prompt,
    systemInstruction,
    history,
    config,
    thinkingLevel,
    files,
    enableWebSearch,
    signal,
    onUpdate
) {
    const { baseUrl, apiKey, model, configuredModels, officialUserParts } = config || {};
    if (!apiKey) throw new Error('API Key is missing.');
    const targetModel = normalizeOfficialModelId(
        model || parseConfiguredModels(configuredModels)[0] || DEFAULT_OFFICIAL_MODEL
    );
    debugLog(`[Gemini Official API] Requesting ${targetModel} (Original: ${model})...`);
    const normalizedBaseUrl = normalizeBaseUrl(baseUrl || DEFAULT_OFFICIAL_BASE_URL);
    const url = `${normalizedBaseUrl}/models/${targetModel}:streamGenerateContent?alt=sse&key=${apiKey}`;

    const payload = {
        contents: buildContents(history, prompt, officialUserParts, files),
        generationConfig: generationConfig(targetModel, thinkingLevel),
    };
    if (enableWebSearch) payload.tools = [{ google_search: {} }];
    if (systemInstruction) payload.systemInstruction = { parts: [{ text: systemInstruction }] };

    const response = await fetchApiStream(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
    });
    const state = {
        text: '',
        thoughts: '',
        thoughtSignature: null,
        finishReason: null,
        parts: [],
        functionCalls: [],
        seenCallIds: new Set(),
        sources: new Map(),
    };
    await readApiStream(response, (event) => applyOfficialEvent(state, event, onUpdate), signal);
    return finishOfficialResponse(state);
}
