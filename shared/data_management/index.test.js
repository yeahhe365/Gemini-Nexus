import { describe, expect, it } from 'vitest';
import { serializeSessionForExport } from '../../sandbox/core/session_export.js';
import { createDefaultMcpServer } from '../settings/connection.js';

import {
    buildHistoryExportPayload,
    buildSettingsExportPayload,
    mergeImportedRecords,
    buildHistoryImportStorageUpdate,
    buildSettingsImportStorageUpdate,
    normalizeHistoryImportPayload,
    normalizeSettingsImportPayload,
} from './index.js';

describe('data management helpers', () => {
    it('exports history without live session context', () => {
        const payload = buildHistoryExportPayload(
            {
                geminiSessions: [{ id: 'chat-1', context: { token: 'secret' }, messages: [] }],
                geminiGroups: [{ id: 'group-1', title: 'Work' }],
            },
            '2026-05-24T00:00:00.000Z'
        );

        expect(payload).toEqual({
            type: 'GeminiNexus-History',
            version: 1,
            exportedAt: '2026-05-24T00:00:00.000Z',
            history: [{ id: 'chat-1', context: null, messages: [] }],
            groups: [{ id: 'group-1', title: 'Work' }],
        });
    });

    it('redacts API keys and sensitive MCP headers from settings exports', () => {
        const payload = buildSettingsExportPayload({
            geminiApiKey: 'gemini-key',
            geminiOpenaiApiKey: 'openai-key',
            geminiDeepseekApiKey: 'deepseek-key',
            geminiTheme: 'dark',
            geminiMcpServers: [
                {
                    id: 'srv',
                    headers: {
                        Authorization: 'Bearer local',
                        'X-Trace': 'ok',
                        'api-key': 'secret',
                    },
                    env: { TOKEN: 'secret' },
                    auth: { type: 'bearer', token: 'secret' },
                },
            ],
        });

        expect(payload.settings).not.toHaveProperty('geminiApiKey');
        expect(payload.settings).not.toHaveProperty('geminiOpenaiApiKey');
        expect(payload.settings).not.toHaveProperty('geminiDeepseekApiKey');
        expect(payload.settings.geminiTheme).toBe('dark');
        expect(payload.settings.geminiMcpServers[0]).toEqual(
            expect.objectContaining({
                headers: { 'X-Trace': 'ok' },
                env: {},
                auth: { type: 'bearer' },
            })
        );
    });

    it('normalizes import payloads and filters settings keys to the allowlist', () => {
        expect(
            normalizeHistoryImportPayload({
                type: 'GeminiNexus-History',
                history: [{ id: 'chat-1' }],
            })
        ).toEqual({ sessions: [{ id: 'chat-1' }], groups: [] });

        expect(
            normalizeSettingsImportPayload({
                type: 'GeminiNexus-Settings',
                settings: {
                    geminiTheme: 'light',
                    unrelated: 'ignored',
                },
            })
        ).toEqual({ geminiTheme: 'light' });
    });

    it.each([
        { settings: [] },
        { settings: 'broken' },
        { settings: { geminiMcpServers: {} } },
        { settings: { geminiMcpServers: [null] } },
        { settings: { geminiMcpServers: [{ name: 10 }] } },
        { settings: { geminiMcpServers: [{ url: {} }] } },
        { settings: { geminiMcpServers: [{ transport: [] }] } },
    ])('rejects malformed settings before restoring the connection form for %j', (data) => {
        expect(() =>
            buildSettingsImportStorageUpdate({ type: 'GeminiNexus-Settings', ...data })
        ).toThrow(/invalid/i);
    });

    it('accepts built-in settings exports and legacy servers without an id', () => {
        const settings = {
            geminiMcpServers: [
                createDefaultMcpServer('local'),
                { name: 'Other', transport: 'sse' },
            ],
            geminiMcpActiveServerId: 'local',
        };
        expect(buildSettingsImportStorageUpdate(buildSettingsExportPayload(settings))).toEqual(
            settings
        );
    });

    it('does not import settings secrets from external files', () => {
        expect(
            normalizeSettingsImportPayload({
                type: 'GeminiNexus-Settings',
                settings: {
                    geminiApiKey: 'official-secret',
                    geminiOpenaiApiKey: 'openai-secret',
                    geminiAnthropicApiKey: 'anthropic-secret',
                    geminiMcpServers: [
                        {
                            headers: {
                                Authorization: 'Bearer token',
                                'X-Workspace': 'docs',
                            },
                            env: { API_TOKEN: 'secret' },
                            auth: { type: 'bearer', token: 'secret' },
                        },
                    ],
                },
            })
        ).toEqual({
            geminiMcpServers: [
                {
                    headers: { 'X-Workspace': 'docs' },
                    env: {},
                    auth: { type: 'bearer' },
                },
            ],
        });
    });

    it('merges imported records without replacing existing ids', () => {
        expect(
            mergeImportedRecords(
                [{ id: 'existing', title: 'A' }],
                [
                    { id: 'existing', title: 'Imported A' },
                    { id: 'new', title: 'B' },
                ]
            )
        ).toEqual([
            { id: 'existing', title: 'A' },
            { id: 'new', title: 'B' },
        ]);
    });

    it('builds history and settings import storage updates', () => {
        expect(
            buildHistoryImportStorageUpdate(
                {
                    type: 'GeminiNexus-History',
                    history: [{ id: 'new-session' }],
                    groups: [{ id: 'new-group' }],
                },
                {
                    geminiSessions: [{ id: 'existing-session' }],
                    geminiGroups: [{ id: 'existing-group' }],
                    geminiDeletedSessionIds: { 'new-session': 1, other: 2 },
                }
            )
        ).toEqual({
            geminiSessions: [{ id: 'existing-session' }, { id: 'new-session' }],
            geminiGroups: [{ id: 'existing-group' }, { id: 'new-group' }],
            geminiDeletedSessionIds: { other: 2 },
        });

        expect(
            buildSettingsImportStorageUpdate({
                type: 'GeminiNexus-Settings',
                settings: { geminiTheme: 'dark', unknown: true },
            })
        ).toEqual({ geminiTheme: 'dark' });
    });

    it('keeps the first copy of each chat and group in a backup and ignores unusable IDs', () => {
        const chat = { id: 'chat', title: 'First' };
        const group = { id: 'work', title: 'Work' };
        const update = buildHistoryImportStorageUpdate(
            {
                type: 'GeminiNexus-History',
                history: [chat, { ...chat, title: 'Duplicate' }, { id: 1 }, { id: '  ' }],
                groups: [group, { ...group, title: 'Duplicate' }, { id: 2 }],
            },
            { geminiDeletedSessionIds: { chat: 1, 1: 2 } }
        );
        expect(update).toEqual({
            geminiSessions: [chat],
            geminiGroups: [group],
            geminiDeletedSessionIds: { 1: 2 },
        });
    });

    it('imports a single exported chat with a legacy image and protocol-only messages exactly once', () => {
        const payload = serializeSessionForExport({
            id: 'chat',
            title: 'Notes',
            messages: [
                { role: 'user', image: 'data:image/png;base64,AAAA' },
                { role: 'ai', officialContent: { parts: [{ functionCall: {} }] } },
                { role: 'user', text: '', officialContent: { parts: [{ functionResponse: {} }] } },
            ],
        });
        const restored = buildHistoryImportStorageUpdate(payload, {
            geminiDeletedSessionIds: { chat: 5, other: 1 },
        });
        expect(restored).toEqual({
            geminiSessions: [payload.session],
            geminiGroups: [],
            geminiDeletedSessionIds: { other: 1 },
        });
        expect(buildHistoryImportStorageUpdate(payload, restored)).toEqual(restored);
    });

    it('fills empty chats and missing group names without overwriting local messages or metadata', () => {
        const stored = {
            geminiSessions: [
                { id: 'full', title: 'Local', messages: [{ role: 'user', text: 'Keep me' }] },
                { id: 'empty', title: 'Pinned', isPinned: true, groupId: 'work', messages: [] },
            ],
            geminiGroups: [{ id: 'work', title: 'Local work' }],
        };
        const messages = [{ role: 'ai', text: 'Recovered' }];
        const payload = {
            type: 'GeminiNexus-History',
            history: [
                { id: 'full', messages },
                { id: 'empty', title: 'Imported', messages },
                { id: 'new', messages: [] },
                { id: 'new', messages },
                { id: 'new', messages: [{ role: 'user', text: 'Later copy' }] },
            ],
            groups: [
                { id: 'work', title: 'Backup' },
                { id: 'other' },
                { id: 'other', title: 'Also work' },
            ],
        };
        const update = buildHistoryImportStorageUpdate(payload, stored);
        expect(update.geminiSessions).toEqual([
            stored.geminiSessions[0],
            { ...stored.geminiSessions[1], messages },
            { id: 'new', messages },
        ]);
        expect(update.geminiGroups).toEqual([
            stored.geminiGroups[0],
            { id: 'other', title: 'Also work' },
        ]);
        expect(stored.geminiSessions[1].messages).toEqual([]);
        expect(buildHistoryImportStorageUpdate(payload, update)).toEqual(update);
    });

    it.each([
        { type: 'GeminiNexus-Chat', session: { id: 'one', messages: [] } },
        { type: 'GeminiNexus-History', history: [{ id: 7 }, null] },
        { type: 'GeminiNexus-History', history: [], groups: {} },
        { type: 'GeminiNexus-History', history: [{ id: 'one', messages: 'broken' }] },
        { type: 'GeminiNexus-History', history: [{ id: 'one', messages: [null] }] },
        {
            type: 'GeminiNexus-History',
            history: [{ id: 'one', messages: [{ role: 'ai', text: {} }] }],
        },
    ])('rejects malformed history before storage changes for %j', (payload) => {
        expect(() => buildHistoryImportStorageUpdate(payload)).toThrow(/invalid/i);
    });

    it('imports the active Gemini choices from a legacy backup without overwriting newer keys', () => {
        const restore = (settings) =>
            buildSettingsImportStorageUpdate({ type: 'GeminiNexus-Settings', settings });
        const legacy = {
            geminiUseOfficialApi: true,
            geminiModel: 'gemini-4-carbon',
            geminiToolbarProvider: 'web',
            geminiToolbarModel: 'argon',
        };
        expect(restore(legacy)).toEqual({
            ...legacy,
            geminiOfficialSelectedModel: 'gemini-4-carbon',
            geminiToolbarWebSelectedModel: 'argon',
        });
        const current = {
            ...legacy,
            geminiOfficialSelectedModel: 'gemini-4-neon',
            geminiToolbarWebSelectedModel: 'hydrogen',
        };
        expect(restore(current)).toEqual(current);
        expect(restore({ geminiProvider: 'openai', geminiModel: 'stale' })).toEqual({
            geminiProvider: 'openai',
            geminiModel: 'stale',
        });
    });
});
