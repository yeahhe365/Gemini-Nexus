const TOOL_OUTPUT_PREFIX = '[Tool Output:';
const PREVIEW_MAX_LENGTH = 72;

function isToolOutputMessage(message) {
    if (!message || message.role !== 'user') return false;
    if (message.kind === 'tool-output') return true;
    return typeof message.text === 'string' && message.text.startsWith(TOOL_OUTPUT_PREFIX);
}

function normalizePreviewText(text) {
    const lines = String(text || '').split(/\r?\n/);
    for (const rawLine of lines) {
        const normalized = rawLine
            .replace(/^\s*```[^\n]*$/, '')
            .replace(/^\s*(?:#{1,6}|>|[-*+] |\d+[.)] )\s*/, '')
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
            .replace(/[*_~`]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (normalized) return normalized;
    }
    return '';
}

function getAttachmentFallback(message) {
    const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
    const names = attachments
        .map((attachment) => String(attachment?.name || '').trim())
        .filter(Boolean);
    if (names.length > 0) return names.join(', ');

    const images = Array.isArray(message?.image) ? message.image : [];
    if (images.length > 0) return 'Image';
    return '';
}

function getTurnTitle(message, fallbackLabel) {
    const normalized = normalizePreviewText(message?.text);
    const source = normalized || getAttachmentFallback(message) || fallbackLabel;
    if (source.length <= PREVIEW_MAX_LENGTH) return source;
    return `${source.slice(0, PREVIEW_MAX_LENGTH - 1).trimEnd()}…`;
}

export function buildConversationOutlineTurns(session, options = {}) {
    const messages = Array.isArray(session?.messages) ? session.messages : [];
    const fallbackLabel = String(options.fallbackLabel || 'Untitled message');
    const turns = [];

    messages.forEach((message, messageIndex) => {
        if (!message || message.role !== 'user' || isToolOutputMessage(message)) return;

        const turn = {
            id: `turn-${messageIndex}`,
            number: turns.length + 1,
            messageIndex,
            title: getTurnTitle(message, fallbackLabel),
            assistantMessageCount: 0,
            isGenerating: false,
        };
        turns.push(turn);
    });

    if (turns.length === 0) return turns;

    let turnCursor = -1;
    messages.forEach((message) => {
        if (!message) return;
        if (message.role === 'user' && !isToolOutputMessage(message)) {
            turnCursor += 1;
            return;
        }
        if (turnCursor >= 0 && message.role === 'ai') {
            turns[turnCursor].assistantMessageCount += 1;
        }
    });

    const isGeneratingCurrentSession =
        options.isGenerating === true &&
        Boolean(session?.id) &&
        session.id === options.generatingSessionId;
    if (isGeneratingCurrentSession) {
        turns[turns.length - 1].isGenerating = true;
    }

    return turns;
}

export function findActiveConversationTurn(turns, historyDiv, offset = 72) {
    if (!Array.isArray(turns) || turns.length === 0 || !historyDiv) return null;

    const threshold = historyDiv.scrollTop + Math.max(0, Number(offset) || 0);
    let active = turns[0];

    for (const turn of turns) {
        const anchor = historyDiv.querySelector(
            `.msg[data-session-message-index="${turn.messageIndex}"]`
        );
        if (!anchor) continue;
        if (anchor.offsetTop <= threshold) active = turn;
        else break;
    }

    return active;
}
