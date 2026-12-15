import { t } from '../../../core/i18n.js';
import { DOM_IDS } from '../constants.js';
import { getSettingsElement } from '../dom.js';

export class DataManagementSection {
    constructor(callbacks) {
        this.callbacks = callbacks || {};
        this.queryElements();
        this.bindEvents();
    }

    queryElements() {
        this.elements = {
            btnDownloadLogs: getSettingsElement(DOM_IDS.DOWNLOAD_LOGS),
            btnExportHistory: getSettingsElement(DOM_IDS.EXPORT_HISTORY_DATA),
            btnImportHistory: getSettingsElement(DOM_IDS.IMPORT_HISTORY_DATA),
            inputImportHistory: getSettingsElement(DOM_IDS.IMPORT_HISTORY_FILE),
            btnExportSettings: getSettingsElement(DOM_IDS.EXPORT_SETTINGS_DATA),
            btnImportSettings: getSettingsElement(DOM_IDS.IMPORT_SETTINGS_DATA),
            inputImportSettings: getSettingsElement(DOM_IDS.IMPORT_SETTINGS_FILE),
        };
    }

    bindEvents() {
        const {
            btnDownloadLogs,
            btnExportHistory,
            btnExportSettings,
            btnImportHistory,
            inputImportHistory,
            btnImportSettings,
            inputImportSettings,
        } = this.elements;
        btnDownloadLogs?.addEventListener('click', () => this.callbacks.onDownloadLogs?.());
        btnExportHistory?.addEventListener('click', () => this.callbacks.onExportHistory?.());
        btnExportSettings?.addEventListener('click', () => this.callbacks.onExportSettings?.());
        this.bindImport(btnImportHistory, inputImportHistory, (payload) =>
            this.callbacks.onImportHistory?.(payload)
        );
        this.bindImport(btnImportSettings, inputImportSettings, (payload) =>
            this.callbacks.onImportSettings?.(payload)
        );
    }

    bindImport(button, input, onLoaded) {
        if (!button || !input) return;
        button.addEventListener('click', () => input.click());
        input.addEventListener('change', () => this.importJsonFile(input, onLoaded));
    }

    importJsonFile(input, onLoaded) {
        const file = input?.files?.[0];
        if (!file) return;

        const resetInput = () => {
            input.value = '';
        };
        const fail = () => {
            alert(t('dataImportFailed'));
            resetInput();
        };

        try {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const payload = JSON.parse(String(reader.result || ''));
                    onLoaded(payload);
                    resetInput();
                } catch {
                    fail();
                }
            };
            reader.onerror = fail;
            reader.readAsText(file);
        } catch {
            fail();
        }
    }
}
