// Track the tabs belonging to one request, including activation during tabs.create().
// The composer and the optional read-only copy must never share a document ID.
export function createWebTabScope(signal) {
    const opened = new Set();
    const activated = new Set();
    const watch = ({ tabId }) => activated.add(tabId);
    chrome.tabs.onActivated.addListener(watch);
    const closeAll = () => Promise.all([...opened].map((page) => page.close()));
    signal?.addEventListener('abort', closeAll, { once: true });

    async function open(url) {
        signal?.throwIfAborted();
        const { id: tabId, active } = await chrome.tabs.create({ url, active: false });
        if (active) activated.add(tabId);
        let documentId, closing;
        const initial = new URL(url);
        const page = {
            path: initial.pathname,
            get viewed() {
                return activated.has(tabId);
            },
            async inspect() {
                const tab = await chrome.tabs.get(tabId).catch(() => null);
                if (tab?.active) activated.add(tabId);
                return tab;
            },
            async run(func, ...args) {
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
            if (!tab || page.viewed || (tab.pendingUrl && tab.pendingUrl !== url)) return;
            if (tab.url && tab.url !== 'about:blank') {
                if (!URL.canParse(tab.url)) return;
                const current = new URL(tab.url);
                if (
                    current.origin !== initial.origin ||
                    current.pathname.replace(/\/$/, '') !== page.path
                )
                    return;
            }
            await chrome.tabs.remove(tabId).catch(() => {});
        }
        opened.add(page);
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
                chrome.tabs.onActivated.removeListener(watch);
            }
        },
    };
}
