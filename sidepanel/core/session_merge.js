import { mergeSessionEdit } from '../../shared/data_management/session_edit.js';

function getMessageCount(session) {
    return Array.isArray(session?.messages) ? session.messages.length : 0;
}

export function normalizeSessionSavePayload(payload) {
    if (Array.isArray(payload)) {
        return { sessions: payload, mutation: null };
    }
    if (payload && typeof payload === 'object' && Array.isArray(payload.sessions)) {
        return {
            sessions: payload.sessions,
            mutation: payload.mutation || null,
        };
    }
    return { sessions: payload, mutation: null };
}

export function normalizeDeletedSessionIds(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
}

function isDeletedSessionId(sessionId, deletedSessionIds) {
    return Boolean(sessionId && deletedSessionIds?.[sessionId]);
}

function removeDeletedSessionIds(sessions, deletedSessionIds) {
    if (!Array.isArray(sessions)) return sessions;
    return sessions.filter((session) => !isDeletedSessionId(session?.id, deletedSessionIds));
}

function findSession(sessions, sessionId) {
    return sessions.find((session) => session?.id === sessionId) || null;
}

function mergeNewTurn(current, incoming) {
    if (!current || !getMessageCount(current)) return incoming;

    // The UI upserts an existing chat only when appending one user message.
    // A full snapshot from a second panel may lack the last reply or metadata.
    const message = incoming.messages?.at(-1);
    if (message?.role !== 'user') return current;
    if (incoming.timestamp <= current.timestamp) {
        const atIndex = current.messages[incoming.messages.length - 1];
        const last = current.messages.at(-1);
        const matches = (stored) =>
            stored?.role === 'user' &&
            stored.text === message.text &&
            JSON.stringify(stored.attachments ?? stored.image) ===
                JSON.stringify(message.attachments ?? message.image);
        if (matches(atIndex) || (last !== atIndex && matches(last))) return current;
    }
    return {
        ...current,
        messages: [...current.messages, message],
        timestamp: Math.max(incoming.timestamp || 0, current.timestamp || 0),
    };
}

// A panel may have opened before another panel imported or removed a group.
// Apply only the field the user changed to the latest stored group.
export function mergeGroupSaveWithCurrent(mutation, data) {
    const groups = Array.isArray(data.geminiGroups) ? data.geminiGroups : [];
    const { type, group, groupId, field, value } = mutation;
    if (type === 'createGroup') {
        if (
            typeof group?.id !== 'string' ||
            !group.id.trim() ||
            groups.some((item) => item?.id === group.id)
        )
            return null;
        return { geminiGroups: [group, ...groups] };
    }
    if (!groupId || !groups.some((item) => item?.id === groupId)) return null;
    if (type === 'deleteGroup') {
        const update = { geminiGroups: groups.filter((item) => item?.id !== groupId) };
        if (
            Array.isArray(data.geminiSessions) &&
            data.geminiSessions.some((item) => item?.groupId === groupId)
        ) {
            update.geminiSessions = mergeSessionSaveWithCurrent([], data.geminiSessions, {
                type: 'updateSessionGroups',
                deletedGroupId: groupId,
            });
        }
        return update;
    }
    if (type !== 'updateGroup') return null;
    if (
        !(field === 'title' && typeof value === 'string' && value.trim()) &&
        !(field === 'isExpanded' && typeof value === 'boolean')
    )
        return null;
    return {
        geminiGroups: groups.map((item) =>
            item?.id === groupId ? { ...item, [field]: value } : item
        ),
    };
}

function mergeMetadata(current, incoming, fields) {
    const allFields = !Array.isArray(fields) || !fields.length;
    const next = { ...current };
    if ((allFields || fields.includes('title')) && incoming.title) next.title = incoming.title;
    if ((allFields || fields.includes('isPinned')) && Object.hasOwn(incoming, 'isPinned')) {
        next.isPinned = incoming.isPinned === true;
    }
    return next;
}

function mergeTargetSession(incoming, current, mutation) {
    const { type, sessionId, fields, editBase } = mutation;
    const update = findSession(incoming, sessionId);
    if (!update) return current;

    if (type === 'updateSessionGroups') {
        if (!Object.hasOwn(update, 'groupId')) return current;
        return current.map((session) =>
            session?.id === sessionId ? { ...session, groupId: update.groupId || null } : session
        );
    }
    if (type === 'updateSessionMetadata') {
        return current.map((session) =>
            session?.id === sessionId ? mergeMetadata(session, update, fields) : session
        );
    }

    const stored = findSession(current, sessionId);
    const selected =
        type === 'upsertSession'
            ? mergeNewTurn(stored, update)
            : mergeSessionEdit(stored, update, editBase);
    if (!selected || selected === stored) return current;
    return [selected, ...current.filter((session) => session?.id !== sessionId)];
}

// A legacy sender may still supply a complete list. Keep newer replies and
// never drop chats that only exist in a different window.
function mergeFullList(incoming, current, groupsOnly = false) {
    if (!current.length && !groupsOnly) return incoming;
    const byId = new Map();
    for (const session of incoming) {
        if (typeof session?.id === 'string') byId.set(session.id, session);
    }
    return current.map((stored) => {
        const update = byId.get(stored?.id);
        if (!update) return stored;
        if (groupsOnly) {
            return Object.hasOwn(update, 'groupId')
                ? { ...stored, groupId: update.groupId || null }
                : stored;
        }
        return getMessageCount(stored) > getMessageCount(update) ? stored : update;
    });
}

export function mergeSessionSaveWithCurrent(
    incomingSessions,
    currentSessions,
    mutation,
    deletedSessionIds
) {
    if (!Array.isArray(incomingSessions)) return incomingSessions;
    const current = Array.isArray(currentSessions) ? currentSessions : [];
    const { type, sessionId, deletedGroupId } = mutation || {};
    // These operations apply to the latest stored snapshot. The sender does
    // not need to clone any transcripts into the frame message.
    if (type === 'deleteSession' && sessionId) {
        return current.filter((session) => session?.id !== sessionId);
    }
    if (type === 'pruneSessions') {
        return current.filter((session) => getMessageCount(session) > 0);
    }
    if (type === 'updateSessionGroups' && deletedGroupId) {
        return current.map((session) =>
            session?.groupId === deletedGroupId ? { ...session, groupId: null } : session
        );
    }

    const incoming = removeDeletedSessionIds(incomingSessions, deletedSessionIds);
    switch (type) {
        case 'updateSessionGroups':
            if (!sessionId) return mergeFullList(incoming, current, true);
            return mergeTargetSession(incoming, current, mutation);
        case 'upsertSession':
        case 'replaceSession':
        case 'updateSessionMetadata':
            return sessionId ? mergeTargetSession(incoming, current, mutation) : current;
        default:
            return mergeFullList(incoming, current);
    }
}
