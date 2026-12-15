import { appendMessage } from '../render/message.js';
import { appendContextCompressionNotice } from '../render/context_compression.js';
import { hasDisplayableText, hasDisplayableThoughts } from '../core/displayable_content.js';
import { t } from '../core/i18n.js';

function shouldSkipMessage(message) {
    if (!message || (!message.officialContent && message.role !== 'ai')) return false;
    return !(
        hasDisplayableText(message.text) ||
        hasDisplayableThoughts(message.thoughts) ||
        (Array.isArray(message.generatedImages) && message.generatedImages.length > 0) ||
        (Array.isArray(message.sources) && message.sources.length > 0)
    );
}

function getMessageAttachment(message) {
    if (message.role === 'user') return message.attachments || message.image;
    if (message.role === 'ai') return message.generatedImages;
    return null;
}

function getToolOptions(message) {
    // Older sessions encode a tool's name and step in the visible transcript.
    const isToolOutput =
        message.role === 'user' &&
        typeof message.text === 'string' &&
        (message.kind === 'tool-output' || message.text.startsWith('[Tool Output:'));
    const tool = isToolOutput ? message : {};
    return {
        kind: isToolOutput ? 'tool-output' : null,
        toolName:
            tool.toolName || tool.text?.match(/^\[Tool Output:\s*([^\]]+)\]/)?.[1].trim() || '',
        step:
            tool.toolStep || tool.text?.match(/\n\n\[Proceeding to step\s+(\d+)\]\s*$/)?.[1] || '',
        toolStatus: tool.toolStatus || 'completed',
        toolCallText: tool.toolCallText || '',
        callIndex: tool.toolCallIndex || '',
        callCount: tool.toolCallCount || '',
        toolDurationMs: Number.isFinite(tool.toolDurationMs) ? tool.toolDurationMs : null,
        toolStartedAt: message.toolStartedAt,
        toolCompletedAt: message.toolCompletedAt,
    };
}

function appendHistoryMessage(historyDiv, message, index, prompt) {
    const tool = getToolOptions(message);
    const canEdit = message.role === 'user' && tool.kind !== 'tool-output';
    appendMessage(
        historyDiv,
        message.text,
        message.role,
        getMessageAttachment(message),
        message.thoughts,
        message.sources,
        {
            ...tool,
            suppressCopy: message.suppressCopy === true,
            ...(message.webSent === true && { isError: true, webSent: true, retryable: false }),
            isCollapsed: true,
            thoughtsDurationSeconds: message.thoughtsDurationSeconds,
            autoScroll: false,
            onEdit: canEdit ? prompt.getMessageEditOptions(index).onEdit : null,
        }
    );
}

function getCompressionNoticeIndex(session) {
    const sourceMessageCount = session?.contextSummary?.sourceMessageCount;
    if (!Number.isInteger(sourceMessageCount) || sourceMessageCount <= 0) return -1;
    return Math.min(sourceMessageCount, session.messages.length);
}

function appendCompressionNotice(historyDiv) {
    appendContextCompressionNotice(historyDiv, t('contextCompressed'), {
        complete: true,
        scroll: false,
    });
}

export function renderSessionHistory(historyDiv, session, prompt) {
    // Suppress entrance animations until the restored transcript has been painted.
    historyDiv?.setAttribute('data-restoring', '');
    const noticeIndex = getCompressionNoticeIndex(session);
    try {
        // Editing and compression both use indices into the full, unfiltered transcript.
        session.messages.forEach((message, index) => {
            if (shouldSkipMessage(message)) return;
            if (index === noticeIndex) appendCompressionNotice(historyDiv);
            appendHistoryMessage(historyDiv, message, index, prompt);
        });
        if (noticeIndex === session.messages.length) appendCompressionNotice(historyDiv);
    } finally {
        const finish = () => historyDiv?.removeAttribute('data-restoring');
        if (historyDiv && typeof requestAnimationFrame === 'function')
            requestAnimationFrame(finish);
        else finish();
    }
}
