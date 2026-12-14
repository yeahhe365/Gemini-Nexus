import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendWebTabMessage } from './web_tab.js';

const tabId = 27;
const documentId = 'initial-document';
let tab, tabs, activate, page, executeScript;

beforeEach(() => {
    vi.useFakeTimers();
    tab = { id: tabId, status: 'complete', active: false };
    tabs = {
        create: vi.fn(async ({ url }) => {
            tab.url ??= url;
            return tab;
        }),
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
    page = {
        prepareWebComposer: vi.fn(() => 'ready'),
        stageWebPrompt: vi.fn(() => true),
        attachVisibleGeminiImages: vi.fn(() => true),
        submitWebPrompt: vi.fn(() => 'sent'),
        readVisibleGeminiReply: vi.fn(() => ({ text: 'complete', done: true })),
        readVisibleGeminiImages: vi.fn(() => []),
    };
    executeScript = vi.fn(async ({ func, args }) => [
        { documentId, result: await page[func.name](...args) },
    ]);
    vi.stubGlobal('chrome', {
        tabs,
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
        expect(tabs.create).toHaveBeenCalledWith({
            url: 'https://gemini.google.com/u/0/app?hl=en',
            active: false,
        });
        expect(page.prepareWebComposer).toHaveBeenCalledWith({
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
            expect(tabs.create).toHaveBeenCalledExactlyOnceWith({
                url: 'https://gemini.google.com/u/2/app?hl=en',
                active: false,
            });
            expect(page.prepareWebComposer).toHaveBeenCalledExactlyOnceWith({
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
        expect(tabs.create).toHaveBeenCalledTimes(1);
        expect(executeScript).toHaveBeenCalledTimes(1);
        expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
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
        page.readVisibleGeminiReply.mockReturnValue({ text: '', done: true });
        page.readVisibleGeminiImages.mockReturnValueOnce([]).mockReturnValue(images);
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
        expect(tabs.create).toHaveBeenCalledTimes(1);
        expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
        expect(page.readVisibleGeminiImages).not.toHaveBeenCalled();
    });

    it('refuses an account redirect before interacting with the page', async () => {
        tab.url = 'https://gemini.google.com/u/0/app';
        await expect(sendWebTabMessage('test', { accountIndex: '1' })).rejects.toThrow(
            /open a new chat/
        );
        expect(executeScript).not.toHaveBeenCalled();
        expect(tabs.create).toHaveBeenCalledTimes(1);
    });

    it('leaves a tab alone if it has navigated to another site', async () => {
        tab.url = 'https://example.org/';
        await expect(sendWebTabMessage('test', {})).rejects.toThrow();
        expect(executeScript).not.toHaveBeenCalled();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('does not retry an unconfirmed submission after a document change', async () => {
        page.stageWebPrompt.mockImplementation(() => {
            executeScript.mockResolvedValueOnce([{ documentId: 'next-document', result: 'sent' }]);
            return true;
        });
        await expect(sendWebTabMessage('test', {})).rejects.toThrow(/changed or closed/);
        expect(
            executeScript.mock.calls.filter(([call]) => call.func.name === 'submitWebPrompt')
        ).toHaveLength(1);
        expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
    });

    it('never writes to a tab taken over during preparation', async () => {
        page.prepareWebComposer.mockImplementation(() => {
            activate({ tabId });
            return 'ready';
        });
        await expect(sendWebTabMessage('test', {})).rejects.toThrow(/changed or closed/);
        expect(page.stageWebPrompt).not.toHaveBeenCalled();
        expect(page.submitWebPrompt).not.toHaveBeenCalled();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('does not forward a reply if the user takes over during a read', async () => {
        const onUpdate = vi.fn();
        page.readVisibleGeminiReply.mockImplementation(() => {
            activate({ tabId });
            return { text: 'user conversation', done: true };
        });
        const stopped = expect(sendWebTabMessage('test', { onUpdate })).rejects.toThrow(
            /changed or closed/
        );
        await Promise.all([stopped, vi.advanceTimersByTimeAsync(1000)]);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('cancels before opening any tab', async () => {
        await expect(
            sendWebTabMessage('test', { signal: AbortSignal.abort() })
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(tabs.create).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'limits abort cleanup to the owned background tab (taken over = %s)',
        async (takenOver) => {
            const controller = new AbortController();
            const request = sendWebTabMessage('test', { signal: controller.signal });
            await vi.advanceTimersByTimeAsync(20);
            expect(page.submitWebPrompt).toHaveBeenCalledTimes(1);
            activate({ tabId: takenOver ? tabId : tabId + 1 });
            const aborted = expect(request).rejects.toMatchObject({ name: 'AbortError' });
            controller.abort();
            await Promise.all([aborted, vi.advanceTimersByTimeAsync(1000)]);
            expect(page.readVisibleGeminiReply).not.toHaveBeenCalled();
            if (takenOver) expect(tabs.remove).not.toHaveBeenCalled();
            else expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(tabId);
            expect(tabs.onActivated.removeListener).toHaveBeenCalledWith(activate);
        }
    );
});
