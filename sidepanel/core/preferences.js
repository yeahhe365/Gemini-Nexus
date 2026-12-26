import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
} from '../../shared/config/constants.js';
import { CUSTOM_SELECTION_TOOLS_STORAGE_KEY } from '../../shared/settings/selection_tools.js';
import { getRuntimeLastErrorMessage } from '../../shared/logging/runtime_error.js';

// Startup, storage changes and explicit GET requests share the same defaults.
export const CONTEXT_PREFERENCE = {
    request: 'GET_CONTEXT_SETTINGS',
    action: 'RESTORE_CONTEXT_SETTINGS',
    label: 'context settings',
    keys: ['geminiContextMode', 'geminiContextRecentTurns'],
    read: (data) => ({
        mode: data.geminiContextMode || DEFAULT_CONTEXT_MODE,
        recentTurns: data.geminiContextRecentTurns || DEFAULT_CONTEXT_RECENT_TURNS,
    }),
};

export const PANEL_PREFERENCES = [
    {
        request: 'GET_TEXT_SELECTION',
        action: 'RESTORE_TEXT_SELECTION',
        label: 'text selection setting',
        keys: ['geminiTextSelectionEnabled'],
        read: (data) => data.geminiTextSelectionEnabled !== false,
    },
    {
        request: 'GET_TEXT_SELECTION_BLACKLIST',
        action: 'RESTORE_TEXT_SELECTION_BLACKLIST',
        label: 'text selection blacklist',
        keys: ['geminiTextSelectionBlacklist'],
        read: (data) => data.geminiTextSelectionBlacklist || '',
    },
    {
        request: 'GET_CUSTOM_SELECTION_TOOLS',
        action: 'RESTORE_CUSTOM_SELECTION_TOOLS',
        label: 'custom selection tools',
        keys: [CUSTOM_SELECTION_TOOLS_STORAGE_KEY],
        read(data) {
            const tools = data[CUSTOM_SELECTION_TOOLS_STORAGE_KEY];
            return Array.isArray(tools) ? tools : [];
        },
    },
    {
        request: 'GET_IMAGE_TOOLS',
        action: 'RESTORE_IMAGE_TOOLS',
        label: 'image tools setting',
        keys: ['geminiImageToolsEnabled'],
        read: (data) => data.geminiImageToolsEnabled !== false,
    },
    {
        request: 'GET_IMAGE_TOOLS_BLACKLIST',
        action: 'RESTORE_IMAGE_TOOLS_BLACKLIST',
        label: 'image tools blacklist',
        keys: ['geminiImageToolsBlacklist'],
        read: (data) => data.geminiImageToolsBlacklist || '',
    },
    {
        request: 'GET_GENERATED_IMAGE_WATERMARK_REMOVAL',
        action: 'RESTORE_GENERATED_IMAGE_WATERMARK_REMOVAL',
        label: 'generated image watermark removal setting',
        keys: ['geminiGeneratedImageWatermarkRemovalEnabled'],
        read: (data) => data.geminiGeneratedImageWatermarkRemovalEnabled !== false,
    },
    {
        request: 'GET_ACCOUNT_INDICES',
        action: 'RESTORE_ACCOUNT_INDICES',
        label: 'account indices',
        keys: ['geminiAccountIndices'],
        read: (data) => data.geminiAccountIndices || '0',
    },
];

const requests = new Map(
    [CONTEXT_PREFERENCE, ...PANEL_PREFERENCES].map((pref) => [pref.request, pref])
);

export function createRestoreMessage({ action, read }, data) {
    return { action, payload: read(data) };
}

export function restoreRequestedPreference(action, frame) {
    const pref = requests.get(action);
    if (!pref) return false;

    chrome.storage.local.get(pref.keys, (result) => {
        const errorMessage = getRuntimeLastErrorMessage();
        if (errorMessage) {
            console.warn(`[Gemini Nexus] Failed to restore ${pref.label}:`, errorMessage);
            return;
        }
        frame.postMessage(createRestoreMessage(pref, result || {}));
    });
    return true;
}
