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

function getMetadataFields(mutation) {
    if (!Array.isArray(mutation?.fields) || mutation.fields.length === 0) {
        return null;
    }

    const fields = new Set(
        mutation.fields.filter((field) => field === 'title' || field === 'isPinned')
    );
    return fields.size > 0 ? fields : null;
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

export function mergeSessionSaveWithCurrent(
    incomingSessions,
    currentSessions,
    mutation,
    deletedSessionIds
) {
    if (!Array.isArray(incomingSessions)) return incomingSessions;
    if (!Array.isArray(currentSessions)) currentSessions = [];

    const cleanIncoming = removeDeletedSessionIds(incomingSessions, deletedSessionIds);

    if (mutation?.type === 'deleteSession' && mutation.sessionId) {
        return currentSessions.filter((session) => session?.id !== mutation.sessionId);
    }

    if (
        (mutation?.type === 'upsertSession' || mutation?.type === 'replaceSession') &&
        mutation.sessionId
    ) {
        const incoming = findSession(cleanIncoming, mutation.sessionId);
        if (!incoming) return currentSessions;
        const current = findSession(currentSessions, mutation.sessionId);
        const selected =
            mutation.type === 'upsertSession'
                ? mergeNewTurn(current, incoming)
                : mergeSessionEdit(current, incoming, mutation.editBase);
        if (!selected || selected === current) return currentSessions;
        return [
            selected,
            ...currentSessions.filter((session) => session?.id !== mutation.sessionId),
        ];
    }

    if (mutation?.type === 'pruneSessions') {
        // The UI only requested removal of empty chats. A window may have saved
        // new sessions or replies since the list that triggered this cleanup.
        return currentSessions.filter((session) => getMessageCount(session) > 0);
    }

    if (mutation?.type === 'updateSessionGroups') {
        if (mutation.deletedGroupId) {
            return currentSessions.map((session) =>
                session?.groupId === mutation.deletedGroupId
                    ? { ...session, groupId: null }
                    : session
            );
        }
        if (mutation.sessionId) {
            const incoming = findSession(cleanIncoming, mutation.sessionId);
            if (!incoming) return currentSessions;
            return currentSessions.map((session) =>
                session?.id === mutation.sessionId
                    ? { ...session, groupId: incoming.groupId || null }
                    : session
            );
        }
        const incomingById = new Map(
            cleanIncoming
                .filter((session) => session && typeof session.id === 'string')
                .map((session) => [session.id, session])
        );

        return currentSessions.map((current) => {
            const incoming = incomingById.get(current?.id);
            if (!incoming || !Object.prototype.hasOwnProperty.call(incoming, 'groupId')) {
                return current;
            }
            return { ...current, groupId: incoming.groupId || null };
        });
    }

    if (mutation?.type === 'updateSessionMetadata' && mutation.sessionId) {
        const incoming = findSession(cleanIncoming, mutation.sessionId);
        if (!incoming) return currentSessions;
        const metadataFields = getMetadataFields(mutation);

        return currentSessions.map((current) => {
            if (current?.id !== mutation.sessionId) return current;
            const next = { ...current };
            if (!metadataFields || metadataFields.has('title')) {
                next.title = incoming.title || current.title;
            }
            if (!metadataFields || metadataFields.has('isPinned')) {
                next.isPinned = incoming.isPinned === true;
            }
            return next;
        });
    }

    if (currentSessions.length === 0) return cleanIncoming;

    const incomingById = new Map(
        cleanIncoming
            .filter((session) => session && typeof session.id === 'string')
            .map((session) => [session.id, session])
    );

    return currentSessions.map((current) => {
        const incoming = incomingById.get(current?.id);
        if (!incoming) return current;
        return getMessageCount(current) > getMessageCount(incoming) ? current : incoming;
    });
}
