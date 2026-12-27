import { createSettingsHelpButton } from './help_button.js';
import { DEFAULT_MCP_HTTP_URL } from '../../../../shared/config/constants.js';

function modelFields(prefix, placeholder = '') {
    return `
        <div class="setting-field model-editor">
            <div class="model-editor-heading">
                <h4 id="${prefix}-model-heading" data-i18n="pickerResults">Models</h4>
                <button type="button" id="${prefix}-model-selected" aria-pressed="false" aria-controls="${prefix}-model-options" aria-labelledby="${prefix}-model-count ${prefix}-model-filter-label" class="model-editor-selected">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v5l-4 2v-7Z"/></svg>
                    <span id="${prefix}-model-count" role="status"></span>
                    <span id="${prefix}-model-filter-label" class="visually-hidden" data-i18n="modelListSelectedOnly">Show selected models only</span>
                </button>
                <div class="model-editor-actions">
                    <button id="${prefix}-model-undo" class="btn-secondary settings-small-button" type="button" aria-controls="${prefix}-model" hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 4-5 5 5 5M3 9h12a5 5 0 0 1 0 10h-4"/></svg><span data-i18n="modelListUndo">Undo</span></button>
                    ${prefix === 'openai' ? '' : `<button id="${prefix}-add-presets" class="btn-secondary settings-small-button" type="button" aria-controls="${prefix}-model" hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span data-i18n="addModelPresets">Add presets</span></button>`}
                    <button id="${prefix}-refresh-models" class="btn-secondary settings-small-button" type="button" aria-controls="${prefix}-model-options" hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6"/></svg><span data-i18n="refreshModels">Refresh</span></button>
                </div>
            </div>
            <div id="${prefix}-model-list-status" class="settings-muted-text model-editor-notice" role="status" hidden></div>
            <div class="model-editor-browser">
                <label class="model-editor-search" for="${prefix}-model-search">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
                    <span class="visually-hidden" data-i18n="modelListSearch">Search models</span>
                    <input type="search" id="${prefix}-model-search" data-i18n-placeholder="modelListSearch" aria-controls="${prefix}-model-options" autocomplete="off" spellcheck="false">
                </label>
                <div class="model-editor-options" role="group" aria-labelledby="${prefix}-model-heading" id="${prefix}-model-options"></div>
            </div>
            <div class="model-editor-ids">
                <label for="${prefix}-model" data-i18n="modelIdsCommaSeparated">Model IDs (comma separated)</label>
                <textarea rows="1" id="${prefix}-model" class="settings-input settings-full-input" autocapitalize="off" spellcheck="false" ${placeholder}></textarea>
            </div>
            <div data-i18n="modelListDefaults" class="settings-muted-text" id="${prefix}-model-defaults" hidden>Saving an empty list restores the presets.</div>
        </div>`;
}

export const ConnectionSettingsTemplate = `
    <div class="setting-group">
        <div class="setting-panel connection-panel">
            <label class="setting-label" for="provider-select" data-i18n="connectionProvider">Model Provider</label>
            <div class="connection-provider">
                <span id="connection-provider-icon" aria-hidden="true"></span>
                <select id="provider-select" class="settings-input settings-select">
                    <option value="web" data-i18n="providerWeb">Gemini Web</option>
                    <option value="official" data-i18n="providerOfficial">Google Gemini API</option>
                    <option value="openai" data-i18n="providerOpenAI">OpenAI Compatible API</option>
                    <option value="openai_official" data-i18n="providerOpenAIOfficial">OpenAI Official API</option>
                    <option value="deepseek" data-i18n="providerDeepSeek">DeepSeek API</option>
                    <option value="openrouter" data-i18n="providerOpenRouter">OpenRouter API</option>
                    <option value="dashscope" data-i18n="providerDashScope">Qwen / DashScope API</option>
                    <option value="anthropic" data-i18n="providerAnthropic">Anthropic API</option>
                    <option value="zhipu" data-i18n="providerZhipu">Zhipu API</option>
                </select>
            </div>

            <div id="model-review" role="status" hidden>
                <span class="model-review-icon" aria-hidden="true"></span>
                <div><strong></strong><small></small></div>
            </div>

            <div id="web-fields" class="settings-stack settings-section-offset">
                <div class="setting-panel-row">
                    <div class="setting-panel-header">
                        <h5><label for="web-temporary-chat-enabled" data-i18n="webTemporaryChat">Temporary chat</label></h5>
                    </div>
                    <input type="checkbox" id="web-temporary-chat-enabled" class="setting-toggle" />
                </div>
                <div class="settings-muted-text" data-i18n="webModelAvailability">Check the model menu on gemini.google.com for the options available to your account. Your plan and remaining usage determine access.</div>
            </div>

            <div id="api-key-container" class="settings-stack settings-section-offset" hidden>
                <div id="official-fields" class="settings-stack tight" hidden>
                    <div class="connection-credentials">
                        <div class="setting-field">
                            <label for="official-base-url" data-i18n="baseUrl">Base URL</label>
                            <input type="text" id="official-base-url" class="settings-input settings-full-input" data-i18n-placeholder="officialBaseUrlPlaceholder">
                        </div>
                        <div class="setting-field">
                            <label for="api-key-input" data-i18n="apiKey">API Key</label>
                            <input type="password" autocomplete="off" id="api-key-input" class="settings-input settings-full-input" data-i18n-placeholder="apiKeyPlaceholder">
                        </div>
                    </div>
                    ${modelFields('official', 'data-i18n-placeholder="officialModelPlaceholder"')}
                    <div class="setting-field connection-thinking">
                        <label for="thinking-level-select" data-i18n="thinkingLevelGemini3">Thinking Level</label>
                        <select id="thinking-level-select" class="settings-input settings-select">
                            <option value="minimal" data-i18n="thinkingMinimalFlashOnly">Minimal</option>
                            <option value="low" data-i18n="thinkingLowFaster">Low</option>
                            <option value="medium" data-i18n="thinkingMediumBalanced">Medium</option>
                            <option value="high" data-i18n="thinkingHighDeepReasoning">High</option>
                        </select>
                    </div>
                    <div class="setting-panel-row settings-section-offset">
                        <div class="setting-panel-header">
                            <h5><label for="official-web-search-enabled" data-i18n="officialWebSearch">Google Search grounding</label></h5>
                        </div>
                        <input type="checkbox" id="official-web-search-enabled" class="setting-toggle" />
                    </div>
                </div>

                <div id="openai-fields" class="settings-stack tight" hidden>
                    <div class="connection-credentials">
                        <div class="setting-field">
                            <label for="openai-base-url" data-i18n="baseUrl">Base URL</label>
                            <input type="text" id="openai-base-url" class="settings-input settings-full-input" data-i18n-placeholder="baseUrlPlaceholder">
                        </div>
                        <div class="setting-field">
                            <label for="openai-api-key" data-i18n="apiKey">API Key</label>
                            <input type="password" autocomplete="off" id="openai-api-key" class="settings-input settings-full-input" data-i18n-placeholder="apiKeyPlaceholder">
                        </div>
                    </div>
                    ${modelFields('openai', 'data-i18n-placeholder="modelIdPlaceholder"')}
                    <div class="setting-field connection-thinking">
                        <label for="openai-thinking-level-select" data-i18n="thinkingLevel">Thinking Level</label>
                        <select id="openai-thinking-level-select" class="settings-input settings-select">
                            <option value="minimal" data-i18n="thinkingMinimal">Minimal</option>
                            <option value="low" data-i18n="thinkingLow">Low</option>
                            <option value="medium" data-i18n="thinkingMedium">Medium</option>
                            <option value="high" data-i18n="thinkingHigh">High</option>
                        </select>
                    </div>
                    <div class="setting-panel-row settings-section-offset">
                        <div class="setting-panel-header">
                            <h5><label for="openai-use-responses-api" data-i18n="openaiUseResponsesApi">Use Responses API</label></h5>
                        </div>
                        <input type="checkbox" id="openai-use-responses-api" class="setting-toggle" />
                    </div>
                    <div class="setting-panel-row">
                        <div class="setting-panel-header">
                            <h5><label for="openai-web-search-enabled" data-i18n="openaiWebSearch">OpenAI Web search</label></h5>
                        </div>
                        <input type="checkbox" id="openai-web-search-enabled" class="setting-toggle" />
                    </div>
                </div>

                <div id="dedicated-api-fields" class="settings-stack tight" hidden>
                    <div class="connection-credentials">
                        <div class="setting-field">
                            <label for="dedicated-api-base-url" data-i18n="baseUrl">Base URL</label>
                            <input type="text" id="dedicated-api-base-url" class="settings-input settings-full-input" data-i18n-placeholder="baseUrlPlaceholder">
                        </div>
                        <div class="setting-field">
                            <label for="dedicated-api-api-key" data-i18n="apiKey">API Key</label>
                            <input type="password" autocomplete="off" id="dedicated-api-api-key" class="settings-input settings-full-input" data-i18n-placeholder="apiKeyPlaceholder">
                        </div>
                    </div>
                    ${modelFields('dedicated-api')}
                    <div class="setting-field connection-thinking">
                        <label for="dedicated-api-thinking-level-select" data-i18n="thinkingLevel">Thinking Level</label>
                        <select id="dedicated-api-thinking-level-select" class="settings-input settings-select">
                            <option value="minimal" data-i18n="thinkingMinimal">Minimal</option>
                            <option value="low" data-i18n="thinkingLow">Low</option>
                            <option value="medium" data-i18n="thinkingMedium">Medium</option>
                            <option value="high" data-i18n="thinkingHigh">High</option>
                        </select>
                    </div>
                    <div id="dedicated-api-web-search-row" class="setting-panel-row settings-section-offset" hidden>
                        <div class="setting-panel-header">
                            <h5><label for="dedicated-api-web-search-enabled" data-i18n="openaiWebSearch">OpenAI Web search</label></h5>
                        </div>
                        <input type="checkbox" id="dedicated-api-web-search-enabled" class="setting-toggle" />
                    </div>
                    <div id="dedicated-api-provider-routing-row" class="setting-field" hidden>
                        <label for="dedicated-api-provider-routing" data-i18n="providerRouting">Provider Routing (JSON)</label>
                        <textarea id="dedicated-api-provider-routing" class="settings-input settings-full-input settings-monospace-textarea" data-i18n-placeholder="providerRoutingPlaceholder"></textarea>
                    </div>
                </div>
            </div>
        </div>

        <div class="setting-panel">
            <div class="setting-panel-row">
                <div class="setting-panel-header">
                    <h5><label for="mcp-enabled" data-i18n="mcpTools">MCP External Tools</label>${createSettingsHelpButton('mcpToolsDesc')}</h5>
                </div>
                <input type="checkbox" id="mcp-enabled" class="setting-toggle" />
            </div>

            <div id="mcp-fields" class="settings-stack settings-section-offset" hidden>
                <div class="setting-field">
                    <label for="mcp-server-select" data-i18n="mcpActiveServer">Active Server</label>
                    <div class="settings-action-row mcp-server-row">
                        <select id="mcp-server-select" class="settings-input settings-select settings-flex-fill"></select>
                        <div class="mcp-server-actions">
                            <button id="mcp-add-server" class="mcp-icon-btn" type="button" aria-label="Add server" data-i18n-title="mcpAddServer" title="Add">
                                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" stroke-width="1.6" stroke-linecap="round"/></svg>
                            </button>
                            <button id="mcp-remove-server" class="mcp-icon-btn mcp-icon-btn--danger" type="button" aria-label="Remove server" data-i18n-title="mcpRemoveServer" title="Remove">
                                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.2h9M6 4.2V3h4v1.2M5 4.2l.4 7.6h5.2L11 4.2" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 7.2v4M9 7.2v4" stroke-width="1.3" stroke-linecap="round"/></svg>
                            </button>
                        </div>
                    </div>
                </div>

                <div class="setting-field">
                    <label for="mcp-server-name" data-i18n="mcpServerName">Name</label>
                    <input type="text" id="mcp-server-name" class="settings-input settings-full-input" data-i18n-placeholder="mcpServerNamePlaceholder">
                </div>
                <div class="setting-field">
                    <label for="mcp-transport" data-i18n="mcpTransport">Transport</label>
                    <select id="mcp-transport" class="settings-input settings-select">
                        <option value="streamable-http">Streamable HTTP</option>
                        <option value="sse">SSE</option>
                        <option value="ws">WebSocket</option>
                    </select>
                </div>
                <div class="setting-field">
                    <label for="mcp-server-url" data-i18n="mcpServerUrl">URL</label>
                    <div class="mcp-url-row">
                        <input type="text" id="mcp-server-url" class="settings-input settings-full-input" placeholder="${DEFAULT_MCP_HTTP_URL}">
                        <button id="mcp-test-connection" class="btn-secondary mcp-test-btn" type="button" data-i18n="mcpTestConnection">Test</button>
                    </div>
                </div>
                <div class="setting-field">
                    <span class="setting-field-label"><label for="mcp-headers" data-i18n="mcpHeaders">Request Headers (JSON)</label>${createSettingsHelpButton('mcpHeadersDesc')}</span>
                    <textarea id="mcp-headers" class="settings-input settings-full-input settings-monospace-textarea" data-i18n-placeholder="mcpHeadersPlaceholder"></textarea>
                </div>

                <div class="mcp-enabled-row">
                    <div class="setting-panel-header">
                        <h5><label for="mcp-server-enabled" data-i18n="enabled">Server Enabled</label></h5>
                    </div>
                    <input type="checkbox" id="mcp-server-enabled" class="setting-toggle" />
                </div>
                <div id="mcp-test-status" class="settings-muted-text" role="status" aria-live="polite"></div>

                <div class="mcp-tools-fieldset">
                    <div class="mcp-tools-head">
                        <label id="mcp-tool-mode-label" for="mcp-tool-mode" data-i18n="mcpToolMode">Expose Tools</label>
                        <div class="mcp-tools-actions">
                            <select id="mcp-tool-mode" class="settings-input settings-select mcp-tool-mode-select">
                                <option value="all" data-i18n="mcpToolModeAll">All</option>
                                <option value="selected" data-i18n="mcpToolModeSelected">Selected</option>
                            </select>
                            <button id="mcp-refresh-tools" class="btn-secondary mcp-refresh-btn" type="button" data-i18n="mcpRefreshTools">Refresh</button>
                            <div class="mcp-segment" role="group" aria-labelledby="mcp-tool-mode-label">
                                <button id="mcp-enable-all-tools" type="button" data-i18n="mcpEnableAllTools">All</button>
                                <button id="mcp-disable-all-tools" type="button" data-i18n="mcpDisableAllTools">None</button>
                            </div>
                        </div>
                    </div>

                    <input type="text" id="mcp-tool-search" data-i18n-title="mcpToolSearchPlaceholder" title="Search tools" class="settings-input settings-full-input" data-i18n-placeholder="mcpToolSearchPlaceholder">
                    <div id="mcp-tools-summary" class="settings-muted-text mcp-tools-summary"></div>
                    <div id="mcp-tool-list" class="mcp-tool-list"></div>
                </div>
            </div>
        </div>
    </div>`;
