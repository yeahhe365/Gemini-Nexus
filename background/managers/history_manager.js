import { generateUUID } from '../../shared/utils/index.js';
import { withHistoryWriteLock } from '../../shared/data_management/history_lock.js';
import { mergeSessionEdit } from '../../shared/data_management/session_edit.js';
import {
    getImageAttachmentDataUrls,
    normalizeUserAttachments,
} from '../../shared/attachments/index.js';

async function saveSessionsAndNotify(geminiSessions) {
    await chrome.storage.local.set({ geminiSessions });

    chrome.runtime
        .sendMessage({
            action: 'SESSIONS_UPDATED',
            sessions: geminiSessions,
        })
        .catch(() => {});
}

// Reads geminiSessions defensively: a malformed stored value (e.g. null)
// does not satisfy the destructuring default, so coerce explicitly.
async function readSessions() {
    const { geminiSessions } = await chrome.storage.local.get(['geminiSessions']);
    return Array.isArray(geminiSessions) ? geminiSessions : [];
}

async function moveSessionToTopAndSave(geminiSessions, sessionIndex, session) {
    geminiSessions.splice(sessionIndex, 1);
    geminiSessions.unshift(session);
    await saveSessionsAndNotify(geminiSessions);
}

function createQuickAskMessage(text, files) {
    const attachments = normalizeUserAttachments(files);
    const images = attachments.length ? getImageAttachmentDataUrls(attachments) : [];
    return {
        role: 'user',
        text,
        image: images.length ? images : null,
        attachments: attachments.length ? attachments : null,
    };
}

function createAiHistoryMessage(result) {
    return {
        role: 'ai',
        text: result.text,
        thoughts: result.thoughts,
        thoughtsDurationSeconds: result.thoughtsDurationSeconds,
        sources: result.sources || null,
        generatedImages: result.images,
        thoughtSignature: result.thoughtSignature, // Save context signature for Gemini 3
        officialContent: result.officialContent || null,
        suppressCopy: result.suppressCopy === true,
        ...(result.webSent === true && { webSent: true, retryable: false }),
    };
}

function isDeletedSessionId(sessionId, value) {
    const deleted = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return Boolean(sessionId && deleted[sessionId]);
}

/**
 * Saves a completed interaction to the chat history in local storage.
 * @param {string} text - The user's prompt.
 * @param {object} result - The result object from the session manager.
 * @param {Array|object} filesObj - Optional file data { base64 } or array of such objects.
 * @returns {object} The new session object or null on error.
 */
export async function saveToHistory(text, result, filesObj = null) {
    return withHistoryWriteLock(async () => {
        try {
            const geminiSessions = await readSessions();

            const safeText = typeof text === 'string' ? text : String(text ?? '');
            const sessionId = generateUUID();
            const title = safeText.length > 30 ? safeText.substring(0, 30) + '...' : safeText;

            const userMessage = createQuickAskMessage(safeText, filesObj);
            const newSession = {
                id: sessionId,
                title: title || 'Quick Ask',
                timestamp: Date.now(),
                messages: [userMessage, createAiHistoryMessage(result)],
                context: result.context,
            };

            geminiSessions.unshift(newSession);
            await saveSessionsAndNotify(geminiSessions);

            return newSession;
        } catch (error) {
            console.error('Error saving history:', error);
            return null;
        }
    });
}

// Validate and append under one lock so queued writes see the latest session.
// All appends move the same session object to the top of the saved list.
function appendToSession(sessionId, { canAppend, append, errorMessage, failure = false }) {
    return withHistoryWriteLock(async () => {
        try {
            if (canAppend && !canAppend()) return failure;
            const sessions = await readSessions();
            const index = sessions.findIndex((session) => session.id === sessionId);
            if (index === -1) return failure;

            const session = sessions[index];
            const result = append(session);
            session.timestamp = Date.now();
            await moveSessionToTopAndSave(sessions, index, session);
            return result;
        } catch (error) {
            console.error(errorMessage, error);
            return failure;
        }
    });
}

function appendReply(session, result) {
    session.messages.push(createAiHistoryMessage(result));
    session.context = result.context;
}

export async function appendAiMessage(sessionId, result) {
    return appendToSession(sessionId, {
        errorMessage: 'Error appending history:',
        append(session) {
            appendReply(session, result);
            return true;
        },
    });
}

export async function appendTurnToHistory(sessionId, text, result, filesObj = null) {
    return appendToSession(sessionId, {
        canAppend: () => sessionId && result && result.status === 'success',
        errorMessage: 'Error appending turn history:',
        failure: null,
        append(session) {
            const message = createQuickAskMessage(text, filesObj);
            session.messages.push(message);
            appendReply(session, result);
            return session;
        },
    });
}

export async function appendRawMessages(sessionId, messages) {
    return appendToSession(sessionId, {
        canAppend: () => sessionId && Array.isArray(messages) && messages.length > 0,
        errorMessage: 'Error appending raw history messages:',
        append(session) {
            messages.forEach((message) => {
                if (message && typeof message === 'object') session.messages.push(message);
            });
            return true;
        },
    });
}

export async function appendAiMessageIfDisplayable(sessionId, result) {
    const text = typeof result?.text === 'string' ? result.text : '';
    const thoughts = typeof result?.thoughts === 'string' ? result.thoughts : '';
    const hasText = text.trim().length > 0;
    const hasThoughts = thoughts.trim().length > 0;
    const hasThoughtSignature =
        typeof result?.thoughtSignature === 'string' && result.thoughtSignature.trim().length > 0;
    const hasImages = Array.isArray(result?.images) && result.images.length > 0;
    const hasSources = Array.isArray(result?.sources) && result.sources.length > 0;

    if (!hasText && !hasThoughts && !hasThoughtSignature && !hasImages && !hasSources) {
        return false;
    }

    return appendAiMessage(sessionId, {
        ...result,
        text,
        thoughts: hasThoughts ? thoughts : null,
    });
}

/**
 * Appends a User message (or Tool Output) to an existing session.
 * Used for the automated browser control loop.
 * @param {string} sessionId
 * @param {string} text
 * @param {Array} images - Optional array of base64 image strings
 * @param {object} metadata - Optional structured metadata for non-chat UI rows.
 */
export async function appendUserMessage(sessionId, text, images = null, metadata = null) {
    return appendToSession(sessionId, {
        errorMessage: 'Error appending user message:',
        append(session) {
            const attachments = normalizeUserAttachments(images);
            const message = { role: 'user', text, image: images };
            if (attachments.length) message.attachments = attachments;
            if (metadata && typeof metadata === 'object') {
                for (const [key, value] of Object.entries(metadata)) {
                    if (value != null && value !== '') message[key] = value;
                }
            }
            session.messages.push(message);
            return true;
        },
    });
}

/**
 * Replaces a session snapshot before generation starts.
 * Keeps background storage aligned with UI-side edits before AI replies are appended.
 * @param {object} sessionSnapshot
 */
export async function replaceSessionSnapshot(sessionSnapshot) {
    return withHistoryWriteLock(async () => {
        try {
            if (!sessionSnapshot?.id || !Array.isArray(sessionSnapshot.messages)) {
                return false;
            }

            const { geminiSessions: storedSessions, geminiDeletedSessionIds } =
                await chrome.storage.local.get(['geminiSessions', 'geminiDeletedSessionIds']);
            const geminiSessions = Array.isArray(storedSessions) ? storedSessions : [];
            const sessionIndex = geminiSessions.findIndex(
                (storedSession) => storedSession.id === sessionSnapshot.id
            );
            if (
                sessionIndex === -1 &&
                isDeletedSessionId(sessionSnapshot.id, geminiDeletedSessionIds)
            ) {
                return false;
            }

            const currentSession = sessionIndex !== -1 ? geminiSessions[sessionIndex] : null;
            const nextSession = mergeSessionEdit(currentSession, sessionSnapshot);
            if (!nextSession) return false;
            if (nextSession === currentSession) return true;
            nextSession.timestamp ||= Date.now();

            if (sessionIndex !== -1) {
                geminiSessions.splice(sessionIndex, 1);
            }

            geminiSessions.unshift(nextSession);
            await saveSessionsAndNotify(geminiSessions);

            return true;
        } catch (error) {
            console.error('Error replacing session snapshot:', error);
            return false;
        }
    });
}

export async function getSessionContextSummary(sessionId) {
    if (!sessionId) return null;

    try {
        const geminiSessions = await readSessions();
        const session = geminiSessions.find((storedSession) => storedSession.id === sessionId);
        return session?.contextSummary || null;
    } catch (error) {
        console.error('Error reading context summary:', error);
        return null;
    }
}

// Summary changes must not change chat order or the last message timestamp.
function writeContextSummary(sessionId, summary) {
    return withHistoryWriteLock(async () => {
        try {
            const sessions = await readSessions();
            const session = sessions.find((stored) => stored.id === sessionId);
            if (!session || (summary === null && session.contextSummary == null)) return false;
            session.contextSummary = summary;
            await saveSessionsAndNotify(sessions);
            return true;
        } catch (error) {
            const action = summary === null ? 'invalidating' : 'updating';
            console.error('Error ' + action + ' context summary:', error);
            return false;
        }
    });
}

export async function updateSessionContextSummary(sessionId, contextSummary) {
    if (!sessionId || !contextSummary) return false;
    return writeContextSummary(sessionId, contextSummary);
}

// Edits can truncate messages before their replacement snapshot reaches storage.
// Clear the old summary explicitly so it cannot contribute deleted turns.
export async function invalidateSessionContextSummary(sessionId) {
    if (!sessionId) return false;
    return writeContextSummary(sessionId, null);
}
