import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_WEB_MODEL,
    getWebAccountIndex,
    getWebModelLocks,
    createWebModelLockUpdater,
    normalizeWebModel,
    createWebModelOptionMarkup,
    createWebModelOptions,
    getSupportedWebModelValues,
    getWebModelHeaderConfig,
} from './web_models.js';

describe('web model metadata', () => {
    const expected = [
        { value: 'auto', label: 'Auto' },
        { value: 'hydrogen', label: '4 Hydrogen' },
        { value: 'neon', label: '4 Neon' },
        { value: 'carbon', label: '4 Carbon' },
    ];
    it('lists all four current web choices and defaults to Auto', () => {
        expect(DEFAULT_WEB_MODEL).toBe('auto');
        expect(createWebModelOptions()).toEqual(expected);
        expect(getSupportedWebModelValues()).toEqual(expected.map(({ value }) => value));
        expect(createWebModelOptionMarkup()).toBe(
            expected
                .map(({ value, label }) => `<option value="${value}">${label}</option>`)
                .join('')
        );
    });
    it.each([
        ['', 'auto'],
        ['4-neon', 'neon'],
        ['gemini-4-carbon', 'carbon'],
        ['gemini-4-hydrogen', 'hydrogen'],
        ['argon', 'neon'],
        ['95a4c0abcba24364', 'neon'],
        ['gemini-3.1-pro', 'auto'],
        ['8c46e95b1a07cecc', 'auto'],
        ['56fdd199312815e2', 'hydrogen'],
        ['custom-api', 'custom-api'],
    ])('migrates the stored Web preference %s', (saved, expectedValue) => {
        expect(normalizeWebModel(saved)).toBe(expectedValue);
        expect(normalizeWebModel(expectedValue)).toBe(expectedValue);
    });
    it('does not support removed image-preview models through header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-3.1-flash-image-preview')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-pro-image-preview-11-2025')).toBeNull();
    });

    it('normalizes legacy model aliases through the public header lookup', () => {
        expect(getWebModelHeaderConfig('gemini-4-argon')).toEqual(getWebModelHeaderConfig('argon'));
        expect(getWebModelHeaderConfig('gemini-4')).toEqual(getWebModelHeaderConfig('argon'));
        expect(getWebModelHeaderConfig('95a4c0abcba24364')).toEqual(
            getWebModelHeaderConfig('argon')
        );
        expect(getWebModelHeaderConfig('gemini-4-hydrogen')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.8-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.7-flash')).toEqual(
            getWebModelHeaderConfig('56fdd199312815e2')
        );
        expect(getWebModelHeaderConfig('gemini-3.5-flash-lite')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('cf41b0e0dd7d53e5')).toEqual(
            getWebModelHeaderConfig('8c46e95b1a07cecc')
        );
        expect(getWebModelHeaderConfig('gemini-3.1-pro')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-3.1-pro-preview')).toEqual(
            getWebModelHeaderConfig('e6fa609c3fa255c0')
        );
        expect(getWebModelHeaderConfig('gemini-3.6-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-flash-thinking')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3.5-flash')).toBeNull();
        expect(getWebModelHeaderConfig('gemini-3.1-flash-lite')).toBeNull();
    });
});

describe('Web model availability', () => {
    it('uses the first configured account when a saved pointer outlives the account list', () => {
        const stored = {
            geminiAccountIndices: ' 7, , 2, ',
            geminiAccountPointer: 2,
            geminiWebModelAvailability: {
                accountIndex: '7',
                checkedAt: Date.now(),
                models: { neon: false },
            },
        };
        expect(getWebAccountIndex()).toBe('0');
        expect(getWebAccountIndex(stored)).toBe('7');
        expect(getWebModelLocks(stored)?.values).toEqual(['neon']);
        expect(getWebAccountIndex({ ...stored, geminiAccountPointer: 1 })).toBe('2');
        expect(getWebAccountIndex({ ...stored, geminiAccountPointer: '1' })).toBe('7');
    });

    it('limits locks to explicit denials for known models on the current account', () => {
        const checkedAt = Date.now();
        const stored = {
            geminiAccountIndices: ' 7, , 2, ',
            geminiAccountPointer: 1,
            geminiWebModelAvailability: {
                accountIndex: '2',
                checkedAt,
                models: { auto: 0, hydrogen: 'false', neon: false, other: false },
            },
        };
        expect(getWebModelLocks(stored)).toEqual({
            values: ['neon'],
            expiresAt: checkedAt + 600000,
        });
        expect(getWebModelLocks({ ...stored, geminiAccountPointer: 0 })).toBeNull();
        expect(getWebModelLocks({ ...stored, geminiAccountIndices: '3' })).toBeNull();
    });
    it('ignores absent, malformed, expired and future results', () => {
        expect(getWebModelLocks({})).toBeNull();
        const now = Date.now();
        for (const checkedAt of [undefined, '1', NaN, now - 600000, now + 600000]) {
            expect(
                getWebModelLocks({
                    geminiWebModelAvailability: {
                        accountIndex: '0',
                        checkedAt,
                        models: { hydrogen: false },
                    },
                })
            ).toBeNull();
        }
    });
    it('refreshes expiration without re-rendering the same locks and cancels stale timers', () => {
        vi.useFakeTimers();
        try {
            const apply = vi.fn();
            const update = createWebModelLockUpdater(apply);
            const result = { values: ['neon'], expiresAt: Date.now() + 300 };
            update(result);
            update({ ...result, expiresAt: Date.now() + 500 });
            vi.advanceTimersByTime(400);
            expect(apply).toHaveBeenCalledExactlyOnceWith(['neon']);
            vi.advanceTimersByTime(100);
            expect(apply).toHaveBeenLastCalledWith([]);
            update(result);
            expect(apply).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });
});
