import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptPreviewHandler } from './prompt_preview_handler.js';
import { getActiveTabContent } from './active_tab_content.js';

vi.mock('./active_tab_content.js', () => ({
    getActiveTabContent: vi.fn(),
}));

const extensionSender = {
    id: 'test-extension',
    url: 'chrome-extension://test-extension/sidepanel/index.html',
};

function request(overrides = {}) {
    return {
        action: 'PREVIEW_PROMPT',
        requestId: 'preview-1',
        sessionId: 'session-1',
        model: '56fdd199312815e2',
        text: 'Same question',
        ...overrides,
    };
}

describe('PromptPreviewHandler', () => {
    let stored;

    beforeEach(() => {
        vi.clearAllMocks();
        stored = {
            geminiProvider: 'web',
            geminiWebThinkingLevel: 'medium',
            geminiWebTemporaryChat: true,
            geminiApiKey: 'PRIVATE-KEY',
            geminiSessions: [
                {
                    id: 'session-1',
                    messages: [
                        { role: 'user', text: 'Same question' },
                        { role: 'ai', text: 'Previous answer' },
                    ],
                },
            ],
        };
        globalThis.chrome = {
            runtime: {
                id: 'test-extension',
                getURL: (path) => 'chrome-extension://test-extension/' + path,
                sendMessage: vi.fn(),
            },
            storage: {
                local: {
                    get: vi.fn(async (keys) =>
                        Object.fromEntries(keys.map((key) => [key, stored[key]]))
                    ),
                    set: vi.fn(),
                },
            },
        };
    });

    it('returns the Web input with full history, page context, model options and safe attachment metadata', async () => {
        getActiveTabContent.mockResolvedValue('Current page content');
        const handler = new PromptPreviewHandler(null, null);
        const sendResponse = vi.fn();
        const payload = request({
            includePageContext: true,
            files: [
                {
                    name: 'notes.txt',
                    type: 'text/plain',
                    base64: 'data:text/plain;base64,SGVsbG8=',
                },
            ],
        });

        expect(handler.handle(payload, extensionSender, sendResponse)).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));
        const result = sendResponse.mock.calls[0][0];
        expect(result).toMatchObject({
            action: 'PROMPT_PREVIEW_RESULT',
            requestId: 'preview-1',
            status: 'success',
            preview: {
                modelMode: 1,
                thinkingLevel: 'medium',
                nativeThinkingLevel: 4,
                temporaryChat: true,
                historyMessages: 2,
                attachments: [{ name: 'notes.txt', type: 'text/plain', supported: false }],
            },
        });
        expect(result.preview.text).toContain('User: Same question');
        expect(result.preview.text).toContain('Assistant: Previous answer');
        expect(result.preview.text).toContain('Current page content');
        expect(result.preview.text).toContain('Question: Same question');
        expect(JSON.stringify(result)).not.toContain('PRIVATE-KEY');
        expect(JSON.stringify(result)).not.toContain('SGVsbG8=');
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('does not expose stored history to a content script', () => {
        const handler = new PromptPreviewHandler(null, null);
        const sendResponse = vi.fn();
        handler.handle(
            request(),
            { id: 'test-extension', url: 'https://example.com/' },
            sendResponse
        );

        expect(sendResponse).toHaveBeenCalledWith({
            action: 'PROMPT_PREVIEW_RESULT',
            requestId: 'preview-1',
            status: 'error',
        });
        expect(chrome.storage.local.get).not.toHaveBeenCalled();
    });

    it('rejects dynamic tools without executing the builder or rotating API keys', async () => {
        const handler = new PromptPreviewHandler(null, null);
        const build = vi.spyOn(handler.builder, 'build');
        const sendResponse = vi.fn();
        handler.handle(request({ enableMcpTools: true }), extensionSender, sendResponse);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'unsupported', reason: 'dynamic-tools' })
        );
        expect(build).not.toHaveBeenCalled();
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('does not rotate or expose API keys when the selected provider is not Web', async () => {
        stored.geminiProvider = 'official';
        stored.geminiApiKey = 'first,second';
        const handler = new PromptPreviewHandler(null, null);
        const sendResponse = vi.fn();

        handler.handle(request(), extensionSender, sendResponse);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledTimes(1));

        expect(sendResponse).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'unsupported', reason: 'provider' })
        );
        expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });
});
