(function () {
    const Layout = window.GeminiViewLayout;
    const ICONS = window.GeminiToolbarIcons;
    const WINDOW_SIZE_STORAGE_KEY = 'gemini_nexus_window_size';

    function getDefaultTitle() {
        return window.GeminiToolbarStrings?.ask || 'Ask Gemini';
    }

    function isAllowedErrorLink(href) {
        try {
            const url = new URL(href);
            return url.protocol === 'https:' && url.hostname === 'gemini.google.com';
        } catch {
            return false;
        }
    }

    function appendSanitizedErrorNode(target, node) {
        if (node.nodeType === 3) {
            target.appendChild(document.createTextNode(node.textContent || ''));
            return;
        }
        if (node.nodeType !== 1) return;

        if (node.tagName.toLowerCase() === 'a') {
            const href = node.getAttribute('href') || '';
            if (isAllowedErrorLink(href)) {
                const link = document.createElement('a');
                link.href = href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.className = 'gemini-error-link';
                link.textContent = node.textContent || href;
                target.appendChild(link);
                return;
            }
        }

        node.childNodes.forEach((child) => appendSanitizedErrorNode(target, child));
    }

    function appendErrorText(target, text) {
        const raw = String(text || '').replace(/^Error:\s*/i, '');
        if (!/<a\b/i.test(raw)) {
            target.textContent = raw;
            return;
        }

        const template = document.createElement('template');
        template.innerHTML = raw;
        template.content.childNodes.forEach((node) => appendSanitizedErrorNode(target, node));
    }

    function createErrorIcon() {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '20');
        svg.setAttribute('height', '20');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');

        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', '12');
        circle.setAttribute('cy', '12');
        circle.setAttribute('r', '10');

        const verticalLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        verticalLine.setAttribute('x1', '12');
        verticalLine.setAttribute('y1', '8');
        verticalLine.setAttribute('x2', '12');
        verticalLine.setAttribute('y2', '12');

        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        dot.setAttribute('x1', '12');
        dot.setAttribute('y1', '16');
        dot.setAttribute('x2', '12.01');
        dot.setAttribute('y2', '16');

        svg.append(circle, verticalLine, dot);
        return svg;
    }

    function createErrorShell(titleText) {
        const card = document.createElement('div');
        card.className = 'gemini-error-card';

        const title = document.createElement('div');
        title.className = 'gemini-error-title';

        const label = document.createElement('span');
        label.textContent = titleText;
        title.append(createErrorIcon(), label);
        try {
            const version = globalThis.chrome?.runtime?.getManifest?.().version;
            if (version) {
                const build = document.createElement('span');
                build.className = 'gemini-error-version';
                build.textContent = `v${version}`;
                title.appendChild(build);
            }
        } catch {
            // A previous extension context can be invalidated during a reload.
        }

        const body = document.createElement('div');
        body.className = 'gemini-error-text';

        card.append(title, body);
        return { card, body };
    }

    async function getSavedWindowSize() {
        const storage = globalThis.chrome?.storage?.local;
        if (!storage || typeof storage.get !== 'function') return null;

        try {
            const stored = await storage.get(WINDOW_SIZE_STORAGE_KEY);
            return stored?.[WINDOW_SIZE_STORAGE_KEY] || null;
        } catch {
            return null;
        }
    }

    /**
     * Sub-controller for the Ask Window
     */
    class WindowView {
        constructor(elements) {
            this.elements = elements;
            this.openSequence = 0;
            this.isOpening = false;
            this.imagePreview = new window.GeminiImagePreviewController({
                resultText: this.elements.resultText,
                askWindow: this.elements.askWindow,
            });
            this.translationTargets = new window.GeminiTranslationTargetView(this.elements);
        }

        async show(rect, contextText, title, resetDrag = null, mousePoint = null) {
            if (!this.elements.askWindow) return false;
            const sequence = ++this.openSequence;
            this.isOpening = true;
            this.imagePreview.close();
            const savedSize = await getSavedWindowSize();
            if (sequence !== this.openSequence) return false;
            this.isOpening = false;
            if (savedSize) {
                let { w, h } = savedSize;
                const maxW = window.innerWidth * 0.95;
                const maxH = window.innerHeight * 0.95;
                if (w > maxW) w = maxW;
                if (h > maxH) h = maxH;
                this.elements.askWindow.style.width = `${w}px`;
                this.elements.askWindow.style.height = `${h}px`;
            }

            if (resetDrag) {
                resetDrag();
                this.undockWindow();
            }

            Layout.positionElement(this.elements.askWindow, rect, true, mousePoint);

            this.elements.windowTitle.textContent = title || getDefaultTitle();
            if (contextText) {
                this.elements.contextPreview.textContent = contextText;
                this.elements.contextPreview.classList.remove('hidden');
            } else {
                this.elements.contextPreview.classList.add('hidden');
            }

            this.elements.askInput.value = '';
            this.elements.resultText.innerHTML = '';
            this.translationTargets.hide();

            if (this.elements.windowFooter) this.elements.windowFooter.classList.add('hidden');

            this.elements.askWindow.classList.add('visible');
            setTimeout(() => {
                if (sequence === this.openSequence) this.elements.askInput.focus();
            }, 50);
        }

        hide() {
            this.openSequence++;
            this.isOpening = false;
            this.translationTargets.closeDropdown();
            this.imagePreview.close();
            if (this.elements.askWindow) this.elements.askWindow.classList.remove('visible');
        }

        setResultActionsEnabled(enabled) {
            // Grammar mode controls visibility independently of whether a reply exists.
            const { insert, replace, copy } = this.elements.buttons;
            for (const button of [insert, replace, copy]) {
                if (button) button.disabled = !enabled;
            }
        }

        showLoading(loadingMessage) {
            if (!this.elements.askWindow) return;

            this.setResultActionsEnabled(false);
            const loading = document.createElement('div');
            loading.className = 'gemini-loading-message';
            loading.setAttribute('role', 'status');
            loading.textContent = loadingMessage || '';
            this.elements.resultText.replaceChildren(loading);
            this.loadingMessage = loading;

            this.elements.windowFooter?.classList.remove('hidden');
            this.updateStreamingState(true);
        }

        showWebProgress(message) {
            // Only update our original placeholder, never a partially rendered answer.
            const loading = this.loadingMessage;
            if (
                loading?.parentNode === this.elements.resultText &&
                loading.textContent !== message
            ) {
                loading.textContent = message;
            }
        }

        showResult(htmlContent, title, isStreaming = false) {
            if (!this.elements.askWindow) return;

            if (title) this.elements.windowTitle.textContent = title;

            const resultArea = this.elements.resultArea;
            let shouldScrollBottom = false;

            if (resultArea && isStreaming) {
                const threshold = 50;
                const distanceToBottom =
                    resultArea.scrollHeight - resultArea.scrollTop - resultArea.clientHeight;
                shouldScrollBottom = distanceToBottom <= threshold;
            }

            this.elements.resultText.innerHTML = htmlContent;
            this.setResultActionsEnabled(Boolean(htmlContent));

            this.elements.windowFooter?.classList.toggle('hidden', !isStreaming && !htmlContent);
            this.updateStreamingState(isStreaming);

            if (resultArea) {
                if (isStreaming) {
                    if (shouldScrollBottom) {
                        resultArea.scrollTop = resultArea.scrollHeight;
                    }
                } else {
                    resultArea.scrollTop = 0;
                }
            }
        }

        updateStreamingState(isStreaming) {
            if (!this.elements.askWindow) return;

            this.elements.footerStop?.classList.toggle('hidden', !isStreaming);
            this.elements.footerActions?.classList.toggle('hidden', Boolean(isStreaming));
            if (!isStreaming) {
                this.loadingMessage?.remove();
                this.loadingMessage = null;
                this.toggleCopyIcon(false);
            }
        }

        showError(text) {
            if (!this.elements.askWindow) return;

            const { card, body } = createErrorShell(window.GeminiToolbarStrings?.error || 'Error');
            this.elements.resultText.replaceChildren(card);
            appendErrorText(body, text);
            this.setResultActionsEnabled(false);

            if (this.elements.windowFooter) this.elements.windowFooter.classList.remove('hidden');
            this.updateStreamingState(false);
        }

        toggleCopyIcon(success) {
            if (!this.elements.buttons.copy) return;
            this.elements.buttons.copy.innerHTML = success ? ICONS.CHECK : ICONS.COPY;
        }

        setInputValue(text) {
            if (this.elements.askInput) this.elements.askInput.value = text;
        }

        setTranslationTargetsVisible(visible) {
            if (visible) {
                this.translationTargets.show();
            } else {
                this.translationTargets.hide();
            }
        }

        toggleTranslationTargetDropdown() {
            this.translationTargets.toggleDropdown();
        }

        closeTranslationTargetDropdown() {
            this.translationTargets.closeDropdown();
        }

        getSelectedTranslationTargets() {
            return this.translationTargets.getSelected();
        }

        setSelectedTranslationTargets(targets) {
            this.translationTargets.setSelected(targets);
        }

        dockWindow(side, top) {
            const askWindow = this.elements.askWindow;
            if (!askWindow) return;
            askWindow.style.transform = '';
            askWindow.setAttribute('data-dock', side);
            askWindow.style.top = `${top}px`;
            if (side === 'left') {
                askWindow.style.left = '0';
                askWindow.style.right = 'auto';
            } else {
                askWindow.style.left = 'auto';
                askWindow.style.right = '0';
            }
        }

        undockWindow() {
            const askWindow = this.elements.askWindow;
            if (askWindow) {
                askWindow.removeAttribute('data-dock');
                askWindow.style.transform = '';
            }
        }

        isVisible() {
            return this.elements.askWindow && this.elements.askWindow.classList.contains('visible');
        }

        isHost(target) {
            return this.elements.askWindow && this.elements.askWindow.contains(target);
        }
    }

    window.GeminiViewWindow = WindowView;
})();
