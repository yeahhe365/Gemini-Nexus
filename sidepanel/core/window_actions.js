import { downloadFile, downloadText } from './downloads.js';
import { getRuntimeLastError } from '../../shared/logging/runtime_error.js';
import {
    HISTORY_STORAGE_KEYS,
    SETTINGS_STORAGE_KEYS,
    buildDataExportFilename,
    buildHistoryExportPayload,
    buildSettingsExportPayload,
} from '../../shared/data_management/index.js';
import { createSettingsStorageUpdate } from '../../shared/settings/save_normalize.js';
import { normalizeWebThinkingLevel } from '../../shared/models/web_thinking.js';
import { publishHostContext } from './host_context.js';
import {
    restoreAccountIndices,
    restoreContextSettings,
    restoreCustomSelectionTools,
    restoreGeneratedImageWatermarkRemoval,
    restoreImageTools,
    restoreImageToolsBlacklist,
    restoreTextSelection,
    restoreTextSelectionBlacklist,
} from './preferences.js';

import { saveSettingsForm } from './bridge_storage.js';

const WINDOW_MESSAGE_HANDLERS = {
    SAVE_SETTINGS_FORM: saveSettingsForm,
    UI_READY(payload, bridge) {
        bridge.state.markUiReady();
        publishHostContext(bridge.frame, () => bridge.isRunningInTab());
    },
    OPEN_FULL_PAGE(payload, bridge) {
        bridge.openFullPage();
    },
    OPEN_SETTINGS_PAGE(payload, bridge) {
        bridge.openSettingsPage();
    },
    OPEN_EXTERNAL_URL(payload, bridge) {
        bridge.openExternalUrl(payload);
    },
    REQUEST_SCREEN_CAPTURE(payload, bridge) {
        bridge.requestScreenCapture(payload?.requestId);
    },
    FORWARD_TO_BACKGROUND(payload, bridge) {
        bridge.forwardToBackground(payload);
    },
    DOWNLOAD_IMAGE(payload) {
        downloadFile(payload.url, payload.filename);
    },
    DOWNLOAD_LOGS(payload) {
        downloadText(payload.text, payload.filename || 'gemini-nexus-logs.txt');
    },
    DOWNLOAD_TEXT(payload) {
        downloadText(
            payload?.text || '',
            payload?.filename || 'download.txt',
            payload?.contentType
        );
    },
    EXPORT_HISTORY_DATA() {
        exportStorageData(HISTORY_STORAGE_KEYS, 'history', buildHistoryExportPayload);
    },
    IMPORT_HISTORY_DATA(payload, bridge) {
        bridge.importHistoryData(payload);
    },
    EXPORT_SETTINGS_DATA() {
        exportStorageData(SETTINGS_STORAGE_KEYS, 'settings', buildSettingsExportPayload);
    },
    IMPORT_SETTINGS_DATA(payload, bridge) {
        bridge.importSettingsData(payload);
    },
    GET_TEXT_SELECTION(payload, bridge) {
        restoreTextSelection(bridge.frame);
    },
    GET_TEXT_SELECTION_BLACKLIST(payload, bridge) {
        restoreTextSelectionBlacklist(bridge.frame);
    },
    GET_CUSTOM_SELECTION_TOOLS(payload, bridge) {
        restoreCustomSelectionTools(bridge.frame);
    },
    GET_IMAGE_TOOLS(payload, bridge) {
        restoreImageTools(bridge.frame);
    },
    GET_IMAGE_TOOLS_BLACKLIST(payload, bridge) {
        restoreImageToolsBlacklist(bridge.frame);
    },
    GET_GENERATED_IMAGE_WATERMARK_REMOVAL(payload, bridge) {
        restoreGeneratedImageWatermarkRemoval(bridge.frame);
    },
    GET_ACCOUNT_INDICES(payload, bridge) {
        restoreAccountIndices(bridge.frame);
    },
    GET_CONTEXT_SETTINGS(payload, bridge) {
        restoreContextSettings(bridge.frame);
    },
    GET_CONNECTION_SETTINGS(payload, bridge) {
        bridge.restoreConnectionSettings();
    },
    GET_SIDEBAR_EXPANDED(payload, bridge) {
        bridge.restoreSidebarExpanded();
    },
    SAVE_SESSIONS(payload, bridge) {
        bridge.saveSessionsSafely(payload);
    },
    SAVE_GROUPS(payload, bridge) {
        bridge.saveGroupSafely(payload);
    },
    SAVE_MODEL(payload, bridge) {
        bridge.saveSelectedModel(payload);
    },
    SAVE_WEB_THINKING_LEVEL(payload, bridge) {
        bridge.state.save('geminiWebThinkingLevel', normalizeWebThinkingLevel(payload));
    },
    SAVE_SIDEBAR_EXPANDED(payload, bridge) {
        bridge.saveSidebarExpanded(payload);
    },
    SAVE_SIDE_PANEL_SESSION_BINDING(payload, bridge) {
        bridge.saveSidePanelSessionBinding(payload);
    },
};

function exportStorageData(storageKeys, kind, buildPayload) {
    chrome.storage.local.get(storageKeys, (result) => {
        const readError = getRuntimeLastError();
        if (readError) {
            console.warn(`[Gemini Nexus] Failed to export ${kind} data:`, readError);
            return;
        }

        const exportPayload = buildPayload(result || {});
        downloadText(
            JSON.stringify(exportPayload, null, 2),
            buildDataExportFilename(kind),
            'application/json'
        );
    });
}

export function handleWindowMessageAction(action, payload, bridge) {
    if (Object.hasOwn(WINDOW_MESSAGE_HANDLERS, action)) {
        WINDOW_MESSAGE_HANDLERS[action](payload, bridge);
        return;
    }
    const update = createSettingsStorageUpdate(action, payload);
    if (!update) return;
    const entries = Object.entries(update);
    if (entries.length > 1 && typeof bridge.state.saveMany === 'function') {
        bridge.state.saveMany(update);
        return;
    }
    for (const [key, value] of entries) bridge.state.save(key, value);
}
