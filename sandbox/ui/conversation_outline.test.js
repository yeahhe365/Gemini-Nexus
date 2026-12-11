// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import {
    buildConversationOutlineTurns,
    findActiveConversationTurn,
} from './conversation_outline.js';

describe('conversation outline', () => {
    it('builds one outline entry for each real user turn', () => {
        const turns = buildConversationOutlineTurns({
            id: 'session-1',
            messages: [
                { role: 'user', text: '# First question\nMore detail' },
                { role: 'ai', text: 'First answer' },
                { role: 'user', kind: 'tool-output', text: '[Tool Output: search]\n...' },
                { role: 'ai', text: 'Tool narration' },
                { role: 'user', text: 'Second question' },
                { role: 'ai', text: 'Second answer' },
            ],
        });

        expect(turns).toEqual([
            expect.objectContaining({ number: 1, messageIndex: 0, title: 'First question' }),
            expect.objectContaining({ number: 2, messageIndex: 4, title: 'Second question' }),
        ]);
    });

    it('marks the newest turn while the current session is generating', () => {
        const turns = buildConversationOutlineTurns(
            {
                id: 'session-1',
                messages: [
                    { role: 'user', text: 'First' },
                    { role: 'ai', text: 'Answer' },
                    { role: 'user', text: 'Second' },
                ],
            },
            { isGenerating: true, generatingSessionId: 'session-1' }
        );

        expect(turns[0].isGenerating).toBe(false);
        expect(turns[1].isGenerating).toBe(true);
    });

    it('finds the last turn whose anchor is above the reading threshold', () => {
        document.body.innerHTML = '<div id="history"></div>';
        const history = document.getElementById('history');
        Object.defineProperty(history, 'scrollTop', { value: 160, writable: true });
        const first = document.createElement('div');
        first.className = 'msg';
        first.dataset.sessionMessageIndex = '0';
        Object.defineProperty(first, 'offsetTop', { value: 20 });
        const second = document.createElement('div');
        second.className = 'msg';
        second.dataset.sessionMessageIndex = '2';
        Object.defineProperty(second, 'offsetTop', { value: 220 });
        history.append(first, second);

        const active = findActiveConversationTurn(
            [
                { messageIndex: 0, number: 1 },
                { messageIndex: 2, number: 2 },
            ],
            history,
            20
        );

        expect(active.number).toBe(1);
    });
});
