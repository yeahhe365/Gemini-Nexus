const TOOL_OUTPUT_HEADER_PATTERN = /^\[Tool Output:\s*([^\]]+)\]\n?/;
const TOOL_STEP_FOOTER_PATTERN = /\n\n\[Proceeding to step\s+(\d+)\]\s*$/;
const TOOL_PREVIEW_KEYS = ['summary', 'message', 'error', 'result', 'text', 'title', 'name', 'url'];

function normalizeEscapedFenceMarkers(text) {
    return (text || '')
        .replace(/(?:\\+`){3}/g, '```')
        .replace(/&grave;/gi, '`')
        .replace(/&#96;/g, '`')
        .replace(/&Backtick;/gi, '`');
}

function stripOuterMarkdownFence(text) {
    const trimmed = normalizeEscapedFenceMarkers(text).trim();
    if (!trimmed) return '';

    const withoutOpening = trimmed.replace(
        /^```[ \t]*(?:json|javascript|js|text|txt)?(?:[ \t]*\r?\n|[ \t]+)?/i,
        ''
    );
    return withoutOpening.replace(/\r?\n?[ \t]*```[\s\S]*$/i, '').trim();
}

// Tool calls and tool outputs are both JSON payloads shown in a fence; pretty
// print them and fall back to the raw text when a model emits malformed JSON.
function formatToolJsonBody(text) {
    const trimmed = stripOuterMarkdownFence(text);
    if (!trimmed) return '';

    try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
        return trimmed;
    }
}

function parseToolOutputText(text) {
    const value = typeof text === 'string' ? text : '';
    const headerMatch = value.match(TOOL_OUTPUT_HEADER_PATTERN);
    const stepMatch = value.match(TOOL_STEP_FOOTER_PATTERN);
    const bodyStart = headerMatch ? headerMatch[0].length : 0;
    const bodyEnd = stepMatch ? value.length - stepMatch[0].length : value.length;

    return {
        toolName: headerMatch ? headerMatch[1].trim() : '',
        body: value.slice(bodyStart, bodyEnd),
        step: stepMatch ? stepMatch[1] : '',
    };
}

function getOutputPreview(text) {
    const trimmed = stripOuterMarkdownFence(text);
    if (!trimmed) return '';

    try {
        const parsed = JSON.parse(trimmed);
        const found = getStructuredPreviewValue(parsed);
        if (found !== undefined) {
            return truncatePreview(String(found));
        }
        if (parsed !== null && typeof parsed === 'object') {
            return getReadableJsonFallbackPreview(trimmed);
        }
    } catch {
        // Invalid JSON-like output is handled below.
    }

    if (looksLikeJsonStructure(trimmed)) {
        const looseField = getLooseJsonFieldPreview(trimmed);
        if (looseField) {
            return truncatePreview(looseField);
        }

        return getReadableJsonFallbackPreview(trimmed);
    }

    return truncatePreview(trimmed);
}

function getStructuredPreviewValue(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'object') return value;

    if (Array.isArray(value)) {
        for (const entry of value) {
            const preview = getStructuredPreviewValue(entry);
            if (preview !== undefined) return preview;
        }
        return undefined;
    }

    for (const key of TOOL_PREVIEW_KEYS) {
        if (!(key in value)) continue;
        const candidate = value[key];
        if (typeof candidate === 'string' && candidate.trim()) return candidate;
        if (candidate !== undefined && candidate !== null && typeof candidate !== 'object')
            return candidate;
    }

    return undefined;
}

function looksLikeJsonStructure(text) {
    const trimmed = (text || '').trim();
    return trimmed.startsWith('{') || trimmed.startsWith('[');
}

function getLooseJsonFieldPreview(text) {
    const candidates = [text, text.replace(/\\"/g, '"')];
    for (const key of TOOL_PREVIEW_KEYS) {
        const pattern = new RegExp(
            `["']${escapeRegExp(key)}["']\\s*:\\s*(["'])([\\s\\S]*?)\\1`,
            'i'
        );
        for (const candidate of candidates) {
            const match = candidate.match(pattern);
            if (match && match[2].trim()) {
                return decodeJsonLikeString(match[2].trim());
            }
        }
    }

    return '';
}

function getReadableJsonFallbackPreview(text) {
    const readable = (text || '')
        .replace(/^[\s,[{\]}:"]+/, '')
        .split('\n')
        .map((line) => line.replace(/^[\s,[{\]}:"]+/, '').trim())
        .find((line) => /[A-Za-z0-9\u4e00-\u9fff]/.test(line));

    if (!readable || /^[\s,[{\]}:,"]*$/.test(readable)) {
        return '';
    }

    return truncatePreview(readable);
}

function decodeJsonLikeString(value) {
    try {
        return JSON.parse(`"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    } catch {
        return value;
    }
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncatePreview(text) {
    const collapsed = (text || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(' ');
    if (collapsed.length <= 180) return collapsed;
    return `${collapsed.slice(0, 177).trimEnd()}...`;
}

// Status updates contain the raw result. Stored outputs also carry a header
// and a step footer that belong in metadata rather than the JSON panel.
export function parseToolOutput(text, options) {
    const parsed = parseToolOutputText(text);
    const outputText = options.kind === 'tool-status' ? text || '' : parsed.body;
    const output = formatToolJsonBody(outputText);
    return {
        toolName: options.toolName || parsed.toolName || '',
        step: options.step || parsed.step || '',
        call: formatToolJsonBody(options.toolCallText),
        output,
        preview: getOutputPreview(output),
    };
}
