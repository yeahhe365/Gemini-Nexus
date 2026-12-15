import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiSessionManager } from './session_manager.js';
import { getConnectionSettings } from './session/settings_store.js';

vi.mock('./session/settings_store.js', () => ({
    getConnectionSettings: vi.fn(),
}));

vi.mock('./keep_alive.js', () => ({
    keepAliveManager: {
        performRotation: vi.fn(async () => {}),
        beginStreamHeartbeat: vi.fn(),
        endStreamHeartbeat: vi.fn(),
    },
}));

function createAbortError() {
    return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

async function flushPromises() {
    await Promise.resolve();
    await Promise.resolve();
}

describe('GeminiSessionManager cancellation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getConnectionSettings.mockResolvedValue({ provider: 'official' });
        globalThis.chrome = {
            i18n: {
                getUILanguage: vi.fn(() => 'en'),
            },
            storage: {
                local: {
                    remove: vi.fn(async () => {}),
                },
            },
        };
    });

    it('does not initialize Web or dispatch after stopping during settings lookup', async () => {
        getConnectionSettings.mockResolvedValueOnce({ provider: 'web' });
        const manager = new GeminiSessionManager();
        manager.ensureInitialized = vi.fn();
        manager.dispatcher.dispatch = vi.fn();
        const run = manager.handleSendPrompt({ text: 'cancel me' }, vi.fn(), 'prompt');
        manager.cancelCurrentRequest('prompt');
        await expect(run).resolves.toMatchObject({ status: 'cancelled' });
        expect(manager.ensureInitialized).not.toHaveBeenCalled();
        expect(manager.dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('drops late stream events and a partial success after cancellation', async () => {
        const manager = new GeminiSessionManager();
        const update = vi.fn();
        manager.dispatcher.dispatch = vi.fn(async (_request, _settings, _files, emit) => {
            emit('early');
            manager.cancelCurrentRequest('prompt');
            emit('late');
            return { status: 'success', text: 'partial' };
        });
        const result = await manager.handleSendPrompt({ text: 'test' }, update, 'prompt');
        expect(update).toHaveBeenCalledExactlyOnceWith('early', undefined);
        expect(result.status).toBe('cancelled');
    });

    it('returns a cancellation reply when a request is aborted', async () => {
        const manager = new GeminiSessionManager();
        manager.dispatcher = {
            dispatch: vi.fn((request, settings, files, onUpdate, signal) => {
                return new Promise((resolve, reject) => {
                    signal.addEventListener('abort', () => reject(createAbortError()));
                });
            }),
        };

        const resultPromise = manager.handleSendPrompt(
            { text: 'first', sessionId: 'session-1' },
            vi.fn()
        );
        await vi.waitFor(() => expect(manager.dispatcher.dispatch).toHaveBeenCalledTimes(1));

        expect(manager.cancelCurrentRequest()).toBe(true);

        await expect(resultPromise).resolves.toEqual(
            expect.objectContaining({
                action: 'GEMINI_REPLY',
                sessionId: 'session-1',
                status: 'cancelled',
            })
        );
    });

    it('does not let an aborted request clear a newer request controller', async () => {
        const manager = new GeminiSessionManager();
        let secondResolve;
        manager.dispatcher = {
            dispatch: vi.fn((request, settings, files, onUpdate, signal) => {
                if (request.sessionId === 'session-2') {
                    return new Promise((resolve, reject) => {
                        secondResolve = resolve;
                        signal.addEventListener('abort', () => reject(createAbortError()));
                    });
                }

                return new Promise((resolve, reject) => {
                    signal.addEventListener('abort', () => reject(createAbortError()));
                });
            }),
        };

        const firstPromise = manager.handleSendPrompt(
            { text: 'first', sessionId: 'session-1' },
            vi.fn()
        );
        await vi.waitFor(() => expect(manager.dispatcher.dispatch).toHaveBeenCalledTimes(1));

        const secondPromise = manager.handleSendPrompt(
            { text: 'second', sessionId: 'session-2' },
            vi.fn()
        );
        await vi.waitFor(() => expect(manager.dispatcher.dispatch).toHaveBeenCalledTimes(2));
        await firstPromise;
        await flushPromises();

        try {
            expect(manager.cancelCurrentRequest()).toBe(true);
        } finally {
            if (secondResolve) {
                secondResolve({
                    action: 'GEMINI_REPLY',
                    sessionId: 'session-2',
                    status: 'success',
                    text: 'second result',
                });
            }
            await secondPromise;
        }
    });

    it('clears stale Web auth context and prompts login when request tokens are unavailable', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        getConnectionSettings.mockResolvedValue({ provider: 'web' });
        const manager = new GeminiSessionManager();
        manager.ensureInitialized = vi.fn(async () => {});
        manager.auth = {
            forceContextRefresh: vi.fn(),
            getCurrentIndex: vi.fn(() => '0'),
        };
        manager.dispatcher = {
            dispatch: vi.fn(async () => {
                throw new Error('Missing Gemini Web auth token: blValue');
            }),
        };

        const result = await manager.handleSendPrompt(
            { text: 'hello', sessionId: 'session-web' },
            vi.fn()
        );

        expect(manager.auth.forceContextRefresh).toHaveBeenCalledTimes(1);
        expect(chrome.storage.local.remove).toHaveBeenCalledWith(['geminiContext']);
        expect(result).toEqual(
            expect.objectContaining({
                action: 'GEMINI_REPLY',
                sessionId: 'session-web',
                status: 'error',
                text: expect.stringContaining('Please log in'),
            })
        );
        expect(result.text).toContain('gemini.google.com/u/0/');
        expect(result.text).toContain('class="gemini-auth-link"');
        expect(result.text).not.toContain('style=');
    });

    it('keeps the Web auth login prompt when clearing stale context fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const storageError = new Error('Storage write failed');
        chrome.storage.local.remove.mockRejectedValueOnce(storageError);
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        getConnectionSettings.mockResolvedValue({ provider: 'web' });
        const manager = new GeminiSessionManager();
        manager.ensureInitialized = vi.fn(async () => {});
        manager.auth = {
            forceContextRefresh: vi.fn(),
            getCurrentIndex: vi.fn(() => '1'),
        };
        manager.dispatcher = {
            dispatch: vi.fn(async () => {
                throw new Error('Missing Gemini Web auth token: fSid');
            }),
        };

        try {
            const result = await manager.handleSendPrompt(
                { text: 'hello', sessionId: 'session-web' },
                vi.fn()
            );

            expect(manager.auth.forceContextRefresh).toHaveBeenCalledTimes(1);
            expect(chrome.storage.local.remove).toHaveBeenCalledWith(['geminiContext']);
            expect(warnSpy).toHaveBeenCalledWith(
                '[Gemini Nexus] Failed to clear stale Web auth context:',
                storageError
            );
            expect(result).toEqual(
                expect.objectContaining({
                    action: 'GEMINI_REPLY',
                    sessionId: 'session-web',
                    status: 'error',
                    text: expect.stringContaining('Please log in'),
                })
            );
            expect(result.text).toContain('gemini.google.com/u/1/');
        } finally {
            warnSpy.mockRestore();
        }
    });

    it.each([
        ['API Error (400): maximum length 4290 tokens', 'validation'],
        ['API Error (401): Sign in to your API provider', 'auth'],
    ])(
        'preserves the API message without changing Web settings for %s',
        async (message, errorKind) => {
            const manager = new GeminiSessionManager();
            manager.dispatcher.dispatch = vi.fn().mockRejectedValue(new Error(message));
            manager.auth.forceContextRefresh = vi.fn();
            const result = await manager.handleSendPrompt({ text: 'hi' }, vi.fn());
            expect(result).toMatchObject({ status: 'error', text: 'Error: ' + message, errorKind });
            expect(manager.auth.forceContextRefresh).not.toHaveBeenCalled();
            expect(chrome.storage.local.remove).not.toHaveBeenCalled();
        }
    );

    it('passes request provider overrides to connection settings lookup', async () => {
        getConnectionSettings.mockResolvedValue({ provider: 'openai' });
        const manager = new GeminiSessionManager();
        manager.dispatcher = {
            dispatch: vi.fn(async () => ({
                action: 'GEMINI_REPLY',
                status: 'success',
                text: 'ok',
            })),
        };

        await manager.handleSendPrompt(
            {
                text: 'describe image',
                provider: 'openai',
                model: 'grok-4.3',
                files: [
                    {
                        base64: 'data:image/png;base64,AAAA',
                        type: 'image/png',
                        name: 'image.png',
                    },
                ],
            },
            vi.fn()
        );

        expect(getConnectionSettings).toHaveBeenCalledWith({ provider: 'openai' });
        expect(manager.dispatcher.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'openai',
                model: 'grok-4.3',
            }),
            expect.objectContaining({ provider: 'openai' }),
            [
                {
                    base64: 'data:image/png;base64,AAAA',
                    type: 'image/png',
                    name: 'image.png',
                },
            ],
            expect.any(Function),
            expect.any(AbortSignal),
            undefined
        );
    });

    it('forwards only live progress and preserves an already-sent warning even for a 429', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        getConnectionSettings.mockResolvedValue({ provider: 'web' });
        const manager = new GeminiSessionManager();
        manager.ensureInitialized = vi.fn();
        const onProgress = vi.fn();
        const onUpdate = vi.fn();
        let notify;
        manager.dispatcher.dispatch = vi.fn(
            async (_request, _settings, _files, _update, _signal, progress) => {
                notify = progress;
                progress('reading');
                throw Object.assign(new Error('429. Already sent. Check Gemini.'), {
                    webSent: true,
                });
            }
        );
        const result = await manager.handleSendPrompt(
            { text: 'hello' },
            onUpdate,
            'prompt',
            onProgress
        );
        notify('recovering');
        expect(onProgress).toHaveBeenCalledExactlyOnceWith('reading');
        expect(onUpdate).not.toHaveBeenCalled();
        expect(result).toMatchObject({
            status: 'error',
            webSent: true,
            retryable: false,
            errorKind: 'rate_limit',
            text: expect.stringContaining('Already sent'),
        });
    });
});
