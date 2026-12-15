import { afterEach, describe, expect, it, vi } from 'vitest';
import { withHistoryWriteLock } from './history_lock.js';

describe('history writes', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('uses the same origin-wide lock for every writer', async () => {
        const request = vi.fn(async (_name, operation) => operation());
        vi.stubGlobal('navigator', { locks: { request } });
        await expect(withHistoryWriteLock(() => 1)).resolves.toBe(1);
        await expect(withHistoryWriteLock(() => 2)).resolves.toBe(2);
        expect(request.mock.calls.map(([name]) => name)).toEqual([
            'gemini-nexus-history',
            'gemini-nexus-history',
        ]);
    });

    it('releases the local queue after a failed write when Web Locks are unavailable', async () => {
        vi.stubGlobal('navigator', {});
        const pending = Promise.withResolvers();
        const first = withHistoryWriteLock(() => pending.promise);
        const operation = vi.fn(() => 'ok');
        const next = withHistoryWriteLock(operation);
        expect(operation).not.toHaveBeenCalled();
        pending.reject(new Error('quota'));
        await expect(first).rejects.toThrow('quota');
        await expect(next).resolves.toBe('ok');
        expect(operation).toHaveBeenCalledOnce();
    });
});
