/**
 * ES module wrapper for configuration constants
 *
 * Re-exports from globalThis.GeminiNexusConfig for use in ES module contexts:
 * - Background service worker
 * - Sidepanel and Settings pages
 * - Sandbox iframe
 *
 * For content scripts, import constants_global.js in manifest.json instead.
 */
import './constants_global.js';

export const {
    DEFAULT_SHORTCUTS,
    normalizeShortcutDefaults,
    normalizeContextRecentTurns,
    resolveApiModels,
    parseConfiguredModels,
    selectConfiguredModel,
    getStoredApiModels,
    getApiModelLabel,
    DEFAULT_PROVIDER,
    DEFAULT_STORED_GEMINI_MODEL,
    DEFAULT_OFFICIAL_MODEL,
    DEFAULT_OFFICIAL_MODELS,
    DEFAULT_OFFICIAL_BASE_URL,
    supportsModelList,
    DEFAULT_OPENAI_MODEL,
    DEFAULT_THINKING_LEVEL,
    DEFAULT_CONTEXT_MODE,
    DEFAULT_CONTEXT_RECENT_TURNS,
    CONTEXT_RECENT_TURNS_LIMITS,
    DEFAULT_SIDE_PANEL_SCOPE,
    DEFAULT_MCP_TRANSPORT,
    DEFAULT_MCP_HTTP_URL,
    DEFAULT_MCP_SSE_URL,
    DEFAULT_MCP_WS_URL,
    DEDICATED_API_PROVIDERS,
    DEDICATED_API_PROVIDER_IDS,
} = globalThis.GeminiNexusConfig;
