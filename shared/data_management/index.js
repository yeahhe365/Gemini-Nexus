import {
    CONNECTION_STORAGE_KEYS,
    getConnectionProvider,
    isMcpServerConfig,
} from '../settings/connection.js';
import { DEDICATED_API_SECRET_STORAGE_KEYS } from '../settings/dedicated_providers.js';
import { CUSTOM_SELECTION_TOOLS_STORAGE_KEY } from '../settings/selection_tools.js';

const HISTORY_EXPORT_TYPE = 'GeminiNexus-History';
const SETTINGS_EXPORT_TYPE = 'GeminiNexus-Settings';
const DATA_EXPORT_VERSION = 1;

export const HISTORY_STORAGE_KEYS = ['geminiSessions', 'geminiGroups'];

export const SETTINGS_STORAGE_KEYS = [
    'geminiShortcuts',
    'geminiTheme',
    'geminiLanguage',
    'geminiTextSelectionEnabled',
    'geminiTextSelectionBlacklist',
    CUSTOM_SELECTION_TOOLS_STORAGE_KEY,
    'geminiImageToolsEnabled',
    'geminiImageToolsBlacklist',
    'geminiGeneratedImageWatermarkRemovalEnabled',
    'geminiSidebarBehavior',
    'geminiSidePanelScope',
    'geminiAccountIndices',
    'geminiContextMode',
    'geminiContextRecentTurns',
    'geminiSidebarExpanded',
    'geminiToolbarProvider',
    'geminiToolbarModel',
    'geminiToolbarWebSelectedModel',
    'geminiToolbarOfficialSelectedModel',
    'geminiToolbarOpenaiSelectedModel',
    'geminiTranslationTargets',
    'gemini_nexus_window_size',
    ...CONNECTION_STORAGE_KEYS,
];

const SETTINGS_STORAGE_KEY_SET = new Set(SETTINGS_STORAGE_KEYS);
const SECRET_STORAGE_KEYS = new Set([
    'geminiApiKey',
    'geminiOpenaiApiKey',
    ...DEDICATED_API_SECRET_STORAGE_KEYS,
]);

function cloneJsonSafe(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

function isSensitiveDataKey(name) {
    const normalized = String(name || '')
        .trim()
        .toLowerCase();
    if (!normalized) return false;

    return (
        normalized === 'authorization' ||
        normalized === 'proxy-authorization' ||
        normalized.includes('token') ||
        normalized.includes('secret') ||
        normalized.includes('api-key') ||
        normalized.includes('apikey') ||
        normalized.includes('password')
    );
}

function redactHeaders(headers) {
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return {};

    return Object.fromEntries(
        Object.entries(headers).filter(([headerName]) => !isSensitiveDataKey(headerName))
    );
}

function redactMcpServers(servers) {
    if (!Array.isArray(servers)) return [];

    return servers.map((server) => {
        const cloned = cloneJsonSafe(server) || {};
        if (cloned.headers) cloned.headers = redactHeaders(cloned.headers);
        if (cloned.env) cloned.env = {};
        if (cloned.auth && typeof cloned.auth === 'object') {
            cloned.auth = { type: cloned.auth.type };
        }
        return cloned;
    });
}

function sanitizeSessionForExport(session) {
    const cloned = cloneJsonSafe(session) || {};
    cloned.context = null;
    return cloned;
}

export function buildHistoryExportPayload(storageData = {}, exportedAt = new Date().toISOString()) {
    return {
        type: HISTORY_EXPORT_TYPE,
        version: DATA_EXPORT_VERSION,
        exportedAt,
        history: Array.isArray(storageData.geminiSessions)
            ? storageData.geminiSessions.map(sanitizeSessionForExport)
            : [],
        groups: Array.isArray(storageData.geminiGroups)
            ? cloneJsonSafe(storageData.geminiGroups)
            : [],
    };
}

function redactSettingValue(key, value) {
    if (key === 'geminiMcpServers') return redactMcpServers(value);
    return cloneJsonSafe(value);
}

export function buildSettingsExportPayload(
    storageData = {},
    exportedAt = new Date().toISOString()
) {
    const settings = {};

    for (const key of SETTINGS_STORAGE_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(storageData, key)) continue;
        if (SECRET_STORAGE_KEYS.has(key)) continue;

        settings[key] = redactSettingValue(key, storageData[key]);
    }

    return {
        type: SETTINGS_EXPORT_TYPE,
        version: DATA_EXPORT_VERSION,
        exportedAt,
        settings,
    };
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasRecordId(record) {
    return typeof record?.id === 'string' && record.id.trim().length > 0;
}

// Empty lists are valid. Ignore individual malformed entries in an otherwise
// usable backup, but reject lists that would silently lose every record.
function isHistoryList(records) {
    return Array.isArray(records) && (records.length === 0 || records.some(hasRecordId));
}

function isHistoryMessage(message) {
    return isRecord(message) && (message.text == null || typeof message.text === 'string');
}

export function normalizeHistoryImportPayload(payload) {
    const fullHistory = payload?.type === HISTORY_EXPORT_TYPE;
    const singleChat =
        payload?.type === 'GeminiNexus-Chat' && Boolean(payload.session?.messages?.length);
    if (!fullHistory && !singleChat) {
        throw new Error('Invalid Gemini Nexus history import file.');
    }

    const history = singleChat ? [payload.session] : payload.history;
    const groups = singleChat ? [] : (payload.groups ?? []);
    if (!isHistoryList(history) || !isHistoryList(groups)) {
        throw new Error('Invalid Gemini Nexus history import file.');
    }

    const sessions = cloneJsonSafe(history.filter(hasRecordId));
    for (const session of sessions) {
        const { messages } = session;
        // Old backups may contain metadata-only entries. A supplied message list
        // must be safe to render, including image-only and tool responses.
        if (
            messages !== undefined &&
            (!Array.isArray(messages) || !messages.every(isHistoryMessage))
        ) {
            throw new Error('Invalid Gemini Nexus history messages.');
        }
        if (session.context != null) session.context = null;
    }
    return { sessions, groups: cloneJsonSafe(groups.filter(hasRecordId)) };
}

export function normalizeSettingsImportPayload(payload) {
    if (payload?.type !== SETTINGS_EXPORT_TYPE || !isRecord(payload.settings)) {
        throw new Error('Invalid Gemini Nexus settings import file.');
    }
    const servers = payload.settings.geminiMcpServers;
    if (servers !== undefined && (!Array.isArray(servers) || !servers.every(isMcpServerConfig))) {
        throw new Error('Invalid Gemini Nexus MCP server list.');
    }

    const update = {};
    for (const [key, value] of Object.entries(payload.settings)) {
        if (!SETTINGS_STORAGE_KEY_SET.has(key)) continue;
        if (SECRET_STORAGE_KEYS.has(key)) continue;

        update[key] = redactSettingValue(key, value);
    }

    return update;
}

export function mergeImportedRecords(existingRecords, importedRecords, fillMissing) {
    const records = Array.isArray(existingRecords) ? [...existingRecords] : [];
    if (!Array.isArray(importedRecords) || !importedRecords.length) return records;

    // Index both local records and new additions so duplicates in the same
    // backup follow the same rules as a re-import of that backup.
    const positions = new Map();
    records.forEach((record, index) => positions.set(record?.id, index));
    for (const record of importedRecords) {
        if (!hasRecordId(record)) continue;
        const index = positions.get(record.id);
        if (index === undefined) {
            positions.set(record.id, records.length);
            records.push(record);
        } else if (fillMissing) {
            records[index] = fillMissing(records[index], record);
        }
    }
    return records;
}

function fillMissingMessages(saved, imported) {
    if (saved.messages?.length || !imported.messages?.length) return saved;
    // Recover the transcript without undoing local renames, pins or group moves.
    return { ...imported, ...saved, messages: imported.messages };
}

function fillMissingGroupTitle(saved, imported) {
    if (typeof saved.title === 'string' && saved.title.trim()) return saved;
    if (typeof imported.title !== 'string' || !imported.title.trim()) return saved;
    return { ...saved, title: imported.title };
}

export function buildHistoryImportStorageUpdate(payload, stored = {}) {
    const { sessions, groups } = normalizeHistoryImportPayload(payload);
    const deleted = stored.geminiDeletedSessionIds;
    const deletedSessionIds = deleted && typeof deleted === 'object' ? { ...deleted } : {};

    // Only an explicit import may restore previously deleted chats.
    for (const session of sessions) delete deletedSessionIds[session.id];

    return {
        geminiSessions: mergeImportedRecords(stored.geminiSessions, sessions, fillMissingMessages),
        geminiGroups: mergeImportedRecords(stored.geminiGroups, groups, fillMissingGroupTitle),
        geminiDeletedSessionIds: deletedSessionIds,
    };
}

export function buildSettingsImportStorageUpdate(payload) {
    const update = normalizeSettingsImportPayload(payload);
    // A v5.7 backup only has a single Gemini choice for each UI. Restore it
    // for that UI's active Gemini provider, leaving other preferences alone.
    const provider = getConnectionProvider(update);
    for (const [prefix, source] of [
        ['gemini', provider],
        ['geminiToolbar', update.geminiToolbarProvider || provider],
    ]) {
        const legacy = update[`${prefix}Model`];
        if (typeof legacy !== 'string' || !legacy.trim()) continue;
        if (source !== 'official' && source !== 'web') continue;
        const key = `${prefix}${source === 'official' ? 'Official' : 'Web'}SelectedModel`;
        if (!Object.hasOwn(update, key)) update[key] = legacy;
    }
    return update;
}

export function buildDataExportFilename(kind, date = new Date()) {
    const stamp = date.toISOString().slice(0, 10);
    return `gemini-nexus-${kind}-${stamp}.json`;
}
