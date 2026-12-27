import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendWebTabMessage } from './web_tab.js';

const tabId = 27;
const windowId = 70;
const documentId = 'initial-document';
let tab, win, tabs, windowsApi, activate, focus, view, page, executeScript;

beforeEach(() => {
    vi.useFakeTimers();
    tab = { id: tabId, windowId, status: 'complete', active: true };
    win = { id: windowId, state: 'minimized', focused: false };
    tabs = {
        get: vi.fn(async () => tab),
        remove: vi.fn(async () => {
            tab = null;
        }),
        onActivated: {
            addListener: vi.fn((listener) => {
                activate = listener;
            }),
            removeListener: vi.fn(),
        },
    };
    windowsApi = {
        WINDOW_ID_NONE: -1,
        create: vi.fn(async ({ url }) => {
            tab.url ??= url;
            return { ...win, tabs: [tab] };
        }),
        get: vi.fn(async (id) => (id === windowId ? win : null)),
        update: vi.fn(async (id, changes) => {
            if (id === windowId) Object.assign(win, changes);
            return win;
        }),
        remove: vi.fn(async () => {}),
        onFocusChanged: {
            addListener: vi.fn((listener) => {
                focus = listener;
            }),
            removeListener: vi.fn(),
        },
    };
    view = (id = tabId) => {
        win.state = 'normal';
        win.focused = true;
        activate?.({ tabId: id, windowId });
        focus?.(windowId);
    };
    page = {
        prepareWebComposer: vi.fn(() => 'ready'),
        stageWebPrompt: vi.fn(() => 'staged'),
        attachVisibleGeminiImages: vi.fn(() => true),
        submitWebPrompt: vi.fn(() => 'sent'),
        readVisibleGeminiReply: vi.fn(() => ({ text: 'complete', done: true })),
    };
    executeScript = vi.fn(async ({ func, args }) => [
        { documentId, result: await page[func.name](...args) },
    ]);
    vi.stubGlobal('chrome', {
        tabs,
        windows: windowsApi,
        scripting: { executeScript },
        i18n: { getUILanguage: () => 'en-US' },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('Gemini Web tab lifecycle', () => {
    it('pins Auto to one background document, streams distinct updates and cleans up', async () => {
        const onUpdate = vi.fn();
        page.readVisibleGeminiReply
            .mockReturnValueOnce({ text: 'part' })
            .mockReturnValueOnce({ text: 'part' });
        const request = sendWebTabMessage('hello', {
            model: 'auto',
            thinkingLevel: 'high',
            onUpdate,
        });
        await vi.advanceTimersByTimeAsync(2000);
        await expect(request).resolves.toEqual({
            text: 'complete',
            thoughts: null,
            images: [],
            hasGeneratedImagePlaceholder: false,
        });
        expect(windowsApi.create).toHaveBeenCalledWith({
            url: 'https://gemini.google.com/u/0/app?hl=en',
            state: 'minimized',
            focused: false,
            type: 'normal',
        });
        expect(page.prepareWebComposer).toHaveBeenCalledWith({
            captureAvailability: true,
            model: 'auto',
            accountIndex: '0',
            temporaryChat: false,
            thinkingLevel: null,
        });
        expect(page.stageWebPrompt).toHaveBeenCalledWith('hello');
        const [first, ...rest] = executeScript.mock.calls.map(([{ target }]) => target);
        expect(first).toEqual({ tabId, frameIds: [0] });
        for (const target of rest) expect(target).toEqual({ tabId, documentIds: [documentId] });
        expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
        expect(onUpdate.mock.calls).toEqual([
            ['part', null],
            ['complete', null],
        ]);
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
        expect(tabs.onActivated.removeListener).toHaveBeenCalledWith(activate);
    });

    it.each([
        ['gemini-3.8-flash', 'minimal', 'hydrogen', 'low'],
        ['argon', 'medium', 'neon', 'medium'],
        ['gemini-4-carbon', 'high', 'carbon', 'high'],
        ['gemini-3.1-pro', 'high', 'auto', null],
    ])(
        'migrates %s and confirms the requested account and thinking level',
        async (model, thinkingLevel, selected, level) => {
            const request = sendWebTabMessage('test', {
                model,
                thinkingLevel,
                accountIndex: '2',
                temporaryChat: true,
            });
            await vi.advanceTimersByTimeAsync(1000);
            await request;
            expect(windowsApi.create).toHaveBeenCalledExactlyOnceWith({
                url: 'https://gemini.google.com/u/2/app?hl=en',
                state: 'minimized',
                focused: false,
                type: 'normal',
            });
            expect(page.prepareWebComposer).toHaveBeenCalledExactlyOnceWith({
                captureAvailability: true,
                model: selected,
                thinkingLevel: level,
                accountIndex: '2',
                temporaryChat: true,
            });
        }
    );

    it.each([
        ['locked', /cannot use 4 Neon/],
        ['model', /confirm 4 Neon/],
        ['temporary', /temporary chat/],
        ['thinking', /thinking level/],
    ])('stops before staging the prompt on %s without retrying', async (status, error) => {
        page.prepareWebComposer.mockReturnValue(status);
        await expect(
            sendWebTabMessage('test', { model: 'neon', temporaryChat: true })
        ).rejects.toThrow(error);
        expect(windowsApi.create).toHaveBeenCalledTimes(1);
        expect(executeScript).toHaveBeenCalledTimes(1);
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
    });

    it('offers the same account to resolve a draft without exposing or sending the prompt', async () => {
        chrome.i18n.getUILanguage = () => 'zh-CN';
        page.prepareWebComposer.mockReturnValue('existing');
        const error = await sendWebTabMessage('private prompt', { accountIndex: '2' }).catch(
            (e) => e
        );
        expect(error.message).toContain('<a href="https://gemini.google.com/u/2/app?hl=zh-CN">');
        expect(error.message).toContain('另存草稿');
        expect(error.message).not.toContain('private prompt');
        expect(page.stageWebPrompt).not.toHaveBeenCalled();
        expect(page.submitWebPrompt).not.toHaveBeenCalled();
    });
    it('refuses to send when a requested attachment is missing', async () => {
        const files = [{ name: 'example.png' }];
        page.attachVisibleGeminiImages.mockReturnValue(false);
        await expect(sendWebTabMessage('test', { files })).rejects.toThrow(/uploads/);
        expect(page.attachVisibleGeminiImages).toHaveBeenCalledWith(files);
        expect(page.submitWebPrompt).not.toHaveBeenCalled();
    });

    it('delivers a completed image-only reply without submitting a second time', async () => {
        const images = [{ name: 'result.png' }];
        page.readVisibleGeminiReply
            .mockReturnValueOnce({ text: '', done: false, hasImage: true })
            .mockReturnValue({ text: '', done: true, hasImage: true, images });
        const request = sendWebTabMessage('draw', {});
        await vi.advanceTimersByTimeAsync(1200);
        await expect(request).resolves.toMatchObject({
            text: '',
            images,
            hasGeneratedImagePlaceholder: true,
        });
        expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
    });

    it('propagates a website error without retrying after submission', async () => {
        page.readVisibleGeminiReply.mockReturnValue({ error: 'Model unavailable' });
        const failed = expect(sendWebTabMessage('test', { model: 'neon' })).rejects.toThrow(
            /Model unavailable/
        );
        await Promise.all([failed, vi.advanceTimersByTimeAsync(1000)]);
        expect(windowsApi.create).toHaveBeenCalledTimes(1);
        expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
    });

    it('refuses an account redirect before interacting with the page', async () => {
        tab.url = 'https://gemini.google.com/u/0/app';
        await expect(sendWebTabMessage('test', { accountIndex: '1' })).rejects.toThrow(
            /open a new chat/
        );
        expect(executeScript).not.toHaveBeenCalled();
        expect(windowsApi.create).toHaveBeenCalledTimes(1);
    });

    it('closes its minimized window if the page has navigated to another site', async () => {
        tab.url = 'https://example.org/';
        await expect(sendWebTabMessage('test', {})).rejects.toThrow();
        expect(executeScript).not.toHaveBeenCalled();
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
    });

    it('does not retry an unconfirmed submission after a document change', async () => {
        page.stageWebPrompt.mockImplementation(() => {
            executeScript.mockResolvedValueOnce([{ documentId: 'next-document', result: 'sent' }]);
            return 'staged';
        });
        await expect(sendWebTabMessage('test', {})).rejects.toThrow(/changed or closed/);
        expect(
            executeScript.mock.calls.filter(([call]) => call.func.name === 'submitWebPrompt')
        ).toHaveLength(1);
        expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
    });

    it('keeps going when the user restores the window during preparation and leaves it open', async () => {
        page.prepareWebComposer.mockImplementation(() => {
            view(tabId);
            return 'ready';
        });
        const request = sendWebTabMessage('test', {});
        await vi.advanceTimersByTimeAsync(2000);
        await expect(request).resolves.toMatchObject({ text: 'complete' });
        expect(page.stageWebPrompt).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('forwards the reply when the user opens the tab during a read and leaves it open', async () => {
        const onUpdate = vi.fn();
        page.readVisibleGeminiReply.mockImplementation(() => {
            view(tabId);
            return { text: 'complete', done: true };
        });
        const request = sendWebTabMessage('test', { onUpdate });
        await vi.advanceTimersByTimeAsync(1000);
        await expect(request).resolves.toMatchObject({ text: 'complete' });
        expect(onUpdate).toHaveBeenCalledWith('complete', null);
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('rechecks a translation if the user visits Gemini during the first read', async () => {
        const onUpdate = vi.fn();
        const path = '/u/2/app/current';
        page.readVisibleGeminiReply
            .mockImplementationOnce(() => {
                view(tabId);
                return { text: 'unverified', done: true, path };
            })
            .mockReturnValue({ text: 'translation', done: true, path });
        const request = sendWebTabMessage('source', {
            onUpdate,
            accountIndex: '2',
            selectionTranslation: true,
        });
        await vi.advanceTimersByTimeAsync(1200);
        await expect(request).resolves.toMatchObject({ text: 'translation', images: [] });
        expect(page.readVisibleGeminiReply).toHaveBeenLastCalledWith({
            prompt: 'source',
            accountIndex: '2',
            path,
        });
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith('translation', null);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('leaves the viewed tab and stops on a different conversation after Send', async () => {
        const onUpdate = vi.fn();
        page.readVisibleGeminiReply.mockReturnValue(null);
        const request = sendWebTabMessage('source', { onUpdate, selectionTranslation: true });
        await vi.advanceTimersByTimeAsync(50);
        view(tabId);
        const failure = expect(request).rejects.toThrow(/could not be matched/);
        await Promise.all([failure, vi.advanceTimersByTimeAsync(1100)]);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(onUpdate).not.toHaveBeenCalled();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('still sends a translation if the user visits the tab before Send', async () => {
        page.stageWebPrompt.mockImplementationOnce(() => {
            view(tabId);
            return 'staged';
        });
        const request = sendWebTabMessage('message', { selectionTranslation: true });
        await vi.advanceTimersByTimeAsync(2000);
        await expect(request).resolves.toMatchObject({ text: 'complete' });
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('cancels before opening any tab', async () => {
        await expect(
            sendWebTabMessage('test', { signal: AbortSignal.abort() })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(windowsApi.create).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'limits abort cleanup to the owned minimized window (taken over = %s)',
        async (takenOver) => {
            const controller = new AbortController();
            const request = sendWebTabMessage('test', { signal: controller.signal });
            await vi.advanceTimersByTimeAsync(20);
            expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
            if (takenOver) view(tabId);
            else activate({ tabId: tabId + 1, windowId: windowId + 1 });
            const aborted = expect(request).rejects.toMatchObject({ name: 'AbortError' });
            controller.abort();
            await Promise.all([aborted, vi.advanceTimersByTimeAsync(1000)]);
            expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
            if (takenOver) expect(tabs.remove).not.toHaveBeenCalled();
            else expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
            expect(tabs.onActivated.removeListener).toHaveBeenCalledWith(activate);
        }
    );
    it('allows a committed chat with resources still loading and a slow Send button', async () => {
        tab.status = 'loading';
        const readyAt = Date.now() + 6200;
        page.stageWebPrompt.mockReturnValueOnce('editor');
        page.submitWebPrompt.mockImplementation(() => (Date.now() < readyAt ? 'send' : 'sent'));
        const request = sendWebTabMessage('test', { model: 'hydrogen', thinkingLevel: 'low' });
        await vi.advanceTimersByTimeAsync(7000);
        await expect(request).resolves.toMatchObject({ text: 'complete' });
        expect(page.prepareWebComposer).toHaveBeenCalledOnce();
        expect(page.stageWebPrompt).toHaveBeenCalledTimes(2);
        expect(
            page.submitWebPrompt.mock.results.filter(({ value }) => value === 'sent')
        ).toHaveLength(1);
    });
    it.each([
        ['existing', /already a draft/],
        ['draft', /draft changed/],
        ['write', /enter the text/],
        ['model', /confirm Auto/],
        [undefined, /changed or closed/],
        [true, /changed or closed/],
    ])('never submits when staging returned %s', async (status, error) => {
        page.stageWebPrompt.mockReturnValue(status);
        await expect(sendWebTabMessage('test', {})).rejects.toThrow(error);
        expect(page.stageWebPrompt).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).not.toHaveBeenCalled();
    });
    it.each([
        ['send', /发送按钮未就绪/],
        ['editor', /输入框未就绪/],
    ])('reports a specific %s timeout without restaging', async (status, error) => {
        chrome.i18n.getUILanguage = () => 'zh-CN';
        page.submitWebPrompt.mockReturnValue(status);
        const failure = expect(sendWebTabMessage('test', {})).rejects.toThrow(error);
        await Promise.all([failure, vi.advanceTimersByTimeAsync(14000)]);
        expect(page.stageWebPrompt).toHaveBeenCalledOnce();
        expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
    });
    it.each([
        'prepareWebComposer',
        'stageWebPrompt',
        'attachVisibleGeminiImages',
        'submitWebPrompt',
    ])('limits the wait for a frozen %s and never repeats the action', async (action) => {
        const frozen = Promise.withResolvers();
        page[action].mockReturnValue(frozen.promise);
        const failed = vi.fn();
        const request = sendWebTabMessage('test', {
            files: [{ name: 'image.png' }],
            onProgress: vi.fn(),
        }).catch(failed);
        await vi.advanceTimersByTimeAsync(95000);
        expect(failed).toHaveBeenCalledOnce();
        await request;
        const error = failed.mock.calls[0][0];
        const submitted = action === 'submitWebPrompt';
        expect(Boolean(error.webSent)).toBe(submitted);
        expect(error.message).toMatch(submitted ? /check.*Gemini/i : /not sent/i);
        frozen.resolve('ready');
        await vi.advanceTimersByTimeAsync(500);
        expect(page[action]).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).toHaveBeenCalledTimes(submitted ? 1 : 0);
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('stops immediately when cancelled while the composer is unresponsive', async () => {
        const controller = new AbortController();
        page.prepareWebComposer.mockReturnValue(new Promise(() => {}));
        const failed = vi.fn();
        const request = sendWebTabMessage('test', {
            signal: controller.signal,
            onProgress: vi.fn(),
        }).catch(failed);
        await vi.advanceTimersByTimeAsync(1000);
        controller.abort();
        await vi.advanceTimersByTimeAsync(100);
        expect(failed).toHaveBeenCalledOnce();
        await request;
        expect(failed.mock.calls[0][0].name).toBe('AbortError');
        expect(page.stageWebPrompt).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('stops polling if cancelled before Send becomes ready', async () => {
        const controller = new AbortController();
        page.submitWebPrompt.mockReturnValueOnce('send');
        const request = sendWebTabMessage('test', { signal: controller.signal });
        await vi.advanceTimersByTimeAsync(100);
        const aborted = expect(request).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await Promise.all([aborted, vi.advanceTimersByTimeAsync(1000)]);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
    });
    it('does not interact with a tab that has a pending navigation', async () => {
        tab.pendingUrl = 'https://gemini.google.com/app';
        const failure = expect(sendWebTabMessage('test', {})).rejects.toThrow(/too long to load/);
        await Promise.all([failure, vi.advanceTimersByTimeAsync(31000)]);
        expect(executeScript).not.toHaveBeenCalled();
    });
});

describe('Gemini Web request progress and post-send protection', () => {
    const path = '/u/0/app/test-429';
    const savedUrl = `https://gemini.google.com${path}?hl=en`;
    const copyId = tabId + 1;
    const copyWindowId = windowId + 1;
    let copy, copyWin, readCopy, onUpdate, onProgress;
    const view = (id = tabId) => {
        const target = id === copyId ? copyWin : win;
        target.state = 'normal';
        target.focused = true;
        activate?.({ tabId: id, windowId: target.id });
        focus?.(target.id);
    };
    beforeEach(() => {
        copy = {
            id: copyId,
            windowId: copyWindowId,
            active: true,
            status: 'complete',
            url: savedUrl,
        };
        copyWin = { id: copyWindowId, state: 'minimized', focused: false };
        onUpdate = vi.fn();
        onProgress = vi.fn();
        readCopy = vi.fn(() => ({ path, done: true, text: 'recovered' }));
        windowsApi.create.mockImplementation(async ({ url }) => {
            if (url === savedUrl) return { ...copyWin, tabs: [copy] };
            tab.url = url;
            return { ...win, tabs: [tab] };
        });
        windowsApi.get.mockImplementation(async (id) => {
            if (id === windowId) return win;
            if (id === copyWindowId) return copyWin;
            return null;
        });
        tabs.get.mockImplementation(async (id) =>
            id === tabId ? tab : id === copyId ? copy : null
        );
        tabs.remove.mockImplementation(async (id) => {
            if (id === tabId) tab = null;
            if (id === copyId) copy = null;
        });
        page.readVisibleGeminiReply.mockImplementation(() => {
            tab.url = savedUrl;
            return { path, done: false, text: '' };
        });
        executeScript.mockImplementation(async ({ target, func, args }) => {
            if (target.tabId === copyId)
                return [{ documentId: 'copy-doc', result: await readCopy(...args) }];
            return [{ documentId, result: await page[func.name](...args) }];
        });
    });
    const start = (options = {}) =>
        sendWebTabMessage('source', { onProgress, onUpdate, ...options });
    const stages = () => onProgress.mock.calls.map(([stage]) => stage);

    it('recovers a committed chat when the very first reply read freezes', async () => {
        page.readVisibleGeminiReply.mockReturnValue(new Promise(() => {}));
        const request = start();
        await vi.advanceTimersByTimeAsync(12500);
        expect(windowsApi.create).toHaveBeenCalledOnce();
        tab.url = savedUrl;
        await vi.advanceTimersByTimeAsync(2500);
        expect(readCopy).toHaveBeenCalledExactlyOnceWith({
            accountIndex: '0',
            path,
            prompt: 'source',
        });
        await expect(request).resolves.toMatchObject({ text: 'recovered' });
        expect(page.readVisibleGeminiReply).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith('recovered', null);
        expect(tabs.remove.mock.calls.flat().sort()).toEqual([tabId, copyId]);
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
        { changes: { url: 'https://example.org/u/0/app/elsewhere' }, viewed: false },
        { changes: { url: 'https://gemini.google.com/u/1/app/wrong' }, viewed: false },
        { changes: { url: savedUrl, pendingUrl: 'https://example.org/' }, viewed: false },
        { changes: { url: savedUrl + '&authuser=1' }, viewed: false },
        { changes: {}, viewed: true },
    ])('skips a frozen tab without a stable matching URL %o', async ({ changes, viewed }) => {
        page.readVisibleGeminiReply.mockReturnValue(new Promise(() => {}));
        const controller = new AbortController();
        const request = start({ signal: controller.signal }).catch((e) => e);
        await vi.advanceTimersByTimeAsync(1000);
        if (viewed) view(tabId);
        Object.assign(tab, changes);
        await vi.advanceTimersByTimeAsync(15000);
        controller.abort();
        await vi.advanceTimersByTimeAsync(1000);
        expect((await request).message).toBeTruthy();
        expect(windowsApi.create).toHaveBeenCalledOnce();
        expect(tabs.remove).toHaveBeenCalledTimes(viewed ? 0 : 1);
        expect(onUpdate).not.toHaveBeenCalled();
    });

    it('does not adopt an unrelated URL from a frozen tab when the saved question differs', async () => {
        page.readVisibleGeminiReply.mockReturnValue(new Promise(() => {}));
        readCopy.mockReturnValue(null);
        const request = start().catch((e) => e);
        await vi.advanceTimersByTimeAsync(1000);
        tab.url = savedUrl;
        await vi.advanceTimersByTimeAsync(14000);
        expect(readCopy).toHaveBeenCalledOnce();
        const error = await request;
        expect(error.webSent).toBe(true);
        expect(error.message).not.toContain(savedUrl);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(tabs.remove.mock.calls.flat().sort()).toEqual([tabId, copyId]);
    });

    it('recovers when the original document stops responding after the path is known', async () => {
        const frozen = Promise.withResolvers();
        page.readVisibleGeminiReply
            .mockImplementationOnce(() => {
                tab.url = savedUrl;
                return { path, done: false, text: 'rec' };
            })
            .mockReturnValue(frozen.promise);
        const request = start();
        await vi.advanceTimersByTimeAsync(15000);
        expect(readCopy).toHaveBeenCalledOnce();
        await expect(request).resolves.toMatchObject({ text: 'recovered' });
        frozen.resolve({ path, text: 'stale', done: true });
        await vi.advanceTimersByTimeAsync(500);
        expect(onUpdate.mock.calls).toEqual([
            ['rec', null],
            ['recovered', null],
        ]);
        expect(page.readVisibleGeminiReply).toHaveBeenCalledTimes(2);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(tabs.remove).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('keeps polling the original when the recovery page freezes', async () => {
        readCopy.mockReturnValue(new Promise(() => {}));
        const request = start();
        await vi.advanceTimersByTimeAsync(14000);
        page.readVisibleGeminiReply.mockReturnValue({ path, text: 'original', done: true });
        await vi.advanceTimersByTimeAsync(2000);
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith('original', null);
        await expect(request).resolves.toMatchObject({ text: 'original' });
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(readCopy).toHaveBeenCalledOnce();
        expect(tabs.remove).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each(['timeout', 'cancel'])(
        'can %s a frozen document without queuing more reads',
        async (mode) => {
            const controller = new AbortController();
            page.readVisibleGeminiReply.mockReturnValue(new Promise(() => {}));
            const failed = vi.fn();
            const request = start({ signal: controller.signal }).catch(failed);
            await vi.advanceTimersByTimeAsync(2500);
            if (mode === 'cancel') controller.abort();
            await vi.advanceTimersByTimeAsync(mode === 'cancel' ? 1100 : 240000);
            expect(failed).toHaveBeenCalledOnce();
            await request;
            const error = failed.mock.calls[0][0];
            if (mode === 'cancel') expect(error.name).toBe('AbortError');
            else {
                expect(error.message).toContain('timed out');
                expect(error.webSent).toBe(true);
            }
            expect(page.readVisibleGeminiReply).toHaveBeenCalledOnce();
            expect(page.submitWebPrompt).toHaveBeenCalledOnce();
            expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
            expect(vi.getTimerCount()).toBe(0);
        }
    );
    it('rechecks a translation activated between a slow read and its delivery', async () => {
        const slow = Promise.withResolvers();
        page.readVisibleGeminiReply
            .mockReturnValueOnce(slow.promise)
            .mockReturnValue({ path, text: 'verified', done: true });
        const request = start({ selectionTranslation: true });
        await vi.advanceTimersByTimeAsync(1000);
        slow.resolve({ path, text: 'stale', done: true });
        await vi.advanceTimersByTimeAsync(10);
        view(tabId);
        await vi.advanceTimersByTimeAsync(2000);
        await expect(request).resolves.toMatchObject({ text: 'verified' });
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith('verified', null);
        expect(page.readVisibleGeminiReply).toHaveBeenLastCalledWith({
            accountIndex: '0',
            path,
            prompt: 'source',
        });
    });
    it('does not replace a pending image with a text-only recovery or just its caption', async () => {
        const image = 'https://lh3.googleusercontent.com/gg-dl/result';
        const started = Date.now();
        page.readVisibleGeminiReply.mockImplementation(() => {
            const elapsed = Date.now() - started;
            if (elapsed < 15000) return { path, done: false, text: '', hasImage: true };
            return { path, done: true, text: 'caption', hasImage: true, images: [image] };
        });
        const request = start();
        await vi.advanceTimersByTimeAsync(16000);
        await expect(request).resolves.toMatchObject({ text: 'caption', images: [image] });
        expect(windowsApi.create).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
    });

    it.each([false, true])(
        'recovers a stalled saved turn once, in the background (translation = %s)',
        async (selectionTranslation) => {
            readCopy.mockReturnValueOnce({ path, done: false, text: 'partial' });
            const request = start({ selectionTranslation });
            await vi.advanceTimersByTimeAsync(11999);
            expect(windowsApi.create).toHaveBeenCalledOnce();
            expect(stages()).toEqual(['loading', 'preparing', 'sending', 'generating']);
            await vi.advanceTimersByTimeAsync(2500);
            await expect(request).resolves.toMatchObject({ text: 'recovered' });
            expect(stages()).toEqual([
                'loading',
                'preparing',
                'sending',
                'generating',
                'recovering',
                'reading',
            ]);
            expect(windowsApi.create).toHaveBeenCalledTimes(2);
            expect(windowsApi.create).toHaveBeenLastCalledWith({
                url: savedUrl,
                state: 'minimized',
                focused: false,
                type: 'normal',
            });
            const calls = executeScript.mock.calls
                .map(([options]) => options)
                .filter(({ target }) => target.tabId === copyId);
            expect(calls.map(({ func }) => func.name)).toEqual([
                'readVisibleGeminiReply',
                'readVisibleGeminiReply',
            ]);
            expect(calls[0].args).toEqual([{ accountIndex: '0', path, prompt: 'source' }]);
            expect(calls[1].target).toEqual({ tabId: copyId, documentIds: ['copy-doc'] });
            expect(onUpdate).toHaveBeenCalledExactlyOnceWith('recovered', null);
            expect(page.submitWebPrompt).toHaveBeenCalledOnce();
            expect(tabs.remove.mock.calls.flat().sort()).toEqual([tabId, copyId]);
            expect(vi.getTimerCount()).toBe(0);
        }
    );
    it('keeps only known boolean model states for the chosen account, even on a locked request', async () => {
        const set = vi.fn();
        chrome.storage = { local: { set } };
        page.prepareWebComposer.mockReturnValue({
            status: 'locked',
            availability: { auto: true, neon: false, carbon: null, extra: 'ignored' },
        });
        const checkedAt = Date.now();
        const error = await start({ accountIndex: '2', model: 'neon' }).catch((e) => e);
        expect(error.message).toContain('cannot use 4 Neon');
        expect(error.webSent).toBeUndefined();
        expect(set).toHaveBeenCalledExactlyOnceWith({
            geminiWebModelAvailability: {
                accountIndex: '2',
                checkedAt,
                models: { auto: true, neon: false },
            },
        });
        expect(page.submitWebPrompt).not.toHaveBeenCalled();
        expect(stages()).toEqual(['loading', 'preparing']);
    });
    it('does not block a send on a storage error', async () => {
        chrome.storage = { local: { set: vi.fn().mockRejectedValue(new Error('storage full')) } };
        page.prepareWebComposer.mockReturnValue({ status: 'ready', availability: { auto: true } });
        page.readVisibleGeminiReply.mockReturnValue({ done: true, text: 'done' });
        const request = start();
        await vi.advanceTimersByTimeAsync(500);
        await expect(request).resolves.toMatchObject({ text: 'done' });
        expect(stages()).toEqual(['loading', 'preparing', 'sending', 'generating', 'reading']);
    });
    it('never reports an unmatched saved turn and links to the original chat', async () => {
        readCopy.mockReturnValue(null);
        const request = start({ selectionTranslation: true }).catch((e) => e);
        await vi.advanceTimersByTimeAsync(14000);
        const error = await request;
        expect(error.webSent).toBe(true);
        expect(error.message).toContain('could not be matched');
        expect(error.message).toContain(`href="${savedUrl}"`);
        expect(error.message).not.toContain('source');
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(onUpdate).not.toHaveBeenCalled();
        expect(tabs.remove).toHaveBeenCalledTimes(2);
    });
    it.each([
        '/u/1/app/other',
        '/app/../new',
        '/app/id?authuser=1',
        '//example.org/app/id',
        '/app/id#frag',
    ])('rejects an unsafe saved path %s before a second tab or link', async (badPath) => {
        page.readVisibleGeminiReply.mockReturnValue({
            path: badPath,
            done: true,
            text: 'unrelated',
        });
        const request = start().catch((e) => e);
        await vi.advanceTimersByTimeAsync(500);
        const error = await request;
        expect(error.webSent).toBe(true);
        expect(error.message).not.toContain(badPath);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(windowsApi.create).toHaveBeenCalledOnce();
    });
    it.each([
        { temporaryChat: true },
        { files: [{ name: 'image.png' }] },
        { selectionTranslation: true },
    ])('skips recovery for temporary, attached and viewed chats %o', async (options) => {
        const controller = new AbortController();
        const request = start({ ...options, signal: controller.signal }).catch((e) => e);
        await vi.advanceTimersByTimeAsync(1000);
        if (options.selectionTranslation) view(tabId);
        await vi.advanceTimersByTimeAsync(15000);
        controller.abort();
        await vi.advanceTimersByTimeAsync(500);
        expect((await request).name).toBe('AbortError');
        expect(windowsApi.create).toHaveBeenCalledOnce();
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(stages()).not.toContain('recovering');
    });
    it('starts the stall timer again on new text and ignores a conflicting saved answer', async () => {
        const started = Date.now();
        page.readVisibleGeminiReply.mockImplementation(() => {
            const age = Date.now() - started;
            tab.url = savedUrl;
            return {
                path,
                done: age > 25000,
                text: age > 25000 ? 'final' : age > 9000 ? 'partial' : '',
            };
        });
        const request = start();
        await vi.advanceTimersByTimeAsync(20000);
        expect(windowsApi.create).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(6000);
        await expect(request).resolves.toMatchObject({ text: 'final' });
        expect(readCopy).toHaveBeenCalledOnce();
        expect(onUpdate.mock.calls).toEqual([
            ['partial', null],
            ['final', null],
        ]);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
    });
    it('extends the reply deadline while the answer keeps streaming', async () => {
        const started = Date.now();
        page.readVisibleGeminiReply.mockImplementation(() => {
            const age = Date.now() - started;
            tab.url = savedUrl;
            return {
                path,
                done: age >= 300000,
                text: 'x'.repeat(1 + Math.floor(age / 20000)),
            };
        });
        const request = start({ temporaryChat: true });
        await vi.advanceTimersByTimeAsync(301000);
        await expect(request).resolves.toMatchObject({
            text: expect.stringMatching(/^x+$/),
        });
        expect(windowsApi.create).toHaveBeenCalledOnce();
        expect(onUpdate).toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('keeps waiting on the original when the extra tab cannot load, then times out once', async () => {
        copy.pendingUrl = savedUrl;
        const request = start().catch((e) => e);
        await vi.advanceTimersByTimeAsync(34000);
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(copyId);
        await vi.advanceTimersByTimeAsync(210000);
        const error = await request;
        expect(error.message).toContain('timed out');
        expect(error.message).toContain(`href="${savedUrl}"`);
        expect(error.webSent).toBe(true);
        expect(windowsApi.create).toHaveBeenCalledTimes(2);
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(readCopy).not.toHaveBeenCalled();
        expect(stages().filter((s) => s === 'generating').length).toBeGreaterThan(4);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('respects a site that opens in temporary mode and never links a temporary chat', async () => {
        page.prepareWebComposer.mockReturnValue({
            status: 'ready',
            temporary: true,
            availability: { auto: true },
        });
        const request = start().catch((e) => e);
        await vi.advanceTimersByTimeAsync(241000);
        const error = await request;
        expect(error.webSent).toBe(true);
        expect(error.message).not.toContain(savedUrl);
        expect(windowsApi.create).toHaveBeenCalledOnce();
        expect(stages()).not.toContain('recovering');
    });
    it('marks a lost click result as uncertain without trying the button again', async () => {
        page.submitWebPrompt.mockRejectedValue(new Error('document removed'));
        const error = await start().catch((e) => e);
        expect(error.webSent).toBe(true);
        expect(error.message).toContain('/u/0/app?hl=en');
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
        expect(stages()).not.toContain('generating');
    });
    it('cleans up both tabs when cancelled during creation of the second tab', async () => {
        const controller = new AbortController();
        const request = start({ signal: controller.signal }).catch((e) => e);
        await vi.advanceTimersByTimeAsync(11000);
        windowsApi.create.mockImplementationOnce(async () => {
            controller.abort();
            return { ...copyWin, tabs: [copy] };
        });
        await vi.advanceTimersByTimeAsync(2000);
        expect((await request).name).toBe('AbortError');
        expect(tabs.remove.mock.calls.flat().sort()).toEqual([tabId, copyId]);
        expect(readCopy).not.toHaveBeenCalled();
        expect(page.submitWebPrompt).toHaveBeenCalledOnce();
    });
    it.each([
        ['active', [tabId]],
        ['redirected', [tabId, copyId]],
    ])('handles a %s recovery page and takes the original result', async (mode, removed) => {
        if (mode === 'redirected') copy.url = 'https://gemini.google.com/u/0/app/other';
        else
            readCopy.mockImplementation(() => {
                view(copyId);
                return { path, done: true, text: 'unverified' };
            });
        const request = start();
        await vi.advanceTimersByTimeAsync(14000);
        page.readVisibleGeminiReply.mockReturnValue({ path, done: true, text: 'original' });
        await vi.advanceTimersByTimeAsync(1000);
        await expect(request).resolves.toMatchObject({ text: 'original' });
        expect(tabs.remove.mock.calls.flat().sort()).toEqual(removed.sort());
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith('original', null);
    });
});
