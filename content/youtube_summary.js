(function () {
    if (window.GeminiNexusYouTubeSummaryReady) return;
    window.GeminiNexusYouTubeSummaryReady = true;
    if (window.GeminiNexusPageGuard?.isDisabled) return;

    const REQUEST_SOURCE = 'youtube-summary';
    const CACHE_PREFIX = 'gemini-nexus-youtube-summary:';
    const VIDEO_CACHE_KEY_PREFIX = 'video:';
    const FINAL_MESSAGE_GRACE_MS = 5000;
    const PAGE_EVENTS = Object.freeze(['yt-navigate-finish', 'yt-page-data-updated', 'popstate']);
    const RUNTIME_ACTIONS = Object.freeze({
        quickAsk: 'QUICK_ASK',
        streamUpdate: 'GEMINI_STREAM_UPDATE',
        streamDone: 'GEMINI_STREAM_DONE',
        openSidePanel: 'OPEN_SIDE_PANEL',
    });
    const youtube = globalThis.GeminiNexusYouTube;
    const { LANGUAGE_CHANGE_EVENT, createSummaryPrompt, getStrings } =
        window.GeminiYouTubeSummaryI18n;
    const { getStoredSummaryConfig } = window.GeminiYouTubeSummaryModel;
    const { SEEK_SECONDS_DATA_KEY, renderSummaryText, seekCurrentVideo, parseTimestampToSeconds } =
        window.GeminiYouTubeSummaryRender;
    const view = window.GeminiYouTubeSummaryView;
    const { CLASS_NAMES, PANEL_ACTIONS } = view;
    const DATA_KEYS = Object.freeze({
        sessionId: 'sessionId',
        videoUrl: 'videoUrl',
    });
    const ACTION_BUTTON_SELECTOR = `[data-${view.PANEL_ACTION_DATA_KEY}]`;

    function createRequestId() {
        const random =
            window.crypto?.randomUUID?.() || Math.random().toString(16).slice(2) + Date.now();
        return `${REQUEST_SOURCE}-${random}`;
    }

    function createSummaryMessage(requestId, videoUrl, config) {
        const message = {
            action: RUNTIME_ACTIONS.quickAsk,
            source: REQUEST_SOURCE,
            requestId,
            text: createSummaryPrompt(videoUrl),
        };
        if (config?.provider) message.provider = config.provider;
        if (config?.model) message.model = config.model;
        return message;
    }

    function throwIfResponseError(response) {
        if (response?.status === 'error') {
            throw new Error(response.error || getStrings().failed);
        }
    }

    function mountElement(element, container, before = null) {
        const parent = container || document.body;
        element.classList.toggle(CLASS_NAMES.floating, !container);
        // Moving an already mounted element triggers our page observer again.
        if (element.parentElement !== parent) parent.insertBefore(element, before);
    }

    function nextFrame(callback) {
        if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(callback);
            return;
        }
        window.setTimeout(callback, 0);
    }

    class YouTubeSummaryController {
        constructor() {
            this.activeRequest = null;
            this.activeVideoUrl = null;
            this.continueSequence = 0;
            this.summaryCache = new Map();
            this.syncScheduled = false;
            this.observer = null;
            this.handleRuntimeMessage = this.handleRuntimeMessage.bind(this);
            this.handleClick = this.handleClick.bind(this);
            this.handlePanelClick = this.handlePanelClick.bind(this);
            this.handleLanguageChange = this.handleLanguageChange.bind(this);
            this.scheduleSync = this.scheduleSync.bind(this);
        }

        start() {
            this.sync();
            this.observePageChanges();
            chrome.runtime?.onMessage?.addListener?.(this.handleRuntimeMessage);
            PAGE_EVENTS.forEach((eventName) => {
                window.addEventListener(eventName, this.scheduleSync);
            });
            window.addEventListener(LANGUAGE_CHANGE_EVENT, this.handleLanguageChange);
        }

        stop() {
            this.observer?.disconnect();
            this.observer = null;
            this.clearRequest();
            this.activeVideoUrl = null;
            chrome.runtime?.onMessage?.removeListener?.(this.handleRuntimeMessage);
            PAGE_EVENTS.forEach((eventName) => {
                window.removeEventListener(eventName, this.scheduleSync);
            });
            window.removeEventListener(LANGUAGE_CHANGE_EVENT, this.handleLanguageChange);
            this.getButton()?.remove();
            this.getPanel()?.remove();
            this.syncScheduled = false;
        }

        observePageChanges() {
            const Observer = window.MutationObserver;
            if (typeof Observer !== 'function') return;
            this.observer = new Observer(this.scheduleSync);
            this.observer.observe(document.documentElement, {
                childList: true,
                subtree: true,
            });
        }

        scheduleSync() {
            if (this.syncScheduled) return;
            this.syncScheduled = true;
            nextFrame(() => {
                if (!this.syncScheduled) return;
                this.syncScheduled = false;
                this.sync();
            });
        }

        getButton() {
            return document.getElementById(view.BUTTON_ID);
        }

        getPanel() {
            return document.getElementById(view.PANEL_ID);
        }

        getCurrentVideoUrl() {
            return youtube.getYouTubeVideoUrl(window.location.href);
        }

        getPanelElement(panel, className) {
            return panel.querySelector(`.${className}`);
        }

        getCacheKey(videoUrl) {
            const videoId = youtube.getYouTubeVideoId(videoUrl);
            return videoId ? `${VIDEO_CACHE_KEY_PREFIX}${videoId}` : videoUrl;
        }

        getStorageCacheKey(cacheKey) {
            return `${CACHE_PREFIX}${cacheKey}`;
        }

        getCachedSummary(videoUrl) {
            const key = this.getCacheKey(videoUrl);
            if (!key) return null;
            if (this.summaryCache.has(key)) return this.summaryCache.get(key);

            try {
                const raw = window.sessionStorage?.getItem?.(this.getStorageCacheKey(key));
                if (!raw) return null;
                const cached = JSON.parse(raw);
                if (
                    cached?.videoUrl === videoUrl &&
                    typeof cached.text === 'string' &&
                    cached.text.trim()
                ) {
                    this.summaryCache.set(key, cached);
                    return cached;
                }
            } catch {
                // 静默降级:sessionStorage 不可用或缓存损坏时返回 null
            }

            return null;
        }

        saveCachedSummary(videoUrl, summary) {
            const key = this.getCacheKey(videoUrl);
            if (!key || typeof summary?.text !== 'string') return null;

            const cached = {
                videoUrl,
                text: summary.text,
                sessionId: summary.sessionId || null,
                updatedAt: Date.now(),
            };
            this.summaryCache.set(key, cached);

            try {
                window.sessionStorage?.setItem?.(
                    this.getStorageCacheKey(key),
                    JSON.stringify(cached)
                );
            } catch {
                // 静默降级:sessionStorage 不可用或配额已满时仅保留内存缓存
            }

            return cached;
        }

        updateButton(button, videoUrl) {
            const strings = getStrings();
            const loading = Boolean(this.activeRequest && !this.activeRequest.closed);
            let label = strings.label;
            if (loading) label = strings.loading;
            else if (this.activeRequest || this.getCachedSummary(videoUrl))
                label = strings.viewSummary;

            button.dataset[DATA_KEYS.videoUrl] = videoUrl;
            button.title = strings.title;
            button.setAttribute('aria-label', strings.title);
            view.setButtonLabel(button, label);
            button.hidden = false;
            button.disabled = loading;
        }

        mountButton(button) {
            const container = view.findActionsContainer();
            mountElement(button, container, container?.firstChild);
        }

        mountPanel(panel) {
            mountElement(panel, view.findPanelContainer());
        }

        updatePanelActions(panel, { isStreaming = false, isError = false, sessionId = null } = {}) {
            const regenerateButton = this.getPanelElement(panel, CLASS_NAMES.regenerateButton);
            if (regenerateButton) regenerateButton.disabled = Boolean(this.activeRequest);

            const continueButton = this.getPanelElement(panel, CLASS_NAMES.continueButton);
            if (!continueButton) return;

            const strings = getStrings();
            const canContinue = !isStreaming && !isError && Boolean(sessionId);
            continueButton.disabled = !canContinue;
            continueButton.dataset[DATA_KEYS.sessionId] = canContinue ? sessionId : '';
            continueButton.title = canContinue
                ? strings.continueChat
                : strings.continueChatUnavailable;
        }

        handleLanguageChange() {
            const videoUrl = this.getCurrentVideoUrl();
            const button = this.getButton();
            if (button && videoUrl) this.updateButton(button, videoUrl);

            const panel = this.getPanel();
            if (!panel) return;

            const strings = getStrings();
            view.updatePanelStrings(panel, strings);
            const continueButton = this.getPanelElement(panel, CLASS_NAMES.continueButton);
            this.updatePanelActions(panel, {
                isStreaming: panel.classList.contains(CLASS_NAMES.streaming),
                isError: panel.classList.contains(CLASS_NAMES.error),
                sessionId: continueButton?.dataset?.[DATA_KEYS.sessionId] || null,
            });
            if (
                panel.classList.contains(CLASS_NAMES.streaming) &&
                !this.activeRequest?.text?.trim()
            ) {
                const body = this.getPanelElement(panel, CLASS_NAMES.body);
                if (body) body.replaceChildren(renderSummaryText(strings.panelEmpty, videoUrl));
            }
        }

        showPanel(text, { isStreaming = false, isError = false, sessionId = null } = {}) {
            // An earlier attempt to open the side panel belongs to the previous view.
            this.continueSequence++;
            view.ensureStyles();
            const strings = getStrings();
            const videoUrl = this.activeVideoUrl || this.getCurrentVideoUrl();
            let panel = this.getPanel();
            if (!panel) panel = view.createPanel(strings, this.handlePanelClick);
            this.mountPanel(panel);

            const body = this.getPanelElement(panel, CLASS_NAMES.body);
            body.replaceChildren(renderSummaryText(text || strings.panelEmpty, videoUrl));
            panel.hidden = false;
            panel.classList.toggle(CLASS_NAMES.streaming, isStreaming);
            panel.classList.toggle(CLASS_NAMES.error, isError);
            this.updatePanelActions(panel, { isStreaming, isError, sessionId });
        }

        clearRequest() {
            if (this.activeRequest?.timer) window.clearTimeout(this.activeRequest.timer);
            this.activeRequest = null;
        }

        isCurrent(requestId) {
            if (this.activeRequest?.id !== requestId) return false;
            // YouTube can change the URL before dispatching its navigation events.
            if (this.activeVideoUrl === this.getCurrentVideoUrl()) return true;
            this.sync();
            return false;
        }

        sync() {
            const videoUrl = this.getCurrentVideoUrl();
            let button = this.getButton();
            if (this.activeVideoUrl && this.activeVideoUrl !== videoUrl) {
                this.clearRequest();
                this.activeVideoUrl = null;
                const panel = this.getPanel();
                if (panel) panel.hidden = true;
            }
            if (!videoUrl) {
                if (button) button.hidden = true;
                return;
            }

            view.ensureStyles();
            if (!button) button = view.createButton(this.handleClick);
            this.updateButton(button, videoUrl);
            this.mountButton(button);
        }

        async handleClick(event) {
            event.preventDefault();
            event.stopPropagation();

            const videoUrl = this.getCurrentVideoUrl();
            if (this.activeVideoUrl !== videoUrl) this.sync();
            const button = this.getButton();
            if (!button || !videoUrl) return;

            if (this.activeRequest) {
                // Closing the panel leaves the request running. Reopen its latest text.
                this.activeRequest.closed = false;
                this.showPanel(this.activeRequest.text, { isStreaming: true });
            } else {
                const cached = this.getCachedSummary(videoUrl);
                if (!cached) return this.startSummary(videoUrl);
                this.activeVideoUrl = videoUrl;
                this.showPanel(cached.text, { sessionId: cached.sessionId });
            }
            this.updateButton(button, videoUrl);
        }

        async startSummary(videoUrl) {
            if (this.activeRequest || !videoUrl) return;

            const requestId = createRequestId();
            this.activeRequest = { id: requestId, text: '', closed: false };
            this.activeVideoUrl = videoUrl;
            this.sync();
            this.showPanel('', { isStreaming: true });

            try {
                const summaryConfig = await getStoredSummaryConfig();
                if (!this.isCurrent(requestId)) return;
                const message = createSummaryMessage(requestId, videoUrl, summaryConfig);
                const response = await chrome.runtime.sendMessage(message);
                if (!this.isCurrent(requestId)) return;
                throwIfResponseError(response);

                // The background sends the result separately. Its acknowledgement can arrive first.
                this.activeRequest.timer = window.setTimeout(() => {
                    if (this.isCurrent(requestId)) this.finishSummary();
                }, FINAL_MESSAGE_GRACE_MS);
            } catch (error) {
                if (!this.isCurrent(requestId)) return;
                console.warn('Failed to summarize YouTube video:', error);
                this.finishSummary({ status: 'error', text: error?.message });
            }
        }

        finishSummary(result, sessionId) {
            const { closed } = this.activeRequest;
            this.clearRequest();
            const text = typeof result?.text === 'string' ? result.text : '';
            if (result?.status === 'success' && text.trim()) {
                this.saveCachedSummary(this.activeVideoUrl, { text, sessionId });
                if (!closed) this.showPanel(text, { sessionId });
            } else if (!closed) {
                this.showPanel(text.trim() || getStrings().failed, { isError: true });
            }
            this.sync();
        }

        handleRuntimeMessage(request) {
            if (
                request.source !== REQUEST_SOURCE ||
                !request.requestId ||
                !this.isCurrent(request.requestId)
            ) {
                return false;
            }

            if (request.action === RUNTIME_ACTIONS.streamUpdate) {
                this.activeRequest.text = request.text || '';
                if (!this.activeRequest.closed)
                    this.showPanel(this.activeRequest.text, { isStreaming: true });
            } else if (request.action === RUNTIME_ACTIONS.streamDone) {
                this.finishSummary(request.result, request.sessionId);
            }
            return false;
        }

        async continueChat(sessionId) {
            if (!sessionId) return;
            const sequence = ++this.continueSequence;
            try {
                const response = await chrome.runtime.sendMessage({
                    action: RUNTIME_ACTIONS.openSidePanel,
                    sessionId,
                });
                throwIfResponseError(response);
            } catch (error) {
                const panel = this.getPanel();
                if (
                    sequence !== this.continueSequence ||
                    !panel ||
                    panel.hidden ||
                    this.activeVideoUrl !== this.getCurrentVideoUrl()
                ) {
                    return;
                }
                console.warn('Failed to continue YouTube summary chat:', error);
                this.showPanel(error?.message || getStrings().failed, { isError: true });
            }
        }

        handlePanelClick(event) {
            const panel = this.getPanel();
            if (!panel) return;
            if (panel.hidden || this.activeVideoUrl !== this.getCurrentVideoUrl()) {
                event.preventDefault();
                this.sync();
                return;
            }

            const actionButton = event.target?.closest?.(ACTION_BUTTON_SELECTOR);
            if (actionButton && panel.contains(actionButton)) {
                event.preventDefault();
                event.stopPropagation();

                const action = actionButton.dataset[view.PANEL_ACTION_DATA_KEY];
                if (action === PANEL_ACTIONS.close) {
                    panel.hidden = true;
                    if (this.activeRequest) this.activeRequest.closed = true;
                    this.sync();
                } else if (action === PANEL_ACTIONS.regenerate) {
                    this.startSummary(this.activeVideoUrl);
                } else if (action === PANEL_ACTIONS.continueChat) {
                    this.continueChat(actionButton.dataset[DATA_KEYS.sessionId]);
                }
                return;
            }

            const link = event.target?.closest?.('a[href]');
            if (!link || !panel.contains(link)) return;

            const seconds = Number(link.dataset[SEEK_SECONDS_DATA_KEY]);
            if (Number.isFinite(seconds)) {
                event.preventDefault();
                seekCurrentVideo(seconds);
            }
        }
    }

    const controller = new YouTubeSummaryController();
    controller.start();

    window.GeminiYouTubeSummary = {
        createSummaryPrompt,
        getYouTubeVideoUrl: youtube.getYouTubeVideoUrl,
        parseTimestampToSeconds,
        controller,
    };
})();
