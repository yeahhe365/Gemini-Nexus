// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../core/session_manager.js';
import { PromptController } from './prompt.js';
import { appendMessage } from '../render/message.js';
import { saveSessionsToStorage, sendToBackground } from '../../shared/messaging/index.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => ({
    saveSessionsToStorage: vi.fn(),
    sendToBackground: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function createPromptHarness({ text = 'Hello', files = [], liveArtifactsEnabled = false } = {}) {
    const sessionManager = new SessionManager();
    sessionManager.enterDraft();

    const ui = {
        historyDiv: document.createElement('div'),
        inputFn: { value: text },
        settings: { connectionData: { provider: 'official' } },
        resetInput: vi.fn(),
        setLoading: vi.fn(),
        updateStatus: vi.fn(),
    };

    const imageManager = {
        getFiles: vi.fn(() => files),
        clearFile: vi.fn(),
    };

    const app = {
        pageContextActive: false,
        browserControlActive: false,
        hostIsTab: false,
        isGenerating: false,
        generatingSessionId: null,
        boundSessionId: null,
        liveArtifactsEnabled,
        // Mirrors AppController.getConnectionProvider(), which PromptController now defers to.
        getConnectionProvider: () => ui.settings?.connectionData?.provider || 'web',
        getSelectedModel: vi.fn(() => 'gemini-test'),
        saveCurrentTabSessionBinding: vi.fn(),
        sessionFlow: {
            refreshHistoryUI: vi.fn(),
            switchToSession: vi.fn(),
        },
    };

    const controller = new PromptController(sessionManager, ui, imageManager, app);
    return { app, controller, imageManager, sessionManager, ui };
}

describe('PromptController generation recovery', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('forceClearGenerating resets isGenerating and loading UI', () => {
        const { app, controller, ui } = createPromptHarness();
        app.isGenerating = true;
        app.generatingSessionId = 's1';
        controller.generationStartedAt = Date.now() - 60_000;
        controller.forceClearGenerating({ status: 'cleared' });
        expect(app.isGenerating).toBe(false);
        expect(app.generatingSessionId).toBeNull();
        expect(ui.setLoading).toHaveBeenCalledWith(false);
        expect(ui.updateStatus).toHaveBeenCalledWith('cleared');
    });

    it('markGenerationActivity re-arms the idle watchdog', () => {
        vi.useFakeTimers();
        try {
            const { app, controller } = createPromptHarness();
            app.isGenerating = true;
            app.generatingSessionId = 's1';
            app.browserControlActive = false;
            controller.generationStartedAt = Date.now();
            controller.lastGenerationActivityAt = Date.now();
            controller._armGenerationWatchdog(true);

            // Advance just under the default idle budget, then mark activity.
            vi.advanceTimersByTime(80_000);
            controller.markGenerationActivity();
            vi.advanceTimersByTime(80_000);
            // Still active within the new budget — should not time out.
            expect(app.isGenerating).toBe(true);
            expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'CANCEL_PROMPT' });

            // Full idle budget after last activity → cancel SW + clear UI.
            vi.advanceTimersByTime(20_000);
            expect(app.isGenerating).toBe(false);
            expect(sendToBackground).toHaveBeenCalledWith({ action: 'CANCEL_PROMPT' });
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancel clears stuck generating even without an active flag edge case', () => {
        const { app, controller, ui } = createPromptHarness();
        app.isGenerating = true;
        app.generatingSessionId = 's1';
        controller.cancel();
        expect(app.isGenerating).toBe(false);
        expect(sendToBackground).toHaveBeenCalledWith({ action: 'CANCEL_PROMPT' });
        expect(ui.setLoading).toHaveBeenCalledWith(false);
    });
});

describe('PromptController.send', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('includes the original revision in both edit writes without persisting it in chat data', async () => {
        const { app, controller, sessionManager } = createPromptHarness();
        app.rerender = vi.fn();
        const other = sessionManager.createSession();
        other.messages = [{ role: 'user', text: 'Unrelated' }];
        const session = sessionManager.createSession();
        session.title = 'before';
        session.messages = [
            { role: 'user', text: 'before' },
            { role: 'ai', text: 'response' },
        ];
        const editBase = { timestamp: session.timestamp, messageCount: 2, title: 'before' };
        await controller.resendFromMessage(0, 'after');
        expect(session).not.toHaveProperty('editBase');
        expect(saveSessionsToStorage.mock.lastCall[0]).toEqual([session]);
        expect(saveSessionsToStorage.mock.lastCall[1]).toMatchObject({
            type: 'replaceSession',
            sessionId: session.id,
            editBase,
        });
        expect(sendToBackground.mock.lastCall[0].sessionSnapshot).toMatchObject({
            id: session.id,
            editBase,
        });
        controller.cancel();
    });

    it('sends only the active conversation when another long chat is stored', async () => {
        const { controller, sessionManager } = createPromptHarness();
        const other = sessionManager.createSession();
        other.messages = [{ role: 'user', text: 'unrelated'.repeat(1000) }];
        const target = sessionManager.createSession();
        target.messages = [{ role: 'user', text: 'Previous' }];
        await controller.send();
        expect(saveSessionsToStorage).toHaveBeenCalledExactlyOnceWith([target], {
            type: 'upsertSession',
            sessionId: target.id,
        });
        controller.cancel();
    });

    it('creates and enters a persisted session when sending from draft state', async () => {
        const { app, controller, sessionManager, ui } = createPromptHarness();

        await controller.send();

        const session = sessionManager.getCurrentSession();
        expect(session).toBeTruthy();
        expect(session.title).toBe('Hello');
        expect(session.messages).toEqual([{ role: 'user', text: 'Hello' }]);

        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            'Hello',
            'user',
            null,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(saveSessionsToStorage).toHaveBeenCalledWith([session], {
            type: 'upsertSession',
            sessionId: session.id,
        });
        // Sending must not remount via switchToSession (that path RESET_CONTEXT).
        expect(app.sessionFlow.switchToSession).not.toHaveBeenCalled();
        expect(app.sessionFlow.refreshHistoryUI).toHaveBeenCalled();
        expect(app.boundSessionId).toBe(session.id);
        expect(app.saveCurrentTabSessionBinding).toHaveBeenCalledWith(session.id);
        expect(app.isGenerating).toBe(true);
        expect(app.generatingSessionId).toBe(session.id);
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                text: 'Hello',
                sessionId: session.id,
            })
        );
        // No RESET_CONTEXT on ordinary send when session.context is null.
        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'RESET_CONTEXT' });
    });

    it('sets background context when the session already has one, without resetting', async () => {
        const { controller, sessionManager } = createPromptHarness();
        sessionManager.createSession();
        const session = sessionManager.getCurrentSession();
        session.context = ['conversation', 'response', 'choice'];

        await controller.send();

        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'SET_CONTEXT',
            context: ['conversation', 'response', 'choice'],
            model: 'gemini-test',
        });
        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'RESET_CONTEXT' });
    });

    it('does not create a session for an empty draft send', async () => {
        const { controller, sessionManager, ui } = createPromptHarness({ text: '   ' });

        await controller.send();

        expect(sessionManager.sessions).toEqual([]);
        expect(saveSessionsToStorage).not.toHaveBeenCalled();
        expect(sendToBackground).not.toHaveBeenCalled();
        expect(ui.updateStatus).toHaveBeenCalledWith('enterMessageToSend');
    });

    it('renders and persists full metadata for mixed user attachments', async () => {
        const files = [
            {
                base64: 'data:image/png;base64,AAAA',
                type: 'image/png',
                name: 'diagram.png',
            },
            {
                base64: 'data:application/pdf;base64,BBBB',
                type: 'application/pdf',
                name: 'spec.pdf',
            },
        ];
        const { controller, sessionManager, ui } = createPromptHarness({
            text: 'Review these',
            files,
        });

        await controller.send();

        const session = sessionManager.getCurrentSession();
        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            'Review these',
            'user',
            files,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(session.messages[0]).toEqual({
            role: 'user',
            text: 'Review these',
            image: ['data:image/png;base64,AAAA'],
            attachments: files,
        });
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                files,
            })
        );
    });

    it('includes the current Gemini Web thinking level in prompt requests', () => {
        const { controller, ui } = createPromptHarness();
        ui.settings.connectionData = {
            provider: 'web',
            webThinkingLevel: 'minimal',
        };

        expect(controller.buildRequestPayload('Hello', [], 'session-1')).toEqual(
            expect.objectContaining({
                webThinkingLevel: 'minimal',
            })
        );
    });

    it('includes standalone host context in browser-control prompt requests', () => {
        const { app, controller } = createPromptHarness();
        app.browserControlActive = true;
        app.hostIsTab = true;

        expect(controller.buildRequestPayload('Open Google', [], 'session-1')).toEqual(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                enableBrowserControl: true,
                hostIsTab: true,
            })
        );
    });

    it('includes the Live Artifacts system instruction when artifact mode is active', () => {
        const { controller } = createPromptHarness({ liveArtifactsEnabled: true });

        expect(controller.buildRequestPayload('Make a comparison matrix', [], 'session-1')).toEqual(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                systemInstruction: expect.stringContaining('[Live Artifacts Inline Protocol - zh]'),
            })
        );
    });

    it('sends explicit follow-up text without reading the composer value', async () => {
        const { controller, sessionManager, ui, imageManager } = createPromptHarness({
            text: 'stale composer',
        });

        await controller.sendText('请继续完善 Artifact');
        expect(ui.resetInput).not.toHaveBeenCalled();
        expect(imageManager.clearFile).not.toHaveBeenCalled();

        const session = sessionManager.getCurrentSession();
        expect(session.messages[0]).toEqual({
            role: 'user',
            text: '请继续完善 Artifact',
        });
        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            '请继续完善 Artifact',
            'user',
            null,
            null,
            null,
            expect.objectContaining({ onEdit: expect.any(Function) })
        );
        expect(sendToBackground).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'SEND_PROMPT',
                text: '请继续完善 Artifact',
            })
        );
    });
});

describe('PromptController request identity', () => {
    it('uses unique ids for repeated sends and cancels the matching request', async () => {
        const { controller } = createPromptHarness();
        await controller.send();
        const first = sendToBackground.mock.lastCall[0];
        expect(first.requestId).toMatch(/^sidepanel_/);
        controller.cancel();
        expect(sendToBackground).toHaveBeenLastCalledWith({
            action: 'CANCEL_PROMPT',
            requestId: first.requestId,
        });
        await controller.send();
        const second = sendToBackground.mock.lastCall[0];
        expect(second.sessionId).toBe(first.sessionId);
        expect(second.requestId).not.toBe(first.requestId);
        expect(controller.requestId).toBe(second.requestId);
        controller.cancel();
        expect(controller.requestId).toBeNull();
    });

    it('includes the request id when cancelling after watchdog expiry', async () => {
        vi.useFakeTimers();
        try {
            const { controller } = createPromptHarness();
            await controller.send();
            const { requestId } = sendToBackground.mock.lastCall[0];
            vi.advanceTimersByTime(90_000);
            expect(sendToBackground).toHaveBeenLastCalledWith({
                action: 'CANCEL_PROMPT',
                requestId,
            });
            expect(controller.requestId).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });
});
