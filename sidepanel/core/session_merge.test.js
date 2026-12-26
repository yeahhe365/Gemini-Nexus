import { describe, expect, it } from 'vitest';
import { SessionManager } from '../../sandbox/core/session_manager.js';
import { mergeSessionSaveWithCurrent } from './session_merge.js';

function openPanel(sessions) {
    const panel = new SessionManager();
    panel.setSessions(structuredClone(sessions));
    return panel;
}

function session(id, groupId = 'old') {
    return {
        id,
        groupId,
        timestamp: 100,
        title: 'Original',
        messages: [{ role: 'user', text: 'Original' }],
    };
}

describe('concurrent history panels', () => {
    it('keeps the new reply, title, pin and group when an older panel sends a follow-up', () => {
        const current = [session('chat')];
        const panel = openPanel(current);
        Object.assign(current[0], {
            title: 'Renamed',
            isPinned: true,
            groupId: 'moved',
            contextSummary: { text: 'latest', sourceMessageCount: 1 },
            timestamp: 200,
        });
        current[0].messages.push({ role: 'ai', text: 'new reply' });
        panel.addMessage('chat', 'user', 'follow-up');
        const incoming = panel.getPersistableSessions();
        const mutation = { type: 'upsertSession', sessionId: 'chat' };
        const saved = mergeSessionSaveWithCurrent(incoming, current, mutation);
        expect(saved).toEqual([
            {
                ...current[0],
                timestamp: incoming[0].timestamp,
                messages: [...current[0].messages, { role: 'user', text: 'follow-up' }],
            },
        ]);
        expect(mergeSessionSaveWithCurrent(incoming, saved, mutation)).toEqual(saved);
    });

    it('keeps simultaneous attachment-only turns from different panels distinct', () => {
        const incoming = session('chat');
        const current = session('chat');
        incoming.messages.push({ role: 'user', text: '', image: ['data:image/png;base64,AAAA'] });
        current.messages.push({ role: 'user', text: '', image: ['data:image/png;base64,BBBB'] });
        const saved = mergeSessionSaveWithCurrent([incoming], [current], {
            type: 'upsertSession',
            sessionId: 'chat',
        });
        expect(saved[0].messages).toEqual([...current.messages, incoming.messages.at(-1)]);
    });

    it('does not restore a deleted chat through a later edit, move, rename, pin or follow-up', () => {
        for (const type of [
            'upsertSession',
            'replaceSession',
            'updateSessionGroups',
            'updateSessionMetadata',
        ]) {
            const keep = session('keep');
            expect(
                mergeSessionSaveWithCurrent(
                    [session('deleted')],
                    [keep],
                    {
                        type,
                        sessionId: 'deleted',
                    },
                    { deleted: 100 }
                )
            ).toEqual([keep]);
        }
    });

    it('only creates the targeted chat when storage was cleared before a panel saved', () => {
        const old = session('old');
        const fresh = session('fresh');
        expect(
            mergeSessionSaveWithCurrent([old, fresh], undefined, {
                type: 'upsertSession',
                sessionId: 'fresh',
            })
        ).toEqual([fresh]);
        for (const type of [
            'deleteSession',
            'pruneSessions',
            'updateSessionGroups',
            'updateSessionMetadata',
        ]) {
            expect(
                mergeSessionSaveWithCurrent([old], undefined, { type, sessionId: 'old' })
            ).toEqual([]);
            expect(mergeSessionSaveWithCurrent([old], [], { type, sessionId: 'old' })).toEqual([]);
        }
    });

    it('never clears an existing pin when a partial metadata update omits its value', () => {
        const current = [{ ...session('chat'), isPinned: true }];
        const saved = mergeSessionSaveWithCurrent([{ id: 'chat', title: 'Renamed' }], current, {
            type: 'updateSessionMetadata',
            sessionId: 'chat',
        });
        expect(saved).toEqual([{ ...current[0], title: 'Renamed' }]);
    });

    it('does not apply unknown fields or a missing group to an existing chat', () => {
        const current = [{ ...session('chat'), isPinned: true }];
        for (const type of ['updateSessionMetadata', 'updateSessionGroups']) {
            const saved = mergeSessionSaveWithCurrent([{ id: 'chat', title: 'Old' }], current, {
                type,
                sessionId: 'chat',
                fields: ['unknown'],
            });
            expect(saved).toEqual(current);
        }
    });

    it('merges only the requested field onto the latest stored transcript', () => {
        const current = [{ ...session('chat'), isPinned: true }];
        current[0].messages.push({ role: 'ai', text: 'Just arrived' });
        const saved = mergeSessionSaveWithCurrent([{ id: 'chat', title: 'New' }], current, {
            type: 'updateSessionMetadata',
            sessionId: 'chat',
            fields: ['title'],
        });
        expect(saved).toEqual([{ ...current[0], title: 'New' }]);
        expect(saved[0].messages).toBe(current[0].messages);
    });

    it('preserves a concurrent rename, pin and move on a valid history edit', () => {
        const current = [session('chat')];
        const panel = openPanel(current);
        const editBase = { timestamp: 100, messageCount: 1, title: 'Original' };
        panel.editUserMessageAndTruncate('chat', 0, 'Revised');
        Object.assign(current[0], { title: 'Renamed', isPinned: true, groupId: 'moved' });
        const saved = mergeSessionSaveWithCurrent(panel.getPersistableSessions(), current, {
            type: 'replaceSession',
            sessionId: 'chat',
            editBase,
        });
        expect(saved[0]).toMatchObject({
            title: 'Renamed',
            isPinned: true,
            groupId: 'moved',
            messages: [{ role: 'user', text: 'Revised' }],
        });
    });

    it('does not truncate a newer reply when the user edits an outdated copy', () => {
        const current = [session('chat')];
        const panel = openPanel(current);
        current[0].messages.push({ role: 'ai', text: 'new' });
        current[0].timestamp = 200;
        panel.editUserMessageAndTruncate('chat', 0, 'Revised');
        expect(
            mergeSessionSaveWithCurrent(panel.getPersistableSessions(), current, {
                type: 'replaceSession',
                sessionId: 'chat',
                editBase: { timestamp: 100, messageCount: 1, title: 'Original' },
            })
        ).toEqual(current);
    });

    it('moves only the selected chat and leaves a move from another panel intact', () => {
        const current = [session('first'), session('second', 'moved')];
        const saved = mergeSessionSaveWithCurrent(
            [session('first', 'new'), session('second')],
            current,
            {
                type: 'updateSessionGroups',
                sessionId: 'first',
            }
        );
        expect(saved.map((item) => item.groupId)).toEqual(['new', 'moved']);
    });

    it('ungroups all current members of the deleted group, including newly added chats', () => {
        const current = [session('first', 'moved'), session('second')];
        const saved = mergeSessionSaveWithCurrent([session('first', null)], current, {
            type: 'updateSessionGroups',
            deletedGroupId: 'old',
        });
        expect(saved.map((item) => item.groupId)).toEqual(['moved', null]);
    });
});
