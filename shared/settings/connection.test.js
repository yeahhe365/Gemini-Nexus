import { describe, expect, it } from 'vitest';
import {
    CONNECTION_STORAGE_KEYS,
    createConnectionSettingsPayload,
    createConnectionStorageUpdate,
    createDefaultMcpServer,
    getConnectionProvider,
    getDefaultMcpUrlForTransport,
    getSelectedModelForProvider,
} from './connection.js';

describe('connection settings helpers', () => {
    it('builds the default connection payload used by sidepanel restore messages', () => {
        expect(createConnectionSettingsPayload({})).toEqual({
            provider: 'web',
            useOfficialApi: false,
            selectedModel: 'auto',
            webSelectedModel: 'auto',
            officialSelectedModel: 'gemini-4-hydrogen',
            webThinkingLevel: 'minimal',
            webTemporaryChat: false,
            openaiSelectedModel: '',
            officialBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            apiKey: '',
            officialModel:
                'gemini-4-hydrogen, gemini-4-neon, gemini-4-carbon, gemini-3.5-flash-lite',
            thinkingLevel: 'low',
            officialWebSearch: false,
            openaiBaseUrl: '',
            openaiApiKey: '',
            openaiModel: '',
            openaiThinkingLevel: 'low',
            openaiUseResponsesApi: false,
            openaiWebSearch: false,
            dedicatedApiProviders: {
                openai_official: {
                    provider: 'openai_official',
                    baseUrl: 'https://api.openai.com/v1',
                    apiKey: '',
                    model: 'gpt-6.1-terra, gpt-6.2-sol, gpt-6.3-astra, gpt-6.2-astra, gpt-6-luna',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
                deepseek: {
                    provider: 'deepseek',
                    baseUrl: 'https://api.deepseek.com',
                    apiKey: '',
                    model: 'deepseek-flash, deepseek-v4-pro',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
                openrouter: {
                    provider: 'openrouter',
                    baseUrl: 'https://openrouter.ai/api/v1',
                    apiKey: '',
                    model: 'openai/gpt-6.1-terra, openai/gpt-6.2-sol, openai/gpt-6.3-astra, google/gemini-4-neon, anthropic/claude-sonnet-5.6, anthropic/claude-opus-5.6, deepseek/deepseek-v4.1-flash-1214, qwen/qwen4-max, z-ai/glm-5.4',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
                dashscope: {
                    provider: 'dashscope',
                    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                    apiKey: '',
                    model: 'qwen4-max, qwen4-35b-a3b, qwen3.8-flash, qwen3.8-max, qwen3.7-plus',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
                anthropic: {
                    provider: 'anthropic',
                    baseUrl: 'https://api.anthropic.com/v1',
                    apiKey: '',
                    model: 'claude-sonnet-5-6, claude-opus-5-6, claude-haiku-5-5, claude-fable-5-2',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
                zhipu: {
                    provider: 'zhipu',
                    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
                    apiKey: '',
                    model: 'glm-5.4, glm-5.3-flash, glm-5.3-flashx, glm-5.3, glm-5.2',
                    selectedModel: '',
                    thinkingLevel: 'low',
                    webSearch: false,
                    providerRouting: '',
                },
            },
            mcpEnabled: false,
            mcpTransport: 'streamable-http',
            mcpServerUrl: 'http://127.0.0.1:3006/mcp',
            mcpServers: null,
            mcpActiveServerId: null,
        });
    });

    it('preserves OpenAI-specific selected model and legacy web-search fallback behavior', () => {
        const payload = createConnectionSettingsPayload(
            {
                geminiProvider: 'openai',
                geminiModel: 'gemini-3-flash',
                geminiOpenaiSelectedModel: 'gpt-5',
                geminiOpenaiModel: 'gpt-4.1, gpt-5',
                openaiWebSearchMode: 'chat',
            },
            { includeLegacyFallbacks: true }
        );

        expect(payload.provider).toBe('openai');
        expect(payload.selectedModel).toBe('gpt-5');
        expect(payload.openaiModel).toBe('gpt-4.1, gpt-5');
        expect(payload.openaiUseResponsesApi).toBe(false);
        expect(payload.openaiWebSearch).toBe(true);
    });

    it('normalizes provider and selected model fallback values', () => {
        expect(getConnectionProvider({ geminiUseOfficialApi: true })).toBe('official');
        expect(getConnectionProvider({})).toBe('web');
        expect(getSelectedModelForProvider({}, 'openai')).toBe('openai_custom');
        expect(getSelectedModelForProvider({}, 'deepseek')).toBe('deepseek-flash');
        expect(getSelectedModelForProvider({}, 'web')).toBe('auto');
    });

    it('declares the storage keys needed for connection restore', () => {
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiProvider');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiWebSelectedModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiOfficialSelectedModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiWebThinkingLevel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiWebTemporaryChat');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiOpenaiSelectedModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiDeepseekApiKey');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiOpenrouterProviderRouting');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiDashscopeSelectedModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiAnthropicSelectedModel');
        expect(CONNECTION_STORAGE_KEYS).toContain('geminiMcpServers');
    });

    it('creates a shared storage update for connection saves', () => {
        expect(
            createConnectionStorageUpdate({
                provider: 'openai',
                webThinkingLevel: 'minimal',
                webTemporaryChat: true,
                openaiBaseUrl: 'https://api.example.test/v1',
                openaiApiKey: 'sk-test',
                openaiModel: 'gpt-5',
                openaiUseResponsesApi: true,
                openaiWebSearch: true,
                dedicatedApiProviders: {
                    deepseek: {
                        baseUrl: 'https://api.deepseek.com',
                        apiKey: 'deepseek-key',
                        model: 'deepseek-v4-pro',
                        selectedModel: 'deepseek-v4-pro',
                        thinkingLevel: 'high',
                    },
                },
                mcpEnabled: true,
                mcpServers: [{ id: 'srv', url: 'http://localhost/mcp' }],
                mcpActiveServerId: 'srv',
            })
        ).toEqual(
            expect.objectContaining({
                geminiProvider: 'openai',
                geminiUseOfficialApi: false,
                geminiWebThinkingLevel: 'minimal',
                geminiWebTemporaryChat: true,
                geminiOpenaiBaseUrl: 'https://api.example.test/v1',
                geminiOpenaiApiKey: 'sk-test',
                geminiOpenaiModel: 'gpt-5',
                geminiOpenaiUseResponsesApi: true,
                geminiOpenaiWebSearch: true,
                geminiDeepseekApiKey: 'deepseek-key',
                geminiDeepseekSelectedModel: 'deepseek-v4-pro',
                geminiDeepseekThinkingLevel: 'high',
                geminiMcpEnabled: true,
                geminiMcpTransport: 'streamable-http',
                geminiMcpServerUrl: '',
                geminiMcpServers: [{ id: 'srv', url: 'http://localhost/mcp' }],
                geminiMcpActiveServerId: 'srv',
            })
        );
    });

    it('restores independent Web and official choices over the old shared key', () => {
        const stored = {
            geminiModel: 'argon',
            geminiWebSelectedModel: '8c46e95b1a07cecc',
            geminiOfficialSelectedModel: 'gemini-4-neon',
        };
        expect(getSelectedModelForProvider(stored, 'web')).toBe('auto');
        expect(getSelectedModelForProvider(stored, 'official')).toBe('gemini-4-neon');
        const update = createConnectionStorageUpdate(createConnectionSettingsPayload(stored));
        expect(update.geminiWebSelectedModel).toBe('auto');
        expect(update.geminiOfficialSelectedModel).toBe('gemini-4-neon');
        expect(update).not.toHaveProperty('geminiModel');
    });

    it('accepts a valid legacy model only within each provider’s list', () => {
        const stored = {
            geminiModel: 'custom-b',
            geminiOfficialModel: 'custom-a, custom-b',
            geminiOpenaiModel: 'compatible-a, compatible-b',
        };
        expect(getSelectedModelForProvider(stored, 'official')).toBe('custom-b');
        expect(getSelectedModelForProvider(stored, 'openai')).toBe('compatible-a');
        expect(getSelectedModelForProvider(stored, 'web')).toBe('auto');
        expect(getSelectedModelForProvider({ geminiModel: 'cf41b0e0dd7d53e5' }, 'web')).toBe(
            'auto'
        );
    });

    it('uses the first configured ID after a saved API selection was removed', () => {
        const stored = {
            geminiModel: 'still-legacy',
            geminiOfficialModel: ' , custom-a, still-legacy',
            geminiOfficialSelectedModel: 'removed',
            geminiOpenaiModel: 'compatible-a, still-legacy',
            geminiOpenaiSelectedModel: 'removed',
            geminiDeepseekModel: 'private-a, private-b',
            geminiDeepseekSelectedModel: 'removed',
        };
        expect(getSelectedModelForProvider(stored, 'official')).toBe('custom-a');
        expect(getSelectedModelForProvider(stored, 'openai')).toBe('compatible-a');
        expect(getSelectedModelForProvider(stored, 'deepseek')).toBe('private-a');
        const data = createConnectionSettingsPayload(stored);
        expect(data.officialSelectedModel).toBe('custom-a');
        expect(data.openaiSelectedModel).toBe('compatible-a');
        expect(data.dedicatedApiProviders.deepseek.selectedModel).toBe('private-a');
    });

    it('creates default MCP server data and transport-specific URLs', () => {
        expect(createDefaultMcpServer('srv_test')).toEqual({
            id: 'srv_test',
            name: 'Local Proxy',
            transport: 'streamable-http',
            url: 'http://127.0.0.1:3006/mcp',
            headers: {},
            enabled: true,
            toolMode: 'all',
            enabledTools: [],
        });
        expect(getDefaultMcpUrlForTransport('ws')).toBe('ws://127.0.0.1:3006/mcp');
        expect(getDefaultMcpUrlForTransport('streamable-http')).toBe('http://127.0.0.1:3006/mcp');
        expect(getDefaultMcpUrlForTransport('sse')).toBe('http://127.0.0.1:3006/sse');
    });

    it('uses the shared readable ID factory for default MCP server IDs', () => {
        const server = createDefaultMcpServer();

        expect(server.id).toMatch(/^srv_[A-Z0-9-]+$/);
        expect(server.id).not.toMatch(/^srv_\d+$/);
    });

    it('updates an unchanged 5.7 Gemini list and keeps the Carbon choice after saving', () => {
        const storage = {
            geminiProvider: 'official',
            geminiOfficialModel:
                'gemini-4-hydrogen,gemini-4-argon, gemini-4-carbon, gemini-3.5-flash-lite',
            geminiModel: 'gemini-4-argon',
        };
        const data = createConnectionSettingsPayload(storage);
        expect(data.officialModel).toContain('gemini-4-neon');
        expect(data.officialModel).not.toContain('argon');
        expect(data.selectedModel).toBe('gemini-4-carbon');
        expect(
            createConnectionSettingsPayload({ ...storage, ...createConnectionStorageUpdate(data) })
                .selectedModel
        ).toBe('gemini-4-carbon');
        expect(storage.geminiModel).toBe('gemini-4-argon');
    });

    it('leaves a reordered Gemini list and a custom Gemini endpoint unchanged', () => {
        const reordered =
            'gemini-4-argon, gemini-4-hydrogen, gemini-4-carbon, gemini-3.5-flash-lite';
        const old = 'gemini-4-hydrogen, gemini-4-argon, gemini-4-carbon, gemini-3.5-flash-lite';
        for (const [geminiOfficialModel, geminiOfficialBaseUrl] of [
            [reordered, ''],
            [old, 'https://gateway.example/v1beta'],
        ]) {
            const restored = createConnectionSettingsPayload({
                geminiProvider: 'official',
                geminiOfficialModel,
                geminiOfficialBaseUrl,
                geminiModel: 'gemini-4-argon',
            });
            expect(restored.officialModel).toBe(geminiOfficialModel);
            expect(restored.selectedModel).toBe('gemini-4-argon');
        }
    });

    it('updates all saved defaults without replacing a still available explicit selection', () => {
        const saved = {
            geminiOpenaiOfficialModel: 'gpt-5.6-terra, gpt-5.6-sol, gpt-5.6-luna, gpt-6-astra',
            geminiOpenaiOfficialSelectedModel: 'gpt-5.6-luna',
            geminiDeepseekModel:
                'deepseek-v4-pro, deepseek-v4-flash, deepseek-reasoner, deepseek-chat',
            geminiDeepseekSelectedModel: 'deepseek-chat',
            geminiOpenrouterModel:
                'openai/gpt-5.6-terra, anthropic/claude-sonnet-5, deepseek/deepseek-v4-flash',
            geminiDashscopeModel:
                'qwen3.8-max, qwen3.8-flash-next, qwen3.7-max, qwen3-vl-plus, qwq-plus',
            geminiDashscopeSelectedModel: 'qwq-plus',
            geminiAnthropicModel:
                'claude-sonnet-5, claude-opus-5, claude-fable-5-1, claude-haiku-4-5',
            geminiAnthropicSelectedModel: 'claude-opus-5',
            geminiZhipuModel: 'glm-5.3, glm-5.2, glm-5.1, glm-5',
        };
        const next = createConnectionSettingsPayload(saved);
        const defaults = createConnectionSettingsPayload({}).dedicatedApiProviders;
        const providers = next.dedicatedApiProviders;
        for (const [provider, settings] of Object.entries(providers)) {
            expect(settings.model).toContain(defaults[provider].model);
            const ids = settings.model.split(', ');
            expect(new Set(ids).size).toBe(ids.length);
            if (settings.selectedModel) expect(ids).toContain(settings.selectedModel);
        }
        expect(providers.anthropic.selectedModel).toBe('claude-opus-5');
        expect(providers.openai_official.selectedModel).toBe('gpt-5.6-luna');
        expect(providers.deepseek.selectedModel).toBe('deepseek-flash');
        expect(providers.dashscope.selectedModel).toBe('qwen3.8-flash');
        expect(
            createConnectionSettingsPayload(createConnectionStorageUpdate(next))
                .dedicatedApiProviders
        ).toEqual(providers);
    });

    it('leaves third-party endpoints, compatible IDs, and partial lists alone', () => {
        const deepseek = 'deepseek-v4-pro, deepseek-v4-flash, deepseek-reasoner, deepseek-chat';
        const data = createConnectionSettingsPayload({
            geminiDeepseekModel: deepseek,
            geminiDeepseekSelectedModel: 'deepseek-chat',
            geminiDeepseekBaseUrl: 'https://gateway.example',
            geminiOpenaiModel: 'custom, gpt-5.6-terra',
            geminiDashscopeModel: 'qwq-plus, my-model',
        });
        expect(data.dedicatedApiProviders.deepseek).toMatchObject({
            model: deepseek,
            selectedModel: 'deepseek-chat',
            baseUrl: 'https://gateway.example',
        });
        expect(data.dedicatedApiProviders.dashscope.model).toBe('qwq-plus, my-model');
        expect(data.openaiModel).toBe('custom, gpt-5.6-terra');
    });
    it('adds the 5.6 Claude presets while keeping a previously chosen 5.5 model', () => {
        const saved = {
            geminiAnthropicModel:
                'claude-sonnet-5-5, claude-opus-5-5, claude-haiku-5-5, claude-fable-5-2',
            geminiAnthropicSelectedModel: 'claude-opus-5-5',
            geminiOpenrouterModel:
                'openai/gpt-6.1-terra, openai/gpt-6.2-sol, openai/gpt-6.3-astra, google/gemini-4-neon, anthropic/claude-sonnet-5.5, anthropic/claude-opus-5.5, deepseek/deepseek-v4.1-flash-1017, qwen/qwen4-max, z-ai/glm-5.4',
            geminiOpenrouterSelectedModel: 'anthropic/claude-sonnet-5.5',
        };
        const next = createConnectionSettingsPayload(saved).dedicatedApiProviders;
        expect(next.anthropic).toMatchObject({
            model: 'claude-sonnet-5-6, claude-opus-5-6, claude-haiku-5-5, claude-fable-5-2, claude-opus-5-5',
            selectedModel: 'claude-opus-5-5',
        });
        expect(next.openrouter.model).toContain(
            'anthropic/claude-sonnet-5.6, anthropic/claude-opus-5.6, deepseek/deepseek-v4.1-flash-1214'
        );
        expect(next.openrouter.model.endsWith(', anthropic/claude-sonnet-5.5')).toBe(true);
        expect(next.openrouter.selectedModel).toBe('anthropic/claude-sonnet-5.5');
        expect(
            createConnectionSettingsPayload(
                createConnectionStorageUpdate({ dedicatedApiProviders: next })
            ).dedicatedApiProviders
        ).toEqual(next);
    });
});
