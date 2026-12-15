import {
    DEFAULT_CONTEXT_MODE,
    DEFAULT_SHORTCUTS,
    normalizeContextRecentTurns,
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_OPENAI_MODEL,
    selectConfiguredModel,
    DEFAULT_SIDE_PANEL_SCOPE,
    DEFAULT_THINKING_LEVEL,
} from '../../../shared/config/constants.js';
import {
    getSupportedWebModelValues,
    normalizeWebModel,
} from '../../../shared/models/web_models.js';
import { normalizeWebThinkingLevel } from '../../../shared/models/web_thinking.js';
import { normalizeDedicatedApiSettingsPayload } from '../../../shared/settings/dedicated_providers.js';
import { normalizeOpenAIWebSearchSettings } from '../../../shared/settings/openai.js';
import { normalizeCustomSelectionTools } from '../../../shared/settings/selection_tools.js';

import {
    changedRowIds,
    createSettingsFormUpdate,
} from '../../../shared/settings/save_normalize.js';

export function normalizeAccountIndices(value) {
    const cleaned = String(value || '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d+$/.test(part))
        .join(',');
    return cleaned || '0';
}

function buildGeneralSettingsForSave(formData) {
    return {
        shortcuts: formData.shortcuts,
        textSelectionEnabled: formData.textSelection,
        textSelectionBlacklist: formData.textSelectionBlacklist || '',
        customSelectionTools: normalizeCustomSelectionTools(formData.customSelectionTools),
        imageToolsEnabled: formData.imageTools,
        imageToolsBlacklist: formData.imageToolsBlacklist || '',
        generatedImageWatermarkRemovalEnabled: formData.generatedImageWatermarkRemoval !== false,
        accountIndices: normalizeAccountIndices(formData.accountIndices),
        sidebarBehavior: formData.sidebarBehavior || 'auto',
        sidePanelScope: formData.sidePanelScope || DEFAULT_SIDE_PANEL_SCOPE,
    };
}

export function buildContextSettingsForSave(formData) {
    return {
        mode: formData.contextMode === 'recent' ? 'recent' : DEFAULT_CONTEXT_MODE,
        recentTurns: normalizeContextRecentTurns(formData.contextRecentTurns),
    };
}

// Store only explicit picker choices or replacements for removed IDs. Merely
// saving e.g. a shortcut must not overwrite a newer choice made in another tab.
function resolveModelSelections(connection, previous, pending) {
    const { provider } = connection;
    const changes = [];
    const dedicated = normalizeDedicatedApiSettingsPayload(
        connection.dedicatedApiProviders || previous.dedicatedApiProviders
    );
    const choices = {};
    const select = (id, list, saved, fallback = '') => {
        const requested = pending?.provider === id && provider === id ? pending.model : '';
        const current = saved || (previous.provider === id ? previous.selectedModel : '');
        const preferred = selectConfiguredModel(list, current, fallback);
        const selected =
            requested && selectConfiguredModel(list, requested) === requested
                ? requested
                : preferred;
        if ((requested && selected === requested) || (current && selected !== current)) {
            changes.push(id);
        }
        choices[id] = selected;
        return selected;
    };
    const web =
        previous.webSelectedModel || (previous.provider === 'web' && previous.selectedModel);
    select('web', getSupportedWebModelValues().join(','), normalizeWebModel(web));
    select(
        'official',
        connection.officialModel || DEFAULT_OFFICIAL_MODELS,
        previous.officialSelectedModel
    );
    select('openai', connection.openaiModel, previous.openaiSelectedModel, DEFAULT_OPENAI_MODEL);
    for (const [id, settings] of Object.entries(dedicated)) {
        const saved = previous.dedicatedApiProviders?.[id]?.selectedModel || settings.selectedModel;
        const selected = select(id, settings.model, saved);
        if (saved || changes.includes(id)) settings.selectedModel = selected;
    }
    return {
        selectedModel: choices[provider],
        webSelectedModel: choices.web,
        officialSelectedModel: choices.official,
        openaiSelectedModel: connection.openaiModel ? choices.openai : '',
        dedicatedApiProviders: dedicated,
        modelSelectionChanges: changes,
    };
}

export function buildConnectionSettingsForSave(
    connection,
    previousConnectionData = {},
    pendingModel = null
) {
    const openaiSettings = normalizeOpenAIWebSearchSettings(connection);

    return {
        provider: connection.provider,
        webThinkingLevel: normalizeWebThinkingLevel(previousConnectionData.webThinkingLevel),
        webTemporaryChat: connection.webTemporaryChat === true,
        officialBaseUrl: connection.officialBaseUrl,
        apiKey: connection.apiKey,
        officialModel: connection.officialModel,
        thinkingLevel: connection.thinkingLevel,
        officialWebSearch: connection.officialWebSearch === true,
        openaiBaseUrl: connection.openaiBaseUrl,
        openaiApiKey: connection.openaiApiKey,
        openaiModel: connection.openaiModel,
        ...resolveModelSelections(connection, previousConnectionData, pendingModel),
        openaiThinkingLevel: connection.openaiThinkingLevel || DEFAULT_THINKING_LEVEL,
        openaiUseResponsesApi: openaiSettings.useResponsesApi,
        openaiWebSearch: openaiSettings.webSearch,
        mcpEnabled: connection.mcpEnabled === true,
        mcpTransport: connection.mcpTransport || DEFAULT_MCP_TRANSPORT,
        mcpServerUrl: connection.mcpServerUrl || '',
        mcpServers: Array.isArray(connection.mcpServers) ? connection.mcpServers : [],
        mcpActiveServerId: connection.mcpActiveServerId || null,
    };
}

// Compare values in the same normalized format that both storage bridges write.
// A failed quick save is still dirty even if the form already shows its value.
function findSettingsChanges(baseline, values, unconfirmedPreferences) {
    const changedKeys = Object.keys(values).filter(
        (key) =>
            unconfirmedPreferences.has(key) ||
            JSON.stringify(values[key]) !== JSON.stringify(baseline[key])
    );
    const changedShortcuts = Object.keys(DEFAULT_SHORTCUTS).filter(
        (name) => baseline.geminiShortcuts[name] !== values.geminiShortcuts[name]
    );
    const changedRows = {};
    for (const key of ['geminiCustomSelectionTools', 'geminiMcpServers']) {
        if (changedKeys.includes(key)) changedRows[key] = changedRowIds(baseline[key], values[key]);
    }
    return { changedKeys, changedShortcuts, changedRows };
}

export function buildSettingsSave(formData, current) {
    const general = {
        ...buildGeneralSettingsForSave(formData),
        theme: current.general.theme,
        language: current.general.language,
    };
    const context = buildContextSettingsForSave(formData);
    const connection = buildConnectionSettingsForSave(
        formData.connection,
        current.connection,
        current.pendingModel
    );
    const baseline = createSettingsFormUpdate({
        general: current.general,
        context: current.context,
        connection: {
            ...(current.connectionBaseline || current.connection),
            modelSelectionChanges: [],
        },
    });
    const values = createSettingsFormUpdate({ general, context, connection });
    return {
        general,
        context,
        connection,
        ...findSettingsChanges(baseline, values, current.unconfirmedPreferences),
    };
}
