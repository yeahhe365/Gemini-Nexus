// Both the panel and the worker can save the same edit. Only truncate the
// version the user edited, and recognize a save already made by the other writer.
export function mergeSessionEdit(current, snapshot, editBase = snapshot.editBase) {
    const next = { ...snapshot };
    delete next.editBase;
    if (!current) return editBase ? null : next;

    if (editBase) {
        const count = current.messages?.length;
        if (
            current.timestamp === next.timestamp &&
            count === next.messages.length &&
            current.messages.at(-1)?.role === 'user' &&
            current.messages.at(-1).text === next.messages.at(-1)?.text
        ) {
            return current;
        }
        if (count !== editBase.messageCount || current.timestamp !== editBase.timestamp) {
            return null;
        }
    }

    // Only editing the first question can generate a new title. A concurrent
    // explicit rename takes precedence over that automatically generated title.
    if (next.messages.length > 1 || (editBase && current.title !== editBase.title)) {
        next.title = current.title;
    }
    if (Object.hasOwn(current, 'isPinned')) next.isPinned = current.isPinned === true;
    if (Object.hasOwn(current, 'groupId')) next.groupId = current.groupId || null;
    return next;
}
