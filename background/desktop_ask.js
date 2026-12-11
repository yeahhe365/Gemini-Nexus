import { DESKTOP_ASK_PATH } from '../shared/config/desktop_ask.js';

let openingWindow = null;

async function openOrFocus() {
    const url = chrome.runtime.getURL(DESKTOP_ASK_PATH);
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find(
        (tab) => (tab.url === url || tab.pendingUrl === url) && Number.isInteger(tab.windowId)
    );
    if (existing && Number.isInteger(existing.id)) {
        try {
            const currentWindow = await chrome.windows.get(existing.windowId);
            if (currentWindow.type === 'popup') {
                await chrome.tabs.update(existing.id, { active: true });
                const focusOptions =
                    currentWindow.state === 'minimized'
                        ? { state: 'normal', focused: true }
                        : { focused: true };
                await chrome.windows.update(existing.windowId, focusOptions);
                chrome.runtime
                    .sendMessage({ action: 'FOCUS_DESKTOP_ASK', tabId: existing.id })
                    .catch(() => {});
                return;
            }
        } catch {
            // The existing window may have closed during lookup.
        }
    }

    await chrome.windows.create({
        url,
        type: 'popup',
        focused: true,
        width: 520,
        height: 680,
    });
}

export function openDesktopAsk() {
    if (!openingWindow) {
        openingWindow = openOrFocus().finally(() => {
            openingWindow = null;
        });
    }
    return openingWindow;
}
