import {
    HISTORY_STORAGE_KEYS,
    buildHistoryImportStorageUpdate,
    buildSettingsImportStorageUpdate,
} from '../../shared/data_management/index.js';
import { withHistoryWriteLock } from '../../shared/data_management/history_lock.js';
import { getRuntimeLastError } from '../../shared/logging/runtime_error.js';

export function getLocalStorageData(keys) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(keys, (result) => {
            const error = getRuntimeLastError();
            if (error) reject(error);
            else resolve(result || {});
        });
    });
}

export function writeLocalStorageData(update) {
    return new Promise((resolve, reject) => {
        // Function.length on Chrome bindings does not indicate callback support.
        const write = chrome.storage.local.set(update, () => {
            const error = getRuntimeLastError();
            if (error) reject(error);
            else resolve();
        });
        write?.then(resolve, reject);
    });
}

export function writeHistoryImport(payload) {
    return withHistoryWriteLock(async () => {
        const data = await getLocalStorageData([
            ...HISTORY_STORAGE_KEYS,
            'geminiDeletedSessionIds',
        ]);
        await writeLocalStorageData(buildHistoryImportStorageUpdate(payload, data));
    });
}

export function writeSettingsImport(payload) {
    return writeLocalStorageData(buildSettingsImportStorageUpdate(payload));
}

async function importData(frame, kind, write, payload) {
    let result;
    try {
        await write(payload);
        result = { kind, ok: true, error: null };
    } catch (error) {
        result = { kind, ok: false, error: error?.message || null };
    }
    frame.postMessage({ action: 'DATA_IMPORT_RESULT', payload: result });
}

export function importHistoryData(frame, payload) {
    return importData(frame, 'history', writeHistoryImport, payload);
}

export function importSettingsData(frame, payload) {
    return importData(frame, 'settings', writeSettingsImport, payload);
}
