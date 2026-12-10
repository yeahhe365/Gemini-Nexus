import { t } from '../core/i18n.js';
import { copyToClipboard } from '../render/clipboard.js';
import { cleanupLiveArtifacts } from '../render/artifacts.js';
import { TemplateIcons } from './templates/icons.js';
import '../../shared/ui/copy_feedback.js';

const BOTTOM_FOLLOW_THRESHOLD_PX = 120;
const BOTTOM_RESUME_THRESHOLD_PX = 2;
const UPWARD_SCROLL_EPSILON_PX = 0.5;

export class ChatController {
    constructor(elements) {
        this.historyDiv = elements.historyDiv;
        this.statusDiv = elements.statusDiv;
        this.inputFn = elements.inputFn;
        this.sendBtn = elements.sendBtn;
        this.pageContextBtn = document.getElementById('page-context-btn');
        this.liveArtifactsBtn = document.getElementById('live-artifacts-btn');
        this.imagePreview = elements.imagePreview || document.getElementById('image-preview');
        this.footerEl = document.querySelector('.footer');
        this.shouldFollowBottom = true;
        this.userPausedBottomFollowing = false;
        this.lastHistoryScrollTop = this.historyDiv?.scrollTop || 0;
        this.lastTouchY = null;
        this.scrollFrame = null;
        this.resizeObserver = null;
        this.footerResizeObserver = null;
        this.observedResizeElements = new WeakSet();
        this.hasAttachments = false;

        this.initListeners();
        this.initEmptyTips();
        this.initFooterOffsetSync();
        this.syncSendEnabled();
    }

    initEmptyTips() {
        const emptyEl = document.getElementById('chat-empty');
        if (!emptyEl) return;
        emptyEl.addEventListener('click', (event) => {
            const trigger = event.target.closest('[data-empty-action]');
            if (!trigger) return;
            const action = trigger.getAttribute('data-empty-action');
            if (action === 'page-context') {
                const button = document.getElementById('page-context-btn');
                if (button) {
                    if (button.getAttribute('aria-pressed') !== 'true') button.click();
                    else this.inputFn?.focus();
                }
            } else if (action === 'capture') {
                const button = document.getElementById('capture-menu-btn');
                // Open the Capture dropdown directly — tool_button_events handles toggleMenu
                if (button) button.click();
            } else if (action === 'browser-control') {
                const button = document.getElementById('browser-control-btn');
                if (button) {
                    if (button.getAttribute('aria-pressed') !== 'true') button.click();
                    else this.inputFn?.focus();
                }
            } else if (action === 'github-star') {
                const browserButton = document.getElementById('browser-control-btn');
                if (browserButton?.getAttribute('aria-pressed') !== 'true') browserButton?.click();
                setTimeout(() => {
                    if (!this.inputFn || !this.sendBtn) return;
                    const prompt = t('githubStarPrompt');
                    this.inputFn.value = prompt;
                    this.inputFn.dispatchEvent(new Event('input', { bubbles: true }));
                    this.inputFn.style.height = 'auto';
                    this.inputFn.style.height = `${this.inputFn.scrollHeight}px`;
                    this.updateFooterOffset?.();
                    this.syncSendEnabled?.();
                    this.inputFn.focus();
                    setTimeout(() => this.sendBtn?.click(), 120);
                }, 450);
            }
        });
    }

    initListeners() {
        if (this.inputFn) {
            this.inputFn.addEventListener('input', () => {
                this.inputFn.style.height = 'auto';
                this.inputFn.style.height = this.inputFn.scrollHeight + 'px';
                this.updateFooterOffset();
                this.syncSendEnabled();
            });
        }

        if (this.historyDiv) {
            this.historyDiv.addEventListener('click', async (clickEvent) => {
                const link = clickEvent.target.closest('a[href]');
                if (link) {
                    const href = link.getAttribute('href');
                    if (href && /^https?:\/\//i.test(href)) {
                        clickEvent.preventDefault();
                        clickEvent.stopPropagation();
                        window.parent.postMessage(
                            {
                                action: 'OPEN_EXTERNAL_URL',
                                payload: { url: href },
                            },
                            '*'
                        );
                        return;
                    }
                }

                const copyCodeButton = clickEvent.target.closest('.copy-code-btn');
                if (!copyCodeButton) return;

                const codeBlockWrapper = copyCodeButton.closest('.code-block-wrapper');
                const codeElement = codeBlockWrapper.querySelector('code');
                if (!codeElement) return;

                try {
                    await copyToClipboard(codeElement.textContent);

                    globalThis.GeminiCopyFeedback.showCopied(copyCodeButton, t('copied'));
                } catch (error) {
                    console.error('Failed to copy code', error);
                }
            });
        }

        if (this.historyDiv) {
            this.historyDiv.addEventListener('scroll', () => this.handleHistoryScroll(), {
                passive: true,
            });
            this.historyDiv.addEventListener(
                'wheel',
                (event) => {
                    if (event.deltaY < 0) this.pauseBottomFollowingFromUser();
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchstart',
                (event) => {
                    this.lastTouchY = event.touches[0]?.clientY ?? null;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchmove',
                (event) => {
                    const currentY = event.touches[0]?.clientY ?? null;
                    if (
                        currentY !== null &&
                        this.lastTouchY !== null &&
                        currentY > this.lastTouchY
                    ) {
                        this.pauseBottomFollowingFromUser();
                    }
                    this.lastTouchY = currentY;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener(
                'touchend',
                () => {
                    this.lastTouchY = null;
                },
                { passive: true }
            );
            this.historyDiv.addEventListener('keydown', (event) => {
                if (
                    event.key === 'ArrowUp' ||
                    event.key === 'PageUp' ||
                    event.key === 'Home' ||
                    (event.key === ' ' && event.shiftKey)
                ) {
                    this.pauseBottomFollowingFromUser();
                }
            });
            this.initScrollObservers();
        }
    }

    initFooterOffsetSync() {
        this.updateFooterOffset();

        if (!this.footerEl || typeof ResizeObserver === 'undefined') return;

        this.footerResizeObserver = new ResizeObserver(() => this.updateFooterOffset());
        this.footerResizeObserver.observe(this.footerEl);
    }

    updateFooterOffset() {
        if (!this.footerEl) return;

        const rect = this.footerEl.getBoundingClientRect();
        const height = Math.ceil(rect.height || 0);
        if (height > 0) {
            document.documentElement.style.setProperty('--footer-height', `${height}px`);
        }
    }

    updateStatus(text) {
        if (this.statusDiv) {
            this.statusDiv.innerText = text;
        }
    }

    clear() {
        // Release Live Artifact listeners/iframes first: blanking innerHTML
        // alone would orphan them.
        if (this.historyDiv) {
            cleanupLiveArtifacts(this.historyDiv);
            this.cancelScheduledBottomScroll();
            this.historyDiv.innerHTML = '';
            this.userPausedBottomFollowing = false;
            this.shouldFollowBottom = true;
            this.lastHistoryScrollTop = this.historyDiv.scrollTop;
        }
    }

    isNearBottom(threshold = BOTTOM_FOLLOW_THRESHOLD_PX) {
        if (!this.historyDiv) return null;

        const distanceFromBottom =
            this.historyDiv.scrollHeight - this.historyDiv.scrollTop - this.historyDiv.clientHeight;

        return distanceFromBottom <= threshold;
    }

    getScrollState() {
        if (!this.historyDiv) return null;

        return {
            scrollTop: this.historyDiv.scrollTop,
            scrollHeight: this.historyDiv.scrollHeight,
            clientHeight: this.historyDiv.clientHeight,
            isNearBottom: this.isNearBottom(),
            userPausedBottomFollowing: this.userPausedBottomFollowing,
        };
    }

    handleHistoryScroll() {
        if (!this.historyDiv) return;

        const currentScrollTop = this.historyDiv.scrollTop;
        const movedUp = currentScrollTop < this.lastHistoryScrollTop - UPWARD_SCROLL_EPSILON_PX;
        const movedDown = currentScrollTop > this.lastHistoryScrollTop + UPWARD_SCROLL_EPSILON_PX;
        this.lastHistoryScrollTop = currentScrollTop;

        if (movedUp) {
            this.userPausedBottomFollowing = true;
            this.pauseBottomFollowing();
            return;
        }

        if (this.userPausedBottomFollowing) {
            if (movedDown && this.isNearBottom(BOTTOM_RESUME_THRESHOLD_PX)) {
                this.userPausedBottomFollowing = false;
                this.shouldFollowBottom = true;
            } else {
                this.pauseBottomFollowing();
            }
            return;
        }

        if (this.isNearBottom()) {
            this.shouldFollowBottom = true;
            return;
        }
        this.pauseBottomFollowing();
    }

    cancelScheduledBottomScroll() {
        if (this.scrollFrame === null) return;
        window.cancelAnimationFrame(this.scrollFrame);
        this.scrollFrame = null;
    }

    pauseBottomFollowing() {
        this.shouldFollowBottom = false;
        this.cancelScheduledBottomScroll();
    }

    pauseBottomFollowingFromUser() {
        if (this.historyDiv) {
            this.lastHistoryScrollTop = this.historyDiv.scrollTop;
        }
        this.userPausedBottomFollowing = true;
        this.pauseBottomFollowing();
    }

    initScrollObservers() {
        if (!this.historyDiv) return;

        if (typeof MutationObserver !== 'undefined') {
            const mutationObserver = new MutationObserver(() => {
                this.observeScrollableChildren();
                this.followStreamingContent();
            });
            mutationObserver.observe(this.historyDiv, {
                childList: true,
                subtree: true,
                characterData: true,
            });
        }

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.followStreamingContent());
            this.resizeObserver.observe(this.historyDiv);
            this.observeScrollableChildren();
        }
    }

    observeScrollableChildren() {
        if (!this.resizeObserver || !this.historyDiv) return;

        Array.from(this.historyDiv.children).forEach((child) => {
            if (this.observedResizeElements.has(child)) return;
            this.observedResizeElements.add(child);
            this.resizeObserver.observe(child);
        });
    }

    scheduleBottomScroll(behavior = 'instant') {
        if (!this.historyDiv) return;
        if (!this.shouldFollowBottom) return;
        if (this.scrollFrame !== null) return;

        this.scrollFrame = window.requestAnimationFrame(() => {
            this.scrollFrame = null;
            if (!this.historyDiv || !this.shouldFollowBottom) return;
            this.historyDiv.scrollTo({
                top: this.historyDiv.scrollHeight,
                behavior,
            });
        });
    }

    followStreamingContent() {
        if (!this.shouldFollowBottom) return;
        this.scheduleBottomScroll('instant');
    }

    restoreScrollState(state) {
        if (!this.historyDiv || !state) return;

        // Prevent observer-driven scrolling during a history rebuild.
        if (state.userPausedBottomFollowing || !state.isNearBottom) {
            this.userPausedBottomFollowing = true;
            this.pauseBottomFollowing();
        }
        setTimeout(() => {
            if (state.isNearBottom && !state.userPausedBottomFollowing) {
                this.userPausedBottomFollowing = false;
                this.lastHistoryScrollTop = this.historyDiv.scrollTop;
                this.shouldFollowBottom = true;
                this.scheduleBottomScroll('instant');
                return;
            }

            this.userPausedBottomFollowing = true;
            this.pauseBottomFollowing();
            const maxScrollTop = Math.max(
                0,
                this.historyDiv.scrollHeight - this.historyDiv.clientHeight
            );
            this.historyDiv.scrollTop = Math.min(state.scrollTop, maxScrollTop);
            this.lastHistoryScrollTop = this.historyDiv.scrollTop;
        }, 50);
    }

    scrollToBottom(options = {}) {
        if (this.historyDiv) {
            setTimeout(() => {
                if (options.mode === 'bottom') {
                    this.userPausedBottomFollowing = false;
                    this.lastHistoryScrollTop = this.historyDiv.scrollTop;
                    this.shouldFollowBottom = true;
                    this.scheduleBottomScroll('instant');
                    return;
                }

                // Scroll to the start of the last message to ensure visibility from the beginning
                const lastMsg = this.historyDiv.lastElementChild;
                if (lastMsg) {
                    this.historyDiv.scrollTo({
                        top: lastMsg.offsetTop - 20,
                        behavior: 'smooth',
                    });
                } else {
                    this.historyDiv.scrollTop = this.historyDiv.scrollHeight;
                }
            }, 50);
        }
    }

    scrollToSessionMessage(messageIndex) {
        if (!this.historyDiv || !Number.isInteger(messageIndex)) return false;
        const target = this.historyDiv.querySelector(
            `.msg[data-session-message-index="${messageIndex}"]`
        );
        if (!target) return false;

        this.pauseBottomFollowingFromUser();
        this.historyDiv.scrollTo({
            top: Math.max(0, target.offsetTop - 20),
            behavior: 'smooth',
        });
        return true;
    }

    resetInput() {
        if (this.inputFn) {
            this.inputFn.value = '';
            this.inputFn.style.height = 'auto';
            this.updateFooterOffset();
            this.inputFn.focus();
        }
        this.syncSendEnabled();
    }

    setHasAttachments(hasAttachments) {
        this.hasAttachments = hasAttachments === true;
        this.syncSendEnabled();
    }

    hasSendableContent() {
        const text = this.inputFn?.value?.trim() || '';
        if (text) return true;
        if (this.hasAttachments) return true;
        if (this.imagePreview?.classList.contains('has-image')) return true;
        return false;
    }

    syncSendEnabled() {
        if (!this.sendBtn) return;
        // Stop must always be clickable while generating.
        if (this.sendBtn.classList.contains('generating')) {
            this.sendBtn.disabled = false;
            this.sendBtn.setAttribute('aria-disabled', 'false');
            return;
        }
        // Keep the button enabled so click always fires and can show "enter a
        // message" feedback. Visual/aria still reflect empty vs ready state.
        const canSend = this.hasSendableContent();
        this.sendBtn.disabled = false;
        this.sendBtn.setAttribute('aria-disabled', canSend ? 'false' : 'true');
        this.sendBtn.classList.toggle('is-empty', !canSend);
    }

    togglePageContext(isActive) {
        if (this.pageContextBtn) {
            this.pageContextBtn.classList.toggle('active', isActive);
            this.pageContextBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    toggleLiveArtifacts(isActive) {
        if (this.liveArtifactsBtn) {
            this.liveArtifactsBtn.classList.toggle('active', isActive);
            this.liveArtifactsBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    setLoading(isLoading) {
        if (isLoading) {
            this.updateStatus(''); // Clear status text, only show spinner
            if (this.statusDiv) this.statusDiv.classList.add('thinking');

            if (this.sendBtn) {
                this.sendBtn.innerHTML = TemplateIcons.STOP;
                this.sendBtn.title = t('stopGenerating');
                this.sendBtn.setAttribute('aria-label', t('stopGenerating'));
                this.sendBtn.classList.add('generating');
                this.sendBtn.disabled = false;
            }
        } else {
            this.updateStatus('');
            if (this.statusDiv) this.statusDiv.classList.remove('thinking');

            if (this.sendBtn) {
                this.sendBtn.innerHTML = TemplateIcons.SEND;
                this.sendBtn.title = t('sendMessageTooltip');
                this.sendBtn.setAttribute('aria-label', t('sendMessage'));
                this.sendBtn.classList.remove('generating');
            }
            this.syncSendEnabled();
        }
    }
}
