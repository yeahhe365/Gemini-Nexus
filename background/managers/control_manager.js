import { readControlState, saveControlState } from '../control/control_state.js';
import {
    applyNativeTabGroup,
    clearNativeTabGroup,
    rememberControlledWindow,
} from '../control/tab_group.js';
import { BrowserConnection } from '../control/connection.js';
import { SnapshotManager } from '../control/snapshot/index.js';
import { BrowserActions } from '../control/actions/index.js';
import { ToolDispatcher } from '../control/dispatcher.js';
import { getTabControlAvailability, getTabUrl, toControlTabSummary } from '../control/tabs.js';
import { cursorController } from '../control/cursor_controller.js';
import { debugLog } from '../../shared/logging/debug.js';
import {
    NEW_TAB_FOLLOW_TOOL_NAMES,
    captureNewTabWatchState,
    detectNewTabsFromWatch,
    formatNewTabFollowNote,
    formatPossibleNewTabHint,
    pickMostRecentTab,
    replaceInlinePageSnapshot,
} from '../control/new_tab_follow.js';
import { hasInlinePageSnapshot, SNAPSHOT_MARKER } from '../control/snapshot/marker.js';

export const DEFAULT_BROWSER_CONTROL_START_URL = 'https://www.google.com/search?q=';
const CANCELLED = 'Error: Browser control was stopped or its target changed.';

/**
 * Main entry point for Chrome DevTools Protocol based browser control.
 * Orchestrates debugger connection, snapshots, and action execution.
 * The external MCP tool server lives in `mcp_remote_manager.js`.
 */
export class BrowserControlManager {
    constructor() {
        this.connection = new BrowserConnection();
        this.snapshotManager = new SnapshotManager(this.connection);
        this.actions = new BrowserActions(this.connection, this.snapshotManager, {
            getControlledGroupId: () => this.getControlledGroupId(),
            getControlledWindowId: () => this.getControlledWindowId(),
            beginClosingTab: (id) => {
                this.closingTabId = id;
            },
        });
        this.dispatcher = new ToolDispatcher(this.actions, this.snapshotManager, this.connection, {
            beforeAction: (name) => this._beforeToolAction(name),
            afterAction: (name, args, result, pre, options) =>
                this._afterToolAction(name, args, result, pre, options),
        });
        this.lockedTabId = null;
        this.ownerSidePanelTabId = null;
        this.controlGroupTabId = null;
        this.controlGroupId = null;
        this.controlWindowId = null;
        this.nativeGroupDisabledForTabId = null;
        this.controlTaskTitle = 'Browser control';
        this.lastControlError = '';
        this.executionQueue = Promise.resolve();
        this.controlEpoch = 0;
        this.controlStopped = false;
        this.closedLastPage = false;
        this.closingTabId = null;

        readControlState((state) => this._restoreControlState(state));

        this.connection.onDetach((tabId, requested) => {
            // chrome.debugger.detach() does not fire chrome.debugger.onDetach,
            // so the overlay must be hidden from the detach callback as well.
            if (Number.isInteger(tabId)) cursorController.hideCursor(tabId).catch(() => {});
            // Switching to B detaches A. A's callback must never release B.
            if (!requested && tabId === this.lockedTabId && tabId !== this.closingTabId) {
                this.setTargetTab(null);
            }
        });

        // Show the thinking cursor until the first move arrives.
        this.connection.onAttach((tabId) => {
            cursorController.showThinking(tabId).catch(() => {});
        });

        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
            if (tabId !== this.lockedTabId) return;
            if (changeInfo.favIconUrl || changeInfo.title || changeInfo.url) {
                this._broadcastLockState(tab);
            }
        });

        // A panel can outlive a target switch. Its own tab can close before
        // pagehide reaches us, especially when the panel is a standalone tab.
        chrome.tabs.onRemoved.addListener((tabId) => {
            if (this._isTargetOrOwner(tabId) && tabId !== this.closingTabId) {
                void this.disableControl();
            }
        });
    }

    _isTargetOrOwner(tabId) {
        return tabId === this.lockedTabId || tabId === this.ownerSidePanelTabId;
    }

    getControlEpoch() {
        return this.controlEpoch;
    }

    isControlEpochCurrent(epoch) {
        return epoch === this.controlEpoch && !this.controlStopped;
    }

    _cancellationCheck({ controlEpoch = this.controlEpoch, isCancelled } = {}) {
        return () => !this.isControlEpochCurrent(controlEpoch) || isCancelled?.() === true;
    }

    setTargetTab(tabId, options = {}) {
        // A late tab-picker response cannot activate a stopped session.
        if (tabId && (this.controlStopped || this.closedLastPage)) return;
        const previousTabId = this.lockedTabId;
        // A user selection replaces the old task's target. Tool-driven switches
        // keep their own epoch so subsequent calls stay in the same task.
        if (!options.fromTool && (!tabId || (previousTabId && previousTabId !== tabId))) {
            this.controlEpoch++;
            this.controlStopped = !tabId;
        }
        this.lockedTabId = tabId;
        this.connection.targetTabId = Number.isInteger(tabId) && tabId > 0 ? tabId : null;
        if (previousTabId !== tabId) {
            this.snapshotManager.reset?.();
            this.connection.clearDialog?.();
            // The old target's overlay belongs to the session that just ended.
            if (Number.isInteger(previousTabId))
                cursorController.hideCursor(previousTabId).catch(() => {});
        }
        debugLog(`[ControlManager] Target tab locked to: ${tabId}`);

        if (tabId) {
            saveControlState(this);
            this._refreshLockedTab(options);
            return;
        }

        const cleanup = clearNativeTabGroup(this);
        this.controlWindowId = null;
        this.nativeGroupDisabledForTabId = null;
        this.closedLastPage = options.fromTool === true;
        // The unlock notification must still be addressed to the previous owner.
        this._broadcastLockState(null);
        this.ownerSidePanelTabId = null;
        saveControlState(this);
        return cleanup;
    }

    setControlTaskTitle(title) {
        const normalized = String(title || '').trim();
        this.controlTaskTitle = normalized ? normalized.slice(0, 32) : 'Browser control';
        if (this.lockedTabId) {
            this._refreshLockedTab();
        }
    }

    setOwnerSidePanelTabId(tabId) {
        if (Number.isInteger(tabId) && tabId > 0) this.ownerSidePanelTabId = tabId;
    }

    isOwnedByAnotherPanel(tabId) {
        return this.ownerSidePanelTabId !== null && this.ownerSidePanelTabId !== tabId;
    }

    _broadcastLockState(tab) {
        const summary = toControlTabSummary(tab);
        const attached =
            summary && this.connection.attached && this.connection.currentTabId === summary.id;
        chrome.runtime
            .sendMessage({
                action: 'TAB_LOCKED',
                tabId: this.ownerSidePanelTabId,
                tab: summary,
                attached: attached === true,
                ...(this.closedLastPage && { closedByTool: true }),
            })
            .catch(() => {});
    }

    // Target switches set the grouping policy. Title and connection refreshes
    // preserve that policy, including when the controlled page is a popup.
    _refreshLockedTab(targetOptions) {
        const tabId = this.lockedTabId;
        if (!tabId) {
            this._broadcastLockState(null);
            return;
        }
        const epoch = this.controlEpoch;
        const isCurrent = () => epoch === this.controlEpoch && tabId === this.lockedTabId;
        chrome.tabs
            .get(tabId)
            .then((tab) => {
                if (!isCurrent()) return;
                if (targetOptions) {
                    if (targetOptions.skipNativeGroup === true) {
                        this.nativeGroupDisabledForTabId = tab.id;
                    } else if (this.nativeGroupDisabledForTabId === tab.id) {
                        this.nativeGroupDisabledForTabId = null;
                    }
                } else if (tab.id !== tabId) return;
                void applyNativeTabGroup(this, tab);
                this._broadcastLockState(tab);
            })
            .catch(() => {
                if (isCurrent()) void this.disableControl();
            });
    }

    getControlledGroupId() {
        return Number.isInteger(this.controlGroupId) && this.controlGroupId >= 0
            ? this.controlGroupId
            : null;
    }

    getControlledWindowId() {
        return Number.isInteger(this.controlWindowId) && this.controlWindowId > 0
            ? this.controlWindowId
            : null;
    }

    async isTabInControlledGroup(tabId) {
        const groupId = this.getControlledGroupId();
        if (!Number.isInteger(tabId) || tabId <= 0) return false;

        try {
            if (groupId !== null) {
                const query = { groupId };
                const windowId = this.getControlledWindowId();
                if (windowId !== null) query.windowId = windowId;
                const tabs = await chrome.tabs.query(query);
                return tabs.some((tab) => tab.id === tabId);
            }

            const windowId = this.getControlledWindowId();
            if (windowId === null) return true;
            const tab = await chrome.tabs.get(tabId);
            return tab.windowId === windowId;
        } catch {
            return false;
        }
    }

    async isTabControllable(tabId) {
        if (!Number.isInteger(tabId) || tabId <= 0) return false;

        try {
            const tab = await chrome.tabs.get(tabId);
            return getTabControlAvailability(tab).controllable;
        } catch {
            return false;
        }
    }

    getTargetTabId() {
        return this.lockedTabId;
    }

    async _getActiveTab() {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return tab || null;
    }

    async _createDefaultControlTab(isCancelled) {
        const activeTab = await this._getActiveTab().catch(() => null);
        if (isCancelled()) return null;
        const createOptions = {
            url: DEFAULT_BROWSER_CONTROL_START_URL,
            active: false,
        };
        if (Number.isInteger(activeTab?.windowId) && activeTab.windowId > 0) {
            createOptions.windowId = activeTab.windowId;
        }
        return await chrome.tabs.create(createOptions);
    }

    // Only an explicit enable may acquire a new target. During a task a lost
    // tab is terminal, even if the user has since focused another webpage.
    async enableControl(options = {}) {
        if (this.controlStopped || this.closedLastPage) {
            // The previous close_page can finish reporting its result, but its
            // remaining calls must never acquire a freshly enabled target.
            this.closedLastPage = false;
            this.controlEpoch++;
            this.controlStopped = false;
        }
        const isCancelled = this._cancellationCheck(options);
        if (isCancelled()) return false;
        if (this.connection.attached && this.lockedTabId === this.connection.currentTabId) {
            this._refreshLockedTab();
            return true;
        }
        if (!this.lockedTabId) {
            const targetTabId = options.targetTabId ?? this.ownerSidePanelTabId;
            const tab =
                options.createDefaultTab && chrome.tabs?.create
                    ? await this._createDefaultControlTab(isCancelled)
                    : targetTabId
                      ? await chrome.tabs.get(targetTabId).catch(() => null)
                      : await this._getActiveTab().catch(() => null);
            if (isCancelled()) return false;
            if (tab?.id && getTabControlAvailability(tab).controllable) {
                this.setTargetTab(tab.id);
            }
        }
        return await this.ensureConnection({ isCancelled });
    }

    async disableControl() {
        const cleanup = this.setTargetTab(null);
        // detach is queued behind any in-flight attachment. Invalidation above
        // happens synchronously so no old call can reacquire a different tab.
        await Promise.all([cleanup, this.connection.detach()]);
    }

    async ensureConnection(options = {}) {
        const isCancelled = this._cancellationCheck(options);
        const tabId = this.lockedTabId;
        if (!(await this.ensureTargetReference({ isCancelled })) || isCancelled()) return false;
        const attached = await this.connection.attach(tabId, isCancelled);
        if (isCancelled() || tabId !== this.lockedTabId) return false;
        this.lastControlError =
            attached === true
                ? ''
                : this.connection.lastAttachErrorMessage ||
                  this.connection.lastDetachReason ||
                  'Chrome refused the debugger attachment.';
        this._refreshLockedTab();
        return (
            attached === true && this.connection.attached && this.connection.currentTabId === tabId
        );
    }

    async ensureTargetReference(options = {}) {
        const isCancelled = this._cancellationCheck(options);
        if (isCancelled()) return false;
        const tabId = this.lockedTabId;
        if (!tabId) {
            this.lastControlError = 'No controllable browser tab is selected.';
            return false;
        }
        let tab;
        try {
            tab = await chrome.tabs.get(tabId);
        } catch {
            if (isCancelled()) return false;
            this.lastControlError = `The selected tab (${tabId}) is no longer available.`;
            await this.disableControl();
            return false;
        }
        if (isCancelled() || this.lockedTabId !== tabId || tab?.id !== tabId) return false;
        if (!getTabControlAvailability(tab).controllable) {
            const url = getTabUrl(tab) || 'unknown URL';
            this.lastControlError = `The selected page cannot be debugged by Chrome (${url}). Open or select a regular http(s) page first.`;
            return false;
        }
        this.connection.targetTabId = tabId;
        rememberControlledWindow(this, tab);
        return true;
    }

    async getSnapshot(options = {}) {
        const isCancelled = this._cancellationCheck(options);
        if (isCancelled() || !this.lockedTabId) return null;
        if (!this.connection.attached || this.connection.currentTabId !== this.lockedTabId) {
            if (!(await this.ensureConnection({ isCancelled })) || isCancelled()) return null;
        }
        const snapshot = await this.snapshotManager.takeSnapshot();
        return isCancelled() ? null : snapshot;
    }

    async _beforeToolAction(name) {
        if (!NEW_TAB_FOLLOW_TOOL_NAMES.has(name)) return null;
        const openerTabId = this.lockedTabId || this.connection.currentTabId || null;
        return await captureNewTabWatchState({
            openerTabId,
            windowId: this.getControlledWindowId(),
        });
    }

    /**
     * Wait until a tab has a controllable URL (not about:blank / chrome://).
     * @param {number} tabId
     * @param {{ maxWaitMs?: number, pollMs?: number, sleep?: (ms: number) => Promise<void> }} [options]
     * @returns {Promise<chrome.tabs.Tab|null>}
     */
    async _waitForControllableTab(tabId, options = {}) {
        if (!Number.isInteger(tabId) || tabId <= 0) return null;
        const maxWaitMs = options.maxWaitMs ?? 3000;
        const pollMs = options.pollMs ?? 200;
        const sleep =
            typeof options.sleep === 'function'
                ? options.sleep
                : (ms) => new Promise((r) => setTimeout(r, ms));
        const deadline = Date.now() + maxWaitMs;

        while (Date.now() <= deadline) {
            try {
                const tab = await chrome.tabs.get(tabId);
                const url = getTabUrl(tab) || '';
                const availability = getTabControlAvailability(tab);
                // Prefer a real http(s) document; about:blank while loading is not ready.
                if (availability.controllable && url && !/^about:blank$/i.test(url)) {
                    return tab;
                }
            } catch {
                return null;
            }
            if (Date.now() + pollMs > deadline) break;
            await sleep(pollMs);
        }

        try {
            const tab = await chrome.tabs.get(tabId);
            if (getTabControlAvailability(tab).controllable) return tab;
        } catch {
            /* ignore */
        }
        return null;
    }

    /**
     * After auto-switch, run_steps (and any result that already embedded a
     * snapshot) still carries the *opener* page tree. Refresh it on the new tab.
     * @param {string} text
     * @param {string} toolName
     */
    async _refreshSnapshotAfterTabSwitch(text, toolName) {
        if (typeof text !== 'string') return text;
        // Atomic click/press with includeSnapshot: dispatcher appends snapshot
        // after afterAction — no embedded tree yet. Only rewrite when a tree
        // was already baked in (run_steps default) or the tool name is run_steps.
        const needsRefresh = toolName === 'run_steps' || hasInlinePageSnapshot(text);
        if (!needsRefresh) return text;
        try {
            const snapshot = await this.snapshotManager.takeSnapshot();
            if (typeof snapshot === 'string' && snapshot && !snapshot.startsWith('Error')) {
                return replaceInlinePageSnapshot(text, snapshot);
            }
        } catch (error) {
            debugLog('[ControlManager] Snapshot refresh after tab switch failed:', error);
        }
        // A failed refresh cannot make the opener tree valid on the new tab.
        // Omitting it also lets the prompt loop retry the snapshot once.
        return text.split(SNAPSHOT_MARKER, 1)[0].trimEnd();
    }

    /**
     * After click-like tools: if a new tab was opened from the controlled page,
     * claim it into the controlled group and switch control so the following
     * includeSnapshot (if any) reflects the real destination page.
     */
    async _afterToolAction(name, _args, result, pre, options = {}) {
        const isCancelled = this._cancellationCheck(options);
        if (isCancelled()) return CANCELLED;
        if (!NEW_TAB_FOLLOW_TOOL_NAMES.has(name) || !pre) return result;

        // Already switching via tool meta (new_page / select_page inside run_steps).
        if (result?._meta?.switchTabId || result?._meta?.clearTarget) {
            return result;
        }

        const baseText = typeof result === 'object' ? result?.output : result;
        if (typeof baseText !== 'string' || baseText.startsWith('Error')) return result;

        let follow;
        try {
            follow = await detectNewTabsFromWatch(pre);
            if (isCancelled()) return CANCELLED;
        } catch (error) {
            debugLog('[ControlManager] new-tab detect failed:', error);
            return result;
        }

        const appendNote = (note, body = baseText) => {
            const output = body + note;
            return typeof result === 'string' ? output : { ...result, output };
        };

        // Trusted: opener-linked tab only — safe to auto-switch.
        if (follow.preferred?.id) {
            const tabId = follow.preferred.id;
            const previousTabId = this.lockedTabId;
            const failedSwitch = () =>
                appendNote(
                    formatNewTabFollowNote(follow.preferred, {
                        autoSwitched: false,
                        attachFailed: true,
                    })
                );

            const readyTab = await this._waitForControllableTab(tabId);
            if (isCancelled()) return CANCELLED;
            if (!readyTab) {
                debugLog(
                    `[ControlManager] New tab ${tabId} not controllable yet; skip auto-switch`
                );
                return failedSwitch();
            }

            try {
                await this.actions.navigation.addTabToControlledGroup(tabId);
            } catch {
                // Grouping is best-effort.
            }

            // Allow tabs opened outside the group (common for target=_blank).
            if (isCancelled()) return CANCELLED;
            this.setTargetTab(tabId, { fromTool: true });

            let attached = true;
            if (ToolDispatcher.requiresDebugger(name) || name === 'run_steps') {
                attached = await this.ensureConnection({ isCancelled });
                if (isCancelled()) return CANCELLED;
            }

            if (!attached) {
                debugLog(
                    `[ControlManager] Attach failed on new tab ${tabId}; rolling back to ${previousTabId}`
                );
                if (Number.isInteger(previousTabId) && previousTabId > 0) {
                    this.setTargetTab(previousTabId, { fromTool: true });
                    await this.ensureConnection({ isCancelled }).catch(() => false);
                } else {
                    this.setTargetTab(null);
                }
                return failedSwitch();
            }

            const note = formatNewTabFollowNote(follow.preferred, { autoSwitched: true });
            debugLog(`[ControlManager] Auto-switched control to new tab ${tabId}`);

            // Refresh stale run_steps snapshot that was taken on the opener.
            const body = await this._refreshSnapshotAfterTabSwitch(baseText, name);
            return appendNote(note, body);
        }

        // Untrusted new tab(s): note only — do not steal control.
        if (Array.isArray(follow.newTabs) && follow.newTabs.length > 0) {
            const noted = pickMostRecentTab(follow.newTabs);
            if (noted) {
                return appendNote(formatNewTabFollowNote(noted, { autoSwitched: false }));
            }
        }

        // Click with no same-tab navigation and no detected new tab: SERP /
        // target=_blank links sometimes open too slowly for the poll window.
        // Remind the model once; skip for press_key / run_steps (too noisy).
        if (name === 'click' && !follow.openerNavigated && pre.openerUrl) {
            return appendNote(formatPossibleNewTabHint());
        }

        return result;
    }

    _runExclusive(task) {
        const previous = this.executionQueue.catch(() => {});
        let release;
        this.executionQueue = new Promise((resolve) => {
            release = resolve;
        });

        return previous.then(task).finally(() => {
            release();
        });
    }

    _notifyProgress(onProgress, text, phase = '') {
        if (typeof onProgress !== 'function') return;
        try {
            onProgress({
                text,
                phase,
            });
        } catch (error) {
            debugLog('[ControlManager] Tool progress callback failed:', error);
        }
    }

    _getConnectionErrorMessage() {
        return (
            this.lastControlError ||
            this.connection.lastAttachErrorMessage ||
            this.connection.lastDetachReason ||
            'No active tab found, restricted URL, or debugger disconnected.'
        );
    }

    async execute(toolCall, options = {}) {
        // Capture before waiting in the queue. A stop + immediate restart must
        // not authorize calls from the old task in the next control session.
        const isCancelled = this._cancellationCheck(options);
        return await this._runExclusive(() =>
            this._executeNow(toolCall, { ...options, isCancelled })
        );
    }

    async _executeNow(toolCall, options = {}) {
        const { isCancelled } = options;
        if (isCancelled()) return CANCELLED;
        try {
            const { name, args } = toolCall;
            const requiresDebugger = ToolDispatcher.requiresDebugger(name);
            const onProgress = options.onProgress;

            this._notifyProgress(
                onProgress,
                requiresDebugger
                    ? 'Preparing the controlled tab and debugger session...'
                    : 'Preparing the controlled tab scope...',
                'prepare'
            );

            const success = requiresDebugger
                ? await this.ensureConnection(options)
                : await this.ensureTargetReference(options);

            if (isCancelled()) return CANCELLED;
            if (!success || (requiresDebugger && !this.connection.attached)) {
                return `Error: ${this._getConnectionErrorMessage()}`;
            }

            debugLog(`[BrowserControl] Running tool: ${name}`, args);

            this._notifyProgress(onProgress, `Running ${name}...`, 'execute');

            if (isCancelled()) return CANCELLED;
            this.connection.isActionCancelled = isCancelled;
            const result = await this.dispatcher.dispatch(name, args, { isCancelled });
            if (isCancelled()) return CANCELLED;

            let finalOutput = result;

            // Handle metadata objects returned by tools (e.g. NavigationActions)
            if (result && typeof result === 'object') {
                if (result._meta?.clearTarget) {
                    this._notifyProgress(
                        onProgress,
                        'Clearing the controlled tab target...',
                        'target'
                    );
                    this.setTargetTab(null, { fromTool: true });
                }

                if (result._meta && result._meta.switchTabId) {
                    const nextTabId = result._meta.switchTabId;
                    this._notifyProgress(
                        onProgress,
                        `Switching browser control to tab ${nextTabId}...`,
                        'target'
                    );
                    if (
                        !result._meta.allowOutsideControlledGroup &&
                        !(await this.isTabInControlledGroup(nextTabId))
                    ) {
                        return 'Error: Target tab is outside the controlled tab group.';
                    }
                    if (isCancelled()) return CANCELLED;
                    this.setTargetTab(nextTabId, {
                        fromTool: true,
                        skipNativeGroup: result._meta.allowOutsideControlledGroup === true,
                    });
                }

                // If it has an 'output' property (standardized wrapper), return that string.
                // Otherwise return the object as is (e.g. screenshot { text, image }).
                if ('output' in result) {
                    finalOutput =
                        Array.isArray(result.images) && result.images.length
                            ? { text: result.output, images: result.images }
                            : result.output;
                }
            }

            return isCancelled() ? CANCELLED : finalOutput;
        } catch (error) {
            if (isCancelled()) return CANCELLED;
            console.error(`[BrowserControl] Tool execution error:`, error);
            return `Error executing ${toolCall.name}: ${error.message}`;
        } finally {
            if (this.closingTabId && this.closingTabId === this.lockedTabId) {
                // The close completed but its successor was cancelled or invalid.
                void this.disableControl();
            }
            this.closingTabId = null;
            this.connection.isActionCancelled = null;
        }
    }

    _restoreControlState(state) {
        // Ignore a late storage response after a new request or a stop.
        if (this.controlEpoch || this.lockedTabId || this.ownerSidePanelTabId) return;
        Object.assign(this, state);
        if (this.lockedTabId) {
            this.connection.targetTabId = this.lockedTabId;
            // The previous worker may have left its cursor visible; the
            // programmatic detach below does not fire chrome.debugger.onDetach.
            cursorController.hideCursor(this.lockedTabId).catch(() => {});
            // A worker restart can outlive Chrome's previous attachment.
            this._detachDebuggerBestEffort(this.lockedTabId);
        }

        // A tab may have closed before the storage callback ran.
        const epoch = this.controlEpoch;
        const ids = new Set([this.lockedTabId, this.ownerSidePanelTabId]);
        for (const id of ids) {
            if (!id) continue;
            chrome.tabs.get(id).catch(() => {
                if (this.isControlEpochCurrent(epoch) && this._isTargetOrOwner(id)) {
                    void this.disableControl();
                }
            });
        }
        debugLog('[ControlManager] Restored control state from session storage:', state);
    }

    _detachDebuggerBestEffort(tabId) {
        if (!Number.isInteger(tabId) || tabId <= 0) return;
        if (typeof chrome?.debugger?.detach !== 'function') return;
        try {
            // Fire the Chrome API immediately (callback form, not async await)
            // so the detach request is queued even if the SW is about to die.
            chrome.debugger.detach({ tabId }, () => {
                // Consume lastError — tab may already be closed or not attached.
                void chrome.runtime?.lastError;
            });
        } catch (error) {
            debugLog('[ControlManager] Best-effort detach failed:', error?.message || error);
        }
    }

    // Best-effort cleanup invoked from chrome.runtime.onSuspend before the SW
    // is terminated. Detaches the debugger so Chrome does not leave the tab in
    // a "Started debugging" state that the next SW instance cannot recover
    // from (its connection.attached is false after restart, so disableControl's
    // detach would no-op). Errors are swallowed — there is nothing to do if
    // the tab was already closed or the session already gone.
    suspendCleanup() {
        try {
            const tabId =
                this.connection?.currentTabId ||
                this.connection?.targetTabId ||
                this.lockedTabId ||
                null;
            if (!tabId) return;

            // Best-effort: the worker may stop before the tab answers.
            cursorController.hideCursor(tabId).catch(() => {});

            // Prefer the non-awaited Chrome callback path so detach starts
            // before MV3 kills the worker. The Promise-based connection.detach
            // is also fine for bookkeeping when we still believe we're attached.
            this._detachDebuggerBestEffort(tabId);

            if (this.connection) {
                this.connection.attached = false;
                this.connection.currentTabId = null;
            }
        } catch (error) {
            debugLog('[ControlManager] Suspend cleanup error:', error?.message || error);
        }
    }
}
