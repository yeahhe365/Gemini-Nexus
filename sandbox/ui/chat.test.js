// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatController } from './chat.js';
import { copyToClipboard } from '../render/clipboard.js';
import { ChatTemplate } from './templates/chat.js';
import { FooterTemplate } from './templates/footer.js';
import { bindToolButtonEvents } from '../boot/tool_button_events.js';

vi.mock('../render/clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function setScrollMetrics(element, { scrollHeight, clientHeight, scrollTop }) {
    Object.defineProperty(element, 'scrollHeight', {
        configurable: true,
        value: scrollHeight,
    });
    Object.defineProperty(element, 'clientHeight', {
        configurable: true,
        value: clientHeight,
    });
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        writable: true,
        value: scrollTop,
    });
}

function createController() {
    const historyDiv = document.createElement('div');
    historyDiv.scrollTo = vi.fn(({ top }) => {
        historyDiv.scrollTop = top;
    });

    const controller = new ChatController({
        historyDiv,
        inputFn: document.createElement('textarea'),
        sendBtn: document.createElement('button'),
        statusDiv: document.createElement('div'),
    });

    return { controller, historyDiv };
}

describe('code copy', () => {
    it('keeps the clipboard intact on empty blocks and reports a rejected copy', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { historyDiv } = createController();
            historyDiv.innerHTML =
                '<div class="code-block-wrapper"><button class="copy-code-btn">Copy</button><pre><code> </code></pre></div>';
            const button = historyDiv.querySelector('button');
            button.click();
            await Promise.resolve();
            expect(copyToClipboard).not.toHaveBeenCalled();
            historyDiv.querySelector('code').textContent = '    test()\n';
            copyToClipboard.mockRejectedValueOnce(new Error('denied'));
            button.click();
            await Promise.resolve();
            expect(copyToClipboard).toHaveBeenCalledWith('    test()\n');
            expect(button.textContent).toContain('copyFailed');
            vi.advanceTimersByTime(2000);
            expect(button.textContent).toBe('Copy');
        } finally {
            vi.useRealTimers();
            vi.restoreAllMocks();
        }
    });
});

describe('ChatController footer spacing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.documentElement.style.removeProperty('--footer-height');
        document.body.innerHTML = '<div class="footer"></div>';
    });

    it('publishes the measured footer height for chat-history padding', () => {
        const footer = document.querySelector('.footer');
        footer.getBoundingClientRect = vi.fn(() => ({ height: 298.2 }));

        const { controller } = createController();
        controller.updateFooterOffset();

        expect(document.documentElement.style.getPropertyValue('--footer-height')).toBe('299px');
    });
});

describe('ChatController send enablement', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('marks empty send as is-empty while keeping the button clickable', () => {
        const sendBtn = document.createElement('button');
        const inputFn = document.createElement('textarea');
        const controller = new ChatController({
            historyDiv: document.createElement('div'),
            inputFn,
            sendBtn,
            statusDiv: document.createElement('div'),
        });

        // Empty state stays enabled so click can show feedback (is-empty / aria-disabled).
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        inputFn.value = 'hello';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        inputFn.value = '   ';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        controller.setHasAttachments(true);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        controller.setLoading(true);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('generating')).toBe(true);
        expect(sendBtn.getAttribute('aria-label')).toBe('stopGenerating');
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        controller.setLoading(false);
        expect(sendBtn.classList.contains('generating')).toBe(false);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);

        controller.setHasAttachments(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');
        expect(sendBtn.disabled).toBe(false);
    });
});

describe('ChatController streaming scroll following', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            callback();
            return 1;
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('cancels delayed scrolls and queued frames when switching conversations', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, { scrollHeight: 3200, clientHeight: 400, scrollTop: 220 });
        vi.mocked(window.requestAnimationFrame).mockImplementation((callback) =>
            setTimeout(callback, 16)
        );
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => clearTimeout(id));
        controller.scheduleBottomScroll();
        controller.scrollToBottom({ mode: 'bottom' });
        controller.clear();
        controller.restoreScrollState({ scrollTop: 1550, isNearBottom: false });
        controller.clear();
        vi.advanceTimersByTime(100);
        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
        expect(historyDiv.scrollTop).toBe(220);
    });

    it('does not scroll down after a reader has moved up before the next frame', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, { scrollHeight: 3200, clientHeight: 400, scrollTop: 220 });
        vi.mocked(window.requestAnimationFrame).mockImplementation((callback) =>
            setTimeout(callback, 16)
        );
        controller.followStreamingContent();
        controller.handleHistoryScroll();
        vi.advanceTimersByTime(20);
        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('respects an upward scroll even before Chrome delivers the scroll event', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, { scrollHeight: 3200, clientHeight: 400, scrollTop: 2800 });
        controller.handleHistoryScroll();
        vi.mocked(window.requestAnimationFrame).mockImplementation((callback) =>
            setTimeout(callback, 16)
        );
        controller.followStreamingContent();
        // A reader can scroll in another callback of the very same frame.
        // The native scroll event then arrives in the following frame.
        historyDiv.scrollTop = 300;
        vi.advanceTimersByTime(20);
        expect(historyDiv.scrollTop).toBe(300);
        controller.handleHistoryScroll();
        controller.followStreamingContent();
        vi.advanceTimersByTime(20);
        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('observes new rows without rescanning earlier messages on each streamed text change', async () => {
        const observe = vi.fn();
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe = observe;
                unobserve = vi.fn();
            }
        );
        const { historyDiv } = createController();
        historyDiv.innerHTML = '<div>previous</div>'.repeat(500);
        await Promise.resolve();
        const getChildren = vi.spyOn(historyDiv, 'children', 'get');
        const reply = document.createElement('div');
        historyDiv.appendChild(reply);
        await Promise.resolve();
        expect(observe).toHaveBeenCalledWith(reply);
        for (let i = 0; i < 5; i++) {
            reply.textContent = String(i);
            await Promise.resolve();
        }
        expect(getChildren).not.toHaveBeenCalled();
    });

    it('keeps following the bottom while streamed content grows', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 600,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 600,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).toHaveBeenCalledWith({
            top: 1300,
            behavior: 'instant',
        });
    });

    it('stops following when the user scrolls away from the bottom', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 300,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 300,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('releases artifact resources when clearing history', () => {
        const { controller, historyDiv } = createController();
        const artifact = document.createElement('div');
        artifact.setAttribute('data-live-artifact-enhanced', 'true');
        const cleanup = vi.fn();
        artifact.__liveArtifactCleanup = cleanup;
        historyDiv.appendChild(artifact);

        controller.clear();

        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(historyDiv.innerHTML).toBe('');
    });
});

describe('welcome actions', () => {
    beforeEach(() => {
        document.body.innerHTML = ChatTemplate + FooterTemplate;
        new ChatController({
            historyDiv: document.getElementById('chat-history'),
            inputFn: document.getElementById('prompt'),
            sendBtn: document.getElementById('send'),
        });
    });

    it('focuses the draft without switching off a tool that is already in use', () => {
        const prompt = document.getElementById('prompt');
        prompt.value = 'keep my draft';
        const action = vi.fn();
        const button = document.getElementById('browser-control-btn');
        button.setAttribute('aria-pressed', 'true');
        button.addEventListener('click', action);
        document.getElementById('send').addEventListener('click', action);
        document.querySelector('[data-empty-action="browser-control"]').click();
        expect(action).not.toHaveBeenCalled();
        expect(prompt.value).toBe('keep my draft');
        expect(document.activeElement).toBe(prompt);
    });

    it('opens the existing file picker when no webpage is available', () => {
        const click = vi
            .spyOn(document.getElementById('image-input'), 'click')
            .mockImplementation(() => {});
        document.querySelector('[data-empty-action="upload"]').click();
        expect(click).toHaveBeenCalledOnce();
    });

    it('keeps the screenshot menu open and supports keyboard navigation and dismissal', () => {
        bindToolButtonEvents({}, {});
        const menu = document.getElementById('capture-menu');
        const trigger = document.getElementById('capture-menu-btn');
        const press = (key) =>
            document.activeElement.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
        document.querySelector('[data-empty-action="capture"]').click();
        expect(menu.hidden).toBe(false);
        expect(document.activeElement.id).toBe('ocr-btn');
        press('ArrowUp');
        expect(document.activeElement.id).toBe('screen-capture-btn');
        press('ArrowUp');
        expect(document.activeElement.id).toBe('snip-btn');
        press('Home');
        expect(document.activeElement.id).toBe('ocr-btn');
        press('Escape');
        expect(menu.hidden).toBe(true);
        expect(document.activeElement).toBe(trigger);
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
});
