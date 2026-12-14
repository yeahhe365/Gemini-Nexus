import {
    createWebModelOptionMarkup,
    createWebModelOptions,
} from '../../../shared/models/web_models.js';
import { TemplateIcons } from './icons.js';

const defaultModelLabel = createWebModelOptions()[0]?.label || '';

export const HeaderTemplate = `
    <!-- HEADER -->
    <div class="header">
        <div class="header-left">
            <button id="history-toggle" class="icon-btn" data-i18n-title="toggleHistory" title="Chat History (Alt+H)" aria-label="Chat History (Alt+H)">
                ${TemplateIcons.SIDEBAR_TOGGLE}
            </button>

            <div class="model-select-wrapper">
                <select id="model-select" data-provider="web" class="model-native-select" data-i18n-title="modelSelectTooltip" title="Select Model (Ctrl+M to cycle)" aria-hidden="true" tabindex="-1">
                    ${createWebModelOptionMarkup()}
                </select>
                <button id="model-picker-trigger" class="model-picker-trigger" type="button" role="combobox" data-i18n-title="modelSelectTooltip" title="Select Model (Ctrl+M to cycle)" aria-haspopup="listbox" aria-expanded="false" aria-controls="model-picker-listbox">
                    <span class="model-picker-brand" aria-hidden="true"></span><span class="model-picker-current"><span class="model-picker-family">Gemini </span><span class="model-picker-name">${defaultModelLabel}</span></span>
                </button>
                <button id="web-thinking-toggle" class="web-thinking-toggle" type="button" hidden data-i18n-title="headerThinkingToggleAria" title="Toggle thinking level (Alt+T)" aria-label="Toggle thinking level (Alt+T)" aria-pressed="false">
                    ${TemplateIcons.ZAP}
                    <span class="thinking-label"></span>
                </button>
                <div id="model-picker-menu" class="model-picker-menu" hidden>
                    <div class="model-scope" role="group" data-i18n-title="connectionProvider">
                        <button type="button" id="model-picker-local" aria-controls="model-picker-listbox" aria-pressed="true"><span class="model-picker-provider" id="model-picker-provider" data-i18n="providerWeb">Gemini Web</span></button>
                        <button type="button" id="model-picker-scope" aria-controls="model-picker-listbox" aria-pressed="false" data-i18n="pickerBrowseAll">All models</button>
                    </div>
                    <label class="model-query">
                        ${TemplateIcons.SEARCH}
                        <input id="model-picker-search" type="search" role="combobox" aria-autocomplete="list" aria-controls="model-picker-listbox" aria-expanded="false" data-i18n-placeholder="pickerSearch" data-i18n-title="pickerSearch" autocomplete="off" autocapitalize="off" spellcheck="false">
                        <span id="model-picker-count" aria-live="polite"></span>
                    </label>
                    <div id="model-picker-listbox" class="model-picker-listbox" role="listbox" data-i18n-title="pickerResults"></div>
                    <div id="model-picker-empty" role="status" hidden data-i18n="pickerNoMatches">No models found</div>
                    <div class="model-picker-footer">
                        <button id="model-provider-settings" type="button">${TemplateIcons.SETTINGS}<span data-i18n="modelProviderSettings">Change provider</span></button>
                        <button type="button" id="model-picker-prev" data-i18n-title="pickerPrevious" hidden>${TemplateIcons.CHEVRON_DOWN}</button>
                        <button type="button" id="model-picker-next" data-i18n-title="pickerNext" hidden>${TemplateIcons.CHEVRON_DOWN}</button>
                    </div>
                </div>
            </div>
        </div>

        <div class="header-right">
            <button id="shortcuts-btn" class="icon-btn" type="button" data-i18n-title="keyboardShortcuts" title="Keyboard Shortcuts" aria-label="Keyboard Shortcuts">${TemplateIcons.KEYBOARD}</button>
            <div class="theme-switch" role="group" data-i18n-title="theme" aria-label="Theme">
                <button type="button" data-appearance="system" aria-pressed="true" data-i18n-title="systemDefault">${TemplateIcons.THEME_SYSTEM}</button>
                <button type="button" data-appearance="light" aria-pressed="false" data-i18n-title="light">${TemplateIcons.THEME_LIGHT}</button>
                <button type="button" data-appearance="dark" aria-pressed="false" data-i18n-title="dark">${TemplateIcons.THEME_DARK}</button>
            </div>
            <button id="new-chat-header-btn" class="icon-btn" type="button" data-i18n-title="newChatTooltip" title="New Chat (Alt+N)" aria-label="New Chat">${TemplateIcons.NEW_CHAT}</button>
            <button id="tab-switcher-btn" class="icon-btn" hidden data-i18n-title="selectTabTooltip" title="Select a tab to control" aria-label="Select a tab to control">
                ${TemplateIcons.ACTIVE_TAB}
            </button>
            <button id="open-full-page-btn" class="icon-btn" data-i18n-title="openFullPageTooltip" title="Open in Full Page" aria-label="Open in Full Page">
                ${TemplateIcons.EXTERNAL_OPEN}
            </button>
        </div>
    </div>
`;
