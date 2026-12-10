import { describe, expect, it, vi } from 'vitest';
import { fetchGoogleAccounts, fetchRequestParams, parseGoogleAccountsResponse } from './auth.js';

describe('Google account discovery', () => {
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
        account[3] = 'user@example.com';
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
                displayName: null,
                avatarUrl: null,
                validSession: true,
                signedOut: false,
                verified: true,
            },
        ]);
    });

    it('fetches accounts with the browser Google session cookies', async () => {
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
                method: 'GET',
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

        await expect(fetchRequestParams('2')).resolves.toEqual({
            atValue: 'at-token',
            blValue: 'boq_assistant-bard-web-server_20260511.16_p5',
            fSid: '3956664217185504700',
            locale: 'zh-CN',
            authUserIndex: '2',
            uploadPushId: 'feeds/upload-dynamic',
            uploadClientPctx: 'client-pctx-token',
        });
        expect(global.fetch).toHaveBeenCalledWith('https://gemini.google.com/u/2/app', {
            method: 'GET',
            credentials: 'include',
        });
    });

    it('rejects HTML that no longer exposes required Web request tokens', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            text: () => Promise.resolve('<html><script>{"SNlM0e":"at-token"}</script></html>'),
        });

        await expect(fetchRequestParams('0')).rejects.toThrow(
            'Gemini Web request tokens unavailable for account 0: blValue, fSid'
        );
    });
});
