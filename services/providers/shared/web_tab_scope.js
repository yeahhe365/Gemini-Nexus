// Track the minimized windows belonging to one request. Chrome has no hidden-tab
// API, so a request gets its own minimized window instead of a tab in the user's
// tab strip. The composer and the optional read-only copy must never share a
// document ID.
export function createWebTabScope(signal) {
    const opened = new Set();
    const viewed = new Set();
    const pagesByTab = new Map();
    const pagesByWindow = new Map();
    const remember = (page) => {
        pagesByTab.set(page.tabId, page);
        let pages = pagesByWindow.get(page.windowId);
        if (!pages) pagesByWindow.set(page.windowId, (pages = new Set()));
        pages.add(page);
    };
    const refreshViewed = async (page, windowId = page.windowId) => {
        if (viewed.has(page)) return;
        const win = await chrome.windows.get(windowId).catch(() => null);
        if (win && win.state !== 'minimized') viewed.add(page);
    };
    const watchActivation = ({ tabId, windowId }) => {
        const page = pagesByTab.get(tabId);
        if (page) void refreshViewed(page, windowId);
    };
    const watchFocus = (windowId) => {
        if (windowId === chrome.windows.WINDOW_ID_NONE) return;
        for (const page of pagesByWindow.get(windowId) || []) viewed.add(page);
    };
    chrome.tabs.onActivated.addListener(watchActivation);
    chrome.windows.onFocusChanged.addListener(watchFocus);
    const closeAll = () => Promise.all([...opened].map((page) => page.close()));
    signal?.addEventListener('abort', closeAll, { once: true });

    async function open(url) {
        signal?.throwIfAborted();
        const created = await chrome.windows.create({
            url,
            state: 'minimized',
            focused: false,
            type: 'normal',
        });
        // Chrome on macOS can ignore the initial minimized state and return a
        // normal unfocused window. Minimize it before registering the page so the
        // initial activation cannot be mistaken for the user viewing the request.
        if (created?.id && created.state !== 'minimized') {
            await chrome.windows
                .update(created.id, {
                    state: 'minimized',
                    focused: false,
                })
                .catch(() => {});
        }
        let tab = created?.tabs?.find((item) => item.active) ?? created?.tabs?.[0];
        if (!tab && created?.id) {
            [tab] = await chrome.tabs.query({ windowId: created.id }).catch(() => []);
        }
        if (!created?.id || !tab?.id) {
            if (created?.id) await chrome.windows.remove(created.id).catch(() => {});
            throw new Error('Gemini window did not open');
        }
        const windowId = created.id;
        const tabId = tab.id;
        let documentId, closing;
        const initial = new URL(url);
        const page = {
            tabId,
            windowId,
            path: initial.pathname,
            get viewed() {
                return viewed.has(page);
            },
            async inspect() {
                const tab = await chrome.tabs.get(tabId).catch(() => null);
                if (tab) await refreshViewed(page, tab.windowId ?? windowId);
                return tab;
            },
            async run(func, ...args) {
                await refreshViewed(page);
                signal?.throwIfAborted();
                const target = documentId
                    ? { tabId, documentIds: [documentId] }
                    : { tabId, frameIds: [0] };
                const [result] = await chrome.scripting.executeScript({ target, func, args });
                if (
                    !result?.documentId ||
                    result.error ||
                    (documentId && result.documentId !== documentId)
                )
                    throw new Error('Gemini document changed');
                documentId = result.documentId;
                return result.result;
            },
            close: () => (closing ??= closeOwnedTab()),
        };
        async function closeOwnedTab() {
            if (page.viewed) return;
            const tab = await page.inspect();
            if (!tab || page.viewed) return;
            await chrome.tabs.remove(tabId).catch(() => {});
        }
        opened.add(page);
        remember(page);
        signal?.throwIfAborted();
        return page;
    }
    return {
        open,
        async dispose() {
            signal?.removeEventListener('abort', closeAll);
            try {
                await closeAll();
            } finally {
                chrome.tabs.onActivated.removeListener(watchActivation);
                chrome.windows.onFocusChanged.removeListener(watchFocus);
            }
        },
    };
}
