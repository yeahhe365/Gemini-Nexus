import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebCapabilitiesHandler } from './web_capabilities_handler.js';
import { getConnectionSettings } from '../../managers/session/settings_store.js';
import { listWebCapabilities } from '../../../services/providers/web_capabilities.js';

vi.mock('../../managers/session/settings_store.js', () => ({
    getConnectionSettings: vi.fn(),
}));
vi.mock('../../../services/providers/web_capabilities.js', () => ({
    listWebCapabilities: vi.fn(),
}));

describe('WebCapabilitiesHandler', () => {
    let authManager;
    let handler;
    let stored;

    beforeEach(() => {
        vi.clearAllMocks();
        stored = {
            geminiWebModelCatalogByAccount: { '0': [{ value: 'old', supported: true }] },
            geminiWebSkillsByAccount: { '0': [{ id: 'old-skill', name: 'old-skill', enabled: true }] },
            geminiWebCapabilitiesUpdatedAtByAccount: {},
        };
        globalThis.chrome = {
            runtime: {
                id: 'test-extension',
                getURL: (path) => 'chrome-extension://test-extension/' + path,
            },
            storage: {
                local: {
                    get: vi.fn(async () => stored),
                    set: vi.fn(async (update) => {
                        stored = { ...stored, ...update };
                    }),
                },
            },
        };
        getConnectionSettings.mockResolvedValue({ provider: 'web', webAccountIndex: '0' });
        authManager = {
            ensureInitialized: vi.fn(async () => {}),
            getOrFetchContext: vi.fn(async (accountIndex) => ({
                atValue: 'at-' + accountIndex,
                blValue: 'bl-' + accountIndex,
                authUser: accountIndex,
            })),
            clearContext: vi.fn(async () => {}),
        };
        handler = new WebCapabilitiesHandler(authManager);
    });

    it('rejects requests from ordinary web pages', () => {
        const sendResponse = vi.fn();
        expect(
            handler.handle(
                { action: 'REFRESH_WEB_CAPABILITIES' },
                { id: 'test-extension', url: 'https://example.com/' },
                sendResponse
            )
        ).toBe(false);
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({ ok: false, action: 'WEB_CAPABILITIES_REFRESH_RESULT' })
        );
        expect(listWebCapabilities).not.toHaveBeenCalled();
    });

    it('refreshes and persists the selected account model and Skills directories', async () => {
        listWebCapabilities.mockResolvedValue({
            models: [
                { value: '0123456789abcdef', label: '4 Carbon', mode: 8, supported: true },
            ],
            skills: [{ id: 'skill-1', name: 'generate-fresh-ideas', enabled: true }],
            skillsError: null,
        });
        const sendResponse = vi.fn();
        expect(
            handler.handle(
                { action: 'REFRESH_WEB_CAPABILITIES' },
                {
                    id: 'test-extension',
                    url: 'chrome-extension://test-extension/sandbox/index.html',
                },
                sendResponse
            )
        ).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(authManager.getOrFetchContext).toHaveBeenCalledWith('0');
        expect(listWebCapabilities).toHaveBeenCalledWith(
            expect.objectContaining({ authUser: '0' })
        );
        expect(stored.geminiWebModelCatalogByAccount['0'][0].label).toBe('4 Carbon');
        expect(stored.geminiWebSkillsByAccount['0'][0].name).toBe('generate-fresh-ideas');
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                ok: true,
                modelCount: 1,
                skillCount: 1,
            })
        );
    });

    it('refreshes credentials once after a stale batch token response', async () => {
        listWebCapabilities
            .mockRejectedValueOnce(new Error('WEB_RPC_HTTP_400: stale token'))
            .mockResolvedValueOnce({
                models: [
                    { value: '0123456789abcdef', label: '4 Hydrogen', mode: 1, supported: true },
                ],
                skills: [],
                skillsError: null,
            });
        const sendResponse = vi.fn();
        handler.handle(
            { action: 'REFRESH_WEB_CAPABILITIES' },
            {
                id: 'test-extension',
                url: 'chrome-extension://test-extension/sandbox/index.html',
            },
            sendResponse
        );
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(authManager.clearContext).toHaveBeenCalledWith('0');
        expect(authManager.getOrFetchContext).toHaveBeenCalledTimes(2);
        expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    });

    it('keeps previously cached Skills when the Skills RPC is partially unavailable', async () => {
        listWebCapabilities.mockResolvedValue({
            models: [
                { value: '0123456789abcdef', label: '4 Hydrogen', mode: 1, supported: true },
            ],
            skills: null,
            skillsError: 'temporary RPC error',
        });
        const sendResponse = vi.fn();
        handler.handle(
            { action: 'REFRESH_WEB_CAPABILITIES' },
            {
                id: 'test-extension',
                url: 'chrome-extension://test-extension/sandbox/index.html',
            },
            sendResponse
        );
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(stored.geminiWebSkillsByAccount['0'][0].id).toBe('old-skill');
        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({ ok: true, skillsWarning: 'temporary RPC error' })
        );
    });
});
