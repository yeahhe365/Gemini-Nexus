function addSource(sources, seenSourceUrls, source) {
    const citation = source?.url_citation || source;
    const url = citation?.url || citation?.uri;
    if (!url || seenSourceUrls.has(url)) return;

    seenSourceUrls.add(url);
    sources.push({
        title: citation.title || url,
        url,
    });
}

export function extractSourcesFromAnnotation(annotation, sources, seenSourceUrls) {
    if (!annotation || annotation.type !== 'url_citation') return;
    addSource(sources, seenSourceUrls, annotation);
}

export function extractSourcesFromResponseItem(item, sources, seenSourceUrls) {
    if (!item || typeof item !== 'object') return;

    const actionSources = item.action?.sources;
    if (Array.isArray(actionSources)) {
        actionSources.forEach((source) => addSource(sources, seenSourceUrls, source));
    }

    if (!Array.isArray(item.content)) return;
    item.content.forEach((part) => {
        if (Array.isArray(part?.annotations)) {
            part.annotations.forEach((annotation) =>
                extractSourcesFromAnnotation(annotation, sources, seenSourceUrls)
            );
        }
    });
}

function joinTextParts(parts) {
    return [...parts.values()]
        .sort((a, b) => a.output - b.output || a.content - b.content)
        .map(({ snapshot, delta }) => (snapshot.length > delta.length ? snapshot : delta))
        .join('');
}

// Deltas are provisional. Only use snapshots after response.completed arrives.
// A relay may drop the indexes on a duplicate event. Keep unnumbered versions
// separate so a repeated snapshot never becomes another output item.
export class ResponseTextParts {
    #indexed = new Map();
    #unindexed = new Map();

    append(event) {
        if (Number.isInteger(event.output_index)) this.#part(event).delta += event.delta;
    }

    finish(event, text) {
        if (typeof text !== 'string' || !text) return;
        const part = this.#part(event);
        if (text.length > part.snapshot.length) part.snapshot = text;
    }

    #part({ output_index: output, content_index: content = 0 }) {
        const indexed = Number.isInteger(output);
        const parts = indexed ? this.#indexed : this.#unindexed;
        const key = indexed ? output + ':' + content : content;
        if (!parts.has(key))
            parts.set(key, { output: indexed ? output : 0, content, delta: '', snapshot: '' });
        return parts.get(key);
    }

    completedText() {
        const numbered = joinTextParts(this.#indexed);
        const fallback = joinTextParts(this.#unindexed);
        return numbered.length >= fallback.length ? numbered : fallback;
    }
}

export function extractTextFromCompletedResponse(responseObject) {
    if (!responseObject || !Array.isArray(responseObject.output)) return '';

    return responseObject.output
        .filter((item) => item?.type === 'message' && Array.isArray(item.content))
        .flatMap((item) => item.content)
        .filter((part) => part?.type === 'output_text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('');
}

export function extractReasoningSummaryFromResponseItem(item) {
    if (item?.type !== 'reasoning' || !Array.isArray(item.summary)) return '';

    return item.summary
        .filter((part) => typeof part?.text === 'string')
        .map((part) => part.text)
        .join('');
}

export function extractReasoningSummaryFromCompletedResponse(responseObject) {
    if (!responseObject || !Array.isArray(responseObject.output)) return '';

    return responseObject.output
        .map((item) => extractReasoningSummaryFromResponseItem(item))
        .join('');
}

/** Turn a non-2xx provider response into the error every transport reports. */
export async function assertResponseOk(response) {
    if (response.ok) return;

    const errorText = await readErrorMessage(response);
    throw new Error(`API Error (${response.status}): ${errorText}`);
}

async function readErrorMessage(response) {
    let errorText = await response.text();
    try {
        const errJson = JSON.parse(errorText);
        if (errJson.error && errJson.error.message) errorText = errJson.error.message;
    } catch {
        // 静默降级:错误响应非 JSON 时直接返回原始文本
    }
    return errorText;
}
