// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../core/session_manager.js';
import { MessageHandler } from './message_handler.js';
import { appendMessage } from '../render/message.js';

vi.mock('../render/message.js', () => ({
    appendMessage: vi.fn(() => ({
        addImages: vi.fn(),
        addSources: vi.fn(),
        div: document.createElement('div'),
        dispose: vi.fn(),
        finalize: vi.fn(),
        update: vi.fn(),
    })),
}));

vi.mock('../render/context_compression.js', () => ({
    appendContextCompressionNotice: vi.fn(),
}));

vi.mock('../../shared/dom/crop_image.js', () => ({
    cropImage: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function createMessageHandlerHarness() {
    const sessionManager = new SessionManager();
    sessionManager.setSessions([
        {
            id: 'session-1',
            title: 'Hello',
            timestamp: 100,
            messages: [
                { role: 'user', text: 'Hello' },
                { role: 'ai', text: 'Persisted reply' },
            ],
        },
    ]);
    sessionManager.setCurrentId('session-1');

    const ui = {
        getChatScrollState: vi.fn(() => ({ isNearBottom: true })),
        historyDiv: document.createElement('div'),
        followStreamingContent: vi.fn(),
        scrollToBottom: vi.fn(),
        setLoading: vi.fn(),
    };

    const app = {
        isGenerating: true,
        generatingSessionId: 'session-1',
        prompt: {
            isCancellationRecent: vi.fn(() => false),
        },
        sessionFlow: {
            refreshHistoryUI: vi.fn(),
        },
    };

    const handler = new MessageHandler(sessionManager, ui, {}, app);
    return { app, handler, sessionManager, ui };
}

describe('MessageHandler.handleGeminiReply', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders a final reply even if storage already persisted that reply', () => {
        const { app, handler, sessionManager, ui } = createMessageHandlerHarness();

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            status: 'success',
            text: 'Persisted reply',
            thoughts: 'Done thinking',
            thoughtsDurationSeconds: 2,
            context: ['conversation', 'response', 'choice'],
        });

        expect(ui.setLoading).toHaveBeenCalledWith(false);
        expect(app.sessionFlow.refreshHistoryUI).toHaveBeenCalled();
        expect(sessionManager.getCurrentSession().context).toEqual([
            'conversation',
            'response',
            'choice',
        ]);
        expect(appendMessage).toHaveBeenCalledWith(
            ui.historyDiv,
            'Persisted reply',
            'ai',
            undefined,
            'Done thinking',
            undefined,
            {
                isFinal: true,
                thoughtsDurationSeconds: 2,
            }
        );
    });

    it('does not append a duplicate final reply after storage already rendered it', () => {
        const { handler, sessionManager } = createMessageHandlerHarness();
        sessionManager.getCurrentSession().messages[1].thoughts = 'Done thinking';
        handler.markSessionRenderedFromStorage('session-1', 2);

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            status: 'success',
            text: 'Persisted reply',
            thoughts: 'Done thinking',
            thoughtsDurationSeconds: 2,
            context: ['conversation', 'response', 'choice'],
        });

        expect(sessionManager.getCurrentSession().context).toEqual([
            'conversation',
            'response',
            'choice',
        ]);
        expect(appendMessage).not.toHaveBeenCalled();
    });

    it('does not append a duplicate image-only reply after storage already rendered it', () => {
        const { handler, sessionManager } = createMessageHandlerHarness();
        const generatedImages = [
            { url: 'https://lh3.googleusercontent.com/generated-1' },
            { url: 'https://lh3.googleusercontent.com/generated-2' },
        ];
        sessionManager.getCurrentSession().messages[1] = {
            role: 'ai',
            text: '',
            generatedImages,
        };
        handler.markSessionRenderedFromStorage('session-1', 2);

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            status: 'success',
            text: '',
            images: generatedImages,
        });

        expect(appendMessage).not.toHaveBeenCalled();
    });

    it('removes the streaming bubble instead of adding duplicate images after storage already rendered it', () => {
        const { handler, sessionManager, ui } = createMessageHandlerHarness();
        const generatedImages = [{ url: 'https://lh3.googleusercontent.com/generated-1' }];
        sessionManager.getCurrentSession().messages[1] = {
            role: 'ai',
            text: '',
            generatedImages,
        };
        handler.markSessionRenderedFromStorage('session-1', 2);

        handler.handleStreamUpdate({
            action: 'GEMINI_STREAM_UPDATE',
            sessionId: 'session-1',
            text: '',
        });
        const streamingController = appendMessage.mock.results[0].value;
        ui.historyDiv.appendChild(streamingController.div);

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            status: 'success',
            text: '',
            images: generatedImages,
        });

        expect(streamingController.addImages).not.toHaveBeenCalled();
        expect(streamingController.dispose).toHaveBeenCalled();
        expect(ui.historyDiv.contains(streamingController.div)).toBe(false);
    });

    it('ignores replies for non-generating sessions', () => {
        const { handler } = createMessageHandlerHarness();

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'other-session',
            status: 'success',
            text: 'Wrong reply',
        });

        expect(appendMessage).not.toHaveBeenCalled();
    });

    it('ignores stale cancelled replies and stream updates when a newer requestId is active', () => {
        const clearActiveRequestId = vi.fn();
        const { app, handler } = createMessageHandlerHarness();
        app.finishSessionGeneration = vi.fn(() => {
            app.isGenerating = false;
            app.generatingSessionId = null;
        });
        app.prompt.getActiveRequestId = vi.fn(() => 'req-new');
        app.prompt.clearActiveRequestId = clearActiveRequestId;

        handler.handleStreamUpdate({
            action: 'GEMINI_STREAM_UPDATE',
            sessionId: 'session-1',
            requestId: 'req-old',
            text: 'stale chunk',
        });
        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            requestId: 'req-old',
            status: 'cancelled',
            text: 'Request cancelled.',
        });

        expect(app.finishSessionGeneration).not.toHaveBeenCalled();
        expect(appendMessage).not.toHaveBeenCalled();
        expect(clearActiveRequestId).not.toHaveBeenCalled();

        handler.handleGeminiReply({
            action: 'GEMINI_REPLY',
            sessionId: 'session-1',
            requestId: 'req-new',
            status: 'success',
            text: 'Fresh retry reply',
        });

        expect(clearActiveRequestId).toHaveBeenCalledWith('session-1', 'req-new');
        expect(app.finishSessionGeneration).toHaveBeenCalledWith('session-1');
        expect(appendMessage).toHaveBeenCalledWith(
            expect.anything(),
            'Fresh retry reply',
            'ai',
            undefined,
            undefined,
            undefined,
            expect.objectContaining({ isFinal: true })
        );
    });
});

describe('MessageHandler.handleStreamUpdate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('keeps consumed tool call JSON out of the assistant markdown stream', () => {
        const { handler } = createMessageHandlerHarness();
        const streamedText = `{
  "tool": "fill",
  "args": {
    "uid": "1_43",
    "value": "168168\\n518518"
  }
}
\`\`\`\`\`\`json
{
  "tool": "click",
  "args": {
    "uid": "1_44"
  }
}
\`\`\`\`\`\`json
{
  "tool": "take_snapshot",
  "args": {}
}
\`\`\`对于六位纯数字的 .xyz 域名，价格通常很便宜。`;

        handler.handleStreamUpdate({
            action: 'GEMINI_STREAM_UPDATE',
            sessionId: 'session-1',
            text: streamedText,
        });

        const controller = appendMessage.mock.results[0].value;
        expect(controller.update).toHaveBeenLastCalledWith(
            '对于六位纯数字的 .xyz 域名，价格通常很便宜。',
            undefined,
            { isStreaming: true }
        );
    });

    it('does not flash a JSON code block for early streaming tool-call prefixes', () => {
        const { handler } = createMessageHandlerHarness();

        handler.handleStreamUpdate({
            action: 'GEMINI_STREAM_UPDATE',
            sessionId: 'session-1',
            text: '```json\n{',
        });

        const controller = appendMessage.mock.results[0].value;
        expect(controller.update).toHaveBeenLastCalledWith('', undefined, { isStreaming: true });
    });

    it('finalizes intermediate tool-call text without a copy button and keeps thoughts', () => {
        const { handler } = createMessageHandlerHarness();

        handler.handleStreamUpdate({
            action: 'GEMINI_STREAM_UPDATE',
            sessionId: 'session-1',
            text: '好的，我先检查一下配置状态。\n```json\n{"tool":"get_config_info","args":{}}',
            thoughts: '需要先调用配置工具。',
        });

        const controller = appendMessage.mock.results[0].value;
        handler.handleToolCallStatusMessage({
            action: 'TOOL_CALL_STATUS_MESSAGE',
            sessionId: 'session-1',
            toolName: 'get_config_info',
            status: 'running',
            toolCallText: '{"tool":"get_config_info","args":{}}',
        });

        expect(controller.finalize).toHaveBeenCalledWith(
            '好的，我先检查一下配置状态。',
            '需要先调用配置工具。',
            { suppressCopy: true }
        );
    });

    it('updates an existing tool status card for progress phases instead of appending duplicates', () => {
        const { handler, ui } = createMessageHandlerHarness();
        appendMessage.mockImplementationOnce(
            (container, text, role, attachment, thoughts, sources, options) => {
                const div = document.createElement('div');
                if (options.toolStatusKey) div.dataset.toolStatusKey = options.toolStatusKey;
                const controller = {
                    div,
                    dispose: vi.fn(),
                    finalize: vi.fn(),
                    update: vi.fn(),
                };
                div.__messageController = controller;
                container.appendChild(div);
                return controller;
            }
        );

        handler.handleToolCallStatusMessage({
            action: 'TOOL_CALL_STATUS_MESSAGE',
            sessionId: 'session-1',
            statusKey: 'session-1|click|local:1',
            toolName: 'click',
            status: 'running',
            text: 'Preparing the controlled tab and debugger session...',
            phase: 'prepare',
            toolCallText: '{"tool":"click","args":{"uid":"1_2"}}',
        });
        const controller = appendMessage.mock.results[0].value;

        handler.handleToolCallStatusMessage({
            action: 'TOOL_CALL_STATUS_MESSAGE',
            sessionId: 'session-1',
            statusKey: 'session-1|click|local:1',
            toolName: 'click',
            status: 'running',
            text: 'Running click...',
            phase: 'execute',
            toolCallText: '{"tool":"click","args":{"uid":"1_2"}}',
        });

        expect(appendMessage).toHaveBeenCalledTimes(1);
        expect(ui.historyDiv.querySelectorAll('[data-tool-status-key]')).toHaveLength(1);
        expect(controller.update).toHaveBeenCalledWith(
            'Running click...',
            null,
            expect.objectContaining({
                toolPhase: 'execute',
                toolStatus: 'running',
            })
        );
    });
});
