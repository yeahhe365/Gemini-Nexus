import {
    DEFAULT_SIDE_PANEL_SCOPE,
    DEFAULT_CONTEXT_MODE,
    normalizeContextRecentTurns,
    normalizeShortcutDefaults,
} from '../config/constants.js';
import { createConnectionStorageUpdate } from './connection.js';
import {
    CUSTOM_SELECTION_TOOLS_STORAGE_KEY,
    normalizeCustomSelectionTools,
} from './selection_tools.js';

export const MAX_BLACKLIST_LENGTH = 20000;

const THEME_SETTINGS = new Set(['system', 'dark', 'light']);
const SIDEBAR_BEHAVIOR_SETTINGS = new Set(['auto', 'restore', 'new']);
const SIDE_PANEL_SCOPE_SETTINGS = new Set(['remembered_tabs', 'global']);

/**
 * Strict toggle coercion: only real booleans (and their string forms) count.
 * A loose `payload !== false` would persist the string "false" as enabled.
 */
export function normalizeToggleEnabled(value) {
    if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
    return value === true;
}

export function normalizeThemeSetting(value, fallback = 'system') {
    return THEME_SETTINGS.has(value) ? value : fallback;
}

export function normalizeLanguageSetting(value, fallback = 'system') {
    const language = typeof value === 'string' ? value.trim() : '';
    return language || fallback;
}

export function normalizeSidebarBehaviorSetting(value) {
    return SIDEBAR_BEHAVIOR_SETTINGS.has(value) ? value : 'auto';
}

export function normalizeSidePanelScopeSetting(value) {
    return SIDE_PANEL_SCOPE_SETTINGS.has(value) ? value : DEFAULT_SIDE_PANEL_SCOPE;
}

export function normalizeBlacklistSetting(value) {
    const text = typeof value === 'string' ? value : '';
    return text.length > MAX_BLACKLIST_LENGTH ? text.slice(0, MAX_BLACKLIST_LENGTH) : text;
}

export function normalizeAccountIndicesSetting(value) {
    if (typeof value === 'string' && value) return value;
    if (typeof value === 'number' && Number.isInteger(value)) return String(value);
    return '0';
}

// Both settings pages accept the same save actions. Keep the storage keys and coercions together.
export function createSettingsStorageUpdate(action, payload) {
    switch (action) {
        case 'SAVE_SHORTCUTS':
            return { geminiShortcuts: normalizeShortcutDefaults(payload) };
        case 'SAVE_THEME':
            return { geminiTheme: normalizeThemeSetting(payload) };
        case 'SAVE_LANGUAGE':
            return { geminiLanguage: normalizeLanguageSetting(payload) };
        case 'SAVE_TEXT_SELECTION':
            return { geminiTextSelectionEnabled: normalizeToggleEnabled(payload) };
        case 'SAVE_TEXT_SELECTION_BLACKLIST':
            return { geminiTextSelectionBlacklist: normalizeBlacklistSetting(payload) };
        case 'SAVE_CUSTOM_SELECTION_TOOLS':
            return { [CUSTOM_SELECTION_TOOLS_STORAGE_KEY]: normalizeCustomSelectionTools(payload) };
        case 'SAVE_IMAGE_TOOLS':
            return { geminiImageToolsEnabled: normalizeToggleEnabled(payload) };
        case 'SAVE_IMAGE_TOOLS_BLACKLIST':
            return { geminiImageToolsBlacklist: normalizeBlacklistSetting(payload) };
        case 'SAVE_GENERATED_IMAGE_WATERMARK_REMOVAL':
            return { geminiGeneratedImageWatermarkRemovalEnabled: normalizeToggleEnabled(payload) };
        case 'SAVE_SIDEBAR_BEHAVIOR':
            return { geminiSidebarBehavior: normalizeSidebarBehaviorSetting(payload) };
        case 'SAVE_SIDE_PANEL_SCOPE':
            return { geminiSidePanelScope: normalizeSidePanelScopeSetting(payload) };
        case 'SAVE_ACCOUNT_INDICES':
            return { geminiAccountIndices: normalizeAccountIndicesSetting(payload) };
        case 'SAVE_CONTEXT_SETTINGS':
            return {
                geminiContextMode: payload?.mode === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE,
                geminiContextRecentTurns: normalizeContextRecentTurns(payload?.recentTurns),
            };
        case 'SAVE_CONNECTION_SETTINGS':
            return createConnectionStorageUpdate(payload);
        default:
            return null;
    }
}
