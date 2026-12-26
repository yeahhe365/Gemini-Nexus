const UI_ACTIONS = {
    RESTORE_SHORTCUTS: (ui, payload) => ui.updateShortcuts(payload),
    RESTORE_THEME: (ui, payload) => ui.updateTheme(payload),
    RESTORE_LANGUAGE: (ui, payload) => ui.updateLanguage(payload),
    RESTORE_TEXT_SELECTION: (ui, payload) => ui.settings.updateTextSelection(payload),
    RESTORE_TEXT_SELECTION_BLACKLIST: (ui, payload) =>
        ui.settings.updateTextSelectionBlacklist(payload),
    RESTORE_CUSTOM_SELECTION_TOOLS: (ui, payload) =>
        ui.settings.updateCustomSelectionTools(payload),
    RESTORE_IMAGE_TOOLS: (ui, payload) => ui.settings.updateImageTools(payload),
    RESTORE_IMAGE_TOOLS_BLACKLIST: (ui, payload) => ui.settings.updateImageToolsBlacklist(payload),
    RESTORE_GENERATED_IMAGE_WATERMARK_REMOVAL: (ui, payload) =>
        ui.settings.updateGeneratedImageWatermarkRemoval(payload),
    RESTORE_ACCOUNT_INDICES: (ui, payload) => ui.settings.updateAccountIndices(payload),
    RESTORE_APP_VERSION: (ui, payload) => ui.settings.updateAppVersion(payload),
    RESTORE_SIDEBAR_EXPANDED(ui, payload) {
        if (typeof ui.sidebar?.restoreSidebarExpanded === 'function') {
            ui.sidebar.restoreSidebarExpanded(payload);
        }
    },
    OPEN_SETTINGS_MODAL: (ui) => ui.settings.open(),
};

function restoreModel(select, model) {
    const previousModelValue = select.value;
    select.value = model;
    if (select.selectedIndex !== -1) return;

    // A stored model can disappear after changing providers or editing the list.
    select.value = previousModelValue || select.options[0]?.value || '';
    if (select.selectedIndex === -1 && select.options.length) select.selectedIndex = 0;
}

export class AppMessageBridge {
    constructor() {
        this.app = null;
        this.ui = null;
        this.resizeCallback = null;
        this.queue = [];
        this.failedActions = [];

        window.addEventListener('message', this.handleMessage.bind(this));
    }

    setApp(appInstance) {
        this.app = appInstance;
        this.flush();
    }

    setUI(uiInstance) {
        this.ui = uiInstance;
        this.flush();
    }

    setResizeCallback(resizeCallback) {
        this.resizeCallback = resizeCallback;
    }

    handleMessage(event) {
        if (!isParentMessage(event)) return;
        const { action, payload } = event.data || {};
        if (!action) return;

        if (this.app && this.ui) {
            this.dispatch(action, payload, event);
        } else {
            this.queue.push({ action, payload, event });
        }
    }

    flush() {
        if (!this.app || !this.ui) return;
        const queued = this.queue;
        this.queue = [];
        const deferred = new Map();
        for (const item of queued) {
            // Retry only the latest snapshot of a setting. Commands are independent.
            const restore = typeof item.action === 'string' && item.action.startsWith('RESTORE_');
            const key = restore ? item.action : item;
            deferred.delete(key);
            try {
                this.dispatch(item.action, item.payload, item.event);
            } catch {
                deferred.set(key, item);
            }
        }
        for (const { action, payload, event } of deferred.values()) {
            try {
                this.dispatch(action, payload, event);
            } catch (error) {
                this.failedActions.push(action);
                console.error(
                    '[Gemini Nexus] Failed to dispatch queued parent message:',
                    action,
                    error
                );
            }
        }
    }

    dispatch(action, payload, event) {
        if (typeof action === 'string' && Object.hasOwn(UI_ACTIONS, action)) {
            UI_ACTIONS[action](this.ui, payload);
            return;
        }
        if (action === 'RESTORE_MODEL') {
            if (!this.ui.modelSelect) return;
            restoreModel(this.ui.modelSelect, payload);
            if (this.resizeCallback) this.resizeCallback();
            return;
        }
        if (action === 'SET_HOST_CONTEXT') {
            if (typeof this.ui.setHostContext === 'function') {
                this.ui.setHostContext(payload || {});
            }
            if (typeof this.app.setHostContext === 'function') {
                this.app.setHostContext(payload || {});
            }
            return;
        }

        this.app.handleIncomingMessage(event);
    }
}

/**
 * The sandbox page is embedded by its parent (sidepanel/content) and must
 * only accept driving messages from that parent frame. Anything else —
 * page scripts, nested iframes such as srcdoc artifact previews (which
 * report back with { channel, event } instead of actions) — is ignored.
 */
function isParentMessage(event) {
    if (!event || event.source == null || event.source !== window.parent) return false;
    const data = event.data;
    if (!data || typeof data !== 'object') return false;
    if ('channel' in data) return false;
    return true;
}
