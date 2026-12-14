import { BaseActionHandler } from './base.js';
import { getTabUrl } from '../tabs.js';

function getTabLabel(tab) {
    return tab?.title || getTabUrl(tab) || 'Untitled';
}

function assertSafeNavigationUrl(url, { allowAboutBlank = false } = {}) {
    const trimmed = String(url || '').trim();
    if (!trimmed) return 'URL must not be empty.';
    if (allowAboutBlank && trimmed === 'about:blank') return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return null;
        return `URL scheme '${parsed.protocol}' is not allowed; only http and https are permitted.`;
    } catch {
        return `Invalid URL: ${trimmed}`;
    }
}

export class NavigationActions extends BaseActionHandler {
    constructor(connection, snapshotManager, waitHelper, groupContext = {}) {
        super(connection, snapshotManager, waitHelper);
        this.groupContext = groupContext;
    }

    getControlledGroupId() {
        const groupId = this.groupContext.getControlledGroupId?.();
        return Number.isInteger(groupId) && groupId >= 0 ? groupId : null;
    }

    getScopedTabQuery() {
        const windowId = this.getControlledWindowId();
        const query = windowId === null ? { currentWindow: true } : { windowId };
        const groupId = this.getControlledGroupId();
        if (groupId !== null) query.groupId = groupId;
        return query;
    }

    async getScopedTabs() {
        return await chrome.tabs.query(this.getScopedTabQuery());
    }

    async addTabToControlledGroup(tabId) {
        const groupId = this.getControlledGroupId();
        if (groupId === null || !Number.isInteger(tabId) || !chrome.tabs?.group) return;
        try {
            await chrome.tabs.group({ groupId, tabIds: [tabId] });
        } catch {
            // A tab can close or move windows while it is being created; page control can continue.
        }
    }

    getControlledWindowId() {
        const windowId = this.groupContext.getControlledWindowId?.();
        return Number.isInteger(windowId) && windowId > 0 ? windowId : null;
    }

    async navigatePage({ url, type, ignoreCache = false } = {}) {
        // Use currentTabId (attached) or fallback to targetTabId (intent)
        const tabId = this.connection.targetTabId || this.connection.currentTabId;
        if (!tabId) return 'Error: No target tab identified.';

        const navigationType = type || (url ? 'url' : '');
        if (!['url', 'back', 'forward', 'reload'].includes(navigationType)) {
            return "Error: 'type' must be one of: url, back, forward, reload.";
        }
        if (navigationType === 'url' && (typeof url !== 'string' || !url.trim())) {
            return "Error: 'url' is required when type is 'url'.";
        }
        if (navigationType === 'url') {
            const schemeError = assertSafeNavigationUrl(url);
            if (schemeError) return `Error: ${schemeError}`;
        }

        let action = '';

        const waitResult = await this.waitHelper.execute(async () => {
            if (this.connection.isActionCancelled?.()) throw new Error('Browser control stopped.');
            if (navigationType === 'back') {
                await chrome.tabs.goBack(tabId);
                action = 'Navigated back';
            } else if (navigationType === 'forward') {
                await chrome.tabs.goForward(tabId);
                action = 'Navigated forward';
            } else if (navigationType === 'reload') {
                await chrome.tabs.reload(tabId, { bypassCache: ignoreCache === true });
                action = ignoreCache === true ? 'Reloaded page bypassing cache' : 'Reloaded page';
            } else {
                const targetUrl = url.trim();
                await chrome.tabs.update(tabId, { url: targetUrl });
                action = `Navigating to ${targetUrl}`;
            }
        });

        this.snapshotManager.reset?.();

        if (!action) return 'Error: Invalid navigation arguments.';

        return waitResult?.navigatedToUrl
            ? `${action}. Current URL: ${waitResult.navigatedToUrl}`
            : action;
    }

    async newPage({ url, background = false }) {
        if (this.connection.isActionCancelled?.()) return 'Error: Browser control stopped.';
        const targetUrl = url || 'about:blank';
        if (url) {
            const schemeError = assertSafeNavigationUrl(url, { allowAboutBlank: true });
            if (schemeError) return `Error: ${schemeError}`;
        }
        let tab;

        if (background) {
            // Use an unfocused popup to avoid throttling and visual interference.
            const popupWindow = await chrome.windows.create({
                url: targetUrl,
                type: 'popup',
                focused: false,
                width: 1280,
                height: 800,
            });
            tab = Array.isArray(popupWindow.tabs) ? popupWindow.tabs[0] : null;
        } else {
            const createOptions = { url: targetUrl };
            const windowId = this.getControlledWindowId();
            if (windowId !== null) createOptions.windowId = windowId;
            tab = await chrome.tabs.create(createOptions);
            if (!this.connection.isActionCancelled?.()) await this.addTabToControlledGroup(tab.id);
        }

        if (!tab?.id) {
            return `Error: Created page did not return a tab id.`;
        }

        // Return object with metadata so ControlManager can update the locked tab
        return {
            output: `Created new page (id: ${tab.id}) loading ${targetUrl}`,
            _meta: {
                switchTabId: tab.id,
                allowOutsideControlledGroup: background === true,
            },
        };
    }

    async closePage({ index }) {
        if (index === undefined) return "Error: 'index' is required.";
        const tabs = await this.getScopedTabs();
        const tab = tabs[index];
        if (!tab) return `Error: Page index ${index} not found.`;
        if (!Number.isInteger(tab.id)) return `Error: Page index ${index} has no tab id.`;
        const targetTabId = this.connection.targetTabId || this.connection.currentTabId;
        const nextTab = tabs[index + 1] || tabs[index - 1] || null;

        if (this.connection.isActionCancelled?.()) return 'Error: Browser control stopped.';
        // onRemoved / onDetach can arrive before tabs.remove resolves. Retain
        // the current scope until the manager applies the successor below.
        if (tab.id === targetTabId) this.groupContext.beginClosingTab?.(tab.id);
        try {
            await chrome.tabs.remove(tab.id);
        } catch (error) {
            this.groupContext.beginClosingTab?.(null);
            throw error;
        }

        const output = `Closed page ${index}: ${getTabLabel(tab)}`;
        if (tab.id !== targetTabId) return output;

        return {
            output: nextTab
                ? `${output}. Selected page: ${getTabLabel(nextTab)}`
                : `${output}. No controlled pages remain.`,
            _meta: nextTab?.id ? { switchTabId: nextTab.id } : { clearTarget: true },
        };
    }

    async listPages() {
        const tabs = await this.getScopedTabs();
        const targetTabId = this.connection.targetTabId || this.connection.currentTabId;
        return tabs
            .map((tab, index) => {
                const selected = tab.id === targetTabId ? ' [selected]' : '';
                return `${index}: ${getTabLabel(tab)} (${getTabUrl(tab)})${selected}`;
            })
            .join('\n');
    }

    async selectPage({ index }) {
        const tabs = await this.getScopedTabs();
        const tab = tabs[index];
        if (!tab) return `Error: Index ${index} not found.`;

        // Return metadata so ControlManager can update the locked tab without forcing focus.
        return {
            output: `Selected page ${index}: ${getTabLabel(tab)}`,
            _meta: { switchTabId: tab.id },
        };
    }
}
