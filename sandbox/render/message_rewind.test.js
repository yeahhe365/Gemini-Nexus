// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendMessage } from './message.js';

vi.mock('./content.js', () => ({
    renderContent: vi.fn((contentDiv, text) => {
        contentDiv.textContent = text || '';
    }),
}));

vi.mock('./clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

describe('user message retry / delete-from-here actions', () => {
    let container;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        container.remove();
        vi.useRealTimers();
    });

    it('renders retry and delete buttons for user messages when handlers are given', () => {
        const controller = appendMessage(container, 'hello', 'user', null, null, null, {
            autoScroll: false,
            onRetry: vi.fn(),
            onDelete: vi.fn(),
        });

        expect(controller.div.querySelector('.message-actions .retry-btn')).not.toBeNull();
        expect(
            controller.div.querySelector('.message-actions .delete-from-here-btn')
        ).not.toBeNull();
    });

    it('does not render rewind buttons for AI or tool messages', () => {
        const ai = appendMessage(container, 'answer', 'ai', null, null, null, {
            autoScroll: false,
            onRetry: vi.fn(),
            onDelete: vi.fn(),
        });
        const tool = appendMessage(container, '[Tool Output: x]', 'user', null, null, null, {
            autoScroll: false,
            kind: 'tool-output',
            onRetry: vi.fn(),
            onDelete: vi.fn(),
        });

        expect(ai.div.querySelector('.retry-btn')).toBeNull();
        expect(tool.div.querySelector('.retry-btn')).toBeNull();
        expect(tool.div.querySelector('.delete-from-here-btn')).toBeNull();
    });

    it('invokes onRetry on click', async () => {
        const onRetry = vi.fn();
        const controller = appendMessage(container, 'hello', 'user', null, null, null, {
            autoScroll: false,
            onRetry,
        });

        controller.div.querySelector('.retry-btn').click();
        await Promise.resolve();

        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('requires a second click to confirm deletion', async () => {
        const onDelete = vi.fn();
        const controller = appendMessage(container, 'hello', 'user', null, null, null, {
            autoScroll: false,
            onDelete,
        });
        const button = controller.div.querySelector('.delete-from-here-btn');

        button.click();
        expect(onDelete).not.toHaveBeenCalled();
        expect(button.classList.contains('confirming')).toBe(true);

        button.click();
        await Promise.resolve();
        expect(onDelete).toHaveBeenCalledTimes(1);
        expect(button.classList.contains('confirming')).toBe(false);
    });

    it('disarms the delete confirmation after a timeout', () => {
        vi.useFakeTimers();
        const onDelete = vi.fn();
        const controller = appendMessage(container, 'hello', 'user', null, null, null, {
            autoScroll: false,
            onDelete,
        });
        const button = controller.div.querySelector('.delete-from-here-btn');

        button.click();
        vi.advanceTimersByTime(3500);
        expect(button.classList.contains('confirming')).toBe(false);

        button.click();
        expect(onDelete).not.toHaveBeenCalled();
    });
});
