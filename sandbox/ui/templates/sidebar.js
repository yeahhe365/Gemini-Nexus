import { TemplateIcons } from './icons.js';

const sidebarLogo = new URL('../../../assets/icons/nexus.svg', import.meta.url).href;

const githubButton = `
    <button type="button" class="sidebar-github sidebar-icon-btn" data-i18n-title="chatEmptyTipStar" title="Star on GitHub" aria-label="Star on GitHub">
        ${TemplateIcons.GITHUB}
    </button>`;

export const HistoryIllustration = `
    <svg class="history-illustration" width="96" height="66" viewBox="0 0 96 66" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <ellipse cx="47" cy="58" rx="27" ry="2.5" fill="currentColor" stroke="none" opacity=".09"/>
        <g transform="rotate(9 55 29)">
            <path d="M40 13h26a8 8 0 0 1 8 8v15a8 8 0 0 1-8 8h-2v7l-10-7H40a8 8 0 0 1-8-8V21a8 8 0 0 1 8-8Z" fill="var(--btn-active-bg)"/>
        </g>
        <g transform="rotate(-7 37 35)">
            <path d="M24 21h27a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H33l-10 6v-6a8 8 0 0 1-7-8V29a8 8 0 0 1 8-8Z" fill="var(--bg-elevated)"/>
            <path d="M27 32h21m-21 7h13" stroke-width="2"/>
        </g>
        <path d="M28 5q.7 5.3 6 6-5.3.7-6 6-.7-5.3-6-6 5.3-.7 6-6Z" fill="var(--brand)" stroke="none"/>
        <path d="M78 9l3-4m0 9 5-1M8 43v5m-2.5-2.5h5" stroke="var(--brand)"/>
        <circle cx="81" cy="42" r="1.5" fill="currentColor" stroke="none"/>
    </svg>`;

export const SidebarTemplate = `
    <!-- SIDEBAR -->
    <nav id="history-sidebar" class="sidebar" aria-labelledby="history-sidebar-label">
        <span id="history-sidebar-label" data-i18n="historyDataTitle" hidden>Chat History</span>
        <div class="sidebar-expanded-pane">
            <div class="sidebar-header">
                <button id="sidebar-brand-toggle" class="sidebar-brand" type="button" data-i18n-title="brandToggleHistory" title="Gemini Nexus · Chat History (Alt+H)" aria-label="Gemini Nexus · Chat History (Alt+H)">
                    <img class="sidebar-brand-logo" src="${sidebarLogo}" width="24" height="24" alt="" aria-hidden="true">
                    <span class="sidebar-header-title">Gemini Nexus</span>
                </button>
                <button id="close-sidebar" class="sidebar-icon-btn sidebar-toggle-btn" data-i18n-title="toggleHistory" title="Chat History (Alt+H)" aria-label="Chat History (Alt+H)">
                    ${TemplateIcons.SIDEBAR_TOGGLE}
                </button>
            </div>

            <div class="sidebar-actions">
                <button id="new-chat-sidebar-btn" class="sidebar-action-row" type="button" aria-keyshortcuts="Alt+N">
                    ${TemplateIcons.NEW_CHAT}
                    <span data-i18n="newChat">New Chat</span>
                    <kbd class="sidebar-shortcut">Alt + N</kbd>
                </button>
                <button id="sidebar-search-toggle" aria-controls="sidebar-search-panel" class="sidebar-action-row" data-i18n-title="searchPlaceholder" title="Search for chats">
                    ${TemplateIcons.SEARCH}
                    <span data-i18n="searchPlaceholder">Search for chats</span>
                </button>
                <div id="sidebar-search-panel" class="search-container" hidden>
                    ${TemplateIcons.SEARCH}
                    <input type="text" id="history-search" aria-controls="history-list" data-i18n-title="searchPlaceholder" aria-label="Search for chats" data-i18n-placeholder="searchPlaceholder" autocomplete="off">
                    <button id="history-search-clear" class="search-clear-btn" type="button" data-i18n-title="clearSearch" title="Clear search" aria-label="Clear search">
                        ${TemplateIcons.CLOSE}
                    </button>
                </div>
                <button id="new-group-sidebar-btn" class="sidebar-action-row" data-i18n-title="newGroupTooltip" title="New Group">
                    ${TemplateIcons.NEW_GROUP}
                    <span data-i18n="newGroup">New Group</span>
                </button>
            </div>

            <div class="sidebar-history">
                <div id="history-list" class="history-list"></div>
            </div>

            <div class="sidebar-footer">
                <button id="settings-btn" class="settings-btn">
                    ${TemplateIcons.SETTINGS}
                    <span data-i18n="settings">Settings</span>
                </button>
                ${githubButton}
            </div>
        </div>

        <div class="collapsed-sidebar-rail">
            <button id="collapsed-sidebar-toggle" class="collapsed-sidebar-button sidebar-toggle-btn" data-i18n-title="toggleHistory" title="Chat History (Alt+H)" aria-label="Chat History (Alt+H)">
                ${TemplateIcons.SIDEBAR_TOGGLE}
            </button>
            <div class="collapsed-sidebar-separator"></div>
            <button id="collapsed-new-chat-btn" class="collapsed-sidebar-button" data-i18n-title="newChatTooltip" title="New Chat (Alt+N)" aria-label="New Chat (Alt+N)">
                ${TemplateIcons.NEW_CHAT}
            </button>
            <button id="collapsed-search-btn" class="collapsed-sidebar-button" data-i18n-title="searchPlaceholder" title="Search for chats" aria-label="Search for chats">
                ${TemplateIcons.SEARCH}
            </button>
            <button id="collapsed-recent-chats-btn" class="collapsed-sidebar-button" data-i18n-title="recentChats" title="Recent chats" aria-haspopup="dialog" aria-controls="collapsed-recent-popover" aria-expanded="false" aria-label="Recent chats">
                ${TemplateIcons.HISTORY}
            </button>
            <div class="collapsed-sidebar-spacer"></div>
            ${githubButton}
            <button id="collapsed-settings-btn" class="collapsed-sidebar-button" data-i18n-title="settings" title="Settings" aria-label="Settings">
                ${TemplateIcons.SETTINGS}
            </button>
        </div>
        <div id="collapsed-recent-popover" class="collapsed-recent-popover" role="dialog" data-i18n-title="recentChats" aria-label="Recent chats" hidden></div>
    </nav>
    <div id="sidebar-overlay" class="sidebar-overlay"></div>
`;
