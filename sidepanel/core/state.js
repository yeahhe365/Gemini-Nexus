import { saveSidePanelSessionBinding } from './bridge_storage.js';
import { CONNECTION_STORAGE_KEYS } from '../../shared/settings/connection.js';
import { WEB_AVAILABILITY_KEYS } from '../../shared/models/web_models.js';
import { getRuntimeLastErrorMessage } from '../../shared/logging/runtime_error.js';
import { CUSTOM_SELECTION_TOOLS_STORAGE_KEY } from '../../shared/settings/selection_tools.js';
import {
    createInitialRestoreMessages,
    createLocalStorageRestoreMessages,
} from './state_messages.js';

export function getOwnerTabIdFromLocation(locationLike = window.location) {
    try {
        const url = new URL(locationLike.href);
        const tabId = Number.parseInt(url.searchParams.get('tabId'), 10);
        return Number.isInteger(tabId) && tabId > 0 ? tabId : null;
    } catch {
        return null;
    }
}

export function isStandalonePageFromLocation(locationLike = window.location) {
    try {
        const url = new URL(locationLike.href);
        return url.searchParams.get('standalone') === '1';
    } catch {
        return false;
    }
}

export function isExtensionHostPageTab(tab) {
    if (!tab || typeof tab.url !== 'string') return false;

    try {
        const url = new URL(tab.url);
        if (url.protocol !== 'chrome-extension:') return false;

        const path = url.pathname.replace(/^\/+/, '');
        return (
            path === 'sidepanel/index.html' ||
            path === 'sandbox/index.html' ||
            path === 'settings/index.html'
        );
    } catch {
        return false;
    }
}

export function getContextTabFromTabs(tabs, fallback = null) {
    if (!Array.isArray(tabs)) return fallback;

    const pageTabs = tabs.filter((tab) => tab && !isExtensionHostPageTab(tab));
    const activeTab = pageTabs.find((tab) => tab.active === true);
    if (activeTab) return activeTab;

    return (
        pageTabs
            .slice()
            .sort((left, right) => (right.lastAccessed || 0) - (left.lastAccessed || 0))[0] ||
        fallback
    );
}

function cacheSidebarExpandedPreference(isExpanded) {
    localStorage.setItem('geminiSidebarExpanded', isExpanded === false ? 'false' : 'true');
}

function logStorageWriteError(error) {
    console.warn('Failed to save side panel state:', error?.message || error);
}

function safeSetStorage(storageArea, update) {
    try {
        const writeResult = storageArea.set(update);
        return writeResult?.catch?.(logStorageWriteError);
    } catch (error) {
        logStorageWriteError(error);
    }
}

function applyLocalPreferenceSideEffects(key, value) {
    if (key === 'geminiTheme') localStorage.setItem('geminiTheme', value);
    if (key === 'geminiLanguage') localStorage.setItem('geminiLanguage', value);
    if (key === 'geminiSidebarExpanded') cacheSidebarExpandedPreference(value);
}

export class StateManager {
    constructor(frameManager) {
        this.frame = frameManager;
        this.localStorageData = null;
        this.pendingLocalChanges = {};
        this.sessionStorageData = null;
        this.windowId = null;
        this.tabLookup = 0;
        this.ownerTabId = getOwnerTabIdFromLocation();
        this.isStandalonePage = isStandalonePageFromLocation();
        this.hostTabId = null;
        this.currentTabId = this.ownerTabId ?? (this.isStandalonePage ? null : undefined);
        this.uiIsReady = false;
        this.hasInitialized = false;
    }

    init() {
        chrome.storage.local.get(
            [
                'geminiSessions',
                'geminiGroups',
                'geminiShortcuts',
                'geminiTheme',
                'geminiLanguage',
                'geminiSidebarBehavior',
                'geminiSidebarExpanded',
                'geminiSidePanelScope',
                'geminiTextSelectionEnabled',
                'geminiTextSelectionBlacklist',
                CUSTOM_SELECTION_TOOLS_STORAGE_KEY,
                'geminiImageToolsEnabled',
                'geminiImageToolsBlacklist',
                'geminiGeneratedImageWatermarkRemovalEnabled',
                ...WEB_AVAILABILITY_KEYS,
                ...CONNECTION_STORAGE_KEYS,
                'geminiContextMode',
                'geminiContextRecentTurns',
            ],
            (result) => {
                const errorMessage = getRuntimeLastErrorMessage();
                if (errorMessage) {
                    console.warn('Failed to load side panel local state:', errorMessage);
                    this.localReadFailed = true;
                    this.localStorageData = {};
                } else {
                    this.localStorageData = result || {};
                }
                // Other views can save settings or sessions during the initial read.
                this.syncLocalStorageChanges(this.pendingLocalChanges);
                this.pendingLocalChanges = null;
                this.trySendInitData();
            }
        );

        chrome.storage.session.get(['geminiSidePanelSessionBindings'], (result) => {
            const errorMessage = getRuntimeLastErrorMessage();
            if (errorMessage) {
                console.warn('Failed to load side panel session state:', errorMessage);
                this.sessionStorageData ??= { geminiSidePanelSessionBindings: {} };
            } else {
                this.sessionStorageData ??= result || { geminiSidePanelSessionBindings: {} };
            }
            this.trySendInitData();
        });

        if (chrome.tabs && typeof chrome.tabs.getCurrent === 'function') {
            chrome.tabs.getCurrent((tab) => {
                if (chrome.runtime?.lastError) return;
                if (Number.isInteger(tab?.id) && tab.id > 0) {
                    this.hostTabId = tab.id;
                }
            });
        }

        if (this.hasFixedTabContext() || this.isStandalonePage) {
            this.trySendInitData();
        } else {
            this.resolveWindowTab();
        }

        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName === 'session' && changes.geminiSidePanelSessionBindings) {
                const before = this.getSessionBindings()[this.currentTabId];
                const bindings = changes.geminiSidePanelSessionBindings.newValue || {};
                this.sessionStorageData = { geminiSidePanelSessionBindings: bindings };
                if (this.currentTabId && before !== bindings[this.currentTabId]) {
                    this.postCurrentTabContext();
                }
                return;
            }

            if (areaName === 'local') {
                this.syncLocalStorageChanges(changes);
            }
        });

        chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
            if (this.hasFixedTabContext()) return;
            if (this.isStandalonePage) return;
            if (this.currentTabId === undefined || (windowId != null && this.windowId == null)) {
                this.resolveWindowTab();
                return;
            }
            if (windowId != null && windowId !== this.windowId) return;

            this.updateCurrentTabFromActivatedTab(tabId);
        });

        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
            if (this.currentTabId !== tabId) return;
            if (!changeInfo?.url && !tab?.url && !changeInfo?.title && !tab?.title) return;

            this.postTabContextMessage(tab);
        });

        chrome.tabs.onRemoved.addListener((tabId) => {
            this.removeSessionBinding(tabId);

            if (this.ownerTabId === tabId) {
                this.currentTabId = null;
                this.postCurrentTabContext();
                return;
            }

            if (this.hasFixedTabContext()) return;
            if (this.isStandalonePage) return;

            if (this.currentTabId === tabId) this.resolveWindowTab();
        });

        setTimeout(() => {
            if (!this.uiIsReady) {
                console.warn('UI_READY signal timeout, forcing skeleton removal');
                this.frame.reveal();
            }
        }, 1000);
    }

    markUiReady() {
        this.uiIsReady = true;
        this.trySendInitData();
    }

    trySendInitData() {
        if (this.hasInitialized) return;
        if (
            !this.uiIsReady ||
            !this.localStorageData ||
            this.sessionStorageData === null ||
            this.currentTabId === undefined
        )
            return;

        const frameWindow = this.frame.getWindow();
        if (!frameWindow) return;

        this.hasInitialized = true;
        this.frame.reveal();

        const restoreMessages = createInitialRestoreMessages(this.localStorageData, {
            theme:
                this.localStorageData.geminiTheme ||
                localStorage.getItem('geminiTheme') ||
                'system',
            language:
                this.localStorageData.geminiLanguage ||
                localStorage.getItem('geminiLanguage') ||
                'system',
            appVersion: `v${chrome.runtime.getManifest().version}`,
        });
        // Refresh the shell cache when settings changed while the panel was closed.
        for (const key of ['geminiTheme', 'geminiLanguage']) {
            if (this.localStorageData[key])
                applyLocalPreferenceSideEffects(key, this.localStorageData[key]);
        }
        cacheSidebarExpandedPreference(this.localStorageData.geminiSidebarExpanded);

        restoreMessages.beforeTabContext.forEach((message) => this.frame.postMessage(message));
        this.postCurrentTabContext();
        restoreMessages.afterTabContext.forEach((message) => this.frame.postMessage(message));
        if (this.localReadFailed) this.frame.postMessage({ action: 'HISTORY_LOAD_FAILED' });

        this.takePendingAction();
    }

    async takePendingAction() {
        const tabId = this.currentTabId;
        if (!this.hasInitialized || this.isStandalonePage || !tabId) return;
        try {
            const payload = await chrome.runtime.sendMessage?.({
                action: 'TAKE_SIDE_PANEL_ACTION',
                tabId,
            });
            if (!payload || tabId !== this.currentTabId) return;
            this.frame.postMessage({ action: 'BACKGROUND_MESSAGE', payload });
        } catch (error) {
            console.warn('Failed to read pending side panel action:', error);
        }
    }

    syncLocalStorageChanges(changes) {
        if (!this.localStorageData) {
            Object.assign(this.pendingLocalChanges, changes);
            return;
        }

        const changedKeys = Object.keys(changes);
        for (const key of changedKeys) {
            const newValue = changes[key].newValue;
            if (newValue === undefined) delete this.localStorageData[key];
            else this.localStorageData[key] = newValue;
        }

        if (!this.hasInitialized) return;

        if (Object.prototype.hasOwnProperty.call(changes, 'geminiTheme')) {
            localStorage.setItem('geminiTheme', this.localStorageData.geminiTheme || 'system');
        }
        if (Object.prototype.hasOwnProperty.call(changes, 'geminiLanguage')) {
            localStorage.setItem(
                'geminiLanguage',
                this.localStorageData.geminiLanguage || 'system'
            );
        }
        if (Object.prototype.hasOwnProperty.call(changes, 'geminiSidebarExpanded')) {
            cacheSidebarExpandedPreference(this.localStorageData.geminiSidebarExpanded);
        }

        createLocalStorageRestoreMessages(this.localStorageData, changedKeys).forEach((message) =>
            this.frame.postMessage(message)
        );
    }

    updateSessions(sessions) {
        if (this.localStorageData) this.localStorageData.geminiSessions = sessions;
    }

    save(key, value) {
        return this.saveMany({ [key]: value });
    }

    saveMany(update) {
        if (!update || typeof update !== 'object' || Array.isArray(update)) return;

        // History callers handle write failures under the lock. Only onChanged
        // may put these writes in the cache, once Chrome has committed them.
        if (Object.hasOwn(update, 'geminiSessions') || Object.hasOwn(update, 'geminiGroups')) {
            return chrome.storage.local.set(update);
        }

        for (const [key, value] of Object.entries(update)) {
            if (this.localStorageData) this.localStorageData[key] = value;
            applyLocalPreferenceSideEffects(key, value);
        }
        return safeSetStorage(chrome.storage.local, update);
    }

    getCurrentTabId() {
        return this.currentTabId;
    }

    setHostTabId(tabId) {
        this.hostTabId = Number.isInteger(tabId) && tabId > 0 ? tabId : null;
    }

    getMessageTargetTabId() {
        return this.currentTabId || this.hostTabId;
    }

    getContextTabId(tab, fallback = null) {
        if (!tab || isExtensionHostPageTab(tab)) return fallback;
        return Number.isInteger(tab.id) && tab.id > 0 ? tab.id : fallback;
    }

    resolveWindowTab() {
        const lookup = ++this.tabLookup;
        chrome.tabs.query({ currentWindow: true }, (tabs) => {
            const errorMessage = getRuntimeLastErrorMessage();
            if (lookup !== this.tabLookup) return;
            if (errorMessage) {
                console.warn('Failed to resolve active side panel tab:', errorMessage);
                this.currentTabId = null;
            } else {
                this.windowId = tabs?.[0]?.windowId ?? this.windowId;
                this.currentTabId = this.getContextTabId(getContextTabFromTabs(tabs), null);
            }
            if (this.hasInitialized) this.postCurrentTabContext();
            else this.trySendInitData();
        });
    }

    updateCurrentTabFromActivatedTab(tabId) {
        const lookup = ++this.tabLookup;
        if (!Number.isInteger(tabId) || tabId <= 0) {
            this.currentTabId = null;
            this.postCurrentTabContext();
            return;
        }

        if (!chrome.tabs || typeof chrome.tabs.get !== 'function') {
            this.currentTabId = tabId;
            this.postCurrentTabContext();
            return;
        }

        try {
            chrome.tabs.get(tabId, (tab) => {
                if (chrome.runtime?.lastError || lookup !== this.tabLookup) return;
                const nextTabId = this.getContextTabId(tab, this.currentTabId ?? null);
                if (nextTabId === this.currentTabId) return;

                this.currentTabId = nextTabId;
                this.postCurrentTabContext();
            });
        } catch {
            this.currentTabId = tabId;
            this.postCurrentTabContext();
        }
    }

    hasFixedTabContext() {
        return Number.isInteger(this.ownerTabId) && this.ownerTabId > 0;
    }

    getSessionBindings() {
        return this.sessionStorageData?.geminiSidePanelSessionBindings || {};
    }

    postTabContextMessage(tab = null) {
        if (!this.hasInitialized) return;
        if (!this.frame.getWindow()) return;

        const sessionBindings = this.getSessionBindings();
        const boundSessionId = this.currentTabId
            ? sessionBindings[this.currentTabId] || null
            : null;
        const tabMatchesCurrent = tab && tab.id === this.currentTabId;
        // A tab that navigated to an extension host page is no longer webpage
        // context; suppress its url/title so the sandbox keeps has-page-context off.
        const contextTab = tabMatchesCurrent && !isExtensionHostPageTab(tab) ? tab : null;

        this.frame.postMessage({
            action: 'RESTORE_SIDE_PANEL_TAB_CONTEXT',
            payload: {
                tabId: this.currentTabId,
                sessionId: boundSessionId,
                url: contextTab?.url || '',
                title: contextTab?.title || '',
            },
        });
    }

    postCurrentTabContext() {
        this.postTabContextMessage();
        this.postCurrentTabDetails();
    }

    postCurrentTabDetails() {
        if (!Number.isInteger(this.currentTabId) || this.currentTabId <= 0) return;
        if (!chrome.tabs || typeof chrome.tabs.get !== 'function') return;

        const tabId = this.currentTabId;
        try {
            chrome.tabs.get(tabId, (tab) => {
                if (chrome.runtime?.lastError || !tab) return;
                if (this.currentTabId !== tabId) return;

                this.postTabContextMessage(tab);
            });
        } catch {
            // Some extension pages or browser states can reject tab detail lookup.
        }
    }

    removeSessionBinding(tabId) {
        return saveSidePanelSessionBinding({ tabId, sessionId: null });
    }
}
