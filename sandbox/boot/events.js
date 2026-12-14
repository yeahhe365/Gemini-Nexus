import { bindInputEvents } from './input_events.js';
import { bindToolButtonEvents } from './tool_button_events.js';
import { LIVE_ARTIFACT_FOLLOWUP_EVENT } from '../core/live_artifacts.js';

export function bindAppEvents(app, ui, setResizeRef) {
    ['new-chat-header-btn', 'new-chat-sidebar-btn', 'collapsed-new-chat-btn'].forEach(
        (buttonId) => {
            const newChatBtn = document.getElementById(buttonId);
            if (newChatBtn) {
                newChatBtn.addEventListener('click', () => app.handleNewChat());
            }
        }
    );

    document.getElementById('shortcuts-btn')?.addEventListener('click', () => {
        ui.settings.open();
        const shortcuts = document.getElementById('settings-tab-shortcuts');
        shortcuts?.click();
        shortcuts?.focus({ preventScroll: true });
    });
    document.querySelector('.theme-switch')?.addEventListener('click', (event) => {
        const value = event.target.closest('[data-appearance]')?.dataset.appearance;
        const theme = document.getElementById('theme-select');
        if (!theme || !value || theme.value === value) return;
        theme.value = value;
        theme.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const newGroupSidebarBtn = document.getElementById('new-group-sidebar-btn');
    if (newGroupSidebarBtn) {
        newGroupSidebarBtn.addEventListener('click', () => app.sessionFlow.handleAddNewGroup());
    }

    const tabSwitcherBtn = document.getElementById('tab-switcher-btn');
    if (tabSwitcherBtn) {
        tabSwitcherBtn.addEventListener('click', () => app.handleTabSwitcher());
    }

    const webThinkingToggle = document.getElementById('web-thinking-toggle');
    if (webThinkingToggle) {
        webThinkingToggle.addEventListener('click', () => app.handleWebThinkingToggle());
    }

    const openFullPageBtn = document.getElementById('open-full-page-btn');
    if (openFullPageBtn) {
        openFullPageBtn.addEventListener('click', () => {
            // Chrome extension sandbox 环境限制:postMessage 必须使用 '*'
            // sandbox page 的 origin 为 'null'，对非 sandbox window 使用精确 origin 无效
            window.parent.postMessage({ action: 'OPEN_FULL_PAGE' }, '*');
        });
    }

    ['settings-btn', 'collapsed-settings-btn', 'model-provider-settings'].forEach((buttonId) => {
        const settingsBtn = document.getElementById(buttonId);
        if (settingsBtn) {
            settingsBtn.addEventListener('click', () => {
                // Chrome extension sandbox 环境限制:postMessage 必须使用 '*'
                window.parent.postMessage({ action: 'OPEN_SETTINGS_PAGE' }, '*');
            });
        }
    });

    bindToolButtonEvents(app, ui);
    window.addEventListener(LIVE_ARTIFACT_FOLLOWUP_EVENT, (event) => {
        app.handleLiveArtifactFollowUp?.(event.detail);
    });
    bindInputEvents(app, ui, setResizeRef);
}
