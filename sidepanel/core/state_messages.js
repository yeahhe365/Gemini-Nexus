import { normalizeSidePanelScopeSetting } from '../../shared/settings/side_panel_scope.js';
import {
    CONNECTION_STORAGE_KEYS,
    createConnectionSettingsPayload,
} from '../../shared/settings/connection.js';
import { getWebModelLocks, WEB_AVAILABILITY_KEYS } from '../../shared/models/web_models.js';
import { CONTEXT_PREFERENCE, PANEL_PREFERENCES, createRestoreMessage } from './preferences.js';

function storedValue(key, action, normalize) {
    return { keys: [key], action, read: (data) => normalize(data[key]) };
}

const groups = storedValue('geminiGroups', 'RESTORE_GROUPS', (value) => value || []);
const sessions = storedValue('geminiSessions', 'RESTORE_SESSIONS', (value) => value || []);
const shortcuts = storedValue('geminiShortcuts', 'RESTORE_SHORTCUTS', (value) => value || null);
const sidebarBehavior = storedValue(
    'geminiSidebarBehavior',
    'RESTORE_SIDEBAR_BEHAVIOR',
    (value) => value || 'auto'
);
const sidebarExpanded = storedValue(
    'geminiSidebarExpanded',
    'RESTORE_SIDEBAR_EXPANDED',
    (value) => value !== false
);
const panelScope = storedValue(
    'geminiSidePanelScope',
    'RESTORE_SIDE_PANEL_SCOPE',
    normalizeSidePanelScopeSetting
);
const connection = {
    keys: CONNECTION_STORAGE_KEYS,
    action: 'RESTORE_CONNECTION_SETTINGS',
    read: createConnectionSettingsPayload,
};
const modelLocks = {
    keys: WEB_AVAILABILITY_KEYS,
    action: 'RESTORE_WEB_MODEL_LOCKS',
    read: getWebModelLocks,
};

// Storage notifications may contain several keys for the same message. Send
// each message once, in panel order, including a null lock update on reset.
const CHANGE_ORDER = [
    shortcuts,
    groups,
    sessions,
    storedValue('geminiTheme', 'RESTORE_THEME', (value) => value || 'system'),
    storedValue('geminiLanguage', 'RESTORE_LANGUAGE', (value) => value || 'system'),
    sidebarBehavior,
    sidebarExpanded,
    panelScope,
    CONTEXT_PREFERENCE,
    ...PANEL_PREFERENCES,
    connection,
    modelLocks,
];

export const INITIAL_STORAGE_KEYS = [...new Set(CHANGE_ORDER.flatMap(({ keys }) => keys))];

export function createInitialRestoreMessages(localStorageData, { theme, language, appVersion }) {
    const settings = createRestoreMessage(connection, localStorageData);
    const locks = createRestoreMessage(modelLocks, localStorageData);
    // Bind the panel to its tab before restoring history. The shell can supply
    // a cached language and theme on first paint if storage hasn't saved them.
    return {
        beforeTabContext: [
            settings,
            ...(locks.payload ? [locks] : []),
            createRestoreMessage(sidebarBehavior, localStorageData),
            createRestoreMessage(sidebarExpanded, localStorageData),
            createRestoreMessage(CONTEXT_PREFERENCE, localStorageData),
            createRestoreMessage(panelScope, localStorageData),
        ],
        afterTabContext: [
            createRestoreMessage(groups, localStorageData),
            createRestoreMessage(sessions, localStorageData),
            createRestoreMessage(shortcuts, localStorageData),
            { action: 'RESTORE_MODEL', payload: settings.payload.selectedModel },
            ...PANEL_PREFERENCES.map((pref) => createRestoreMessage(pref, localStorageData)),
            { action: 'RESTORE_APP_VERSION', payload: appVersion },
            { action: 'RESTORE_LANGUAGE', payload: language },
            { action: 'RESTORE_THEME', payload: theme },
        ],
    };
}

export function createLocalStorageRestoreMessages(localStorageData, changedKeys) {
    const changed = new Set(changedKeys);
    return CHANGE_ORDER.filter(({ keys }) => keys.some((key) => changed.has(key))).map((pref) =>
        createRestoreMessage(pref, localStorageData)
    );
}
