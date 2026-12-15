import { getDataUrlMime, normalizeMessageImages } from '../../shared/attachments/index.js';

const EXPORT_TYPE = 'GeminiNexus-Chat';

function cloneJsonSafe(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

export function sanitizeExportFilename(value) {
    const clean = String(value || '')
        .trim()
        .replace(/[\r\n]+/g, ' ')
        .replace(/[\\/:*?"<>|]+/g, '-')
        .replace(/\s+/g, ' ')
        .slice(0, 80)
        .trim();
    return clean || 'chat';
}

export function buildSessionExportFilename(session, format, date = new Date()) {
    const title = sanitizeExportFilename(session?.title || 'chat');
    const stamp = date.toISOString().slice(0, 10);
    return `gemini-nexus-${title}-${stamp}.${format}`;
}

export function serializeSessionForExport(session, exportedAt = new Date().toISOString()) {
    const clonedSession = cloneJsonSafe(session || {}) || {};
    clonedSession.context = null;

    return {
        type: EXPORT_TYPE,
        version: 1,
        exportedAt,
        session: clonedSession,
    };
}

function formatAttachmentList(message) {
    const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
    if (attachments.length > 0) {
        return attachments.map((attachment, index) => {
            const name = attachment?.name || `attachment-${index + 1}`;
            const type = attachment?.type ? ` (${attachment.type})` : '';
            return `- ${name}${type}`;
        });
    }

    const images = normalizeMessageImages(message?.image);
    return images.map((image, index) => {
        const mime = getDataUrlMime(image);
        const type = mime ? ` (${mime})` : '';
        return `- image-${index + 1}${type}`;
    });
}

function formatGeneratedImages(message) {
    const images = Array.isArray(message?.generatedImages) ? message.generatedImages : [];
    return images.map((image, index) => {
        if (typeof image === 'string') return `- ${image}`;
        const label = image?.alt || `image-${index + 1}`;
        return image?.url ? `- ${label}: ${image.url}` : `- ${label}`;
    });
}

function formatSources(message) {
    const sources = Array.isArray(message?.sources) ? message.sources : [];
    return sources.map((source, index) => {
        const title = source?.title || source?.name || `source-${index + 1}`;
        return source?.url && title !== source.url ? `- ${title}: ${source.url}` : `- ${title}`;
    });
}

export function buildSessionTextExport(
    session,
    { labels = {}, exportedAt = new Date().toISOString() } = {}
) {
    const lines = [];
    const userRole = labels.userRole || 'User';
    const assistantRole = labels.assistantRole || 'Assistant';
    const titleLabel = labels.title || 'Title';
    const exportedAtLabel = labels.exportedAt || 'Exported at';
    const messagesLabel = labels.messages || 'Messages';
    const attachmentsLabel = labels.attachments || 'Attachments';
    const generatedImagesLabel = labels.generatedImages || 'Generated images';
    const sourcesLabel = labels.sources || 'Sources';
    const thoughtsLabel = labels.thoughts || 'Thoughts';

    lines.push(`${titleLabel}: ${session?.title || 'Untitled'}`);
    lines.push(`${exportedAtLabel}: ${exportedAt}`);
    lines.push('');
    lines.push(messagesLabel);
    lines.push('='.repeat(messagesLabel.length));

    const messages = Array.isArray(session?.messages) ? session.messages : [];
    let number = 0;
    for (const message of messages) {
        const text = typeof message?.text === 'string' ? message.text : '';
        const thoughts = String(message?.thoughts || '').trim();
        const sections = [
            [attachmentsLabel, formatAttachmentList(message)],
            [generatedImagesLabel, formatGeneratedImages(message)],
            [sourcesLabel, formatSources(message)],
            [thoughtsLabel, thoughts ? [thoughts] : []],
        ].filter(([, entries]) => entries.length > 0);
        // Protocol-only turns have no visible content, but remain in the JSON export.
        const hasText = Boolean(text.trim());
        if (!hasText && !sections.length) continue;

        const role = message?.role === 'user' ? userRole : assistantRole;
        const heading = `[${++number}] ${role}`;
        lines.push('', heading, '-'.repeat(heading.length));
        if (hasText) lines.push(text);
        for (const [label, entries] of sections) {
            lines.push('', `${label}:`, ...entries);
        }
    }

    return `${lines.join('\n')}\n`;
}
