const FENCE_LINE_PATTERN = /`{3,}[ \t]*(?:json)?[ \t]*/iy;
const FENCE_OPEN_PATTERN = /^`{3,}[ \t]*(?:json)?\s*/i;
const FENCE_CLOSE_PATTERN = /\s*`{3,}\s*$/;
const PLACEHOLDER_TOOL_NAMES = new Set(['tool', 'tool_name', 'name', 'example_tool']);
const DEFAULT_MAX_UNCERTAIN_PREFIX_LENGTH = 160;

function isPlainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

function isPlaceholderToolName(toolName) {
    const normalized =
        typeof toolName === 'string'
            ? toolName
                  .trim()
                  .toLowerCase()
                  .replace(/[\s-]+/g, '_')
            : '';
    return !normalized || PLACEHOLDER_TOOL_NAMES.has(normalized);
}

function stripJsonFence(text) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    const opening = trimmed.match(FENCE_OPEN_PATTERN);
    if (!opening) return trimmed;

    const body = trimmed.slice(opening[0].length);
    const closing = body.match(FENCE_CLOSE_PATTERN);
    return closing ? body.slice(0, closing.index).trim() : body.trim();
}

function parseToolCallObject(text) {
    let parsed;
    try {
        parsed = JSON.parse(stripJsonFence(text));
    } catch {
        return null;
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.args)) return null;
    return isPlaceholderToolName(parsed.tool) ? null : parsed;
}

function isLikelyPartialToolCall(candidate) {
    const text = stripJsonFence(candidate);
    if (!text.startsWith('{') || text.endsWith('}')) return false;
    const toolName = text.match(/"tool"\s*:\s*"([^"]*)/)?.[1];
    return !isPlaceholderToolName(toolName) && /"args"\s*:/.test(text);
}

function getMaxUncertainPrefixLength(options = {}) {
    return Number.isFinite(options.maxUncertainPrefixLength)
        ? Math.max(0, options.maxUncertainPrefixLength)
        : DEFAULT_MAX_UNCERTAIN_PREFIX_LENGTH;
}

function isPotentialPartialToolCallPrefix(candidate, options = {}) {
    const text = stripJsonFence(candidate);
    const isWithinUncertainBudget = candidate.length <= getMaxUncertainPrefixLength(options);

    if (!text || text === '```' || /^`{3,}[ \t]*(?:json)?$/i.test(text)) {
        return isWithinUncertainBudget;
    }
    if (!text.startsWith('{')) return false;

    const firstKeyMatch = text.match(/^\{\s*"([^"]*)"?/);
    if (firstKeyMatch && firstKeyMatch[1] && firstKeyMatch[1] !== 'tool') {
        return false;
    }

    if (!/"tool"\s*:/.test(text)) {
        return isWithinUncertainBudget && /^\{\s*(?:"t(?:o(?:o(?:l)?)?)?)?$/.test(text);
    }

    const toolMatch = text.match(/"tool"\s*:\s*"([^"]*)/);
    if (!toolMatch) {
        return isWithinUncertainBudget;
    }
    if (isPlaceholderToolName(toolMatch[1])) return false;

    const argsKeyMatch = text.match(/"args"\s*:/);
    if (argsKeyMatch) return true;

    const afterTool = text.slice(text.search(/"tool"\s*:/));
    const closedToolString = /"tool"\s*:\s*"[^"]+"\s*,/.test(afterTool);
    if (!closedToolString) return isWithinUncertainBudget;

    return isWithinUncertainBudget && /,\s*(?:"a(?:r(?:g(?:s)?)?)?)?$/.test(afterTool);
}

export function isToolCallOnlyText(text, options = {}) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed) return false;
    if (parseToolCallObject(trimmed)) return true;
    return options.allowPartial === true && isLikelyPartialToolCall(trimmed);
}

function skipWhitespace(text, start) {
    let index = start;
    while (index < text.length && /\s/.test(text[index])) {
        index++;
    }
    return index;
}

function readFenceEnd(text, index) {
    FENCE_LINE_PATTERN.lastIndex = index;
    return FENCE_LINE_PATTERN.test(text) ? FENCE_LINE_PATTERN.lastIndex : -1;
}

function skipFenceMarkers(text, start) {
    let index = skipWhitespace(text, start);
    // Adjacent streamed blocks may have several opening and closing markers.
    while (index < text.length) {
        const end = readFenceEnd(text, index);
        if (end < 0) break;
        const next = text[end];
        if (next && next !== '{' && !/\s/.test(next)) break;
        index = skipWhitespace(text, end);
    }
    return index;
}

function findMatchingJsonEnd(text, start) {
    if (text[start] !== '{' && text[start] !== '[') return -1;

    const closers = [];
    let inString = false;

    for (let index = start; index < text.length; index++) {
        const char = text[index];
        if (inString && char === '\\') {
            index++; // An escaped quote cannot end the string.
            continue;
        }
        if (char === '"') {
            inString = !inString;
            continue;
        }
        if (inString) continue;

        if (char === '{' || char === '[') {
            closers.push(char === '{' ? '}' : ']');
        } else if (char === '}' || char === ']') {
            if (closers.pop() !== char) return -1;
            if (closers.length === 0) return index + 1;
        }
    }

    return -1;
}

function readToolCallAt(text, start, options = {}) {
    const objectStart = skipFenceMarkers(text, start);

    if (text[objectStart] !== '{') return null;

    const objectEnd = findMatchingJsonEnd(text, objectStart);
    if (objectEnd < 0) {
        // A partial call may be hidden while streaming, but never becomes a command.
        if (options.allowPartial !== true) return null;
        const suffix = text.slice(objectStart);
        if (
            !isLikelyPartialToolCall(suffix) &&
            !isPotentialPartialToolCallPrefix(suffix, options)
        ) {
            return null;
        }
        return { start, end: text.length, toolCallText: suffix.trim() };
    }

    const toolCallText = text.slice(objectStart, objectEnd);
    const command = parseToolCallObject(toolCallText);
    if (!command) return null;
    const fenceEnd = readFenceEnd(text, skipWhitespace(text, objectEnd));
    return { command, start, end: fenceEnd < 0 ? objectEnd : fenceEnd, toolCallText };
}

// Hide the whole sequence, but show only its latest call on the tool card.
function readCallSequence(text, options) {
    let end = 0;
    let toolCallText = '';
    while (end < text.length) {
        const call = readToolCallAt(text, end, options);
        if (!call) break;
        toolCallText = call.toolCallText;
        end = call.end;
    }
    if (options.allowPartial === true && (end === 0 || end < text.length)) {
        const suffix = text.slice(end);
        if (isPotentialPartialToolCallPrefix(suffix, options)) {
            return { end: text.length, toolCallText: suffix.trim() || toolCallText };
        }
    }
    return end ? { end, toolCallText } : null;
}

// Only top-level objects can be tool calls. Skip whole containers, including
// arrays and incomplete wrappers, so a nested step never becomes a command.
function scanToolBoundaries(text) {
    const starts = [0];
    const objects = [];
    for (let index = 0; index < text.length; index++) {
        if (text[index] === '\n') {
            starts.push(index + 1);
        } else if (text[index] === '{' || text[index] === '[') {
            const end = findMatchingJsonEnd(text, index);
            if (end === -1) break;
            if (text[index] === '{') objects.push(index);
            index = end - 1;
        }
    }
    return { starts, objects };
}

function findTrailingCalls(text, starts, options) {
    let partial = null;
    // Each start follows a top-level newline. The earliest matching line covers
    // the longest sequence. A complete sequence wins over an uncertain prefix.
    for (const start of starts) {
        if (!start) continue; // Already checked the leading sequence.
        const suffix = text.slice(start);
        const sequence = readCallSequence(suffix, options);
        if (!sequence) continue;
        if (!suffix.slice(sequence.end).trim()) {
            return { start, end: text.length, toolCallText: sequence.toolCallText };
        }
        if (
            !partial &&
            options.allowPartial === true &&
            isPotentialPartialToolCallPrefix(suffix, options)
        ) {
            partial = {
                start,
                end: text.length,
                toolCallText: stripJsonFence(suffix) || suffix.trim(),
            };
        }
    }
    return partial;
}

export function splitToolCallFromText(text, options = {}) {
    const value = typeof text === 'string' ? text : '';
    if (!value.trim()) return { displayText: value, toolCallText: '', hasToolCall: false };

    const leading = readCallSequence(value, options);
    if (leading) {
        return {
            displayText: value.slice(leading.end).trimStart(),
            toolCallText: leading.toolCallText,
            hasToolCall: true,
        };
    }

    const boundaries = scanToolBoundaries(value);
    const call =
        findTrailingCalls(value, boundaries.starts, options) ||
        findCompleteToolCall(value, boundaries);
    if (!call) return { displayText: value, toolCallText: '', hasToolCall: false };

    const before = value.slice(0, call.start).trimEnd();
    const after = value.slice(call.end).trimStart();
    return {
        displayText: [before, after].filter(Boolean).join(' '),
        toolCallText: call.toolCallText,
        hasToolCall: true,
    };
}

function findCompleteToolCall(value, { starts, objects }) {
    if (!objects.length) return null;
    // Keep the first fenced command and the last bare command as before.
    for (const start of starts) {
        const markerStart = skipWhitespace(value, start);
        if (!value.startsWith('```', markerStart)) continue;
        const call = readToolCallAt(value, markerStart);
        if (call) return call;
    }

    for (let i = objects.length - 1; i >= 0; i--) {
        const call = readToolCallAt(value, objects[i]);
        if (call) return call;
    }
    return null;
}

export function parseToolCommand(responseText) {
    if (typeof responseText !== 'string') return null;
    const command = findCompleteToolCall(responseText, scanToolBoundaries(responseText))?.command;
    if (!command) return null;
    return {
        name: command.tool,
        args: command.args,
    };
}
