import { ConnectionSettingsTemplate } from './connection.js';
import { GeneralSettingsTemplate } from './general.js';
import { AppearanceSettingsTemplate } from './appearance.js';
import { ShortcutsSettingsTemplate, ShortcutsHelpButton } from './shortcuts.js';
import { DataManagementSettingsTemplate } from './data_management.js';
import { AboutSettingsTemplate } from './about.js';
import { TemplateIcons } from '../icons.js';
import { t } from '../../../core/i18n.js';

const logo = new URL('../../../../assets/icons/nexus.svg', import.meta.url).href;

const sections = [
    {
        id: 'connection',
        key: 'apiSettings',
        title: t('apiSettings'),
        icon: TemplateIcons.KEY,
        content: ConnectionSettingsTemplate,
    },
    {
        id: 'general',
        key: 'general',
        title: t('general'),
        icon: TemplateIcons.SETTINGS,
        content: GeneralSettingsTemplate,
    },
    {
        id: 'appearance',
        key: 'appearance',
        title: t('appearance'),
        icon: TemplateIcons.LAYOUT_PANEL_LEFT,
        content: AppearanceSettingsTemplate,
    },
    {
        id: 'shortcuts',
        key: 'keyboardShortcuts',
        title: t('keyboardShortcuts'),
        icon: TemplateIcons.COMMAND,
        content: ShortcutsSettingsTemplate,
    },
    {
        id: 'data',
        key: 'dataManagement',
        title: t('dataManagement'),
        icon: TemplateIcons.DATABASE,
        content: DataManagementSettingsTemplate,
    },
    {
        id: 'about',
        key: 'about',
        title: t('about'),
        icon: TemplateIcons.INFO,
        content: AboutSettingsTemplate,
    },
];

const tabs = sections
    .map(
        ({ id, key, title, icon }, index) => `
    <button type="button" id="settings-tab-${id}" data-tab="${id}" class="settings-tab${index === 0 ? ' active' : ''}"
        role="tab" data-i18n-title="${key}" title="${title}" aria-label="${title}" aria-selected="${index === 0}" aria-controls="settings-panel-${id}" tabindex="${index === 0 ? 0 : -1}">
        <span class="tab-icon" aria-hidden="true">${icon}</span>
        <span class="tab-label" data-i18n="${key}">${title}</span>
    </button>`
    )
    .join('');

const panels = sections
    .map(
        ({ id, content }, index) => `
    <div id="settings-panel-${id}" class="settings-section${index === 0 ? ' active' : ''}" data-section="${id}"
        role="tabpanel" aria-labelledby="settings-tab-${id}">
        ${content}
    </div>`
    )
    .join('');

const SettingsContentTemplate = `
    <div class="settings-content split-layout">
        <div class="settings-sidebar">
            <div class="settings-sidebar-header">
                <div class="settings-brand"><img src="${logo}" width="26" height="26" alt="">Gemini Nexus</div>
                <h3 id="settings-title" data-i18n="settingsTitle">Settings</h3>
            </div>
            <div class="settings-tabs" role="tablist" aria-labelledby="settings-title" aria-orientation="vertical">
                ${tabs}
            </div>
        </div>
        <div class="settings-main">
            <div class="settings-header">
                <div class="settings-heading">
                    <h3 id="settings-tab-title" data-i18n="apiSettings">API</h3>
                    ${ShortcutsHelpButton}
                </div>
                <div class="settings-header-actions">
                    <button type="button" id="reset-shortcuts" class="btn-secondary btn-danger-soft" data-i18n="resetDefault">Reset Default</button>
                    <div class="settings-save-action">
                        <button type="button" id="save-shortcuts" class="btn-primary" data-i18n="saveChanges">Save Changes</button>
                        <span id="settings-save-status" class="settings-save-status" role="status" aria-live="polite" hidden></span>
                    </div>
                    <button type="button" id="close-settings" class="icon-btn small" data-i18n-title="close" title="Close" aria-label="Close">${TemplateIcons.CLOSE}</button>
                </div>
            </div>
            <div class="settings-body">${panels}</div>
        </div>
    </div>
`;

export const SettingsPageTemplate = `
    <main id="settings-modal" class="settings-page visible">
        ${SettingsContentTemplate}
    </main>
`;

export const SettingsModalTemplate = `
    <div id="settings-modal" class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-tab-title">
        ${SettingsContentTemplate}
    </div>
`;
