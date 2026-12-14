import { t } from '../core/i18n.js';
import { copyToClipboard } from '../render/clipboard.js';
import { cleanupLiveArtifacts } from '../render/artifacts.js';
import { TemplateIcons } from './templates/icons.js';
import '../../shared/ui/copy_feedback.js';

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
            if (action === 'capture') {
                // The document's outside-click listener would close the menu again.
                event.stopPropagation();
                document.getElementById('capture-menu-btn')?.click();
            } else if (action === 'upload') {
                document.getElementById('image-input')?.click();
            } else if (action === 'page-context' || action === 'browser-control') {
                const button = document.getElementById(`${action}-btn`);
                if (button?.getAttribute('aria-pressed') === 'true') this.inputFn?.focus();
                else button?.click();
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
            this.historyDiv.innerHTML = '';
        }
    }

    isNearBottom(threshold = 120) {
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
        };
    }

    handleHistoryScroll() {
        const isNearBottom = this.isNearBottom();
        if (isNearBottom !== null) {
            this.shouldFollowBottom = isNearBottom;
        }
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
        if (this.scrollFrame !== null) return;

        this.scrollFrame = window.requestAnimationFrame(() => {
            this.scrollFrame = null;
            if (!this.historyDiv) return;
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

        setTimeout(() => {
            if (state.isNearBottom) {
                this.shouldFollowBottom = true;
                this.scheduleBottomScroll('instant');
                return;
            }

            this.shouldFollowBottom = false;
            const maxScrollTop = Math.max(
                0,
                this.historyDiv.scrollHeight - this.historyDiv.clientHeight
            );
            this.historyDiv.scrollTop = Math.min(state.scrollTop, maxScrollTop);
        }, 50);
    }

    scrollToBottom(options = {}) {
        if (this.historyDiv) {
            setTimeout(() => {
                if (options.mode === 'bottom') {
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

    resetInput() {
        if (this.inputFn) {
            this.inputFn.value = '';
            this.inputFn.style.height = 'auto';
            this.updateFooterOffset();
            // Chrome blocks focus in a sandbox until the user interacts with it.
            if (window.parent === window || navigator.userActivation?.hasBeenActive !== false) {
                this.inputFn.focus();
            }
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
        this.updateStatus('');
        this.statusDiv?.classList.toggle('thinking', isLoading);
        if (!this.sendBtn) return;

        const titleKey = isLoading ? 'stopGenerating' : 'sendMessageTooltip';
        this.sendBtn.innerHTML = isLoading ? TemplateIcons.STOP : TemplateIcons.SEND;
        this.sendBtn.dataset.i18nTitle = titleKey;
        this.sendBtn.title = isLoading ? t('stopGenerating') : t('sendMessageTooltip');
        this.sendBtn.setAttribute('aria-label', this.sendBtn.title);
        this.sendBtn.classList.toggle('generating', isLoading);
        this.syncSendEnabled();
    }
}
