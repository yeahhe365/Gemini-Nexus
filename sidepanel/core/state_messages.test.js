import { describe, expect, it } from 'vitest';
import { CUSTOM_SELECTION_TOOLS_STORAGE_KEY } from '../../shared/settings/selection_tools.js';
import {
    createInitialRestoreMessages,
    createLocalStorageRestoreMessages,
} from './state_messages.js';

function bootMessages(localStorageData) {
    return createInitialRestoreMessages(localStorageData, {
        theme: 'system',
        language: 'en',
        appVersion: 'test',
    });
}

function findMessage(messages, action) {
    return messages.afterTabContext.find((message) => message.action === action);
}

describe('Web model lock changes', () => {
    it('forwards only the affected model values and expiry from a new availability result', () => {
        const checkedAt = Date.now();
        const state = {
            geminiWebModelAvailability: {
                accountIndex: '0',
                checkedAt,
                models: { hydrogen: false, auto: true },
            },
        };
        expect(createLocalStorageRestoreMessages(state, ['geminiWebModelAvailability'])).toEqual([
            {
                action: 'RESTORE_WEB_MODEL_LOCKS',
                payload: { values: ['hydrogen'], expiresAt: checkedAt + 600000 },
            },
        ]);
    });

    it('retains the account update and clears locks when no result matches', () => {
        expect(
            createLocalStorageRestoreMessages({ geminiAccountIndices: '3' }, [
                'geminiAccountIndices',
            ])
        ).toEqual([
            { action: 'RESTORE_ACCOUNT_INDICES', payload: '3' },
            { action: 'RESTORE_WEB_MODEL_LOCKS', payload: null },
        ]);
    });
});

describe('createInitialRestoreMessages custom selection tools', () => {
    it('restores stored custom tools on first paint', () => {
        const tools = [{ id: 'a', name: 'Summarize', prompt: 'Summarize {text}' }];
        const messages = bootMessages({ [CUSTOM_SELECTION_TOOLS_STORAGE_KEY]: tools });

        expect(findMessage(messages, 'RESTORE_CUSTOM_SELECTION_TOOLS')).toEqual({
            action: 'RESTORE_CUSTOM_SELECTION_TOOLS',
            payload: tools,
        });
    });

    it('falls back to an empty list when nothing is stored', () => {
        const messages = bootMessages({});

        expect(findMessage(messages, 'RESTORE_CUSTOM_SELECTION_TOOLS')).toEqual({
            action: 'RESTORE_CUSTOM_SELECTION_TOOLS',
            payload: [],
        });
    });

    it('falls back to an empty list for corrupt non-array values', () => {
        const messages = bootMessages({ [CUSTOM_SELECTION_TOOLS_STORAGE_KEY]: 'oops' });

        expect(findMessage(messages, 'RESTORE_CUSTOM_SELECTION_TOOLS')).toEqual({
            action: 'RESTORE_CUSTOM_SELECTION_TOOLS',
            payload: [],
        });
    });
});

describe('side panel restore order', () => {
    it('restores panel preferences before the tab and history before the model', () => {
        const { beforeTabContext, afterTabContext } = bootMessages({});
        expect(beforeTabContext.map((message) => message.action)).toEqual([
            'RESTORE_CONNECTION_SETTINGS',
            'RESTORE_SIDEBAR_BEHAVIOR',
            'RESTORE_SIDEBAR_EXPANDED',
            'RESTORE_CONTEXT_SETTINGS',
            'RESTORE_SIDE_PANEL_SCOPE',
        ]);
        expect(afterTabContext.slice(0, 4).map((message) => message.action)).toEqual([
            'RESTORE_GROUPS',
            'RESTORE_SESSIONS',
            'RESTORE_SHORTCUTS',
            'RESTORE_MODEL',
        ]);
        expect(afterTabContext.slice(-3)).toEqual([
            { action: 'RESTORE_APP_VERSION', payload: 'test' },
            { action: 'RESTORE_LANGUAGE', payload: 'en' },
            { action: 'RESTORE_THEME', payload: 'system' },
        ]);
    });

    it('coalesces related changes and sends only affected values in restore order', () => {
        const data = {
            geminiSidebarExpanded: false,
            geminiContextMode: 'recent',
            geminiContextRecentTurns: 7,
            geminiTextSelectionEnabled: false,
        };
        const keys = [
            'geminiTextSelectionEnabled',
            'unknown',
            'geminiContextRecentTurns',
            'geminiSidebarExpanded',
            'geminiContextMode',
            'geminiTheme',
            'geminiTheme',
        ];
        expect(createLocalStorageRestoreMessages(data, keys)).toEqual([
            { action: 'RESTORE_THEME', payload: 'system' },
            { action: 'RESTORE_SIDEBAR_EXPANDED', payload: false },
            { action: 'RESTORE_CONTEXT_SETTINGS', payload: { mode: 'recent', recentTurns: 7 } },
            { action: 'RESTORE_TEXT_SELECTION', payload: false },
        ]);
    });

    it('uses the tab default for legacy scopes on startup and live restore', () => {
        const data = { geminiSidePanelScope: 'legacy' };
        const scope = { action: 'RESTORE_SIDE_PANEL_SCOPE', payload: 'remembered_tabs' };
        expect(bootMessages(data).beforeTabContext).toContainEqual(scope);
        expect(createLocalStorageRestoreMessages(data, ['geminiSidePanelScope'])).toEqual([scope]);
    });

    it('discards malformed tool lists during live updates as well as startup', () => {
        const data = { [CUSTOM_SELECTION_TOOLS_STORAGE_KEY]: 'oops' };
        expect(
            createLocalStorageRestoreMessages(data, [CUSTOM_SELECTION_TOOLS_STORAGE_KEY])
        ).toEqual([{ action: 'RESTORE_CUSTOM_SELECTION_TOOLS', payload: [] }]);
    });
});
