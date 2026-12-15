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

// Normalize the same fields in both the sandbox (for comparison) and the
// extension page (before writing). Only the chat picker owns web thinking.
export function createSettingsFormUpdate({ general, context, connection }) {
    const update = {
        ...createSettingsStorageUpdate('SAVE_THEME', general.theme),
        ...createSettingsStorageUpdate('SAVE_LANGUAGE', general.language),
        ...createSettingsStorageUpdate('SAVE_SHORTCUTS', general.shortcuts),
        ...createSettingsStorageUpdate('SAVE_TEXT_SELECTION', general.textSelectionEnabled),
        ...createSettingsStorageUpdate(
            'SAVE_TEXT_SELECTION_BLACKLIST',
            general.textSelectionBlacklist
        ),
        ...createSettingsStorageUpdate('SAVE_CUSTOM_SELECTION_TOOLS', general.customSelectionTools),
        ...createSettingsStorageUpdate('SAVE_IMAGE_TOOLS', general.imageToolsEnabled),
        ...createSettingsStorageUpdate('SAVE_IMAGE_TOOLS_BLACKLIST', general.imageToolsBlacklist),
        ...createSettingsStorageUpdate(
            'SAVE_GENERATED_IMAGE_WATERMARK_REMOVAL',
            general.generatedImageWatermarkRemovalEnabled
        ),
        ...createSettingsStorageUpdate('SAVE_ACCOUNT_INDICES', general.accountIndices),
        ...createSettingsStorageUpdate('SAVE_SIDEBAR_BEHAVIOR', general.sidebarBehavior),
        ...createSettingsStorageUpdate('SAVE_SIDE_PANEL_SCOPE', general.sidePanelScope),
        ...createSettingsStorageUpdate('SAVE_CONTEXT_SETTINGS', context),
        ...(connection && createConnectionStorageUpdate(connection)),
    };
    delete update.geminiWebThinkingLevel;
    return update;
}

// Each tool or server is edited as a unit. IDs left over from the original
// form are local deletions and must be included in the change set.
export function changedRowIds(base, draft) {
    const remaining = new Map(base.map((row) => [row.id, row]));
    const changes = [];
    for (const row of draft) {
        const previous = remaining.get(row.id);
        if (JSON.stringify(previous) !== JSON.stringify(row)) changes.push(row.id);
        remaining.delete(row.id);
    }
    for (const deletedId of remaining.keys()) changes.push(deletedId);
    return changes;
}

export function mergeSettingsRows(incoming, draft, changedIds) {
    if (!Array.isArray(incoming) || !Array.isArray(changedIds)) return draft;
    // Legacy servers without IDs have no stable identity until first saved.
    if (incoming.some((row) => !row?.id)) return draft;
    const changed = new Set(changedIds);
    const pending = new Map();
    draft.forEach((row) => {
        if (changed.has(row.id)) pending.set(row.id, row);
    });

    // Keep storage order and edits from other windows. A changed ID missing
    // from the draft was deleted here. New rows are appended in draft order.
    const merged = [];
    for (const row of incoming) {
        if (!changed.has(row.id)) {
            merged.push(row);
        } else if (pending.has(row.id)) {
            merged.push(pending.get(row.id));
            pending.delete(row.id);
        }
    }
    for (const row of pending.values()) merged.push(row);
    return merged;
}
