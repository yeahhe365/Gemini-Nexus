// Only the tab and window references survive a service worker restart. Chrome
// connection handles, attachment state and running tasks belong to one worker.
const referenceKeys = [
    'lockedTabId',
    'ownerSidePanelTabId',
    'controlWindowId',
    'controlGroupId',
    'controlGroupTabId',
];

export function saveControlState(control) {
    if (typeof chrome?.storage?.session?.set !== 'function') return;
    const state = {};
    for (const key of referenceKeys) state[key] = control[key];
    chrome.storage.session.set({ geminiControlState: state }).catch((error) => {
        console.warn('[ControlManager] Failed to persist control state:', error.message);
    });
}

export function readControlState(restore) {
    if (typeof chrome?.storage?.session?.get !== 'function') return;
    chrome.storage.session.get(['geminiControlState'], (result) => {
        if (chrome.runtime.lastError) {
            console.warn(
                '[ControlManager] Failed to restore control state:',
                chrome.runtime.lastError.message
            );
            return;
        }
        const stored = result?.geminiControlState;
        if (!stored?.lockedTabId) return;
        const state = {};
        for (const key of referenceKeys) {
            const id = stored[key];
            // Chrome permits group zero. Tab and window IDs start at one.
            const minimum = key === 'controlGroupId' ? 0 : 1;
            if (Number.isInteger(id) && id >= minimum) state[key] = id;
        }
        restore(state);
    });
}
