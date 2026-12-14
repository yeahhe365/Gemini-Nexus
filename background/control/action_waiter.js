export const CANCEL_INTERVAL_MS = 100;

// The control manager supplies a per-action check while a tool is running.
export function watchActionCancellation(connection, onCancel) {
    if (!connection?.isActionCancelled) return () => {};
    const timer = setInterval(() => {
        if (connection.isActionCancelled?.()) onCancel();
    }, CANCEL_INTERVAL_MS);
    return () => clearInterval(timer);
}

/**
 * Ensures actions wait for potential side effects (navigation) and DOM stability.
 * Enhanced logic based on the Chrome DevTools MCP action wait flow.
 */
export class ActionWaiter {
    constructor(connection, cpuMultiplier = 1, networkMultiplier = 1) {
        this.connection = connection;
        // Constants derived from MCP implementation logic
        this.timeouts = {
            // Max time to wait for DOM to stabilize
            stableDom: 3000 * cpuMultiplier,
            // Duration of no mutations to consider DOM stable
            stableDomFor: 100 * cpuMultiplier,
            // Time to wait for a navigation to potentially start after an action
            expectNavigationIn: 500 * cpuMultiplier,
            // Max time to wait for navigation to complete
            navigation: 15000 * networkMultiplier,
        };
    }

    _assertActive() {
        if (this.connection.isActionCancelled?.()) throw new Error('Browser control stopped.');
    }

    /**
     * Executes an action and waits for navigation/DOM stability afterwards.
     * @param {Function} actionFn - Async function performing the browser action
     */
    async execute(actionFn) {
        this._assertActive();
        // Fallback for non-attached sessions (e.g. restricted URLs like chrome://)
        if (!this.connection.attached) {
            await actionFn();
            this._assertActive();
            // Without CDP we can only allow time for navigation to start.
            await this._waitForEvent(null, 1000);
            this._assertActive();
            return {};
        }

        try {
            await this.connection.sendCommand('Page.enable');
        } catch {
            // The action can still run if Page events are unavailable.
        }

        this._assertActive();
        const initialUrl = await this._getCurrentUrl();
        this._assertActive();
        const mainFrameId = await this._getMainFrameId();
        this._assertActive();
        // Listen before the action so immediate transitions and fast loads are not missed.
        const navigationWatcher = this._createNavigationWatcher(mainFrameId);
        let navigationStarted = false;

        try {
            this._assertActive();
            await actionFn();
            this._assertActive();
            navigationStarted = await navigationWatcher.wait();
        } finally {
            navigationWatcher.dispose();
        }

        this._assertActive();
        await this.waitForStableDOM();
        this._assertActive();
        const finalUrl = await this._getCurrentUrl();
        this._assertActive();

        return {
            navigationStarted,
            ...(initialUrl && finalUrl && initialUrl !== finalUrl
                ? { navigatedToUrl: finalUrl }
                : {}),
        };
    }

    async _getCurrentUrl() {
        if (!this.connection.attached) return '';

        try {
            const response = await this.connection.sendCommand('Runtime.evaluate', {
                expression: 'typeof location === "undefined" ? "" : location.href',
                returnByValue: true,
            });
            return typeof response?.result?.value === 'string' ? response.result.value : '';
        } catch {
            return '';
        }
    }

    async _getMainFrameId() {
        if (!this.connection.attached) return '';

        try {
            const response = await this.connection.sendCommand('Page.getFrameTree');
            return response?.frameTree?.frame?.id || '';
        } catch {
            return '';
        }
    }

    _isSameDocumentNavigation(params = {}) {
        return ['sameDocument', 'historySameDocument'].includes(params.navigationType);
    }

    _createNavigationWatcher(mainFrameId = '') {
        let done = false;
        let sawNavigationStart = false;
        let sawLoadEvent = false;
        let navigationFrameId = '';
        let startTimer = null;
        let navigationTimer = null;

        const cleanup = () => {
            stopWatching();
            this.connection.removeListener(listener);
            if (startTimer) clearTimeout(startTimer);
            if (navigationTimer) clearTimeout(navigationTimer);
        };

        const finish = (value = false) => {
            if (done) return;
            done = true;
            cleanup();
            resolvePromise(value);
        };

        let resolvePromise;
        const waitPromise = new Promise((resolve) => {
            resolvePromise = resolve;
        });

        const listener = (method, params) => {
            if (
                method === 'Page.javascriptDialogOpening' ||
                method === 'Page.navigatedWithinDocument'
            ) {
                finish(false);
                return;
            }

            if (method === 'Page.frameStartedNavigating') {
                if (mainFrameId && params?.frameId && params.frameId !== mainFrameId) {
                    return;
                }

                if (this._isSameDocumentNavigation(params)) {
                    finish(false);
                    return;
                }

                sawNavigationStart = true;
                navigationFrameId = params?.frameId || mainFrameId || '';
                if (startTimer) {
                    clearTimeout(startTimer);
                    startTimer = null;
                }
                if (sawLoadEvent) {
                    finish(true);
                    return;
                }
                if (navigationTimer) {
                    clearTimeout(navigationTimer);
                    navigationTimer = null;
                }
                navigationTimer = setTimeout(() => {
                    finish(false);
                }, this.timeouts.navigation);
                return;
            }

            if (method === 'Page.loadEventFired' || method === 'Page.frameStoppedLoading') {
                if (
                    method === 'Page.frameStoppedLoading' &&
                    navigationFrameId &&
                    params?.frameId &&
                    params.frameId !== navigationFrameId
                ) {
                    return;
                }

                sawLoadEvent = true;
                if (sawNavigationStart) {
                    finish(true);
                }
            }
        };

        const stopWatching = watchActionCancellation(this.connection, () => finish(false));
        this.connection.addListener(listener);
        startTimer = setTimeout(() => {
            finish(false);
        }, this.timeouts.expectNavigationIn);

        return {
            wait: () => waitPromise,
            dispose: () => finish(false),
        };
    }

    _waitForEvent(matchesEvent, timeout) {
        return new Promise((resolve) => {
            const finish = (matched) => {
                stopWatching();
                clearTimeout(timer);
                if (matchesEvent) this.connection.removeListener(listener);
                resolve(matched);
            };
            const listener = (method, params) => {
                if (matchesEvent(method, params)) finish(true);
            };
            const timer = setTimeout(() => finish(false), timeout);
            const stopWatching = watchActionCancellation(this.connection, () => finish(false));
            if (matchesEvent) this.connection.addListener(listener);
        });
    }

    /**
     * Waits for the DOM to be stable (no mutations) for a certain duration.
     * @param {number} [timeout] - Override max timeout
     * @param {number} [stabilityDuration] - Override stability duration
     */
    async waitForStableDOM(timeout = null, stabilityDuration = null) {
        if (!this.connection.attached) return;
        if (this.connection.getDialog?.()) return;

        const maxStableDomWait = timeout || this.timeouts.stableDom;
        const stableDomQuietWindow = stabilityDuration || this.timeouts.stableDomFor;

        try {
            await this.connection.sendCommand('Runtime.evaluate', {
                expression: `
                    (async () => {
                        const startTime = Date.now();

                        while (typeof document === 'undefined' || !document.body) {
                            if (Date.now() - startTime > ${maxStableDomWait}) return false;
                            await new Promise(resolve => setTimeout(resolve, 100));
                        }

                        return await new Promise((resolve) => {
                            let timer = null;

                            const observer = new MutationObserver(() => {
                                // Mutation detected, reset timer
                                if (timer) clearTimeout(timer);
                                timer = setTimeout(done, ${stableDomQuietWindow});
                            });

                            function done(stable = true) {
                                clearTimeout(timer);
                                clearTimeout(deadline);
                                observer.disconnect();
                                resolve(stable);
                            }

                            observer.observe(document.body, {
                                attributes: true,
                                childList: true,
                                subtree: true
                            });

                            // Resolve if no mutations happen immediately.
                            timer = setTimeout(done, ${stableDomQuietWindow});

                            // Max safety timeout (deduct time spent waiting for body)
                            const remaining = Math.max(100, ${maxStableDomWait} - (Date.now() - startTime));
                            const deadline = setTimeout(() => done(false), remaining);
                        });
                    })()
                `,
                awaitPromise: true,
                returnByValue: true,
            });
        } catch {
            // Ignore errors if runtime context is gone (e.g. page closed or navigated away mid-script)
        }
    }
}
