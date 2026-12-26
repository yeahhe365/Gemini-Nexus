import { normalizeSidePanelScopeSetting } from '../shared/settings/side_panel_scope.js';
import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    normalizeShortcutDefaults,
} from '../shared/config/constants.js';
import { createConnectionSettingsPayload } from '../shared/settings/connection.js';
import { CUSTOM_SELECTION_TOOLS_STORAGE_KEY } from '../shared/settings/selection_tools.js';
import { createSettingsStorageUpdate } from '../shared/settings/save_normalize.js';
import {
    HISTORY_STORAGE_KEYS,
    SETTINGS_STORAGE_KEYS,
    buildDataExportFilename,
    buildHistoryExportPayload,
    buildSettingsExportPayload,
} from '../shared/data_management/index.js';
import { saveSettingsForm } from '../sidepanel/core/bridge_storage.js';
import { downloadText } from '../sidepanel/core/downloads.js';
import {
    getLocalStorageData,
    writeHistoryImport,
    writeSettingsImport,
} from '../sidepanel/core/data_import.js';

function setLocalStorageData(storageUpdate) {
    try {
        const writeResult = chrome.storage.local.set(storageUpdate);
        writeResult?.catch?.((error) => {
            console.warn('Unable to save standalone settings:', error);
        });
    } catch (error) {
        console.warn('Unable to save standalone settings:', error);
    }
}

export class StandaloneSettingsBridge {
    constructor(controller) {
        this.controller = controller;
        this.handleWindowMessage = this.handleWindowMessage.bind(this);
    }

    init() {
        window.addEventListener('message', this.handleWindowMessage);
    }

    async restoreInitialState() {
        let localStorageData;
        try {
            localStorageData = await getLocalStorageData(SETTINGS_STORAGE_KEYS);
        } catch (error) {
            console.warn('Unable to restore settings from extension storage:', error);
            localStorageData = {};
        }
        const shortcuts = normalizeShortcutDefaults(localStorageData.geminiShortcuts);

        this.controller.updateShortcuts(shortcuts);
        this.controller.updateTheme(
            localStorageData.geminiTheme || localStorage.getItem('geminiTheme') || 'system'
        );
        this.controller.updateLanguage(
            localStorageData.geminiLanguage || localStorage.getItem('geminiLanguage') || 'system'
        );
        this.controller.updateTextSelection(localStorageData.geminiTextSelectionEnabled !== false);
        this.controller.updateTextSelectionBlacklist(
            localStorageData.geminiTextSelectionBlacklist || ''
        );
        const tools = localStorageData[CUSTOM_SELECTION_TOOLS_STORAGE_KEY];
        this.controller.updateCustomSelectionTools(Array.isArray(tools) ? tools : []);
        this.controller.updateImageTools(localStorageData.geminiImageToolsEnabled !== false);
        this.controller.updateImageToolsBlacklist(localStorageData.geminiImageToolsBlacklist || '');
        this.controller.updateGeneratedImageWatermarkRemoval(
            localStorageData.geminiGeneratedImageWatermarkRemovalEnabled !== false
        );
        this.controller.updateSidebarBehavior(localStorageData.geminiSidebarBehavior || 'auto');
        this.controller.updateSidePanelScope(
            normalizeSidePanelScopeSetting(localStorageData.geminiSidePanelScope)
        );
        this.controller.updateAccountIndices(localStorageData.geminiAccountIndices || '0');
        this.controller.updateContextSettings({
            mode: localStorageData.geminiContextMode || DEFAULT_CONTEXT_MODE,
            recentTurns: localStorageData.geminiContextRecentTurns || DEFAULT_CONTEXT_RECENT_TURNS,
        });
        this.controller.updateConnectionSettings(
            createConnectionSettingsPayload(localStorageData, { includeLegacyFallbacks: true })
        );

        if (chrome.runtime?.getManifest) {
            this.controller.updateAppVersion(`v${chrome.runtime.getManifest().version}`);
        }
        this.controller.refreshGithubMetadata();
    }

    handleWindowMessage(event) {
        // Only accept messages from our own window (e.g., from the import script).
        // For same-window postMessage, origin may be the window origin or "null",
        // so we rely on event.source identity.
        if (event.source !== window) return;
        if (event.origin && event.origin !== window.location.origin && event.origin !== 'null') {
            // If origin is present and doesn't match, reject. This is belt-and-suspenders:
            // same-window messages should have matching origin or opaque origin.
            return;
        }

        const { action, payload } = event.data || {};
        if (action === 'SAVE_SETTINGS_FORM') return saveSettingsForm(payload);
        const update = createSettingsStorageUpdate(action, payload);
        if (update) {
            if (action === 'SAVE_THEME') localStorage.setItem('geminiTheme', update.geminiTheme);
            if (action === 'SAVE_LANGUAGE')
                localStorage.setItem('geminiLanguage', update.geminiLanguage);
            setLocalStorageData(update);
            return;
        }
        switch (action) {
            case 'FORWARD_TO_BACKGROUND':
                this.forwardToBackground(payload);
                return;
            case 'EXPORT_HISTORY_DATA':
                this.exportHistoryData();
                return;
            case 'IMPORT_HISTORY_DATA':
                this.importHistoryData(payload);
                return;
            case 'EXPORT_SETTINGS_DATA':
                this.exportSettingsData();
                return;
            case 'IMPORT_SETTINGS_DATA':
                this.importSettingsData(payload);
                return;
            default:
                return;
        }
    }

    async exportHistoryData() {
        try {
            const storageData = await getLocalStorageData(HISTORY_STORAGE_KEYS);
            const payload = buildHistoryExportPayload(storageData);
            downloadText(
                JSON.stringify(payload, null, 2),
                buildDataExportFilename('history'),
                'application/json'
            );
        } catch (error) {
            console.warn('Unable to export history data:', error);
        }
    }

    async exportSettingsData() {
        try {
            const storageData = await getLocalStorageData(SETTINGS_STORAGE_KEYS);
            const payload = buildSettingsExportPayload(storageData);
            downloadText(
                JSON.stringify(payload, null, 2),
                buildDataExportFilename('settings'),
                'application/json'
            );
        } catch (error) {
            console.warn('Unable to export settings data:', error);
        }
    }

    async importHistoryData(payload) {
        try {
            await writeHistoryImport(payload);
            window.postMessage(
                {
                    action: 'DATA_IMPORT_RESULT',
                    payload: { kind: 'history', ok: true },
                },
                '*'
            );
        } catch (error) {
            this.postImportError('history', error);
        }
    }

    async importSettingsData(payload) {
        try {
            await writeSettingsImport(payload);
            await this.restoreInitialState();
            window.postMessage(
                {
                    action: 'DATA_IMPORT_RESULT',
                    payload: { kind: 'settings', ok: true },
                },
                '*'
            );
        } catch (error) {
            this.postImportError('settings', error);
        }
    }

    postImportError(kind, error) {
        window.postMessage(
            {
                action: 'DATA_IMPORT_RESULT',
                payload: {
                    kind,
                    ok: false,
                    error: error?.message || null,
                },
            },
            '*'
        );
    }

    async forwardToBackground(payload) {
        if (!payload || !chrome.runtime?.sendMessage) return;

        try {
            const response = await chrome.runtime.sendMessage(payload);
            this.handleBackgroundResponse(response);
        } catch (error) {
            console.warn('Error forwarding settings request:', error);
        }
    }

    handleBackgroundResponse(response) {
        if (!response || typeof response !== 'object') return;

        if (response.action === 'MCP_TEST_RESULT') {
            this.controller.updateMcpTestResult(response);
        } else if (response.action === 'MCP_TOOLS_RESULT') {
            this.controller.updateMcpToolsResult(response);
        } else if (response.action === 'PROVIDER_MODELS_RESULT') {
            this.controller.updateProviderModelsResult(response);
        } else if (response.logs) {
            this.controller.saveLogFile(response.logs);
        }
    }
}
