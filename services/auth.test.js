import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    fetchGoogleAccounts,
    fetchRequestParams,
    parseGoogleAccountsResponse,
    probeGeminiAccounts,
} from './auth.js';

describe('Google account discovery', () => {
    afterEach(() => {
        delete globalThis.chrome;
    });
    it('parses Chromium’s base64-encoded ListAccounts protobuf response', () => {
        const textBytes = (value) => [...new TextEncoder().encode(value)];
        const account = [
            0x12,
            10,
            ...textBytes('First User'),
            0x1a,
            17,
            ...textBytes('first@example.com'),
            0x52,
            6,
            ...textBytes('gaia-0'),
        ];
        const response = btoa(String.fromCharCode(0x0a, account.length, ...account));

        expect(parseGoogleAccountsResponse(response)).toEqual([
            {
                index: '0',
                gaiaId: 'gaia-0',
                email: 'first@example.com',
                displayName: 'First User',
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
            },
        ]);
    });

    it('parses the legacy XSSI-prefixed ListAccounts JSON response', () => {
        const account = [];
        account[2] = 'Example User';
        account[3] = 'user@example.com';
        account[4] = 'https://lh3.googleusercontent.com/avatar';
        account[9] = 1;
        account[10] = 'gaia-0';
        account[14] = 0;
        account[15] = 1;

        expect(
            parseGoogleAccountsResponse(`)]}'\n${JSON.stringify(['gaia.l.a.r', [account]])}`)
        ).toEqual([
            {
                index: '0',
                gaiaId: 'gaia-0',
                email: 'user@example.com',
                displayName: 'Example User',
                avatarUrl: 'https://lh3.googleusercontent.com/avatar',
                validSession: true,
                signedOut: false,
                verified: true,
            },
        ]);
    });

    it('prefers querying ListAccounts via an open Google tab using POST', async () => {
        const first = [];
        first[2] = 'First User';
        first[3] = 'first@example.com';
        first[10] = 'gaia-0';
        const second = [];
        second[2] = 'Second User';
        second[3] = 'second@example.com';
        second[10] = 'gaia-1';

        const executeScript = vi.fn().mockResolvedValue([
            {
                result: `)]}'\n${JSON.stringify(['gaia.l.a.r', [first, second]])}`,
            },
        ]);
        const query = vi.fn().mockResolvedValue([
            { id: 10, url: 'https://www.google.com/', discarded: false },
            { id: 11, url: 'https://gemini.google.com/app', discarded: false },
        ]);
        globalThis.chrome = {
            tabs: { query },
            scripting: { executeScript },
        };
        global.fetch = vi.fn();

        await expect(fetchGoogleAccounts()).resolves.toEqual([
            {
                index: '0',
                gaiaId: 'gaia-0',
                email: 'first@example.com',
                displayName: 'First User',
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
            },
            {
                index: '1',
                gaiaId: 'gaia-1',
                email: 'second@example.com',
                displayName: 'Second User',
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
            },
        ]);
        expect(executeScript).toHaveBeenCalledWith(
            expect.objectContaining({
                target: { tabId: 11 },
                world: 'MAIN',
                args: ['https://accounts.google.com/ListAccounts?gpsia=1&source=ogb&json=standard'],
            })
        );
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('fetches accounts with POST when no Google tab is available', async () => {
        const account = [];
        account[3] = 'user@example.com';
        account[10] = 'gaia-0';
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            text: () => Promise.resolve(JSON.stringify(['gaia.l.a.r', [account]])),
        });

        await expect(fetchGoogleAccounts()).resolves.toEqual([
            {
                index: '0',
                gaiaId: 'gaia-0',
                email: 'user@example.com',
                displayName: null,
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
            },
        ]);
        expect(global.fetch).toHaveBeenCalledWith(
            'https://accounts.google.com/ListAccounts?json=standard&laf=b64bin',
            {
                method: 'POST',
                credentials: 'include',
            }
        );
    });
});

describe('fetchRequestParams', () => {
    it('extracts current Gemini web request tokens from logged-in HTML', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            text: () =>
                Promise.resolve(
                    '<html lang="zh-CN"><script>{"SNlM0e":"at-token","cfb2h":"boq_assistant-bard-web-server_20260511.16_p5","FdrFJe":"3956664217185504700","qKIAYe":"feeds/upload-dynamic","Ylro7b":"client-pctx-token"}</script><div data-index="2"></div></html>'
                ),
        });

        expect(await fetchRequestParams('2')).toEqual({
            atValue: 'at-token',
            blValue: 'boq_assistant-bard-web-server_20260511.16_p5',
            fSid: '3956664217185504700',
            locale: 'zh-CN',
            authUserIndex: '2',
            email: null,
            gaiaId: null,
            uploadPushId: 'feeds/upload-dynamic',
            uploadClientPctx: 'client-pctx-token',
        });
        expect(global.fetch).toHaveBeenCalledWith('https://gemini.google.com/u/2/app', {
            method: 'GET',
            credentials: 'include',
        });
    });

    it('prefers the /u/<index>/ response URL over unrelated data-index attributes in HTML', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            url: 'https://gemini.google.com/u/1/app',
            text: () =>
                Promise.resolve(
                    '<html lang="en"><script>{"SNlM0e":"at-1","cfb2h":"bl-1","FdrFJe":"fsid-1"}</script><div data-index="0"></div></html>'
                ),
        });

        const params = await fetchRequestParams('1');
        expect(params.authUserIndex).toBe('1');
    });

    it('rejects HTML that no longer exposes required Web request tokens', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            text: () => Promise.resolve('<html><script>{"SNlM0e":"at-token"}</script></html>'),
        });

        await expect(fetchRequestParams('0')).rejects.toThrow(
            'Gemini Web request tokens unavailable for account 0: blValue, fSid'
        );
    });

    it('probes sequential Gemini /u/<index>/app pages and stops when redirected back to account 0', async () => {
        global.fetch = vi.fn().mockImplementation(async (url) => {
            if (url === 'https://gemini.google.com/app') {
                return {
                    url: 'https://gemini.google.com/app',
                    text: () =>
                        Promise.resolve(
                            '<html lang="en"><script>{"SNlM0e":"at-0","cfb2h":"bl-0","FdrFJe":"fsid-0","oPEP7c":"first@example.com","S06Grb":"gaia-0"}</script><div data-index="0"></div></html>'
                        ),
                };
            }
            if (url === 'https://gemini.google.com/u/1/app') {
                return {
                    url: 'https://gemini.google.com/u/1/app',
                    text: () =>
                        Promise.resolve(
                            '<html lang="en"><script>{"SNlM0e":"at-1","cfb2h":"bl-1","FdrFJe":"fsid-1","oPEP7c":"second@example.com","S06Grb":"gaia-1"}</script><div data-index="1"></div></html>'
                        ),
                };
            }
            return {
                url: 'https://gemini.google.com/app',
                text: () =>
                    Promise.resolve(
                        '<html lang="en"><script>{"SNlM0e":"at-0","cfb2h":"bl-0","FdrFJe":"fsid-0","oPEP7c":"first@example.com","S06Grb":"gaia-0"}</script></html>'
                    ),
            };
        });

        await expect(probeGeminiAccounts(5)).resolves.toEqual([
            {
                index: '0',
                gaiaId: 'gaia-0',
                email: 'first@example.com',
                displayName: null,
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
                geminiAvailable: true,
            },
            {
                index: '1',
                gaiaId: 'gaia-1',
                email: 'second@example.com',
                displayName: null,
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
                geminiAvailable: true,
            },
        ]);
    });
});
