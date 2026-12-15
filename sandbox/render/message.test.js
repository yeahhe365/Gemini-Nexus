// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendContextCompressionNotice } from './context_compression.js';
import { appendMessage } from './message.js';
import { renderContent } from './content.js';

vi.mock('./content.js', () => ({
    renderContent: vi.fn((contentDiv, text) => {
        contentDiv.textContent = text || '';
    }),
}));

vi.mock('./clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

vi.mock('./generated_image.js', () => ({
    createGeneratedImage: vi.fn(() => document.createElement('img')),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

describe('appendMessage copy button', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('removes retry for both fresh and streaming post-send errors', () => {
        const container = document.createElement('div');
        const bubble = appendMessage(container, 'partial', 'ai', null, '', null, {
            isStreaming: true,
            autoScroll: false,
        });
        expect(container.querySelector('.retry-btn')).not.toBeNull();
        bubble.markError({ webSent: true });
        appendMessage(container, 'Read failed', 'ai', null, '', null, {
            isError: true,
            webSent: true,
            autoScroll: false,
        });
        expect(container.querySelector('.retry-btn')).toBeNull();
        expect(container.querySelectorAll('.delete-btn')).toHaveLength(2);
    });

    it('does not show a copy button when a streaming AI update has no visible text', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, '', 'ai', null, '', null, {
            isStreaming: true,
            autoScroll: false,
        });

        controller.update('', undefined, { isStreaming: true });

        expect(container.querySelector('.copy-btn')).toBeNull();
    });

    it('shows and removes the copy button as visible AI text appears and disappears', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, '', 'ai', null, '', null, {
            isStreaming: true,
            autoScroll: false,
        });

        controller.update('Visible answer', undefined, { isStreaming: true });
        expect(container.querySelector('.copy-btn')).not.toBeNull();

        controller.update('', undefined, { isStreaming: true });
        expect(container.querySelector('.copy-btn')).toBeNull();
    });

    it('hides the copy button when an intermediate AI message suppresses copying', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, '', 'ai', null, 'thinking', null, {
            isStreaming: true,
            autoScroll: false,
        });

        controller.update('I will call a tool now.', undefined, { isStreaming: true });
        expect(container.querySelector('.copy-btn')).not.toBeNull();

        controller.finalize('I will call a tool now.', undefined, { suppressCopy: true });
        expect(container.querySelector('.copy-btn')).toBeNull();
        expect(container.querySelector('.msg-content')?.textContent).toBe(
            'I will call a tool now.'
        );
    });

    it('passes current streaming and final render state to message content', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, '', 'ai', null, '', null, {
            isStreaming: true,
            autoScroll: false,
        });

        controller.update('Partial mermaid block', undefined, { isStreaming: true });
        expect(renderContent).toHaveBeenLastCalledWith(
            expect.any(HTMLDivElement),
            'Partial mermaid block',
            'ai',
            expect.objectContaining({ isStreaming: true })
        );

        controller.finalize('Final mermaid block', undefined);
        expect(renderContent).toHaveBeenLastCalledWith(
            expect.any(HTMLDivElement),
            'Final mermaid block',
            'ai',
            expect.objectContaining({ isStreaming: false, isFinal: true })
        );
    });

    it('uses AMC-style rows, action rails, and content containers for normal messages', () => {
        const container = document.createElement('div');

        const aiController = appendMessage(container, 'Assistant answer', 'ai', null, '', null, {
            autoScroll: false,
        });
        const userController = appendMessage(container, 'User question', 'user', null, '', null, {
            autoScroll: false,
            onEdit: vi.fn(),
        });

        const aiRow = aiController.div.querySelector(':scope > .msg-row');
        expect(aiController.div.dataset.messageRole).toBe('model');
        expect(aiRow?.children[0]?.classList.contains('message-action-rail')).toBe(true);
        expect(aiRow?.children[1]?.classList.contains('message-content-container')).toBe(true);
        expect(aiController.div.querySelector('.message-avatar-ai')).not.toBeNull();
        expect(aiController.div.querySelector('.message-actions .copy-btn')).not.toBeNull();
        expect(aiController.div.querySelector(':scope > .copy-btn')).toBeNull();

        const userRow = userController.div.querySelector(':scope > .msg-row');
        expect(userController.div.dataset.messageRole).toBe('user');
        expect(userRow?.children[0]?.classList.contains('message-content-container')).toBe(true);
        expect(userRow?.children[1]?.classList.contains('message-action-rail')).toBe(true);
        expect(userController.div.querySelector('.message-avatar-user')).not.toBeNull();
        expect(userController.div.querySelector('.message-actions .copy-btn')).not.toBeNull();
        expect(userController.div.querySelector('.message-actions .edit-btn')).not.toBeNull();
    });

    it('aligns tool process cards with the assistant content column', () => {
        const container = document.createElement('div');

        const controller = appendMessage(container, '', 'user', null, null, null, {
            kind: 'tool-status',
            toolName: 'navigate_page',
            toolStatus: 'completed',
            autoScroll: false,
        });

        const row = controller.div.querySelector(':scope > .msg-row');
        expect(row?.classList.contains('tool-message-row')).toBe(true);
        expect(row?.children[0]?.classList.contains('tool-message-rail')).toBe(true);
        expect(row?.children[1]?.classList.contains('tool-message-content-container')).toBe(true);
        expect(controller.div.querySelector('.message-avatar')).toBeNull();
        expect(controller.div.querySelector('.message-actions .copy-btn')).toBeNull();
        expect(renderContent).toHaveBeenLastCalledWith(
            expect.any(HTMLDivElement),
            '',
            'tool-status',
            expect.objectContaining({ toolName: 'navigate_page' })
        );
    });

    it('groups consecutive normal messages from the same role like AMC', () => {
        const container = document.createElement('div');

        const firstAi = appendMessage(container, 'First assistant answer', 'ai', null, '', null, {
            autoScroll: false,
        });
        const secondAi = appendMessage(
            container,
            'Follow-up assistant answer',
            'ai',
            null,
            '',
            null,
            {
                autoScroll: false,
            }
        );
        const firstUser = appendMessage(container, 'First user message', 'user', null, '', null, {
            autoScroll: false,
            onEdit: vi.fn(),
        });
        const secondUser = appendMessage(
            container,
            'Follow-up user message',
            'user',
            null,
            '',
            null,
            {
                autoScroll: false,
                onEdit: vi.fn(),
            }
        );

        expect(firstAi.div.classList.contains('msg-grouped')).toBe(false);
        expect(secondAi.div.classList.contains('msg-grouped')).toBe(true);
        expect(firstUser.div.classList.contains('msg-grouped')).toBe(false);
        expect(secondUser.div.classList.contains('msg-grouped')).toBe(true);
    });
});

describe('appendMessage artifact cleanup', () => {
    function plantFakeArtifact(messageDiv) {
        const artifact = document.createElement('div');
        artifact.setAttribute('data-live-artifact-enhanced', 'true');
        const cleanup = vi.fn();
        artifact.__liveArtifactCleanup = cleanup;
        messageDiv.appendChild(artifact);
        return cleanup;
    }

    it('releases artifact resources when the delete button removes the message', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, 'hello', 'ai', null, '', null, {
            autoScroll: false,
        });
        const cleanup = plantFakeArtifact(controller.div);

        container.querySelector('.delete-btn').click();

        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(controller.div.isConnected).toBe(false);
    });

    it('releases artifact resources on dispose', () => {
        const container = document.createElement('div');
        const controller = appendMessage(container, 'hello', 'ai', null, '', null, {
            autoScroll: false,
        });
        const cleanup = plantFakeArtifact(controller.div);

        controller.dispose();

        expect(cleanup).toHaveBeenCalledTimes(1);
    });
});

describe('message lifecycle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });
    afterEach(() => vi.useRealTimers());

    it('rerenders an unchanged tool payload when status and duration arrive', () => {
        const container = document.createElement('div');
        const tool = appendMessage(container, '', 'user', null, null, null, {
            autoScroll: false,
            kind: 'tool-status',
            toolStatus: 'running',
            callCount: 2,
            isCollapsed: true,
        });
        tool.update('', undefined, {
            toolStatus: 'completed',
            toolDurationMs: 0,
            callCount: undefined,
            isCollapsed: false,
            kind: 'tool-output',
        });
        expect(renderContent).toHaveBeenCalledTimes(2);
        expect(renderContent).toHaveBeenLastCalledWith(
            expect.any(HTMLDivElement),
            '',
            'tool-status',
            expect.objectContaining({
                kind: 'tool-status',
                toolStatus: 'completed',
                toolDurationMs: 0,
                callCount: 2,
                isCollapsed: false,
            })
        );
        expect(tool.div.querySelector('.message-actions')).toBeNull();
    });

    it('keeps actions in place, passes final text to retry and delegates deletion', () => {
        const container = document.createElement('div');
        const onRetry = vi.fn();
        const onDelete = vi.fn();
        const reply = appendMessage(container, 'partial', 'ai', null, '', null, {
            autoScroll: false,
            isStreaming: true,
            onRetry,
            onDelete,
        });
        reply.update('answer');
        reply.finalize('answer');
        expect(renderContent).toHaveBeenCalledTimes(3);
        const actions = reply.div.querySelector('.message-actions');
        expect([...actions.children].map((button) => button.className)).toEqual([
            'copy-btn',
            'retry-btn',
            'delete-btn',
        ]);
        actions.querySelector('.retry-btn').click();
        expect(onRetry).toHaveBeenCalledWith(reply.div, 'answer');
        actions.querySelector('.delete-btn').click();
        expect(onDelete).toHaveBeenCalledWith(reply.div);
        expect(container.firstElementChild).toBe(reply.div);
    });

    it('does not scroll the next conversation from a detached message or notice', () => {
        const container = document.createElement('div');
        container.scrollTo = vi.fn();
        appendMessage(container, 'old', 'ai');
        appendContextCompressionNotice(container, 'compressing');
        container.replaceChildren(document.createElement('div'));
        vi.advanceTimersByTime(20);
        expect(container.scrollTo).not.toHaveBeenCalled();
    });

    it('renders collapsed history thoughts only when expanded and skips unchanged stream content', () => {
        const container = document.createElement('div');
        const reply = appendMessage(container, 'answer', 'ai', null, 'hidden', null, {
            autoScroll: false,
        });
        expect(renderContent).toHaveBeenCalledTimes(1);
        reply.div.querySelector('.thoughts-toggle').click();
        expect(reply.div.querySelector('.thoughts-content').textContent).toBe('hidden');
        for (let i = 0; i < 10; i++) reply.update('answer', 'hidden');
        expect(renderContent).toHaveBeenCalledTimes(2);
    });

    it('keeps user-collapsed thoughts closed across tokens and uses the supplied duration', () => {
        const container = document.createElement('div');
        const reply = appendMessage(container, '', 'ai', null, 'first', null, {
            isStreaming: true,
            autoScroll: false,
        });
        const toggle = reply.div.querySelector('.thoughts-toggle');
        toggle.click();
        reply.update('', 'next', { isStreaming: true });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        toggle.click();
        expect(reply.div.querySelector('.thoughts-content').textContent).toBe('next');
        reply.finalize('answer', 'next', { thoughtsDurationSeconds: 37 });
        expect(reply.getThoughtsDurationSeconds()).toBe(37);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('releases the previous live preview when a stream clears the text', () => {
        const container = document.createElement('div');
        const reply = appendMessage(container, 'old', 'ai', null, '', null, { autoScroll: false });
        const preview = document.createElement('div');
        preview.dataset.liveArtifactEnhanced = 'true';
        preview.__liveArtifactCleanup = vi.fn();
        reply.div.querySelector('.msg-content').appendChild(preview);
        reply.update('');
        expect(preview.__liveArtifactCleanup).toHaveBeenCalledOnce();
    });

    it('prevents late tokens from reviving a disposed message or its timer', () => {
        const container = document.createElement('div');
        const reply = appendMessage(container, '', 'ai', null, 'first', null, {
            isStreaming: true,
            autoScroll: false,
        });
        reply.dispose();
        container.replaceChildren();
        vi.clearAllMocks();
        reply.update('', 'later', { isStreaming: true });
        expect(vi.getTimerCount()).toBe(0);
        reply.finalize('old result');
        expect(renderContent).not.toHaveBeenCalled();
    });

    it('does not replace a finalized preview just to append unrelated sources', () => {
        const container = document.createElement('div');
        const reply = appendMessage(container, 'completed', 'ai', null, '', null, {
            autoScroll: false,
        });
        vi.mocked(renderContent).mockClear();
        reply.addSources([{ url: 'https://example.test', title: 'Reference' }]);
        expect(renderContent).not.toHaveBeenCalled();
        expect(reply.div.querySelector('.source-title').textContent).toBe('Reference');
    });

    it('stops thinking timers and refreshes the newly adjacent rows on deletion', () => {
        const container = document.createElement('div');
        appendMessage(container, 'one', 'ai', null, '', null, { autoScroll: false });
        const reply = appendMessage(container, '', 'ai', null, 'thinking', null, {
            isStreaming: true,
            autoScroll: false,
        });
        const next = appendMessage(container, 'two', 'ai', null, '', null, { autoScroll: false });
        reply.div.querySelector('.delete-btn').click();
        expect(vi.getTimerCount()).toBe(0);
        expect(next.div.classList.contains('msg-grouped')).toBe(true);
    });
});
