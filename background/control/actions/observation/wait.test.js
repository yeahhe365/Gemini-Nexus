// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ObservationActions } from './index.js';
import { WaitActions, globToRegExp } from './wait.js';

describe('ObservationActions waitFor', () => {
    it('waits for any requested text and returns the matched text', async () => {
        const connection = {
            sendCommand: vi.fn(() => Promise.resolve({ result: { value: 'Dashboard' } })),
        };
        const actions = new ObservationActions(connection, {}, {});

        const result = await actions.waitFor({ text: ['Dashboard', 'Home'], timeout: 750 });

        expect(connection.sendCommand).toHaveBeenCalledWith(
            'Runtime.evaluate',
            expect.objectContaining({
                awaitPromise: true,
                returnByValue: true,
            })
        );
        expect(result).toBe('Found text: Dashboard');
    });
});

describe('waitFor rendered page text', () => {
    function createPage() {
        const hidden = document.createElement('span');
        hidden.hidden = true;
        hidden.textContent = 'Completed';
        document.body.replaceChildren(hidden);
        // jsdom has no renderer. Model the two Chromium visibility APIs while
        // exercising the real injected observer and its cleanup.
        Object.defineProperty(document.body, 'innerText', {
            configurable: true,
            get: () => (hidden.hidden ? '' : hidden.textContent),
        });
        document.body.checkVisibility = () => true;
        hidden.checkVisibility = () => !hidden.hidden && hidden.style.opacity !== '0';
        const connection = {
            sendCommand: async (_, { expression }) => {
                const value = await new Function(`return (${expression})`)();
                return { result: { value } };
            },
        };
        return { actions: new WaitActions(connection, {}, {}), hidden };
    }

    it('ignores hidden content even on an otherwise empty page', async () => {
        const { actions } = createPage();
        expect(await actions.waitFor({ text: 'Completed', timeout: 25 })).toContain('Timed out');
    });

    it('ignores fully transparent text included in innerText', async () => {
        const { actions, hidden } = createPage();
        hidden.hidden = false;
        hidden.style.opacity = '0';
        expect(await actions.waitFor({ text: 'Completed', timeout: 25 })).toContain('Timed out');
    });

    it('detects an existing element becoming visible without a text change', async () => {
        const { actions, hidden } = createPage();
        const pending = actions.waitFor({ text: 'Completed', timeout: 500 });
        hidden.hidden = false;
        expect(await pending).toBe('Found text: Completed');
    });
});

describe('globToRegExp', () => {
    it('treats * as a greedy match including slashes', () => {
        const re = globToRegExp('https://example.com/*');
        expect(re.test('https://example.com/foo/bar')).toBe(true);
        expect(re.test('https://other.com/foo')).toBe(false);
    });

    it('escapes regex specials', () => {
        const re = globToRegExp('example.com/success');
        expect(re.test('example.com/success')).toBe(true);
        expect(re.test('exampleXcom/success')).toBe(false);
    });
});

describe('WaitActions.waitForUrl', () => {
    it('matches immediately when the current URL already fits the glob', async () => {
        const waitHelper = {
            _getCurrentUrl: vi.fn(() => Promise.resolve('https://example.com/success')),
        };
        const actions = new WaitActions({}, {}, waitHelper);

        const result = await actions.waitForUrl({ url: 'https://example.com/*', timeout: 500 });

        expect(result).toBe('URL matched: https://example.com/success');
        expect(waitHelper._getCurrentUrl).toHaveBeenCalledTimes(1);
    });

    it('times out when the URL never matches', async () => {
        const waitHelper = {
            _getCurrentUrl: vi.fn(() => Promise.resolve('https://example.com/loading')),
        };
        const actions = new WaitActions({}, {}, waitHelper);

        const result = await actions.waitForUrl({ url: '*/done', timeout: 200 });

        expect(result).toMatch(/Timed out/);
        expect(result).toContain('*/done');
    });

    it('errors on a missing pattern', async () => {
        const actions = new WaitActions({}, {}, {});
        const result = await actions.waitForUrl({ timeout: 100 });
        expect(result).toMatch(/Error/);
    });
});

describe('WaitActions.waitForLoadState', () => {
    it('enables the Page domain and waits for the requested event', async () => {
        const connection = { sendCommand: vi.fn(() => Promise.resolve({})) };
        const waitHelper = { _waitForEvent: vi.fn(() => Promise.resolve(true)) };
        const actions = new WaitActions(connection, {}, waitHelper);

        const result = await actions.waitForLoadState({ state: 'load', timeout: 500 });

        expect(connection.sendCommand).toHaveBeenCalledWith('Page.enable', {});
        const [matcher] = waitHelper._waitForEvent.mock.calls[0];
        expect(matcher('Page.loadEventFired')).toBe(true);
        expect(matcher('Page.domContentEventFired')).toBe(false);
        expect(result).toBe('Reached load state');
    });

    it('targets domContentEventFired for the domcontentloaded state', async () => {
        const connection = { sendCommand: vi.fn(() => Promise.resolve({})) };
        const waitHelper = { _waitForEvent: vi.fn(() => Promise.resolve(false)) };
        const actions = new WaitActions(connection, {}, waitHelper);

        const result = await actions.waitForLoadState({ state: 'domcontentloaded', timeout: 200 });

        const [matcher] = waitHelper._waitForEvent.mock.calls[0];
        expect(matcher('Page.domContentEventFired')).toBe(true);
        expect(result).toMatch(/Timed out/);
    });
});

describe('WaitActions.waitForTimeout', () => {
    it('waits the requested duration and reports it', async () => {
        const actions = new WaitActions({}, {}, {});
        const start = Date.now();
        const result = await actions.waitForTimeout({ timeout: 120 });
        expect(Date.now() - start).toBeGreaterThanOrEqual(110);
        expect(result).toBe('Waited 120ms');
    });

    it('caps absurd timeouts at 30 seconds', async () => {
        vi.useFakeTimers();
        try {
            const actions = new WaitActions({}, {}, {});
            const pending = actions.waitForTimeout({ timeout: 9_999_999 });
            await vi.advanceTimersByTimeAsync(30_010);
            expect(await pending).toBe('Waited 30000ms');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('WaitActions load state checks', () => {
    it.each([
        ['load', 'complete'],
        ['domcontentloaded', 'interactive'],
        ['domcontentloaded', 'complete'],
    ])('returns immediately for %s on an already %s document', async (state, ready) => {
        const connection = {
            sendCommand: vi.fn(async () => ({ result: { value: ready } })),
        };
        const waitHelper = { _waitForEvent: vi.fn() };
        const action = new WaitActions(connection, {}, waitHelper);
        expect(await action.waitForLoadState({ state })).toBe(`Reached ${state} state`);
        expect(waitHelper._waitForEvent).not.toHaveBeenCalled();
    });

    it('does not count a parsed document as fully loaded', async () => {
        const connection = {
            sendCommand: vi.fn(async () => ({ result: { value: 'interactive' } })),
        };
        const waitHelper = { _waitForEvent: vi.fn().mockResolvedValue(false) };
        const action = new WaitActions(connection, {}, waitHelper);
        expect(await action.waitForLoadState({ state: 'load' })).toContain('Timed out');
        expect(waitHelper._waitForEvent).toHaveBeenCalledOnce();
    });

    it('keeps a load event received during the document check and cleans up', async () => {
        const connection = {
            addListener: vi.fn(),
            removeListener: vi.fn(),
            sendCommand: vi.fn(async (method) => {
                if (method === 'Runtime.evaluate') {
                    connection.addListener.mock.calls[0][0]('Page.loadEventFired');
                    return { result: { value: 'loading' } };
                }
            }),
        };
        const waitHelper = { _waitForEvent: vi.fn() };
        const action = new WaitActions(connection, {}, waitHelper);
        expect(await action.waitForLoadState({})).toBe('Reached load state');
        expect(waitHelper._waitForEvent).not.toHaveBeenCalled();
        expect(connection.removeListener).toHaveBeenCalledWith(
            connection.addListener.mock.calls[0][0]
        );
    });
});

describe('WaitActions cancellation', () => {
    it.each([
        ['waitForTimeout', {}],
        ['waitForUrl', { url: '*/done' }],
        ['waitForLoadState', { state: 'load' }],
        ['waitFor', { text: 'Pending' }],
    ])('interrupts %s promptly and clears pending work', async (method, args) => {
        vi.useFakeTimers();
        try {
            let cancelled = false;
            const listeners = new Set();
            const connection = {
                attached: true,
                isActionCancelled: () => cancelled,
                addListener: vi.fn((fn) => listeners.add(fn)),
                removeListener: (fn) => listeners.delete(fn),
                sendCommand: async (name, params) => {
                    if (name !== 'Runtime.evaluate') return {};
                    if (params.expression === 'document.readyState')
                        return { result: { value: 'loading' } };
                    if (!params.awaitPromise)
                        return { result: { value: 'https://example.org/loading' } };
                    document.body.checkVisibility = () => false;
                    const value = await new Function(`return (${params.expression})`)();
                    return { result: { value } };
                },
            };
            const actions = new WaitActions(connection, {});
            const pending = actions[method]({ ...args, timeout: 30000 });
            const outcome = expect(pending).rejects.toThrow('Wait cancelled');
            await vi.advanceTimersByTimeAsync(230);
            if (method === 'waitForLoadState') {
                // One temporary listener across the readyState read, then a
                // single persistent listener across all cancellation polls.
                expect(connection.addListener).toHaveBeenCalledTimes(2);
                expect(listeners.size).toBe(1);
            }
            cancelled = true;
            await vi.advanceTimersByTimeAsync(105);
            await outcome;
            expect(listeners.size).toBe(0);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });
});
