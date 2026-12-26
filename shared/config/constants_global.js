/**
 * Global configuration constants for Gemini Nexus
 *
 * WHY THIS FILE EXISTS:
 * - Chrome Extension Manifest V3 content_scripts cannot use ES modules
 * - This file must be loaded as a plain script before other _global.js files
 * - Dependencies: web_model_catalog.js and web_thinking_global.js rely on globalThis.GeminiNexusConfig
 *
 * USAGE:
 * - Content scripts: Access via globalThis.GeminiNexusConfig directly
 * - Background/Sandbox/Settings/Panel: Import from './constants.js' (ES module wrapper)
 */
(function () {
    const DEFAULT_SHORTCUTS = Object.freeze({
        quickAsk: 'Alt+Q',
        openPanel: 'Alt+G',
        browserControl: 'Alt+Shift+B',
        ocrCapture: 'Alt+O',
        snipCapture: 'Alt+S',
    });
    const LEGACY_DEFAULT_SHORTCUTS = Object.freeze([
        Object.freeze({
            quickAsk: 'Alt+Q',
            openPanel: 'Alt+G',
            browserControl: 'Alt+Shift+B',
            ocrCapture: 'Alt+O',
        }),
        Object.freeze({
            quickAsk: 'Alt+Q',
            openPanel: 'Alt+G',
            browserControl: 'Ctrl+B',
            ocrCapture: 'Alt+O',
        }),
        Object.freeze({
            quickAsk: 'Ctrl+Q',
            openPanel: 'Alt+G',
            browserControl: 'Ctrl+B',
            ocrCapture: 'Alt+O',
        }),
        Object.freeze({
            quickAsk: 'Ctrl+G',
            openPanel: 'Alt+S',
            browserControl: 'Ctrl+B',
            ocrCapture: 'Alt+O',
        }),
    ]);
    const SHORTCUT_KEYS = Object.freeze(Object.keys(DEFAULT_SHORTCUTS));

    function isShortcutObject(shortcuts) {
        return shortcuts && typeof shortcuts === 'object' && !Array.isArray(shortcuts);
    }

    function isDefaultShortcutValue(key, value) {
        return (
            value === DEFAULT_SHORTCUTS[key] ||
            LEGACY_DEFAULT_SHORTCUTS.some((shortcuts) => value === shortcuts[key])
        );
    }

    function normalizeDefaultShortcutValue(key, value) {
        return isDefaultShortcutValue(key, value) ? DEFAULT_SHORTCUTS[key] : value;
    }

    function normalizeShortcutDefaults(shortcuts) {
        const stored = isShortcutObject(shortcuts) ? shortcuts : {};
        const usesOnlyDefaultValues = SHORTCUT_KEYS.every((key) => {
            if (!Object.prototype.hasOwnProperty.call(stored, key)) return true;
            return isDefaultShortcutValue(key, stored[key]);
        });
        const migrated = { ...stored };

        if (usesOnlyDefaultValues) {
            SHORTCUT_KEYS.forEach((key) => {
                if (Object.prototype.hasOwnProperty.call(migrated, key)) {
                    migrated[key] = normalizeDefaultShortcutValue(key, migrated[key]);
                }
            });
        }

        return { ...DEFAULT_SHORTCUTS, ...migrated };
    }

    const CONTEXT_RECENT_TURNS_LIMITS = Object.freeze({
        MIN: 1,
        MAX: 50,
        DEFAULT: 10,
    });

    function normalizeContextRecentTurns(value) {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed)) return CONTEXT_RECENT_TURNS_LIMITS.DEFAULT;

        return Math.min(
            CONTEXT_RECENT_TURNS_LIMITS.MAX,
            Math.max(CONTEXT_RECENT_TURNS_LIMITS.MIN, parsed)
        );
    }

    // API presets checked 2026-12-26. IDs are scoped to a provider. The first
    // entry is the default. Web modes use a separate catalog.
    const PRESETS = {
        official: {
            'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
            'gemini-4-neon': 'Gemini 4 Neon',
            'gemini-4-carbon': 'Gemini 4 Carbon',
            'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
        },
        openai_official: {
            'gpt-6.1-terra': 'GPT-6.1 Terra',
            'gpt-6.2-sol': 'GPT-6.2 Sol',
            'gpt-6.3-astra': 'GPT-6.3 Astra',
            'gpt-6.2-astra': 'GPT-6.2 Astra',
            'gpt-6-luna': 'GPT-6 Luna',
        },
        deepseek: {
            'deepseek-flash': 'DeepSeek V4.1 Flash',
            'deepseek-v4-pro': 'DeepSeek V4 Pro',
        },
        openrouter: {
            'openai/gpt-6.1-terra': 'GPT-6.1 Terra',
            'openai/gpt-6.2-sol': 'GPT-6.2 Sol',
            'openai/gpt-6.3-astra': 'GPT-6.3 Astra',
            'google/gemini-4-neon': 'Gemini 4 Neon',
            'anthropic/claude-sonnet-5.6': 'Claude Sonnet 5.6',
            'anthropic/claude-opus-5.6': 'Claude Opus 5.6',
            'deepseek/deepseek-v4.1-flash-1214': 'DeepSeek V4.1 Flash 1214',
            'qwen/qwen4-max': 'Qwen4 Max',
            'z-ai/glm-5.4': 'GLM-5.4',
        },
        dashscope: {
            'qwen4-max': 'Qwen4 Max',
            'qwen4-35b-a3b': 'Qwen4 35B A3B',
            'qwen3.8-flash': 'Qwen3.8 Flash',
            'qwen3.8-max': 'Qwen3.8 Max',
            'qwen3.7-plus': 'Qwen3.7 Plus',
        },
        anthropic: {
            'claude-sonnet-5-6': 'Claude Sonnet 5.6',
            'claude-opus-5-6': 'Claude Opus 5.6',
            'claude-haiku-5-5': 'Claude Haiku 5.5',
            'claude-fable-5-2': 'Claude Fable 5.2',
        },
        zhipu: {
            'glm-5.4': 'GLM-5.4',
            'glm-5.3-flash': 'GLM-5.3 Flash',
            'glm-5.3-flashx': 'GLM-5.3 FlashX',
            'glm-5.3': 'GLM-5.3',
            'glm-5.2': 'GLM-5.2',
        },
    };
    const DEFAULT_OFFICIAL_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

    function modelDefaults(provider) {
        const ids = Object.keys(PRESETS[provider]);
        return { defaultModel: ids[0], defaultModels: ids.join(', ') };
    }
    const officialDefaults = modelDefaults('official');

    function getApiModelLabel(provider, id) {
        const labels = PRESETS[provider];
        return labels && Object.hasOwn(labels, id) ? labels[id] : id;
    }

    // Previous versions saved a full copy of the built-in list on every settings save.
    // Match the entire ordered list at the original endpoint. Never rewrite custom lists.
    const LEGACY_PRESETS = {
        official: [
            'gemini-4-hydrogen, gemini-4-argon, gemini-4-carbon, gemini-3.5-flash-lite',
            'gemini-3.8-flash, gemini-3.5-flash-lite',
            'gemini-3.8-flash, gemini-3.5-flash-lite, gemini-3.1-pro',
        ],
        openai_official: ['gpt-5.6-terra, gpt-5.6-sol, gpt-5.6-luna, gpt-6-astra'],
        deepseek: ['deepseek-v4-pro, deepseek-v4-flash, deepseek-reasoner, deepseek-chat'],
        openrouter: [
            'openai/gpt-5.6-terra, anthropic/claude-sonnet-5, deepseek/deepseek-v4-flash',
            'openai/gpt-5.6-terra, anthropic/claude-sonnet-5, google/gemini-3.1-pro, deepseek/deepseek-v4-flash',
            'openai/gpt-6.1-terra, openai/gpt-6.2-sol, openai/gpt-6.3-astra, google/gemini-4-neon, anthropic/claude-sonnet-5.5, anthropic/claude-opus-5.5, deepseek/deepseek-v4.1-flash-1017, qwen/qwen4-max, z-ai/glm-5.4',
        ],
        dashscope: ['qwen3.8-max, qwen3.8-flash-next, qwen3.7-max, qwen3-vl-plus, qwq-plus'],
        anthropic: [
            'claude-sonnet-5, claude-opus-5, claude-fable-5-1, claude-haiku-4-5',
            'claude-sonnet-5-5, claude-opus-5-5, claude-haiku-5-5, claude-fable-5-2',
        ],
        zhipu: ['glm-5.3, glm-5.2, glm-5.1, glm-5'],
    };
    const SUPERSEDED = {
        official: { 'gemini-4-argon': 'gemini-4-carbon' },
        deepseek: {
            'deepseek-v4-flash': 'deepseek-flash',
            'deepseek-chat': 'deepseek-flash',
            'deepseek-reasoner': 'deepseek-flash',
        },
        dashscope: { 'qwen3.8-flash-next': 'qwen3.8-flash', 'qwq-plus': 'qwen3.8-flash' },
        openrouter: { 'google/gemini-3.1-pro': 'google/gemini-3.1-pro-preview' },
    };

    function resolveApiModels(provider, rawModels, selectedModel = '', baseUrl = '') {
        if (!Object.hasOwn(PRESETS, provider)) return { model: rawModels || '', selectedModel };
        const official = provider === 'official';
        const config = official ? officialDefaults : DEDICATED_API_PROVIDERS[provider];
        const endpoint = official ? DEFAULT_OFFICIAL_BASE_URL : config.defaultBaseUrl;
        const model = rawModels || config.defaultModels;
        if (baseUrl && String(baseUrl).trim().replace(/\/+$/, '') !== endpoint) {
            return { model, selectedModel };
        }
        const previous = LEGACY_PRESETS[provider];
        const normalized = String(rawModels || '')
            .trim()
            .replace(/\s*,\s*/g, ', ');
        if (normalized && !previous.includes(normalized)) {
            // The model and its selection may be saved in different events. Finish
            // upgrading a stale selection after the built-in list was already saved.
            if (Object.hasOwn(SUPERSEDED[provider] || {}, selectedModel)) {
                const replacement = SUPERSEDED[provider][selectedModel];
                const migrated = Object.hasOwn(PRESETS[provider], replacement)
                    ? config.defaultModels
                    : `${config.defaultModels}, ${replacement}`;
                if (normalized === migrated) return { model, selectedModel: replacement };
            }
            return { model, selectedModel };
        }

        // Keep an explicitly chosen, still-supported previous preset selectable.
        const wasPreset =
            selectedModel && previous.some((list) => list.split(', ').includes(selectedModel));
        if (!wasPreset) return { model: config.defaultModels, selectedModel };
        const selected = SUPERSEDED[provider]?.[selectedModel] || selectedModel;
        const ids = Object.keys(PRESETS[provider]);
        if (!ids.includes(selected)) ids.push(selected);
        return { model: ids.join(', '), selectedModel: selected };
    }

    const DEDICATED_API_PROVIDERS = Object.freeze({
        openai_official: Object.freeze({
            id: 'openai_official',
            storagePrefix: 'OpenaiOfficial',
            defaultBaseUrl: 'https://api.openai.com/v1',
            ...modelDefaults('openai_official'),
            modelListUrl: 'https://api.openai.com/v1/models',
            transport: 'openai-responses',
            supportsWebSearch: true,
        }),
        deepseek: Object.freeze({
            id: 'deepseek',
            storagePrefix: 'Deepseek',
            defaultBaseUrl: 'https://api.deepseek.com',
            ...modelDefaults('deepseek'),
            modelListUrl: 'https://api.deepseek.com/models',
            transport: 'openai-chat',
            reasoningAdapter: 'reasoning_effort',
            supportsWebSearch: false,
        }),
        openrouter: Object.freeze({
            id: 'openrouter',
            storagePrefix: 'Openrouter',
            defaultBaseUrl: 'https://openrouter.ai/api/v1',
            ...modelDefaults('openrouter'),
            modelListUrl: 'https://openrouter.ai/api/v1/models',
            transport: 'openai-chat',
            reasoningAdapter: 'openrouter_reasoning',
            supportsProviderRouting: true,
            providerRoutingPlaceholder: '{"order":["openai","anthropic"],"allow_fallbacks":true}',
            headers: Object.freeze({
                'X-Title': 'Gemini Nexus',
            }),
            supportsWebSearch: false,
        }),
        dashscope: Object.freeze({
            id: 'dashscope',
            storagePrefix: 'Dashscope',
            defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            ...modelDefaults('dashscope'),
            transport: 'openai-chat',
            reasoningAdapter: 'dashscope_enable_thinking',
            supportsWebSearch: false,
        }),
        anthropic: Object.freeze({
            id: 'anthropic',
            storagePrefix: 'Anthropic',
            defaultBaseUrl: 'https://api.anthropic.com/v1',
            ...modelDefaults('anthropic'),
            modelListUrl: 'https://api.anthropic.com/v1/models',
            transport: 'anthropic-messages',
            supportsWebSearch: false,
        }),
        zhipu: Object.freeze({
            id: 'zhipu',
            storagePrefix: 'Zhipu',
            defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
            ...modelDefaults('zhipu'),
            transport: 'openai-chat',
            reasoningAdapter: 'zhipu_thinking',
            supportsWebSearch: false,
        }),
    });

    function parseConfiguredModels(models) {
        const ids = String(models || '')
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean);
        return [...new Set(ids)];
    }

    // A deleted model must never win over the first valid entry in the user's list.
    function selectConfiguredModel(models, preferred, fallback = '') {
        const ids = parseConfiguredModels(models);
        return ids.includes(preferred) ? preferred : ids[0] || fallback;
    }

    // Only the model fields used by the toolbar and YouTube summary are needed on pages.
    const API_MODEL_STORAGE_KEYS = Object.freeze([
        'geminiOfficialSelectedModel',
        'geminiOfficialModel',
        'geminiOfficialBaseUrl',
        'geminiOpenaiModel',
        'geminiOpenaiSelectedModel',
        ...Object.values(DEDICATED_API_PROVIDERS).flatMap(({ storagePrefix }) => [
            `gemini${storagePrefix}BaseUrl`,
            `gemini${storagePrefix}Model`,
            `gemini${storagePrefix}SelectedModel`,
        ]),
    ]);

    function getStoredApiModels(stored, provider, toolbar = false) {
        if (provider === 'openai') {
            const model = stored.geminiOpenaiModel || '';
            const saved =
                (toolbar && stored.geminiToolbarOpenaiSelectedModel) ||
                stored.geminiOpenaiSelectedModel ||
                stored.geminiModel;
            return { model, selectedModel: selectConfiguredModel(model, saved, 'openai_custom') };
        }

        // In 5.7 the toolbar and panel each used one key for both Gemini modes.
        // Only consult those legacy values if this provider has no newer choice.
        const official = provider === 'official';
        const prefix = official
            ? 'geminiOfficial'
            : `gemini${DEDICATED_API_PROVIDERS[provider].storagePrefix}`;
        const saved = stored[`${prefix}SelectedModel`] || (official && stored.geminiModel) || '';
        const preferred =
            official && toolbar
                ? stored.geminiToolbarOfficialSelectedModel || stored.geminiToolbarModel || saved
                : saved;
        const resolved = resolveApiModels(
            provider,
            stored[`${prefix}Model`],
            preferred,
            stored[`${prefix}BaseUrl`]
        );
        const fallback = official
            ? officialDefaults.defaultModel
            : DEDICATED_API_PROVIDERS[provider].defaultModel;
        return {
            model: resolved.model,
            selectedModel: selectConfiguredModel(resolved.model, resolved.selectedModel, fallback),
        };
    }

    function supportsModelList(provider) {
        return (
            provider === 'official' ||
            provider === 'openai' ||
            Boolean(DEDICATED_API_PROVIDERS[provider]?.modelListUrl)
        );
    }

    globalThis.GeminiNexusConfig = Object.freeze({
        DEFAULT_SHORTCUTS,
        normalizeShortcutDefaults,
        normalizeContextRecentTurns,
        DEFAULT_PROVIDER: 'web',
        DEFAULT_STORED_GEMINI_MODEL: 'auto',
        DEFAULT_OFFICIAL_MODEL: officialDefaults.defaultModel,
        DEFAULT_OFFICIAL_MODELS: officialDefaults.defaultModels,
        DEFAULT_OFFICIAL_BASE_URL,
        supportsModelList,
        parseConfiguredModels,
        selectConfiguredModel,
        getStoredApiModels,
        resolveApiModels,
        getApiModelLabel,
        DEFAULT_OPENAI_MODEL: 'openai_custom',
        DEFAULT_THINKING_LEVEL: 'low',
        DEFAULT_CONTEXT_MODE: 'summary',
        DEFAULT_CONTEXT_RECENT_TURNS: CONTEXT_RECENT_TURNS_LIMITS.DEFAULT,
        CONTEXT_RECENT_TURNS_LIMITS,
        DEFAULT_SIDE_PANEL_SCOPE: 'remembered_tabs',
        DEFAULT_MCP_TRANSPORT: 'streamable-http',
        DEFAULT_MCP_HTTP_URL: 'http://127.0.0.1:3006/mcp',
        DEFAULT_MCP_SSE_URL: 'http://127.0.0.1:3006/sse',
        DEFAULT_MCP_WS_URL: 'ws://127.0.0.1:3006/mcp',
        DEDICATED_API_PROVIDERS,
        API_MODEL_STORAGE_KEYS,
        DEDICATED_API_PROVIDER_IDS: Object.freeze(Object.keys(DEDICATED_API_PROVIDERS)),
    });
})();
