// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsController } from './index.js';
import { SettingsModalTemplate } from '../templates/settings/index.js';
import {
    sendToBackground,
    savePreferenceToStorage,
    saveSettingsToStorage,
} from '../../../shared/messaging/index.js';

vi.mock('./github_metadata.js', () => ({ fetchGithubMetadata: async () => ({}) }));

vi.mock('../../../shared/messaging/index.js', () => ({
    requestAccountIndicesFromStorage: vi.fn(),
    requestConnectionSettingsFromStorage: vi.fn(),
    requestCustomSelectionToolsFromStorage: vi.fn(),
    requestContextSettingsFromStorage: vi.fn(),
    requestGeneratedImageWatermarkRemovalFromStorage: vi.fn(),
    requestImageToolsFromStorage: vi.fn(),
    requestImageToolsBlacklistFromStorage: vi.fn(),
    requestTextSelectionBlacklistFromStorage: vi.fn(),
    requestTextSelectionFromStorage: vi.fn(),
    exportHistoryData: vi.fn(),
    importHistoryData: vi.fn(),
    exportSettingsData: vi.fn(),
    importSettingsData: vi.fn(),
    savePreferenceToStorage: vi.fn().mockResolvedValue(true),
    saveSettingsToStorage: vi.fn().mockResolvedValue(true),
    sendToBackground: vi.fn(),
}));

describe('SettingsController', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.matchMedia = vi.fn(() => ({
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        }));
        document.body.innerHTML = `
            <button id="settings-btn"></button>
            ${SettingsModalTemplate}
        `;
    });

    it('keeps keyboard focus inside the dialog without enabling controls hidden before it opened', () => {
        const settings = new SettingsController();
        const trigger = document.getElementById('settings-btn');
        const panel = document.createElement('nav');
        panel.inert = true;
        document.body.prepend(panel);
        trigger.focus();
        settings.open();
        expect(trigger.inert).toBe(true);
        expect(document.activeElement.id).toBe('settings-tab-connection');
        settings.close();
        expect(panel.inert).toBe(true);
        expect(trigger.inert).toBe(false);
        expect(document.activeElement).toBe(trigger);
    });

    it('reflects the saved theme preference in both header and settings controls', () => {
        document.body.insertAdjacentHTML(
            'afterbegin',
            '<div class="theme-switch"><button data-appearance="system"></button><button data-appearance="dark"></button></div>'
        );
        const settings = new SettingsController();
        const active = () =>
            document.querySelector('.theme-switch [aria-pressed="true"]').dataset.appearance;
        settings.updateTheme('dark');
        expect(active()).toBe('dark');
        const select = document.getElementById('theme-select');
        expect(select.value).toBe('dark');
        select.value = 'system';
        select.dispatchEvent(new Event('change'));
        expect(active()).toBe('system');
        expect(document.documentElement.dataset.theme).toBe('light');
    });

    it('does not open the sidepanel settings modal when the sidebar settings button is clicked', () => {
        new SettingsController();

        document.getElementById('settings-btn').click();

        expect(document.getElementById('settings-modal').classList.contains('visible')).toBe(false);
    });

    it.each([
        [false, 'vertical', 'ArrowUp', 'ArrowDown'],
        [true, 'horizontal', 'ArrowLeft', 'ArrowRight'],
    ])(
        'navigates the %s compact settings layout with one tab stop',
        (compact, orientation, previous, next) => {
            window.matchMedia.mockImplementation(() => ({
                matches: compact,
                addEventListener: vi.fn(),
            }));
            new SettingsController();
            const tablist = document.querySelector('[role="tablist"]');
            const tabs = [...tablist.querySelectorAll('[role="tab"]')];
            const body = document.querySelector('.settings-body');
            expect(tablist.getAttribute('aria-orientation')).toBe(orientation);
            tabs[0].focus();
            const press = (key, target) => {
                document.activeElement.dispatchEvent(
                    new KeyboardEvent('keydown', { key, bubbles: true })
                );
                expect(document.activeElement).toBe(target);
                expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([target]);
                expect(tablist.querySelector('[aria-selected="true"]')).toBe(target);
                expect(document.querySelector('.settings-section.active').dataset.section).toBe(
                    target.dataset.tab
                );
                expect(document.getElementById('settings-tab-title').dataset.i18n).toBe(
                    target.querySelector('.tab-label').dataset.i18n
                );
            };
            press(previous, tabs.at(-1));
            press(next, tabs[0]);
            press(next, tabs[1]);
            body.scrollTop = 200;
            press('End', tabs.at(-1));
            expect(body.scrollTop).toBe(0);
            press('Home', tabs[0]);
            tabs[3].click();
            expect(tabs[3].tabIndex).toBe(0);
            expect(tabs[0].tabIndex).toBe(-1);
        }
    );

    it('cleans account indices before saving and reflects the saved value in the form', async () => {
        const controller = new SettingsController();
        const formData = controller.view.getFormData();
        formData.accountIndices = '0, abc, 2';

        await controller.saveSettings(formData);

        expect(saveSettingsToStorage.mock.lastCall[0].general.accountIndices).toBe('0,2');
        expect(document.getElementById('account-indices-input').value).toBe('0,2');
    });

    it('saves the image tools blacklist and the watermark preference from the form', async () => {
        const controller = new SettingsController();

        document.getElementById('image-tools-blacklist').value = 'github.com\n*.google.com';
        document.getElementById('generated-image-watermark-toggle').checked = false;

        await controller.saveSettings(controller.view.getFormData());

        expect(saveSettingsToStorage.mock.lastCall[0].general.imageToolsBlacklist).toBe(
            'github.com\n*.google.com'
        );
        expect(
            saveSettingsToStorage.mock.lastCall[0].general.generatedImageWatermarkRemovalEnabled
        ).toBe(false);
    });

    it('keeps settings open and shows saved feedback after saving', async () => {
        vi.useFakeTimers();
        try {
            const controller = new SettingsController();
            controller.open();

            await controller.view.handleSave();

            expect(saveSettingsToStorage).toHaveBeenCalled();
            expect(document.getElementById('settings-modal').classList.contains('visible')).toBe(
                true
            );
            expect(document.getElementById('settings-save-status').hidden).toBe(false);
            expect(document.getElementById('settings-save-status').textContent).toBe('Saved');
            expect(document.getElementById('save-shortcuts').disabled).toBe(true);

            vi.advanceTimersByTime(1800);

            expect(document.getElementById('settings-save-status').hidden).toBe(true);
            expect(document.getElementById('save-shortcuts').disabled).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('waits for a confirmed write, keeps a failed draft and allows retry', async () => {
        const changed = vi.fn();
        const controller = new SettingsController({ onSettingsChanged: changed });
        controller.open();
        const input = document.getElementById('account-indices-input');
        const status = document.getElementById('settings-save-status');
        const button = document.getElementById('save-shortcuts');
        input.value = '0,3';
        const pending = Promise.withResolvers();
        saveSettingsToStorage.mockReturnValueOnce(pending.promise);
        const save = controller.view.handleSave();
        expect(status.hidden).toBe(true);
        expect(button.disabled).toBe(true);
        button.click();
        expect(saveSettingsToStorage).toHaveBeenCalledOnce();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([
            'geminiAccountIndices',
        ]);
        pending.resolve(false);
        await save;
        expect(status.textContent).toBe('Retry save');
        expect(button.disabled).toBe(false);
        expect(input.value).toBe('0,3');
        expect(controller.accountIndices).toBe('0');
        expect(changed).not.toHaveBeenCalled();
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([
            'geminiAccountIndices',
        ]);
        expect(status.textContent).toBe('Saved');
        expect(controller.accountIndices).toBe('0,3');
        controller.close();
    });

    it('retains unsaved model IDs but only writes the local field after an external change', async () => {
        const controller = new SettingsController();
        controller.updateConnectionSettings({
            provider: 'openai',
            openaiModel: 'base',
            openaiSelectedModel: 'base',
        });
        controller.open();
        const input = document.getElementById('openai-model');
        input.value = 'base,draft';
        controller.updateConnectionSettings({
            openaiBaseUrl: 'https://another.example',
            webThinkingLevel: 'high',
        });
        expect(input.value).toBe('base,draft');
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual(['geminiOpenaiModel']);
        controller.close();
    });

    it('ignores a late response after reopening the dialog and leaves IME Escape alone', async () => {
        const controller = new SettingsController();
        controller.open();
        const pending = Promise.withResolvers();
        saveSettingsToStorage.mockReturnValueOnce(pending.promise);
        const save = controller.view.handleSave();
        controller.close();
        controller.open();
        const input = document.getElementById('account-indices-input');
        input.value = '2';
        input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
        );
        pending.resolve(true);
        await save;
        expect(document.getElementById('settings-modal').classList.contains('visible')).toBe(true);
        expect(document.getElementById('settings-save-status').hidden).toBe(true);
        expect(document.getElementById('save-shortcuts').disabled).toBe(false);
        expect(input.value).toBe('2');
        controller.close();
    });

    it('retries an unconfirmed auto-save when the user presses Save', async () => {
        const controller = new SettingsController();
        controller.open();
        const toggle = document.getElementById('generated-image-watermark-toggle');
        savePreferenceToStorage.mockResolvedValueOnce(false);
        toggle.click();
        saveSettingsToStorage.mockResolvedValueOnce(false);
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([
            'geminiGeneratedImageWatermarkRemovalEnabled',
        ]);
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([
            'geminiGeneratedImageWatermarkRemovalEnabled',
        ]);
        expect(toggle.checked).toBe(false);
        controller.close();
    });

    it('does not resubmit a changed toggle after receiving its saved value from storage', async () => {
        const controller = new SettingsController();
        controller.open();
        document.getElementById('generated-image-watermark-toggle').click();
        controller.updateGeneratedImageWatermarkRemoval(false);
        controller.updateGeneratedImageWatermarkRemoval(true);
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([]);
        controller.close();
    });

    it('reports failed automatic writes and retries theme and language with manual save', async () => {
        const controller = new SettingsController();
        controller.open();
        savePreferenceToStorage.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
        controller.setTheme('dark');
        controller.setLanguage('en');
        await Promise.resolve();
        expect(document.getElementById('settings-save-status').textContent).toBe('Retry save');
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0]).toMatchObject({
            general: { theme: 'dark', language: 'en' },
            changedKeys: ['geminiTheme', 'geminiLanguage'],
        });
        controller.close();
    });

    it('ignores old autosave responses and stale blacklist echoes during typing', async () => {
        const controller = new SettingsController();
        controller.open();
        const first = Promise.withResolvers();
        const second = Promise.withResolvers();
        savePreferenceToStorage
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const input = document.getElementById('image-tools-blacklist');
        for (const value of ['exam', 'example.test']) {
            input.value = value;
            input.dispatchEvent(new Event('input'));
        }
        controller.updateImageToolsBlacklist('exam');
        expect(input.value).toBe('example.test');
        second.resolve(true);
        first.resolve(false);
        await Promise.resolve();
        expect(document.getElementById('settings-save-status').hidden).toBe(true);
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([]);
        controller.close();
    });

    it('keeps edits to one shortcut while updating another in the live form', async () => {
        const controller = new SettingsController();
        controller.open();
        const panel = document.getElementById('shortcut-open-panel');
        panel.value = 'Alt+K';
        controller.updateShortcuts({ quickAsk: 'Ctrl+J' });
        expect(panel.value).toBe('Alt+K');
        expect(document.getElementById('shortcut-quick-ask').value).toBe('Ctrl+J');
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedShortcuts).toEqual(['openPanel']);
        controller.close();
    });

    it('retains the newer shortcuts when a storage event beats a manual acknowledgement', async () => {
        const controller = new SettingsController();
        controller.open();
        document.getElementById('shortcut-open-panel').value = 'Alt+K';
        const pending = Promise.withResolvers();
        saveSettingsToStorage.mockReturnValueOnce(pending.promise);
        const save = controller.view.handleSave();
        controller.updateShortcuts({ quickAsk: 'Ctrl+J', openPanel: 'Alt+K' });
        pending.resolve(true);
        await save;
        expect(controller.shortcuts.quickAsk).toBe('Ctrl+J');
        controller.close();
    });

    it('keeps the local server and accepts edits to another server', async () => {
        const controller = new SettingsController();
        const servers = [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'B' },
        ];
        controller.updateConnectionSettings({ mcpServers: servers, mcpActiveServerId: 'a' });
        controller.open();
        document.getElementById('mcp-server-name').value = 'Draft';
        controller.updateConnectionSettings({
            mcpServers: [servers[0], { ...servers[1], name: 'Remote' }],
        });
        await controller.view.handleSave();
        const { connection, changedRows } = saveSettingsToStorage.mock.lastCall[0];
        expect(connection.mcpServers.map((row) => row.name)).toEqual(['Draft', 'Remote']);
        expect(changedRows.geminiMcpServers).toEqual(['a']);
        controller.close();
    });

    it('preserves a half-written new tool during an external restore', () => {
        const controller = new SettingsController();
        controller.open();
        document.getElementById('add-custom-selection-tool').click();
        document.querySelector('.custom-selection-tool-name').value = 'Draft';
        controller.updateCustomSelectionTools([{ id: 'other', name: 'Remote', prompt: 'Example' }]);
        expect(controller.view.general.getCustomSelectionTools().map((row) => row.name)).toEqual([
            'Remote',
            'Draft',
        ]);
        controller.close();
    });

    it('keeps the current context length when only the mode changes in another window', async () => {
        const controller = new SettingsController();
        controller.open();
        const turns = document.getElementById('context-recent-turns-input');
        turns.value = '25';
        controller.updateContextSettings({ mode: 'recent', recentTurns: 10 });
        expect(turns.value).toBe('25');
        expect(document.getElementById('context-mode-select').value).toBe('recent');
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].changedKeys).toEqual([
            'geminiContextRecentTurns',
        ]);
        controller.close();
    });

    it('does not replace pending form edits with late restores from opening the panel', () => {
        const controller = new SettingsController();
        controller.open();
        const text = document.getElementById('text-selection-blacklist');
        const account = document.getElementById('account-indices-input');
        text.value = 'draft.test';
        account.value = '2,3';
        controller.updateTextSelectionBlacklist('stored.test');
        controller.updateAccountIndices('0,2');
        expect(text.value).toBe('draft.test');
        expect(account.value).toBe('2,3');
        controller.close();
    });

    it('keeps all tool rows editable if two additions put the form over the limit', async () => {
        const controller = new SettingsController();
        const tools = Array.from({ length: 12 }, (_, i) => ({
            id: 'item' + i,
            name: 'Item' + i,
            prompt: 'Read',
        }));
        controller.updateCustomSelectionTools(tools.slice(0, 11));
        controller.open();
        const add = document.getElementById('add-custom-selection-tool');
        add.click();
        expect(add.disabled).toBe(true);
        controller.updateCustomSelectionTools(tools);
        expect(controller.view.general.getCustomSelectionTools()).toHaveLength(13);
        await controller.view.handleSave();
        expect(saveSettingsToStorage).not.toHaveBeenCalled();
        expect(controller.view.general.getCustomSelectionTools()).toHaveLength(13);
        controller.close();
    });

    it('keeps the latest picker choice if it arrives while another setting is being written', async () => {
        const controller = new SettingsController();
        controller.updateConnectionSettings({
            provider: 'web',
            webSelectedModel: 'auto',
            webThinkingLevel: 'low',
        });
        controller.open();
        const pending = Promise.withResolvers();
        saveSettingsToStorage.mockReturnValueOnce(pending.promise);
        document.getElementById('account-indices-input').value = '3';
        const save = controller.view.handleSave();
        controller.updateConnectionSettings({ webSelectedModel: 'neon', webThinkingLevel: 'high' });
        pending.resolve(true);
        await save;
        expect(controller.connectionData.webSelectedModel).toBe('neon');
        expect(controller.connectionData.webThinkingLevel).toBe('high');
        controller.close();
    });

    it('restores the save action when closing during confirmation', () => {
        const controller = new SettingsController();
        controller.view.showSaveFeedback();
        controller.close();
        expect(document.getElementById('settings-save-status').hidden).toBe(true);
        expect(document.getElementById('save-shortcuts').disabled).toBe(false);
    });

    it('keeps a model draft and pending refresh when another panel changes the picker', () => {
        const controller = new SettingsController();
        controller.updateConnectionSettings({
            provider: 'openai',
            openaiModel: 'a, b',
            openaiSelectedModel: 'a',
        });
        controller.open();
        const input = document.getElementById('openai-model');
        input.value = 'a, b, draft';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('openai-refresh-models').click();
        const pending = sendToBackground.mock.lastCall[0];
        controller.updateConnectionSettings({
            provider: 'openai',
            openaiModel: 'a, b',
            openaiSelectedModel: 'b',
        });
        controller.updateProviderModelsResult({ ...pending, ok: true, models: ['remote'] });
        expect(input.value).toBe('a, b, draft');
        expect(document.getElementById('openai-model-options').textContent).toContain('remote');
        expect(controller.connectionData.openaiSelectedModel).toBe('b');
        controller.updateConnectionSettings({ openaiBaseUrl: 'https://new.example.test/v1' });
        expect(input.value).toBe('a, b, draft');
        expect(document.getElementById('openai-base-url').value).toBe(
            'https://new.example.test/v1'
        );
        expect(document.getElementById('openai-model-options').textContent).not.toContain('remote');
        controller.close();
    });

    it('drops a model refresh on close, even if the same provider is reopened', () => {
        const controller = new SettingsController();
        controller.updateConnectionSettings({ provider: 'openai' });
        controller.open();
        const refresh = document.getElementById('openai-refresh-models');
        const options = document.getElementById('openai-model-options');
        refresh.click();
        const stale = sendToBackground.mock.lastCall[0];
        controller.close();
        controller.updateProviderModelsResult({ ...stale, ok: true, models: ['late'] });
        expect(options.textContent).not.toContain('late');
        controller.open();
        expect(refresh.disabled).toBe(false);
        refresh.click();
        const pending = sendToBackground.mock.lastCall[0];
        controller.updateProviderModelsResult({ ...stale, ok: true, models: ['late'] });
        controller.updateProviderModelsResult({ ...pending, ok: true, models: ['current'] });
        expect(options.textContent).toContain('current');
        controller.close();
    });

    function openMcpSettings() {
        const controller = new SettingsController();
        controller.updateConnectionSettings({
            mcpEnabled: true,
            mcpServers: ['a', 'b'].map((id) => ({
                id,
                url: 'https://' + id + '.example.test/mcp',
                toolMode: 'selected',
            })),
        });
        controller.open();
        return controller;
    }

    it('discards unsaved server edits made after a successful save on close', async () => {
        const controller = openMcpSettings();
        const { mcpServerName } = controller.view.connection.elements;
        function rename(value) {
            mcpServerName.value = value;
            mcpServerName.dispatchEvent(new Event('input'));
        }
        rename('saved');
        await controller.view.handleSave();
        rename('draft');
        controller.close();
        controller.open();
        expect(mcpServerName.value).toBe('saved');
        controller.close();
    });

    it('retains invalid MCP header text and never confirms an invalid save', async () => {
        const controller = openMcpSettings();
        const { mcpHeaders, mcpServerSelect } = controller.view.connection.elements;
        const save = document.getElementById('save-shortcuts');
        mcpHeaders.value = '{';
        mcpHeaders.dispatchEvent(new Event('input'));
        save.click();
        expect(saveSettingsToStorage).not.toHaveBeenCalled();
        expect(document.getElementById('settings-save-status').hidden).toBe(true);
        expect(document.activeElement).toBe(mcpHeaders);
        mcpServerSelect.value = 'b';
        mcpServerSelect.dispatchEvent(new Event('change'));
        expect(mcpServerSelect.value).toBe('a');
        expect(mcpHeaders.value).toBe('{');
        mcpHeaders.value = '{}';
        mcpHeaders.dispatchEvent(new Event('input'));
        save.click();
        expect(saveSettingsToStorage).toHaveBeenCalledOnce();
        controller.close();
    });

    it('accepts only the latest MCP test for the active server, including failures', () => {
        const controller = openMcpSettings();
        const { mcpTestConnection, mcpTestStatus, mcpServerSelect, mcpHeaders } =
            controller.view.connection.elements;
        mcpTestConnection.click();
        const other = sendToBackground.mock.lastCall[0];
        mcpServerSelect.value = 'b';
        mcpServerSelect.dispatchEvent(new Event('change'));
        mcpTestConnection.click();
        const first = sendToBackground.mock.lastCall[0];
        mcpTestConnection.click();
        const second = sendToBackground.mock.lastCall[0];
        controller.updateMcpTestResult({ ...other, ok: true, toolsCount: 4 });
        controller.updateMcpTestResult({ ...first, ok: false, error: 'old' });
        expect(mcpTestStatus.classList.contains('is-loading')).toBe(true);
        controller.updateMcpTestResult({ ...second, ok: true, toolsCount: 7 });
        expect(mcpTestStatus.textContent).toContain('7');
        mcpTestConnection.click();
        const pending = sendToBackground.mock.lastCall[0];
        mcpHeaders.value = '{"X-Test": "changed"}';
        mcpHeaders.dispatchEvent(new Event('input'));
        controller.updateMcpTestResult({ ...pending, ok: false, error: 'late' });
        expect(mcpTestStatus.textContent).toBe('');
        controller.close();
    });

    it('keeps the latest MCP tool list and removes it as soon as the endpoint changes', () => {
        const controller = openMcpSettings();
        const { mcpRefreshTools, mcpToolList, mcpServerUrl, mcpTestStatus } =
            controller.view.connection.elements;
        mcpRefreshTools.click();
        const first = sendToBackground.mock.lastCall[0];
        mcpRefreshTools.click();
        const second = sendToBackground.mock.lastCall[0];
        controller.updateMcpToolsResult({ ...second, ok: true, tools: [{ name: 'new' }] });
        controller.updateMcpToolsResult({ ...first, ok: true, tools: [{ name: 'old' }] });
        expect(mcpToolList.textContent).toContain('new');
        mcpRefreshTools.click();
        const pending = sendToBackground.mock.lastCall[0];
        mcpServerUrl.value = 'https://updated.example.test/mcp';
        mcpServerUrl.dispatchEvent(new Event('input'));
        expect(mcpToolList.querySelector('input')).toBeNull();
        controller.updateMcpToolsResult({ ...pending, ok: false, error: 'late' });
        expect(mcpTestStatus.textContent).toBe('');
        controller.close();
    });

    it('cleans custom selection tools before saving and reflects the saved list', async () => {
        const controller = new SettingsController();
        const formData = controller.view.getFormData();
        formData.customSelectionTools = [
            {
                id: 'formal',
                name: ' Formal ',
                prompt: 'Rewrite: {text}',
                enabled: true,
            },
            {
                id: 'empty',
                name: 'Empty',
                prompt: '',
                enabled: true,
            },
        ];

        await controller.saveSettings(formData);

        expect(saveSettingsToStorage.mock.lastCall[0].general.customSelectionTools).toEqual([
            {
                id: 'formal',
                name: 'Formal',
                prompt: 'Rewrite: {text}',
                enabled: true,
            },
        ]);
        expect(document.querySelectorAll('.custom-selection-tool-row')).toHaveLength(1);
        expect(document.querySelector('.custom-selection-tool-name').value).toBe('Formal');
    });

    it('restores default shortcuts when stored shortcut settings are cleared', () => {
        const controller = new SettingsController();

        controller.updateShortcuts({ openPanel: 'Ctrl+O' });
        expect(document.getElementById('shortcut-open-panel').value).toBe('Ctrl+O');

        controller.updateShortcuts(null);

        expect(document.getElementById('shortcut-quick-ask').value).toBe('Alt+Q');
        expect(document.getElementById('shortcut-open-panel').value).toBe('Alt+G');
        expect(document.getElementById('shortcut-browser-control').value).toBe('Alt+Shift+B');
        expect(document.getElementById('shortcut-ocr-capture').value).toBe('Alt+O');
        expect(document.getElementById('shortcut-snip-capture').value).toBe('Alt+S');
    });

    it('previews another source without writing, cancels cleanly, and only persists on save', async () => {
        const controller = new SettingsController();
        const target = { provider: 'official', model: 'gemini-4-neon', label: 'Gemini 4 Neon' };
        controller.updateConnectionSettings({
            provider: 'web',
            officialModel: 'private-a, private-b',
        });
        controller.open(target);
        const notice = document.getElementById('model-review');
        const ids = document.getElementById('official-model');
        expect(notice.hidden).toBe(false);
        expect(ids.value).toBe('private-a, private-b, gemini-4-neon');
        expect(controller.connectionData.provider).toBe('web');
        document.getElementById('official-model-undo').click();
        expect(notice.hidden).toBe(true);
        controller.close();
        controller.open();
        expect(ids.value).toBe('private-a, private-b');
        expect(notice.hidden).toBe(true);
        controller.close();
        controller.open(target);
        expect(saveSettingsToStorage).not.toHaveBeenCalled();
        await controller.view.handleSave();
        expect(saveSettingsToStorage.mock.lastCall[0].connection).toEqual(
            expect.objectContaining({ provider: 'official', officialSelectedModel: target.model })
        );
        expect(notice.hidden).toBe(true);
        controller.close();
    });
});
