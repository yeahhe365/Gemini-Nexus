import {
    CUSTOM_SELECTION_TOOLS_STORAGE_KEY,
    MAX_CUSTOM_SELECTION_TOOLS,
} from '../../shared/settings/selection_tools.js';
import {
    createSettingsFormUpdate,
    mergeSettingsRows,
} from '../../shared/settings/save_normalize.js';
import { DEFAULT_SHORTCUTS, normalizeShortcutDefaults } from '../../shared/config/constants.js';
import { getLocalStorageData, writeLocalStorageData } from './data_import.js';
import { withHistoryWriteLock } from '../../shared/data_management/history_lock.js';
import {
    CONNECTION_STORAGE_KEYS,
    createConnectionSettingsPayload,
} from '../../shared/settings/connection.js';
import { getRuntimeLastError } from '../../shared/logging/runtime_error.js';

function logSessionBindingWriteError(error) {
    console.warn('Unable to save side panel session binding after storage write failed:', error);
}

export function restoreConnectionSettings(frame) {
    chrome.storage.local.get(CONNECTION_STORAGE_KEYS, (result) => {
        const readError = getRuntimeLastError();
        if (readError) {
            console.warn(
                'Unable to restore connection settings after storage read failed:',
                readError
            );
            return;
        }

        frame.postMessage({
            action: 'RESTORE_CONNECTION_SETTINGS',
            payload: createConnectionSettingsPayload(result, { includeLegacyFallbacks: true }),
        });
    });
}

export function restoreSidebarExpanded(frame) {
    chrome.storage.local.get(['geminiSidebarExpanded'], (result) => {
        const readError = getRuntimeLastError();
        if (readError) {
            console.warn(
                'Unable to restore sidebar expanded state after storage read failed:',
                readError
            );
            return;
        }

        frame.postMessage({
            action: 'RESTORE_SIDEBAR_EXPANDED',
            payload: result.geminiSidebarExpanded !== false,
        });
    });
}

function readSessionBindings() {
    return new Promise((resolve) => {
        chrome.storage.session.get(['geminiSidePanelSessionBindings'], (result) => {
            const readError = getRuntimeLastError();
            if (readError) {
                console.warn(
                    'Unable to save side panel session binding after storage read failed:',
                    readError
                );
                // A failed read must never replace the stored bindings with an empty map.
                resolve(null);
                return;
            }

            const current = result?.geminiSidePanelSessionBindings;
            const isMap = current && typeof current === 'object' && !Array.isArray(current);
            resolve(isMap ? { ...current } : {});
        });
    });
}

export function saveSidePanelSessionBinding(payload) {
    const tabId = payload?.tabId;
    const sessionId = payload?.sessionId || null;
    if (!Number.isInteger(tabId) || tabId <= 0) return;

    // Saving and closing tabs both change one shared map. Read it inside
    // the lock so another panel's newer bindings survive either operation.
    return withHistoryWriteLock(async () => {
        const bindings = await readSessionBindings();
        if (!bindings || (bindings[tabId] ?? null) === sessionId) return;
        if (sessionId) bindings[tabId] = sessionId;
        else delete bindings[tabId];
        await chrome.storage.session.set({ geminiSidePanelSessionBindings: bindings });
    }).catch(logSessionBindingWriteError);
}

function mergeShortcuts(stored, draft, changedNames) {
    const shortcuts = normalizeShortcutDefaults(stored);
    for (const name of changedNames) {
        if (Object.hasOwn(DEFAULT_SHORTCUTS, name)) shortcuts[name] = draft[name];
    }
    return shortcuts;
}

async function writeFormChanges(update, { changedShortcuts, changedRows }) {
    if (!Object.keys(update).length) return;
    const listKeys = ['geminiMcpServers', CUSTOM_SELECTION_TOOLS_STORAGE_KEY].filter(
        (key) => Object.hasOwn(update, key) && Array.isArray(changedRows?.[key])
    );
    const hasShortcutEdits = update.geminiShortcuts && Array.isArray(changedShortcuts);
    if (!hasShortcutEdits && !listKeys.length) return writeLocalStorageData(update);

    // Other settings pages may be saving at the same time. Read only the
    // composite fields we edit, and keep the whole form in one storage write.
    const mergeAndWrite = async () => {
        const keys = hasShortcutEdits ? [...listKeys, 'geminiShortcuts'] : listKeys;
        const stored = await getLocalStorageData(keys);
        if (hasShortcutEdits) {
            update.geminiShortcuts = mergeShortcuts(
                stored.geminiShortcuts,
                update.geminiShortcuts,
                changedShortcuts
            );
        }
        for (const key of listKeys) {
            update[key] = mergeSettingsRows(stored[key], update[key], changedRows[key]);
        }
        if (update[CUSTOM_SELECTION_TOOLS_STORAGE_KEY]?.length > MAX_CUSTOM_SELECTION_TOOLS) {
            throw new Error('Too many custom selection tools');
        }
        await writeLocalStorageData(update);
    };
    const locks = globalThis.navigator?.locks;
    if (locks?.request) return locks.request('gemini-nexus-settings', mergeAndWrite);
    return mergeAndWrite();
}

export async function saveSettingsForm(payload) {
    if (!payload?.reply || !Array.isArray(payload.changedKeys)) return;
    let saved = false;
    try {
        const values = createSettingsFormUpdate(payload);
        const update = {};
        for (const key of payload.changedKeys) {
            if (Object.hasOwn(values, key)) update[key] = values[key];
        }
        await writeFormChanges(update, payload);
        // Storage is authoritative even if updating the startup cache fails.
        saved = true;
        for (const key of ['geminiTheme', 'geminiLanguage']) {
            if (Object.hasOwn(update, key)) localStorage.setItem(key, update[key]);
        }
    } catch (error) {
        console.warn('Unable to save settings:', error);
    }
    payload.reply.postMessage(saved);
    payload.reply.close();
}
