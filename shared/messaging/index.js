function post(action, payload) {
    const message = payload === undefined ? { action } : { action, payload };
    // Chrome extension sandbox 环境限制:postMessage 必须使用 '*'
    // sandbox page 的 origin 为 'null',对非 sandbox window 使用精确 origin 无效
    window.parent.postMessage(message, '*');
}

export function sendToBackground(payload) {
    post('FORWARD_TO_BACKGROUND', payload);
}

export function saveSessionsToStorage(sessions, mutation = null) {
    post('SAVE_SESSIONS', mutation ? { sessions, mutation } : sessions);
}

export function saveGroupsToStorage(mutation) {
    post('SAVE_GROUPS', mutation);
}

export function downloadTextFile(text, filename, contentType = 'text/plain') {
    post('DOWNLOAD_TEXT', { text, filename, contentType });
}

export function exportHistoryData() {
    post('EXPORT_HISTORY_DATA');
}

export function importHistoryData(payload) {
    post('IMPORT_HISTORY_DATA', payload);
}

export function exportSettingsData() {
    post('EXPORT_SETTINGS_DATA');
}

export function importSettingsData(payload) {
    post('IMPORT_SETTINGS_DATA', payload);
}

export function requestTextSelectionFromStorage() {
    post('GET_TEXT_SELECTION');
}

export function requestTextSelectionBlacklistFromStorage() {
    post('GET_TEXT_SELECTION_BLACKLIST');
}

export function requestCustomSelectionToolsFromStorage() {
    post('GET_CUSTOM_SELECTION_TOOLS');
}

export function requestImageToolsFromStorage() {
    post('GET_IMAGE_TOOLS');
}

export function requestImageToolsBlacklistFromStorage() {
    post('GET_IMAGE_TOOLS_BLACKLIST');
}

export function requestGeneratedImageWatermarkRemovalFromStorage() {
    post('GET_GENERATED_IMAGE_WATERMARK_REMOVAL');
}

export function requestSidebarExpandedFromStorage() {
    post('GET_SIDEBAR_EXPANDED');
}

export function saveSidebarExpandedToStorage(isExpanded) {
    post('SAVE_SIDEBAR_EXPANDED', Boolean(isExpanded));
}

export function requestAccountIndicesFromStorage() {
    post('GET_ACCOUNT_INDICES');
}

export function requestContextSettingsFromStorage() {
    post('GET_CONTEXT_SETTINGS');
}

export function requestConnectionSettingsFromStorage() {
    post('GET_CONNECTION_SETTINGS');
}

// Quick changes share the same acknowledgement and timeout as a manual save.
export function savePreferenceToStorage(key, field, value) {
    return saveSettingsToStorage({ general: { [field]: value }, changedKeys: [key] });
}

// Each click owns a reply port, so delayed acknowledgements cannot complete
// another save, including after the dialog has been closed and reopened.
export function saveSettingsToStorage(settings) {
    return new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        const finish = (ok) => {
            clearTimeout(timeout);
            port1.close();
            resolve(ok);
        };
        const timeout = setTimeout(() => finish(false), 10000);
        port1.onmessage = (event) => finish(event.data === true);
        try {
            window.parent.postMessage(
                { action: 'SAVE_SETTINGS_FORM', payload: { ...settings, reply: port2 } },
                '*',
                [port2]
            );
        } catch {
            port2.close();
            finish(false);
        }
    });
}
