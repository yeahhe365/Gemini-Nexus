// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageManager } from '../core/image_manager.js';
import { SessionManager } from '../core/session_manager.js';
import { bindToolButtonEvents } from '../boot/tool_button_events.js';
import { AppController } from './app_controller.js';
import { saveSessionsToStorage, sendToBackground } from '../../shared/messaging/index.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(),
}));

vi.mock('../render/context_compression.js', () => ({
    appendContextCompressionNotice: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({
    downloadTextFile: vi.fn(),
    saveGroupsToStorage: vi.fn(),
    saveSessionsToStorage: vi.fn(),
    sendToBackground: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
    formatT: (key, { usedPercent }) => key + usedPercent,
}));

function createUi() {
    const inputFn = document.createElement('textarea');
    inputFn.focus = vi.fn();

    return {
        chat: { togglePageContext: vi.fn(), toggleLiveArtifacts: vi.fn() },
        clearChatHistory: vi.fn(),
        historyDiv: document.createElement('div'),
        inputFn,
        modelSelect: { value: 'gemini-test' },
        renderHistoryList: vi.fn(),
        resetInput: vi.fn(),
        getChatScrollState: vi.fn(() => ({ scrollTop: 120, isNearBottom: false })),
        restoreChatScrollState: vi.fn(),
        scrollToBottom: vi.fn(),
        settings: {
            connectionData: { provider: 'web' },
            updateContextSettings: vi.fn(),
            updateConnectionSettings: vi.fn(),
            updateSidebarBehavior: vi.fn(),
            updateSidePanelScope: vi.fn(),
        },
        setBrowserControlVisible: vi.fn(),
        setPageContextAvailable: vi.fn(),
        setLoading: vi.fn(),
        updateBrowserControlState: vi.fn(),
        updateWebThinkingToggle: vi.fn(),
        setBrowserControlCallbacks: vi.fn(),
        updateModelList: vi.fn(),
        updateWebModelLocks: vi.fn(),
        openTabSelector: vi.fn(),
        updateStatus: vi.fn(),
    };
}

function createAppHarness() {
    const sessionManager = new SessionManager();
    const ui = createUi();
    const imageManager = {
        getFiles: vi.fn(() => []),
        clearFile: vi.fn(),
    };
    const app = new AppController(sessionManager, ui, imageManager);
    return { app, sessionManager, ui };
}

function createComposerHarness() {
    const { app, ui, sessionManager } = createAppHarness();
    const onUrlDrop = vi.fn();
    ui.resetInput.mockImplementation(() => {
        ui.inputFn.value = '';
    });
    const images = new ImageManager(
        {
            imageInput: document.createElement('input'),
            imagePreview: document.createElement('div'),
            inputWrapper: document.createElement('div'),
            inputFn: ui.inputFn,
        },
        { onUrlDrop }
    );
    app.imageManager = app.messageHandler.imageManager = app.prompt.imageManager = images;
    return { app, ui, sessionManager, images, onUrlDrop };
}

function backgroundEvent(payload) {
    return { data: { action: 'BACKGROUND_MESSAGE', payload } };
}

function restoreEvent(payload) {
    return {
        data: {
            action: 'RESTORE_SESSIONS',
            payload,
        },
    };
}

function realSession(overrides = {}) {
    return {
        id: 'real',
        title: 'Real chat',
        timestamp: 100,
        messages: [{ role: 'user', text: 'Hello' }],
        context: null,
        ...overrides,
    };
}

describe('AppController session restore behavior', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    });

    it.each([
        ['HISTORY_LOAD_FAILED', 'historyLoadFailed'],
        ['HISTORY_SAVE_FAILED', 'historySaveFailed'],
        ['STORAGE_QUOTA_EXCEEDED', 'storageQuotaExceeded98'],
    ])('displays %s without clearing a later status', async (action, message) => {
        vi.useFakeTimers();
        try {
            const { app, ui } = createAppHarness();
            ui.chat.statusDiv = document.createElement('div');
            await app.handleIncomingMessage({ data: { action, payload: { usedPercent: 98 } } });
            expect(ui.updateStatus).toHaveBeenCalledWith(message);
            ui.chat.statusDiv.innerText = 'Reading page';
            vi.advanceTimersByTime(12000);
            expect(ui.updateStatus).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
        }
    });

    it('updates and clears Web locks without restoring connection settings or the model list', async () => {
        const { app, ui } = createAppHarness();
        const locks = { values: ['neon'], expiresAt: Date.now() + 600000 };
        for (const payload of [locks, null]) {
            await app.handleIncomingMessage({
                data: { action: 'RESTORE_WEB_MODEL_LOCKS', payload },
            });
        }
        expect(ui.updateWebModelLocks.mock.calls).toEqual([[locks], [null]]);
        expect(ui.settings.updateConnectionSettings).not.toHaveBeenCalled();
        expect(ui.updateModelList).not.toHaveBeenCalled();
    });

    it('restores a valid remembered-tab bound session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'real';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));

        expect(sessionManager.currentSessionId).toBe('real');
        expect(app.boundSessionId).toBe('real');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('falls back to draft when a remembered-tab binding points to a removed blank session', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.currentTabId = 123;
        app.boundSessionId = 'blank';
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(
            restoreEvent([
                {
                    id: 'blank',
                    title: 'New Chat',
                    timestamp: 200,
                    messages: [],
                },
                realSession(),
            ])
        );

        expect(sessionManager.currentSessionId).toBeNull();
        expect(sessionManager.sessions).toEqual([expect.objectContaining({ id: 'real' })]);
        expect(saveSessionsToStorage).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            { type: 'pruneSessions' }
        );
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_SIDE_PANEL_SESSION_BINDING',
                payload: {
                    tabId: 123,
                    sessionId: null,
                },
            },
            '*'
        );
        expect(ui.clearChatHistory).toHaveBeenCalled();
    });

    it('restores the active tab binding after sessions are already loaded', async () => {
        const { app, sessionManager } = createAppHarness();
        app.sidePanelScope = 'remembered_tabs';

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        expect(sessionManager.currentSessionId).toBeNull();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: {
                    tabId: 123,
                    sessionId: 'real',
                },
            },
        });

        expect(app.currentTabId).toBe(123);
        expect(sessionManager.currentSessionId).toBe('real');
    });

    it('updates page-context availability from restored tab context', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: 123 },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(true);

        app.pageContextActive = true;
        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
                payload: { tabId: null },
            },
        });
        expect(ui.setPageContextAvailable).toHaveBeenCalledWith(false);
        expect(app.pageContextActive).toBe(false);
        expect(ui.chat.togglePageContext).toHaveBeenCalledWith(false);
    });

    it('restores saved groups and rerenders history after sessions are loaded', async () => {
        const { app, sessionManager, ui } = createAppHarness();

        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.renderHistoryList.mockClear();

        await app.handleIncomingMessage({
            data: {
                action: 'RESTORE_GROUPS',
                payload: [{ id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false }],
            },
        });

        expect(sessionManager.groups).toEqual([
            { id: 'group-1', title: 'Work', timestamp: 1, isExpanded: false },
        ]);
        expect(ui.renderHistoryList).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'real' })],
            [expect.objectContaining({ id: 'group-1' })],
            sessionManager.currentSessionId,
            expect.objectContaining({ onAddGroup: expect.any(Function) }),
            { isGenerating: false, generatingSessionId: null }
        );
    });

    it('rerenders the current chat when storage updates add an AI reply', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        const markRendered = vi.spyOn(app.messageHandler, 'markSessionRenderedFromStorage');
        app.sidePanelScope = 'remembered_tabs';
        sessionManager.setSessions([realSession()]);
        sessionManager.setCurrentId('real');

        await app.handleIncomingMessage(
            restoreEvent([
                realSession({
                    messages: [
                        { role: 'user', text: 'Hello' },
                        { role: 'ai', text: 'Hi there' },
                    ],
                }),
            ])
        );

        expect(sessionManager.currentSessionId).toBe('real');
        expect(ui.clearChatHistory).toHaveBeenCalled();
        expect(ui.getChatScrollState).toHaveBeenCalled();
        expect(ui.restoreChatScrollState).toHaveBeenCalledWith({
            scrollTop: 120,
            isNearBottom: false,
        });
        expect(ui.scrollToBottom).not.toHaveBeenCalled();
        expect(markRendered).toHaveBeenCalledWith('real', 2);
    });

    it('keeps an unsent follow-up when a reply refreshes the chat from storage', async () => {
        const { app, ui } = createAppHarness();
        app.boundSessionId = 'real';
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.inputFn.value = 'my next question';
        ui.resetInput.mockClear();
        await app.handleIncomingMessage(
            restoreEvent([
                realSession({
                    messages: [
                        { role: 'user', text: 'Hello' },
                        { role: 'ai', text: 'Hi' },
                    ],
                }),
            ])
        );
        expect(ui.resetInput).not.toHaveBeenCalled();
        expect(ui.inputFn.value).toBe('my next question');
    });

    it('refreshes the visible turns when a second panel edits or truncates history', async () => {
        const { app, ui } = createComposerHarness();
        app.boundSessionId = 'real';
        const message = { role: 'user', text: 'new' };
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.clearChatHistory.mockClear();
        ui.inputFn.value = 'my follow-up';
        for (const messages of [[message], [message, { role: 'user', text: 'newer' }], [message]]) {
            await app.handleIncomingMessage(restoreEvent([realSession({ messages })]));
        }
        await app.handleIncomingMessage(
            restoreEvent([realSession({ title: 'renamed', messages: [message] })])
        );
        expect(ui.clearChatHistory).toHaveBeenCalledTimes(3);
        expect(ui.inputFn.value).toBe('my follow-up');
    });

    it('does not reopen a chat over a new draft on the next history update', async () => {
        const { app, sessionManager, ui } = createAppHarness();
        app.sidePanelScope = 'global';
        app.sidebarRestoreBehavior = 'restore';
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        app.handleNewChat();
        ui.resetInput.mockClear();
        ui.inputFn.value = 'pending';
        await app.handleIncomingMessage(restoreEvent([realSession({ title: 'renamed' })]));
        expect(sessionManager.currentSessionId).toBeNull();
        expect(ui.resetInput).not.toHaveBeenCalled();
    });

    it('recovers the blank-tab draft when another panel deletes the open chat', async () => {
        const { app, ui, images } = createComposerHarness();
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.inputFn.value = 'keep this question';
        images.addFile('data:image/png;base64,AAAA', 'image/png', 'local.png');
        app.switchToSession('real');
        ui.inputFn.value = 'only for the deleted chat';
        await app.handleIncomingMessage(restoreEvent([]));
        expect(ui.inputFn.value).toBe('keep this question');
        expect(images.getFiles()).toEqual([expect.objectContaining({ name: 'local.png' })]);
    });

    it('does not let late switches to missing sessions detach the visible composer', async () => {
        const { app, sessionManager } = createAppHarness();
        app.boundSessionId = 'real';
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'SWITCH_SESSION', sessionId: 'gone' })
        );
        expect(sessionManager.currentSessionId).toBe('real');
    });

    it('isolates immediate resends from cancelled replies, stale errors and worker wakeups', async () => {
        const { app, ui, sessionManager } = createAppHarness();
        await app.prompt.sendText('first');
        const first = sendToBackground.mock.lastCall[0];
        app.handleCancel();
        expect(first.requestId).toEqual(expect.any(String));
        expect(sendToBackground).toHaveBeenLastCalledWith({
            action: 'CANCEL_PROMPT',
            requestId: first.requestId,
        });
        await app.prompt.sendText('second');
        const second = sendToBackground.mock.lastCall[0];
        expect(second.requestId).not.toBe(first.requestId);
        expect(second.sessionId).toBe(first.sessionId);
        const { sessionId, requestId } = second;
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'SERVICE_WORKER_STARTED', ts: Date.now() })
        );
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_REPLY',
                sessionId,
                requestId: first.requestId,
                status: 'cancelled',
            })
        );
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'SEND_PROMPT',
                requestId: first.requestId,
                error: 'stale',
            })
        );
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'FETCH_IMAGE',
                error: 'image error',
            })
        );
        expect(app.isGenerating).toBe(true);
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_WEB_PROGRESS',
                source: 'sidepanel',
                requestId,
                sessionId,
                stage: 'loading',
            })
        );
        expect(ui.updateStatus).toHaveBeenLastCalledWith('webLoading');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_WEB_PROGRESS',
                source: 'sidepanel',
                requestId: first.requestId,
                sessionId,
                stage: 'reading',
            })
        );
        expect(ui.updateStatus).toHaveBeenLastCalledWith('webLoading');
        sessionManager.enterDraft();
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'GEMINI_STREAM_UPDATE', requestId, sessionId, text: 'fresh' })
        );
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_STREAM_UPDATE',
                requestId: first.requestId,
                sessionId,
                text: 'old',
            })
        );
        expect(app.messageHandler.getStreamRawText(sessionId)).toBe('fresh');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_REPLY',
                sessionId,
                requestId,
                status: 'success',
                text: 'done',
            })
        );
        expect(app.isGenerating).toBe(false);
        expect(app.messageHandler.getStreamRawText(sessionId)).toBe('');
    });

    it('clears the correct stream on cancellation after switching away', async () => {
        const { app, sessionManager } = createAppHarness();
        sessionManager.setSessions([realSession()]);
        await app.prompt.sendText('first');
        const { sessionId, requestId } = sendToBackground.mock.lastCall[0];
        app.switchToSession('real');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'GEMINI_STREAM_UPDATE',
                requestId,
                sessionId,
                text: 'partial',
            })
        );
        expect(app.messageHandler.getStreamRawText(sessionId)).toBe('partial');
        app.handleCancel();
        expect(app.messageHandler.getStreamRawText(sessionId)).toBe('');
    });

    it('stops the matching request when deleting the generating chat', async () => {
        const { app } = createAppHarness();
        await app.prompt.sendText('running');
        const { sessionId, requestId } = sendToBackground.mock.lastCall[0];
        app.handleDeleteSession(sessionId);
        expect(sendToBackground).toHaveBeenCalledWith({ action: 'CANCEL_PROMPT', requestId });
        expect(app.isGenerating).toBe(false);
    });

    it('restores the same unsent draft across tabs with a global sidebar', async () => {
        const { app, ui } = createAppHarness();
        ui.resetInput.mockImplementation(() => {
            ui.inputFn.value = '';
        });
        app.sidePanelScope = 'global';
        app.sidebarRestoreBehavior = 'new';
        app.currentTabId = 7;
        await app.handleIncomingMessage(restoreEvent([realSession()]));
        ui.inputFn.value = 'global draft';
        app.switchToSession('real');
        await app.handleIncomingMessage({
            data: { action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT', payload: { tabId: 11 } },
        });
        app.handleNewChat();
        expect(ui.inputFn.value).toBe('global draft');
    });

    it('never sends only the text when a selected attachment is still loading', async () => {
        const { app, ui, sessionManager, images, onUrlDrop } = createComposerHarness();
        ui.inputFn.value = 'describe this';
        images._addHtmlImages('<img src="https://example.org/a.png">', 'drop');
        await app.prompt.send();
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(ui.inputFn.value).toBe('describe this');
        expect(sessionManager.currentSessionId).toBeNull();
        expect(ui.updateStatus).toHaveBeenCalledWith('waitForAttachments');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'FETCH_IMAGE_RESULT',
                requestId: onUrlDrop.mock.lastCall[1],
                base64: 'data:image/png;base64,AAAA',
                type: 'image/png',
                name: 'a.png',
            })
        );
        expect(sendToBackground).not.toHaveBeenCalled();
        await app.prompt.send();
        expect(sendToBackground.mock.lastCall[0]).toMatchObject({
            action: 'SEND_PROMPT',
            text: 'describe this',
            files: [{ name: 'a.png' }],
        });
        const sessionId = sessionManager.currentSessionId;
        ui.inputFn.value = 'next question';
        app.handleNewChat();
        expect(ui.inputFn.value).toBe('');
        app.switchToSession(sessionId);
        expect(ui.inputFn.value).toBe('next question');
        expect(images.getFiles()).toEqual([]);
        app.handleCancel();
    });

    it('does not attach a removed image when several drops finish out of order', async () => {
        const { app, images, onUrlDrop } = createComposerHarness();
        images._addHtmlImages(
            '<img src="https://example.org/1.png"><img src="https://example.org/2.png">',
            'drop'
        );
        const ids = onUrlDrop.mock.calls.map(([, id]) => id);
        expect(ids[0]).not.toBe(ids[1]);
        images.imagePreview.querySelector('.preview-remove-btn').click();
        for (const index of [0, 1, 1])
            await app.handleIncomingMessage(
                backgroundEvent({
                    action: 'FETCH_IMAGE_RESULT',
                    requestId: ids[index],
                    base64: 'data:image/png;base64,AAAA',
                    type: 'image/png',
                    name: `${index + 1}.png`,
                })
            );
        expect(images.getFiles().map((file) => file.name)).toEqual(['2.png']);
    });

    it('keeps unsent text when history first loads into a blank tab', async () => {
        const { app, ui } = createComposerHarness();
        ui.inputFn.value = 'typed before restore';
        await app.handleIncomingMessage({
            data: { action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT', payload: { tabId: 8 } },
        });
        await app.handleIncomingMessage(restoreEvent([]));
        expect(ui.inputFn.value).toBe('typed before restore');
    });

    it('routes quotes once to the initiating draft even when several panels share a tab', async () => {
        const { app, ui, sessionManager } = createComposerHarness();
        const other = createComposerHarness();
        sessionManager.setSessions([realSession()]);
        document.body.innerHTML = '<button id="quote-btn"></button>';
        bindToolButtonEvents(app, ui);
        document.getElementById('quote-btn').click();
        const { requestId } = sendToBackground.mock.lastCall[0];
        app.switchToSession('real');
        ui.inputFn.value = 'separate';
        const result = backgroundEvent({ action: 'SELECTION_RESULT', text: 'quote', requestId });
        await other.app.handleIncomingMessage(result);
        await app.handleIncomingMessage(result);
        expect(other.ui.inputFn.value).toBe('');
        expect(ui.inputFn.value).toBe('separate');
        app.handleNewChat();
        await app.handleIncomingMessage(result);
        expect(ui.inputFn.value).toBe('> quote\n\n');
        expect(requestId).toEqual(expect.any(String));
    });

    it('ignores superseded and foreign picker results before OCR, including stale errors', async () => {
        const { app, ui, images } = createComposerHarness();
        const previous = app.setCaptureMode('snip');
        const current = app.setCaptureMode('ocr');
        const crop = (requestId) =>
            backgroundEvent({
                action: 'CROP_SCREENSHOT',
                requestId,
                image: 'data:image/png;base64,BBBB',
                cropped: true,
            });
        for (const id of [previous, 'unknown', undefined]) {
            await app.handleIncomingMessage(crop(id));
            await app.handleIncomingMessage(
                backgroundEvent({
                    action: 'SCREEN_CAPTURE_ERROR',
                    requestId: id,
                    error: 'old picker',
                })
            );
        }
        expect(ui.updateStatus).not.toHaveBeenCalled();
        await Promise.all([
            app.handleIncomingMessage(crop(current)),
            app.handleIncomingMessage(crop(current)),
        ]);
        expect(sendToBackground).toHaveBeenCalledTimes(1);
        expect(sendToBackground.mock.lastCall[0]).toMatchObject({
            action: 'SEND_PROMPT',
            text: 'ocrPrompt',
        });
        expect(images.getFiles()).toEqual([]);
        app.handleCancel();
        await app.handleIncomingMessage(crop(current));
        expect(sendToBackground).toHaveBeenCalledTimes(2);
        expect(images.getFiles()).toEqual([]);
    });

    it('keeps an OCR result in the draft after leaving and returning during a crop', async () => {
        const { app, sessionManager, images } = createComposerHarness();
        sessionManager.setSessions([realSession()]);
        const requestId = app.setCaptureMode('ocr');
        const pending = () =>
            app.handleIncomingMessage(
                backgroundEvent({
                    action: 'CROP_SCREENSHOT',
                    requestId,
                    image: 'data:image/png;base64,BBBB',
                    cropped: true,
                })
            );
        app.switchToSession('real');
        app.handleNewChat();
        await pending();
        expect(images.getFiles()).toEqual([expect.objectContaining({ name: 'snip.png' })]);
        expect(sendToBackground).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SEND_PROMPT' })
        );
    });

    it('clears the picker hint and never auto-sends after the active tab changes in global mode', async () => {
        const { app, ui, images } = createComposerHarness();
        app.sidePanelScope = 'global';
        app.currentTabId = 4;
        const requestId = app.setCaptureMode('screenshot_translate');
        await app.handleIncomingMessage({
            data: { action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT', payload: { tabId: 5 } },
        });
        expect(ui.updateStatus).toHaveBeenLastCalledWith('');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'CROP_SCREENSHOT',
                requestId,
                cropped: true,
                image: 'cropped',
            })
        );
        expect(images.getFiles()).toEqual([expect.objectContaining({ base64: 'cropped' })]);
        expect(sendToBackground).not.toHaveBeenCalled();
    });

    it('uses already-cropped pixels once and drops cancelled requests silently', async () => {
        const { app, ui, images } = createComposerHarness();
        const cancelled = app.setCaptureMode('ocr');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'SCREEN_CAPTURE_ERROR',
                requestId: cancelled,
                cancelled: true,
            })
        );
        expect(ui.updateStatus).toHaveBeenLastCalledWith('');
        const shot = app.setCaptureMode('snip');
        for (const requestId of [cancelled, shot, shot]) {
            await app.handleIncomingMessage(
                backgroundEvent({
                    action: 'CROP_SCREENSHOT',
                    requestId,
                    cropped: true,
                    image: 'cropped',
                })
            );
        }
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(images.getFiles()).toEqual([expect.objectContaining({ base64: 'cropped' })]);
    });

    it.each(['ocr', 'screenshot_translate'])(
        'sends only the cropped image for %s and keeps the draft intact',
        async (mode) => {
            const { app, ui, images } = createComposerHarness();
            ui.inputFn.value = 'keep for later';
            images.addFile('data:image/png;base64,AAAA', 'image/png', 'mine.png');
            const requestId = app.setCaptureMode(mode);
            await app.handleIncomingMessage(
                backgroundEvent({
                    action: 'CROP_SCREENSHOT',
                    requestId,
                    image: 'data:image/png;base64,BBBB',
                    cropped: true,
                })
            );
            expect(sendToBackground.mock.lastCall[0]).toMatchObject({
                action: 'SEND_PROMPT',
                files: [{ name: 'snip.png' }],
            });
            expect(ui.inputFn.value).toBe('keep for later');
            expect(images.getFiles().map((file) => file.name)).toEqual(['mine.png']);
            app.handleCancel();
        }
    );

    it('does not send an OCR crop into the chat opened during the crop', async () => {
        const { app, ui, images, sessionManager } = createComposerHarness();
        sessionManager.setSessions([realSession(), realSession({ id: 'other' })]);
        app.switchToSession('real');
        const requestId = app.setCaptureMode('ocr');
        const crop = () =>
            app.handleIncomingMessage(
                backgroundEvent({
                    action: 'CROP_SCREENSHOT',
                    requestId,
                    image: 'data:image/png;base64,BBBB',
                    cropped: true,
                })
            );
        app.switchToSession('other');
        ui.inputFn.value = 'other chat';
        await crop();
        expect(sendToBackground).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SEND_PROMPT' })
        );
        expect(ui.inputFn.value).toBe('other chat');
        expect(images.getFiles()).toEqual([]);
        app.switchToSession('real');
        expect(images.getFiles().map((file) => file.name)).toEqual(['snip.png']);
    });

    it.each(['ocr', 'screen_capture'])(
        'routes the result of an open %s picker to the original chat',
        async (mode) => {
            const { app, ui, images, sessionManager } = createComposerHarness();
            sessionManager.setSessions([realSession(), realSession({ id: 'other' })]);
            app.switchToSession('real');
            const requestId = app.setCaptureMode(mode);
            app.switchToSession('other');
            app.setCaptureMode('snip');
            ui.inputFn.value = 'other chat';
            const base64 = 'data:image/png;base64,BBBB';
            await app.handleIncomingMessage(
                backgroundEvent(
                    mode === 'ocr'
                        ? {
                              action: 'CROP_SCREENSHOT',
                              requestId,
                              image: 'data:image/png;base64,BBBB',
                              cropped: true,
                          }
                        : {
                              action: 'FETCH_IMAGE_RESULT',
                              requestId,
                              base64,
                              type: 'image/png',
                              name: 'screen_capture.png',
                          }
                )
            );
            expect(sendToBackground).not.toHaveBeenCalledWith(
                expect.objectContaining({ action: 'SEND_PROMPT' })
            );
            expect(ui.inputFn.value).toBe('other chat');
            expect(images.getFiles()).toEqual([]);
            app.switchToSession('real');
            expect(images.getFiles()).toEqual([expect.objectContaining({ base64 })]);
        }
    );

    it('routes delayed image loads back to their tab draft and discards sent drafts', async () => {
        const { app, ui, images, onUrlDrop } = createComposerHarness();
        const select = (tabId) =>
            app.handleIncomingMessage({
                data: { action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT', payload: { tabId } },
            });
        await select(1);
        await app.handleIncomingMessage(restoreEvent([]));
        ui.inputFn.value = 'first tab';
        images._addHtmlImages('<img src="https://example.org/test.png">', 'drop');
        expect(onUrlDrop).toHaveBeenCalledTimes(1);
        const requestId = onUrlDrop.mock.lastCall[1];
        images._addHtmlImages('<img src="https://example.org/failed.png">', 'drop');
        await select(2);
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'FETCH_IMAGE',
                requestId: onUrlDrop.mock.lastCall[1],
                error: 'failed',
            })
        );
        expect(app.sessionFlow.findRequestDraft(requestId).attachments.files).toHaveLength(1);
        expect(ui.inputFn.value).toBe('');
        ui.inputFn.value = 'second tab';
        const result = {
            action: 'FETCH_IMAGE_RESULT',
            requestId,
            base64: 'data:image/png;base64,AAAA',
            type: 'image/png',
            name: 'first.png',
        };
        await app.handleIncomingMessage(backgroundEvent(result));
        expect(images.getFiles()).toEqual([]);
        await select(1);
        expect(ui.inputFn.value).toBe('first tab');
        expect(images.getFiles()).toEqual([expect.objectContaining({ name: 'first.png' })]);
        await app.prompt.send();
        expect(sendToBackground.mock.lastCall[0].files).toEqual([
            expect.objectContaining({ name: 'first.png' }),
        ]);
        await app.handleIncomingMessage(backgroundEvent(result));
        expect(images.getFiles()).toEqual([]);
        await select(2);
        expect(ui.inputFn.value).toBe('second tab');
        app.handleCancel();
    });

    it('stops on a matching send failure without waiting for the idle timer', async () => {
        const { app, ui } = createAppHarness();
        await app.prompt.sendText('first');
        const { requestId } = sendToBackground.mock.lastCall[0];
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'BACKGROUND_REQUEST_ERROR',
                requestAction: 'SEND_PROMPT',
                requestId,
                error: 'Worker disconnected',
            })
        );
        expect(app.isGenerating).toBe(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('Worker disconnected');
    });

    it('keeps both Gemini choices in memory when a settings save follows a picker change', () => {
        const { app, ui } = createAppHarness();
        const settings = ui.settings.connectionData;
        settings.provider = 'official';
        app.handleModelChange('gemini-4-neon');
        settings.provider = 'web';
        app.handleModelChange('hydrogen');
        expect(settings).toMatchObject({
            webSelectedModel: 'hydrogen',
            officialSelectedModel: 'gemini-4-neon',
            selectedModel: 'hydrogen',
        });
    });

    it('saves model changes with the active provider so OpenAI selection can persist separately', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData.provider = 'openai';

        app.handleModelChange('gpt-5');

        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_MODEL',
                payload: {
                    provider: 'openai',
                    model: 'gpt-5',
                },
            },
            '*'
        );
    });

    it('cycles manual Gemini Web thinking through low, medium and high', () => {
        const { app, ui } = createAppHarness();
        ui.modelSelect.value = 'neon';
        ui.settings.connectionData = { provider: 'web', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(ui.settings.connectionData.webThinkingLevel).toBe('low');
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData);
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'low',
            },
            '*'
        );

        app.handleWebThinkingToggle();
        expect(ui.settings.connectionData.webThinkingLevel).toBe('medium');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            { action: 'SAVE_WEB_THINKING_LEVEL', payload: 'medium' },
            '*'
        );

        app.handleWebThinkingToggle();
        expect(ui.settings.connectionData.webThinkingLevel).toBe('high');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
                action: 'SAVE_WEB_THINKING_LEVEL',
                payload: 'high',
            },
            '*'
        );
    });

    it('preserves the manual thinking choice while Auto ignores toggles', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData = { provider: 'web', webThinkingLevel: 'medium' };
        ui.modelSelect.value = 'auto';
        app.handleModelChange('auto');
        app.handleWebThinkingToggle();
        ui.modelSelect.value = 'carbon';
        app.handleModelChange('carbon');
        expect(ui.settings.connectionData.webThinkingLevel).toBe('medium');
        expect(window.parent.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SAVE_WEB_THINKING_LEVEL' }),
            '*'
        );
    });

    it('does not toggle Web thinking for non-Web providers', () => {
        const { app, ui } = createAppHarness();
        ui.settings.connectionData = { provider: 'official', webThinkingLevel: 'high' };

        app.handleWebThinkingToggle();

        expect(window.parent.postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'SAVE_WEB_THINKING_LEVEL' }),
            '*'
        );
        expect(ui.updateWebThinkingToggle).toHaveBeenCalledWith(ui.settings.connectionData);
    });

    it('toggles Live Artifacts mode and updates the chat tool state', () => {
        const { app, ui } = createAppHarness();

        app.toggleLiveArtifacts();

        expect(app.liveArtifactsEnabled).toBe(true);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenCalledWith(true);

        app.toggleLiveArtifacts(false);

        expect(app.liveArtifactsEnabled).toBe(false);
        expect(ui.chat.toggleLiveArtifacts).toHaveBeenLastCalledWith(false);
    });

    it('formats Live Artifact follow-up payloads and sends them back into the current chat', async () => {
        const { app } = createAppHarness();
        const sendText = vi.spyOn(app.prompt, 'sendText').mockResolvedValue();

        await app.handleLiveArtifactFollowUp({
            instruction: '继续细化第二个方案',
            title: '方案矩阵',
            state: { selected: 'B' },
        });

        expect(sendText).toHaveBeenCalledWith(
            expect.stringContaining('请根据 Live Artifact 中的交互选择继续处理。')
        );
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('继续细化第二个方案'));
        expect(sendText).toHaveBeenCalledWith(expect.stringContaining('"selected": "B"'));
    });

    it('sends the standalone host flag when enabling browser control', () => {
        const { app, ui } = createAppHarness();

        app.setHostContext({ isTab: true });
        app.toggleBrowserControl(true);

        expect(app.browserControlActive).toBe(true);
        expect(ui.setBrowserControlVisible).toHaveBeenCalledWith(true);
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'TOGGLE_BROWSER_CONTROL',
            enabled: true,
            hostIsTab: true,
        });
    });

    it('rolls back optimistic browser control UI when background enable fails', async () => {
        const { app, ui } = createAppHarness();
        const button = document.createElement('button');
        button.id = 'browser-control-btn';
        document.body.appendChild(button);

        app.toggleBrowserControl(true);
        expect(app.browserControlActive).toBe(true);
        expect(button.classList.contains('active')).toBe(true);

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'BROWSER_CONTROL_TOGGLE_RESULT',
                    enabled: true,
                    status: 'error',
                    error: 'No controllable browser tab is selected.',
                },
            },
        });

        expect(app.browserControlActive).toBe(false);
        expect(button.classList.contains('active')).toBe(false);
        expect(ui.setBrowserControlVisible).toHaveBeenLastCalledWith(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('No controllable browser tab is selected.');
    });

    it.each(['GET_OPEN_TABS', 'SWITCH_TAB'])(
        'keeps a running prompt active on %s failure',
        async (requestAction) => {
            const { app, ui } = createAppHarness();
            app.toggleBrowserControl(true);
            app.prompt.setGeneratingState(true, 'active');

            await app.handleIncomingMessage({
                data: {
                    action: 'BACKGROUND_MESSAGE',
                    payload: {
                        action: 'BACKGROUND_REQUEST_ERROR',
                        requestAction,
                        error: 'Side panel unavailable',
                    },
                },
            });

            expect(ui.updateStatus).toHaveBeenCalledWith('Side panel unavailable');
            expect(app.isGenerating).toBe(true);
            app.prompt.forceClearGenerating();
        }
    );

    it('shows open-tabs result errors instead of opening an empty selector', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'OPEN_TABS_RESULT',
                    tabs: [],
                    lockedTabId: 1,
                    error: 'Tabs unavailable',
                },
            },
        });

        expect(ui.updateStatus).toHaveBeenCalledWith('Tabs unavailable');
        expect(ui.openTabSelector).not.toHaveBeenCalled();
    });

    it('cancels an active control prompt before releasing the target', async () => {
        const { app, ui } = createAppHarness();
        app.toggleBrowserControl(true);
        await app.prompt.sendText('Read the page');
        const { onStop } = ui.setBrowserControlCallbacks.mock.calls[0][0];
        sendToBackground.mockClear();
        onStop();
        onStop();
        expect(sendToBackground.mock.calls).toEqual([
            [{ action: 'CANCEL_PROMPT', requestId: expect.any(String) }],
            [{ action: 'TOGGLE_BROWSER_CONTROL', enabled: false, hostIsTab: false }],
        ]);
        expect(app.isGenerating).toBe(false);
        expect(app.browserControlActive).toBe(false);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: null,
            attached: false,
        });
    });

    it('keeps ordinary chat running when control is enabled and stopped mid-reply', async () => {
        const { app } = createAppHarness();
        await app.prompt.sendText('Ordinary chat');
        app.toggleBrowserControl(true);
        app.toggleBrowserControl();
        expect(app.isGenerating).toBe(true);
        expect(sendToBackground).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'CANCEL_PROMPT' })
        );
        app.prompt.forceClearGenerating();
    });

    it('ignores late tab state, picker responses and stale callbacks after stop', async () => {
        const { app, ui } = createAppHarness();
        const tab = { id: 7, title: 'Test' };
        app.toggleBrowserControl(true);
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'OPEN_TABS_RESULT', tabs: [tab] })
        );
        const select = ui.openTabSelector.mock.calls[0][1];
        app.toggleBrowserControl(false);
        ui.updateBrowserControlState.mockClear();
        sendToBackground.mockClear();
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'TAB_LOCKED', tab, attached: true })
        );
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'OPEN_TABS_RESULT', tabs: [tab] })
        );
        select(7, true);
        expect(ui.openTabSelector).toHaveBeenCalledTimes(1);
        expect(ui.updateBrowserControlState).not.toHaveBeenCalled();
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(app.browserControlActive).toBe(false);
    });

    it('ignores startup and unrelated broadcasts, then clears a lost target without a global cancel', async () => {
        const { app, ui } = createAppHarness();
        app.currentTabId = 12;
        const lock = (tab, attached, tabId = 12) =>
            app.handleIncomingMessage(
                backgroundEvent({ action: 'TAB_LOCKED', tab, attached, tabId })
            );
        app.toggleBrowserControl(true);
        await lock(null, false);
        await lock({ id: 7 }, false);
        await lock(null, false);
        expect(app.browserControlActive).toBe(true);
        await lock({ id: 7 }, true);
        await lock(null, false, 42);
        await lock({ id: 8 }, false);
        expect(app.browserControlActive).toBe(true);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: { id: 8 },
            attached: false,
        });
        await app.prompt.sendText('Check the new tab');
        sendToBackground.mockClear();
        await lock(null, false);
        expect(app.browserControlActive).toBe(false);
        expect(app.isGenerating).toBe(false);
        expect(ui.setBrowserControlVisible).toHaveBeenLastCalledWith(false);
        expect(ui.updateBrowserControlState).toHaveBeenLastCalledWith({
            tab: null,
            attached: false,
        });
        expect(sendToBackground).not.toHaveBeenCalled();
    });

    it('keeps the final reply pending when the tool deliberately closed the last tab', async () => {
        const { app } = createAppHarness();
        app.toggleBrowserControl(true);
        await app.handleIncomingMessage(
            backgroundEvent({ action: 'TAB_LOCKED', tab: { id: 7 }, attached: true })
        );
        await app.prompt.sendText('Close this tab');
        await app.handleIncomingMessage(
            backgroundEvent({
                action: 'TAB_LOCKED',
                tab: null,
                closedByTool: true,
                attached: false,
            })
        );
        expect(app.browserControlActive).toBe(false);
        expect(app.isGenerating).toBe(true);
        app.prompt.forceClearGenerating();
    });

    it('forwards locked tab updates to the browser control bar state', async () => {
        const { app, ui } = createAppHarness();
        app.toggleBrowserControl(true);

        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: {
                    action: 'TAB_LOCKED',
                    attached: true,
                    tab: {
                        id: 7,
                        title: 'OpenAI News',
                        url: 'https://openai.com/news/',
                        controllable: true,
                    },
                },
            },
        });

        expect(ui.updateBrowserControlState).toHaveBeenCalledWith({
            attached: true,
            tab: {
                id: 7,
                title: 'OpenAI News',
                url: 'https://openai.com/news/',
                controllable: true,
            },
        });
    });

    it('ignores malformed incoming window messages', async () => {
        const { app, ui } = createAppHarness();

        await app.handleIncomingMessage({ data: null });
        await app.handleIncomingMessage({
            data: {
                action: 'BACKGROUND_MESSAGE',
                payload: null,
            },
        });

        expect(ui.updateBrowserControlState).not.toHaveBeenCalled();
        expect(ui.updateStatus).not.toHaveBeenCalled();
    });
});
