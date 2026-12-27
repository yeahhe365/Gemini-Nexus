import {
    saveSettingsToStorage,
    savePreferenceToStorage,
    requestTextSelectionFromStorage,
    requestTextSelectionBlacklistFromStorage,
    requestImageToolsBlacklistFromStorage,
    requestCustomSelectionToolsFromStorage,
    requestImageToolsFromStorage,
    requestGeneratedImageWatermarkRemovalFromStorage,
    requestAccountIndicesFromStorage,
    requestContextSettingsFromStorage,
    requestConnectionSettingsFromStorage,
    exportHistoryData,
    importHistoryData,
    exportSettingsData,
    importSettingsData,
    sendToBackground,
} from '../../../shared/messaging/index.js';
import {
    formatT,
    setLanguagePreference,
    getLanguagePreference,
    localizeError,
    t,
} from '../../core/i18n.js';
import { SettingsView } from './view.js';
import { ModelReview } from './model_review.js';
import { compareVersionStrings, fetchGithubMetadata } from './github_metadata.js';
import { formatLogDownloadText } from './log_download.js';
import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    DEFAULT_PROVIDER,
    DEFAULT_SHORTCUTS,
    DEFAULT_SIDE_PANEL_SCOPE,
    normalizeContextRecentTurns,
    normalizeShortcutDefaults,
} from '../../../shared/config/constants.js';
import { changedRowIds, mergeSettingsRows } from '../../../shared/settings/save_normalize.js';
import { normalizeCustomSelectionTools } from '../../../shared/settings/selection_tools.js';
import {
    connectionFormChanged,
    createInitialConnection,
    mergeSettingsDraft,
} from './settings_draft.js';
import { buildSettingsSave } from './settings_save.js';

function preferenceKey(field) {
    return 'gemini' + field[0].toUpperCase() + field.slice(1);
}

export class SettingsController {
    constructor(callbacks) {
        this.callbacks = callbacks || {};

        this.defaultShortcuts = { ...DEFAULT_SHORTCUTS };
        this.shortcuts = { ...this.defaultShortcuts };

        this.textSelectionEnabled = true;
        this.textSelectionBlacklist = '';
        this.customSelectionTools = [];
        this.imageToolsEnabled = true;
        this.imageToolsBlacklist = '';
        this.generatedImageWatermarkRemovalEnabled = true;
        this.accountIndices = '0';
        this.sidebarBehavior = 'auto';
        this.sidePanelScope = DEFAULT_SIDE_PANEL_SCOPE;
        this.contextSettings = {
            mode: DEFAULT_CONTEXT_MODE,
            recentTurns: DEFAULT_CONTEXT_RECENT_TURNS,
        };

        this.connectionData = createInitialConnection();

        // Quick toggles write immediately. A failed quick write must be retried
        // on Save even though the controller already shows the requested value.
        this.unconfirmedPreferences = new Map();
        this.view = new SettingsView(this.viewCallbacks());
        this.review = new ModelReview(this.view.connection);
        window.addEventListener('message', (event) => this.handleWindowMessage(event));
    }

    viewCallbacks() {
        return {
            onOpen: () => this.handleOpen(),
            onClose: () => {
                this.review.reset();
                this.pendingSave = null;
                this.connectionBaseline = null;
            },
            onSave: (formData) => this.saveSettings(formData),
            onReset: () => this.resetSettings(),

            onThemeChange: (theme) => this.setTheme(theme),
            onLanguageChange: (lang) => this.setLanguage(lang),

            onTextSelectionChange: (value) => this.savePreference('textSelectionEnabled', value),
            onImageToolsChange: (value) => this.savePreference('imageToolsEnabled', value),
            onImageToolsBlacklistChange: (value) =>
                this.savePreference('imageToolsBlacklist', value),
            onGeneratedImageWatermarkRemovalChange: (value) =>
                this.savePreference('generatedImageWatermarkRemovalEnabled', value),
            onSidebarBehaviorChange: (value) => this.savePreference('sidebarBehavior', value),
            onSidePanelScopeChange: (value) => this.savePreference('sidePanelScope', value),
            onDownloadLogs: () => sendToBackground({ action: 'GET_LOGS' }),
            onExportHistory: exportHistoryData,
            onImportHistory: importHistoryData,
            onExportSettings: exportSettingsData,
            onImportSettings: importSettingsData,
        };
    }

    handleWindowMessage(event) {
        const { action, payload } = event.data || {};
        if (action === 'BACKGROUND_MESSAGE' && payload?.logs) this.saveLogFile(payload.logs);
        if (action === 'DATA_IMPORT_RESULT') this.handleDataImportResult(payload);
    }

    open(target = null) {
        this.review.reset();
        this.review.target = target;
        this.view.open();
        if (target) this.review.start(target);
    }

    close() {
        this.view.close();
    }

    handleOpen() {
        this.connectionBaseline = null;
        this.view.setShortcuts(this.shortcuts);
        this.view.setLanguageValue(getLanguagePreference());
        this.refreshToggles();
        this.view.setTextSelectionBlacklist(this.textSelectionBlacklist);
        this.view.setCustomSelectionTools(this.customSelectionTools);
        this.view.setAccountIndices(this.accountIndices);
        this.view.setSidebarBehavior(this.sidebarBehavior);
        this.view.setSidePanelScope(this.sidePanelScope);
        this.view.setContextSettings(this.contextSettings);
        this.restoreConnectionForm();

        this.requestStoredSettings();
        this.refreshGithubMetadata();
    }

    requestStoredSettings() {
        requestTextSelectionFromStorage();
        requestTextSelectionBlacklistFromStorage();
        requestCustomSelectionToolsFromStorage();
        requestImageToolsFromStorage();
        requestImageToolsBlacklistFromStorage();
        requestGeneratedImageWatermarkRemovalFromStorage();
        requestAccountIndicesFromStorage();
        requestContextSettingsFromStorage();
        // The picker was built from the active connection. A second async restore
        // here would replace the model draft as soon as the modal opens.
        if (!this.review.target) requestConnectionSettingsFromStorage();
    }

    restoreConnectionForm() {
        const draft = this.connectionBaseline && this.view.connection.getData();
        if (this.connectionBaseline && !draft) return; // Keep invalid headers editable.
        this.view.setConnectionSettings(this.connectionData);
        const base = structuredClone(this.view.connection.getData());
        if (draft) {
            const merged = mergeSettingsDraft(this.connectionBaseline, draft, base);
            if (connectionFormChanged(base, merged)) this.view.setConnectionSettings(merged);
        }
        this.connectionBaseline = base;
    }

    async savePreference(field, value) {
        this[field] = value;
        const key = preferenceKey(field);
        const write = savePreferenceToStorage(key, field, value);
        this.unconfirmedPreferences.set(key, write);
        if (!this.pendingSave) this.view.clearSaveFeedback();
        const saved = await write;
        if (this.unconfirmedPreferences.get(key) !== write) return;
        if (saved) {
            this.unconfirmedPreferences.delete(key);
            return;
        }
        if (this.pendingSave) return;
        if (this.view.elements.modal?.classList.contains('visible'))
            this.view.showSaveFeedback(false);
        else this.callbacks.onSaveFailed?.();
    }

    // The restore for a previous keystroke may arrive while its successor is pending.
    restorePreference(field, value) {
        const key = preferenceKey(field);
        if (this.unconfirmedPreferences.has(key) && this[field] !== value) return false;
        this.unconfirmedPreferences.delete(key);
        this[field] = value;
        return true;
    }

    async saveSettings(formData) {
        const previous = this.connectionData;
        const changes = buildSettingsSave(formData, {
            general: this,
            context: this.contextSettings,
            connection: previous,
            connectionBaseline: this.connectionBaseline,
            pendingModel: this.review.target,
            unconfirmedPreferences: this.unconfirmedPreferences,
        });
        const save = saveSettingsToStorage(changes);
        this.pendingSave = save;
        const saved = await save;
        if (this.pendingSave !== save) return false;
        this.pendingSave = null;
        if (!saved) return false;

        this.unconfirmedPreferences.clear();
        this.applySavedSettings(changes, previous, formData.connection);
        return true;
    }

    applySavedSettings(changes, previousConnection, submittedConnection) {
        const { general, context, connection, changedKeys, changedShortcuts, changedRows } =
            changes;
        // Other views may already have broadcast unrelated edits. Commit only the
        // fields from this save, including individual shortcut assignments.
        for (const name of changedShortcuts) this.shortcuts[name] = general.shortcuts[name];
        if (changedKeys.includes('geminiAccountIndices'))
            this.accountIndices = general.accountIndices;
        if (changedKeys.includes('geminiCustomSelectionTools')) {
            this.customSelectionTools = mergeSettingsRows(
                this.customSelectionTools,
                general.customSelectionTools,
                changedRows.geminiCustomSelectionTools
            );
        }
        if (changedKeys.includes('geminiTextSelectionBlacklist'))
            this.textSelectionBlacklist = general.textSelectionBlacklist;
        if (changedKeys.includes('geminiContextMode')) this.contextSettings.mode = context.mode;
        if (changedKeys.includes('geminiContextRecentTurns'))
            this.contextSettings.recentTurns = context.recentTurns;
        // chrome.storage.onChanged can arrive before the acknowledgement. Its
        // complete payload also includes other panels' latest picker choices.
        if (this.connectionData === previousConnection) {
            this.connectionData = connection;
            this.connectionBaseline = structuredClone(submittedConnection);
        }
        this.review.reset();
        this.view.setAccountIndices(this.accountIndices);
        this.view.setCustomSelectionTools(this.customSelectionTools);
        this.callbacks.onSettingsChanged?.(this.connectionData, {
            providerChanged: previousConnection.provider !== this.connectionData.provider,
        });
    }

    resetSettings() {
        this.view.setShortcuts(this.defaultShortcuts);
        this.view.setAccountIndices('0');
    }

    handleDataImportResult(result) {
        if (!result || result.ok !== true) {
            const error = localizeError(result?.error) || t('dataImportFailed');
            alert(formatT('dataImportError', { error }));
            return;
        }

        if (result.kind === 'history') {
            alert(t('historyImportSuccess'));
            return;
        }

        if (result.kind === 'settings') {
            alert(t('settingsImportSuccess'));
        }
    }

    saveLogFile(logs) {
        if (!logs || logs.length === 0) {
            alert(t('noLogsToDownload'));
            return;
        }

        const text = formatLogDownloadText(logs);

        // Send to parent to handle download (Sandbox restriction workaround)
        window.parent.postMessage(
            {
                action: 'DOWNLOAD_LOGS',
                payload: {
                    text,
                    filename: `gemini-nexus-logs-${Date.now()}.txt`,
                },
            },
            '*'
        );
    }

    setTheme(theme) {
        this.view.applyVisualTheme(theme);
        this.savePreference('theme', theme);
    }

    updateTheme(theme) {
        if (!this.restorePreference('theme', theme)) return;
        this.view.setThemeValue(theme);
    }

    setLanguage(newLang) {
        setLanguagePreference(newLang);
        this.savePreference('language', newLang);
        document.dispatchEvent(new CustomEvent('gemini-language-changed'));
    }

    updateLanguage(lang) {
        if (!this.restorePreference('language', lang)) return;
        setLanguagePreference(lang);
        this.view.setLanguageValue(getLanguagePreference());
        document.dispatchEvent(new CustomEvent('gemini-language-changed'));
    }

    updateShortcuts(payload) {
        const previous = this.shortcuts;
        this.shortcuts = normalizeShortcutDefaults(payload);
        const draft = this.view.shortcuts.getData();
        this.view.setShortcuts(mergeSettingsDraft(previous, draft, this.shortcuts));
    }

    refreshToggles() {
        this.view.setToggles(
            this.textSelectionEnabled,
            this.imageToolsEnabled,
            this.generatedImageWatermarkRemovalEnabled,
            this.imageToolsBlacklist
        );
    }

    updateTextSelection(enabled) {
        if (!this.restorePreference('textSelectionEnabled', enabled)) return;
        this.refreshToggles();
    }

    updateTextSelectionBlacklist(value) {
        const input = this.view.general.elements.textSelectionBlacklistInput;
        const editing = this.connectionBaseline && input?.value !== this.textSelectionBlacklist;
        this.textSelectionBlacklist = value || '';
        if (!editing) this.view.setTextSelectionBlacklist(this.textSelectionBlacklist);
    }

    updateCustomSelectionTools(tools) {
        const draft = this.view.general.getCustomSelectionTools();
        const edits = changedRowIds(this.customSelectionTools, draft);
        this.customSelectionTools = normalizeCustomSelectionTools(tools);
        const merged = mergeSettingsRows(this.customSelectionTools, draft, edits);
        if (JSON.stringify(merged) !== JSON.stringify(draft))
            this.view.general.renderCustomSelectionTools(merged);
    }

    updateImageTools(enabled) {
        if (!this.restorePreference('imageToolsEnabled', enabled)) return;
        this.refreshToggles();
    }

    updateImageToolsBlacklist(blacklist) {
        if (!this.restorePreference('imageToolsBlacklist', blacklist || '')) return;
        this.refreshToggles();
    }

    updateGeneratedImageWatermarkRemoval(enabled) {
        if (!this.restorePreference('generatedImageWatermarkRemovalEnabled', enabled !== false))
            return;
        this.refreshToggles();
    }

    updateConnectionSettings(settings) {
        const previous = this.connectionData;
        this.connectionData = { ...previous, ...settings };

        if (!this.connectionData.provider) {
            if (settings.useOfficialApi === true) this.connectionData.provider = 'official';
            else this.connectionData.provider = DEFAULT_PROVIDER;
        }

        if (
            !this.review.target &&
            (!this.view.connection.activeProvider || connectionFormChanged(previous, settings))
        ) {
            this.restoreConnectionForm();
        }
    }

    updateAppVersion(version) {
        if (!this.view) return;
        this.view.setAppVersion(version);
    }

    updateSidePanelScope(scope) {
        if (!this.restorePreference('sidePanelScope', scope || DEFAULT_SIDE_PANEL_SCOPE)) return;
        this.view.setSidePanelScope(this.sidePanelScope);
    }

    updateContextSettings(settings) {
        const previous = this.contextSettings;
        const { contextModeSelect, contextRecentTurnsInput } = this.view.general.elements;
        const draft = {
            mode: contextModeSelect?.value || previous.mode,
            recentTurns: normalizeContextRecentTurns(contextRecentTurnsInput?.value),
        };
        this.contextSettings = {
            mode: settings?.mode === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE,
            recentTurns: normalizeContextRecentTurns(settings?.recentTurns),
        };
        this.view.setContextSettings(
            this.connectionBaseline
                ? mergeSettingsDraft(previous, draft, this.contextSettings)
                : this.contextSettings
        );
    }

    acceptMcpResult(result, fallbackError) {
        const connection = this.view.connection;
        if (!connection.matchesMcpRequest(result)) return false;
        if (result.ok === true) return true;
        connection.setMcpTestStatus(
            formatT('mcpFailed', { error: localizeError(result.error) || fallbackError }),
            true
        );
        return false;
    }

    updateMcpTestResult(result) {
        if (!this.acceptMcpResult(result, t('mcpConnectionFailed'))) return;
        const count = typeof result.toolsCount === 'number' ? result.toolsCount : 0;
        this.view.connection.setMcpTestStatus(formatT('mcpConnectedTools', { count }), false);
    }

    updateMcpToolsResult(result) {
        if (!this.acceptMcpResult(result, t('mcpFetchToolsFailed'))) return;
        this.view.connection.setMcpToolsList(
            result.serverId || null,
            result.transport || 'sse',
            result.url || '',
            result.tools
        );
    }

    updateProviderModelsResult(result) {
        this.view?.connection?.modelEditor?.receive(result);
    }

    updateSidebarBehavior(behavior) {
        if (!this.restorePreference('sidebarBehavior', behavior || 'auto')) return;
        this.view.setSidebarBehavior(this.sidebarBehavior);
    }

    updateAccountIndices(indicesString) {
        const input = this.view.general.elements.accountIndicesInput;
        const editing = this.connectionBaseline && input?.value !== this.accountIndices;
        this.accountIndices = String(indicesString || '0');
        if (!editing) this.view.setAccountIndices(this.accountIndices);
    }

    async refreshGithubMetadata() {
        if (this.view.hasFetchedStars()) return;

        try {
            const { stars, latestVersion } = await fetchGithubMetadata();

            if (stars != null) {
                this.view.displayStars(stars);
            }

            if (latestVersion) {
                const currentVersion = this.view.getCurrentVersion() || 'v0.0.0';
                const isNewer = compareVersionStrings(latestVersion, currentVersion) > 0;
                this.view.displayUpdateStatus(latestVersion, isNewer);
            }
        } catch (error) {
            console.warn('GitHub fetch failed', error);
            this.view.displayStars(null);
        }
    }
}
