import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupMessageListener } from './messages.js';

describe('setupMessageListener request guard', () => {
    let messageListener;

    beforeEach(() => {
        vi.clearAllMocks();
        messageListener = null;
        globalThis.chrome = {
            tabs: {
                onRemoved: { addListener: vi.fn() },
            },
            runtime: {
                onMessage: {
                    addListener: vi.fn((listener) => {
                        messageListener = listener;
                    }),
                },
            },
        };
        setupMessageListener({}, {}, {}, {}, { getLogs: () => [] }, {});
    });

    it('drops null and non-object requests without throwing', () => {
        const sendResponse = vi.fn();

        expect(messageListener(null, {}, sendResponse)).toBe(false);
        expect(messageListener('SEND_PROMPT', {}, sendResponse)).toBe(false);
        expect(messageListener(42, {}, sendResponse)).toBe(false);
        expect(messageListener({ action: null }, {}, sendResponse)).toBe(false);
        expect(sendResponse).not.toHaveBeenCalled();
    });

    it('still routes well-formed requests', () => {
        const sendResponse = vi.fn();

        messageListener({ action: 'GET_LOGS' }, {}, sendResponse);

        expect(sendResponse).toHaveBeenCalledWith({ logs: [] });
    });
});

describe('quick ask cancellation', () => {
    let dispatch, onTabClosed, session, images;
    beforeEach(() => {
        globalThis.chrome = {
            tabs: {
                onRemoved: { addListener: (listener) => (onTabClosed = listener) },
                sendMessage: vi.fn(async () => {}),
            },
            runtime: {
                onMessage: { addListener: (listener) => (dispatch = listener) },
                sendMessage: vi.fn(async () => {}),
            },
        };
        session = {
            handleSendPrompt: vi.fn(),
            cancelCurrentRequest: vi.fn(() => true),
        };
        images = { fetchImage: vi.fn() };
        setupMessageListener(session, images, {}, {}, {}, {});
    });

    function start(tabId, request = {}) {
        return new Promise((resolve) => {
            dispatch({ action: 'QUICK_ASK', ...request }, { tab: { id: tabId } }, resolve);
        });
    }

    function stop(tabId, requestId) {
        const reply = vi.fn();
        dispatch(
            { action: 'CANCEL_QUICK_ASK', tabId: 42, requestId },
            { tab: { id: tabId } },
            reply
        );
        return reply.mock.calls[0][0].status;
    }

    it('ignores delayed stops after a new toolbar request starts in the same tab', async () => {
        const pending = Promise.withResolvers();
        session.handleSendPrompt.mockReturnValue(pending.promise);
        const run = start(42, { source: 'toolbar', requestId: 'current' });
        await vi.waitFor(() => expect(session.handleSendPrompt).toHaveBeenCalledOnce());
        expect(stop(42, 'previous')).toBe('no_active_request');
        expect(session.cancelCurrentRequest).not.toHaveBeenCalled();
        expect(stop(42, 'current')).toBe('cancelled');
        expect(session.cancelCurrentRequest).toHaveBeenCalledExactlyOnceWith('quickAsk:42');
        pending.resolve({ status: 'cancelled' });
        await run;
    });

    it('keeps the standalone owner distinct from its target and preserves an active run on conflicts', async () => {
        const manager = {
            isOwnedByAnotherPanel: vi.fn((id) => id !== 90),
            setOwnerSidePanelTabId: vi.fn(),
            getTargetTabId: vi.fn(() => null),
            setControlTaskTitle: vi.fn(),
            enableControl: vi.fn(async () => true),
        };
        setupMessageListener(session, images, manager, {}, {}, {});
        const pending = Promise.withResolvers();
        session.handleSendPrompt.mockReturnValueOnce(pending.promise);
        const startPanel = (tabId) =>
            new Promise((resolve) =>
                dispatch(
                    {
                        action: 'SEND_PROMPT',
                        text: 'test',
                        requestId: `req-${tabId}`,
                        hostIsTab: true,
                        sidePanelTabId: 45,
                        enableBrowserControl: true,
                    },
                    { tab: { id: tabId } },
                    resolve
                )
            );
        const first = startPanel(90);
        await vi.waitFor(() => expect(session.handleSendPrompt).toHaveBeenCalledOnce());
        expect(manager.setOwnerSidePanelTabId).toHaveBeenCalledExactlyOnceWith(90);
        expect(manager.enableControl).toHaveBeenCalledWith(
            expect.objectContaining({ targetTabId: 45 })
        );
        await startPanel(91);
        expect(session.cancelCurrentRequest).not.toHaveBeenCalled();
        expect(session.handleSendPrompt).toHaveBeenCalledOnce();
        expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                action: 'GEMINI_REPLY',
                status: 'error',
                requestId: 'req-91',
            })
        );
        pending.resolve({ action: 'GEMINI_REPLY', status: 'success', text: 'ok' });
        await first;
    });

    it('only stops an ordinary prompt when its own panel document closes', async () => {
        const pending = Promise.withResolvers();
        session.handleSendPrompt.mockReturnValue(pending.promise);
        const run = new Promise((resolve) =>
            dispatch(
                { action: 'SEND_PROMPT', requestId: 'current', text: 'hello', sidePanelTabId: 3 },
                { documentId: 'live-panel' },
                resolve
            )
        );
        await vi.waitFor(() => expect(session.handleSendPrompt).toHaveBeenCalledOnce());
        const close = (documentId, tabId) =>
            dispatch({ action: 'SIDE_PANEL_CLOSED', tabId }, { documentId }, vi.fn());
        dispatch({ action: 'CANCEL_PROMPT' }, { documentId: 'different-window' }, vi.fn());
        close('different-window', 7);
        close('old-panel-before-reload', 3);
        expect(session.cancelCurrentRequest).not.toHaveBeenCalled();
        // The same global panel can now be on another webpage.
        close('live-panel', 9);
        expect(session.cancelCurrentRequest).toHaveBeenCalledExactlyOnceWith('prompt');
        pending.resolve({ status: 'cancelled' });
        await run;
    });

    it('matches a side panel stop to its request, even during prompt setup', async () => {
        const run = new Promise((resolve) =>
            dispatch({ action: 'SEND_PROMPT', requestId: 'current', text: 'ask' }, {}, resolve)
        );
        const reply = vi.fn();
        dispatch({ action: 'CANCEL_PROMPT', requestId: 'previous' }, {}, reply);
        expect(reply).toHaveBeenLastCalledWith({ status: 'no_active_request' });
        expect(session.cancelCurrentRequest).not.toHaveBeenCalled();
        dispatch({ action: 'CANCEL_PROMPT', requestId: 'current' }, {}, reply);
        expect(reply).toHaveBeenLastCalledWith({ status: 'cancelled' });
        expect(session.cancelCurrentRequest).toHaveBeenCalledExactlyOnceWith('prompt');
        await run;
        expect(session.handleSendPrompt).not.toHaveBeenCalled();
    });

    it('stops only the sending tab’s toolbar, preserving other tabs, YouTube and the side panel', async () => {
        const pending = Promise.withResolvers();
        session.handleSendPrompt.mockReturnValue(pending.promise);
        const runs = [start(42), start(7), start(42, { source: 'youtube-summary' })];
        await vi.waitFor(() => expect(session.handleSendPrompt).toHaveBeenCalledTimes(3));
        expect(stop(undefined)).toBe('no_active_request');
        expect(stop(7)).toBe('cancelled');
        expect(stop(7)).toBe('no_active_request');
        expect(session.cancelCurrentRequest).toHaveBeenCalledExactlyOnceWith('quickAsk:7');
        expect(stop(42)).toBe('cancelled');
        expect(session.cancelCurrentRequest).toHaveBeenLastCalledWith('quickAsk:42');
        onTabClosed(42);
        expect(session.cancelCurrentRequest).toHaveBeenLastCalledWith(
            'quickAsk:42:youtube-summary'
        );
        dispatch({ action: 'CANCEL_PROMPT' }, {}, vi.fn());
        expect(session.cancelCurrentRequest).toHaveBeenLastCalledWith('prompt');
        pending.resolve({ status: 'cancelled' });
        await Promise.all(runs);
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('does not send after stopping during image or context preparation', async () => {
        const pending = Promise.withResolvers();
        chrome.tabs.get = vi.fn(() => pending.promise);
        images.fetchImage.mockReturnValue(pending.promise);
        const runs = [
            start(42, { includePageContext: true }),
            start(7, { action: 'QUICK_ASK_IMAGE' }),
        ];
        expect(chrome.tabs.get).toHaveBeenCalledExactlyOnceWith(42);
        expect(stop(42)).toBe('cancelled');
        onTabClosed(7);
        pending.resolve({ base64: 'example' });
        await Promise.all(runs);
        expect(session.handleSendPrompt).not.toHaveBeenCalled();
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('ignores late updates from a stopped request without losing the retry', async () => {
        const first = Promise.withResolvers();
        const retry = Promise.withResolvers();
        session.handleSendPrompt
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(retry.promise);
        const old = start(42);
        await vi.waitFor(() => expect(session.handleSendPrompt).toHaveBeenCalledTimes(1));
        expect(stop(42)).toBe('cancelled');
        const next = start(42);
        session.handleSendPrompt.mock.calls[0][1]('late update');
        first.resolve({ status: 'cancelled' });
        await old;
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
        expect(stop(42)).toBe('cancelled');
        retry.resolve({ status: 'cancelled' });
        await next;
    });
});
