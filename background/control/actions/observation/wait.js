import { BaseActionHandler, delay } from '../base.js';
import { CANCEL_INTERVAL_MS } from '../../action_waiter.js';

// Simple URL glob -> RegExp: escape regex specials, then "*" -> ".*".
// Matches BCB's playwright_wait_for_url intent (a glob pattern over the URL).
export function globToRegExp(pattern) {
    const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`);
}

const POLL_INTERVAL_MS = 200;
const WAIT_FOR_URL_DEFAULT_MS = 10_000;
const WAIT_FOR_LOAD_DEFAULT_MS = 10_000;
const WAIT_FOR_TIMEOUT_DEFAULT_MS = 1000;
const WAIT_FOR_TIMEOUT_MAX_MS = 30_000;

// Chrome's timer delay is a signed 32-bit integer.
const MAX_TIMER_MS = 2 ** 31 - 1;

function positiveTimeout(ms, fallback) {
    return Number.isFinite(ms) && ms > 0 ? ms : fallback;
}

export class WaitActions extends BaseActionHandler {
    _assertActive() {
        if (this.connection.isActionCancelled?.()) throw new Error('Wait cancelled');
    }

    // Keep each observer and timer bounded, so cancelling does not leave
    // background page work running for the rest of the original deadline.
    async _waitInSlices(timeoutMs, wait = delay, maxSlice = CANCEL_INTERVAL_MS) {
        const deadline = Date.now() + timeoutMs;
        let remaining = timeoutMs;
        while (remaining > 0) {
            this._assertActive();
            const slice = this.connection.isActionCancelled
                ? Math.min(maxSlice, remaining)
                : remaining;
            const result = await wait(slice);
            this._assertActive();
            if (result || slice >= remaining) return result;
            remaining = Math.min(remaining - slice, deadline - Date.now());
        }
    }

    async waitFor({ text, timeout }) {
        const targets = Array.isArray(text) ? text : [text];
        const normalizedTargets = targets
            .map((value) => String(value || '').trim())
            .filter(Boolean);

        if (normalizedTargets.length === 0) {
            return "Error: 'text' must include at least one non-empty value.";
        }

        const timeoutMs = positiveTimeout(timeout, 5000);
        const matchedText = await this._waitInSlices(timeoutMs, async (slice) => {
            const result = await this.cmd('Runtime.evaluate', {
                expression: `
                (async () => {
                    const targets = ${JSON.stringify(normalizedTargets)};
                    const timeoutMs = ${JSON.stringify(slice)};
                    const findMatch = () => {
                        const body = document.body;
                        const visibility = { opacityProperty: true, visibilityProperty: true };
                        if (!body || !body.checkVisibility(visibility)) return null;
                        // textContent also includes hidden content and script sources.
                        const rendered = body.innerText;
                        const candidates = targets.filter(target => rendered.includes(target));
                        if (!candidates.length) return null;
                        // innerText can still contain opacity-zero text. Check only
                        // when there is a candidate to avoid traversing on every poll.
                        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
                        const visible = [];
                        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                            if (!node.data.trim()) continue;
                            let element = node.parentElement;
                            while (element && getComputedStyle(element).display === 'contents') {
                                element = element.parentElement;
                            }
                            if (element?.checkVisibility(visibility)) visible.push(node.data);
                        }
                        // innerText reflects CSS casing and spacing, text nodes do not.
                        const compact = text => text.replace(/\\s+/g, '').toLowerCase();
                        const content = compact(visible.join(''));
                        return candidates.find(target => content.includes(compact(target))) || null;
                    };
                    const existing = findMatch();
                    if (existing) return existing;

                    return await new Promise((resolve) => {
                        const finish = (match) => {
                            clearTimeout(timer);
                            clearInterval(poll);
                            observer.disconnect();
                            resolve(match);
                        };
                        const check = () => {
                            const match = findMatch();
                            if (match) finish(match);
                        };
                        const observer = new MutationObserver(check);
                        observer.observe(document, {
                            childList: true,
                            subtree: true,
                            characterData: true,
                            attributes: true,
                            attributeFilter: ['class', 'style', 'hidden', 'open'],
                        });
                        // Covers CSS transitions and stylesheets becoming ready.
                        const poll = setInterval(check, 150);
                        const timer = setTimeout(() => finish(findMatch()), timeoutMs);
                    });
                })()
            `,
                awaitPromise: true,
                returnByValue: true,
            });

            return result?.result?.value;
        });
        if (matchedText) {
            return `Found text: ${matchedText}`;
        }

        return `Timed out waiting for text: ${normalizedTargets.join(', ')}`;
    }

    // Mirrors BCB's playwright_wait_for_url: wait until the tab URL matches a glob.
    async waitForUrl({ url, timeout } = {}) {
        if (!url || typeof url !== 'string') {
            return "Error: 'url' must be a non-empty glob pattern.";
        }
        const timeoutMs = positiveTimeout(timeout, WAIT_FOR_URL_DEFAULT_MS);
        const re = globToRegExp(url);
        const startedAt = Date.now();

        const test = async () => {
            this._assertActive();
            const current = await this.waitHelper._getCurrentUrl();
            this._assertActive();
            return { current, ok: re.test(current) };
        };

        let last = await test();
        while (!last.ok && Date.now() - startedAt < timeoutMs) {
            const remaining = timeoutMs - (Date.now() - startedAt);
            await this._waitInSlices(Math.min(remaining, POLL_INTERVAL_MS));
            last = await test();
        }

        return last.ok
            ? `URL matched: ${last.current}`
            : `Timed out waiting for URL matching ${url} (last: ${last.current || 'unknown'})`;
    }

    // Mirrors BCB's playwright_wait_for_load_state: 'load' | 'domcontentloaded'.
    async waitForLoadState({ state = 'load', timeout } = {}) {
        if (state !== 'load' && state !== 'domcontentloaded') {
            return "Error: 'state' must be 'load' or 'domcontentloaded'.";
        }
        const target =
            state === 'domcontentloaded' ? 'Page.domContentEventFired' : 'Page.loadEventFired';
        const timeoutMs = positiveTimeout(timeout, WAIT_FOR_LOAD_DEFAULT_MS);

        this._assertActive();
        try {
            await this.cmd('Page.enable', {});
        } catch {
            // Page domain may already be enabled or unavailable; continue best-effort.
        }

        // A page can complete before this call, or while the read is in flight.
        // Observe the event across the read and remove the temporary listener
        // before handing further waiting to the shared event helper.
        this._assertActive();
        let reached = false;
        const onEvent = (method) => {
            if (method === target) reached = true;
        };
        this.connection.addListener?.(onEvent);
        try {
            const snapshot = await this.cmd('Runtime.evaluate', {
                expression: 'document.readyState',
                returnByValue: true,
            });
            const ready = snapshot?.result?.value;
            reached ||=
                ready === 'complete' || (state === 'domcontentloaded' && ready === 'interactive');
        } catch {
            // A navigation can replace the execution context while reading it.
        } finally {
            this.connection.removeListener?.(onEvent);
        }
        this._assertActive();
        // The event waiter already watches cancellation. Keep its listener
        // registered continuously instead of replacing it on each poll.
        reached ||= await this._waitInSlices(
            timeoutMs,
            (slice) => this.waitHelper._waitForEvent((method) => method === target, slice),
            MAX_TIMER_MS
        );
        return reached ? `Reached ${state} state` : `Timed out waiting for ${state} state`;
    }

    // Mirrors BCB's playwright_wait_for_timeout: fixed wait, capped for safety.
    async waitForTimeout({ timeout } = {}) {
        const ms = Math.min(
            positiveTimeout(timeout, WAIT_FOR_TIMEOUT_DEFAULT_MS),
            WAIT_FOR_TIMEOUT_MAX_MS
        );
        await this._waitInSlices(ms);
        return `Waited ${ms}ms`;
    }
}
