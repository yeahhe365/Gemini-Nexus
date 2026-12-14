// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsController } from './index.js';
import { SettingsModalTemplate } from '../templates/settings/index.js';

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
    saveAccountIndicesToStorage: vi.fn(),
    saveConnectionSettingsToStorage: vi.fn(),
    saveCustomSelectionToolsToStorage: vi.fn(),
    saveContextSettingsToStorage: vi.fn(),
    saveGeneratedImageWatermarkRemovalToStorage: vi.fn(),
    saveImageToolsToStorage: vi.fn(),
    saveImageToolsBlacklistToStorage: vi.fn(),
    saveLanguageToStorage: vi.fn(),
    saveShortcutsToStorage: vi.fn(),
    saveSidebarBehaviorToStorage: vi.fn(),
    saveSidePanelScopeToStorage: vi.fn(),
    saveTextSelectionBlacklistToStorage: vi.fn(),
    saveTextSelectionToStorage: vi.fn(),
    saveThemeToStorage: vi.fn(),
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
        const { saveAccountIndicesToStorage } = await import('../../../shared/messaging/index.js');
        const controller = new SettingsController();
        const formData = controller.view.getFormData();
        formData.accountIndices = '0, abc, 2';

        controller.saveSettings(formData);

        expect(saveAccountIndicesToStorage).toHaveBeenCalledWith('0,2');
        expect(document.getElementById('account-indices-input').value).toBe('0,2');
    });

    it('saves the image tools blacklist and the watermark preference from the form', async () => {
        const { saveImageToolsBlacklistToStorage, saveGeneratedImageWatermarkRemovalToStorage } =
            await import('../../../shared/messaging/index.js');
        const controller = new SettingsController();

        document.getElementById('image-tools-blacklist').value = 'github.com\n*.google.com';
        document.getElementById('generated-image-watermark-toggle').checked = false;

        controller.saveSettings(controller.view.getFormData());

        expect(saveImageToolsBlacklistToStorage).toHaveBeenCalledWith('github.com\n*.google.com');
        expect(saveGeneratedImageWatermarkRemovalToStorage).toHaveBeenCalledWith(false);
    });

    it('keeps settings open and shows saved feedback after saving', async () => {
        vi.useFakeTimers();
        try {
            const { saveConnectionSettingsToStorage } =
                await import('../../../shared/messaging/index.js');
            const controller = new SettingsController();
            controller.open();

            document.getElementById('save-shortcuts').click();

            expect(saveConnectionSettingsToStorage).toHaveBeenCalled();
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

    it('restores the save action when closing during confirmation', () => {
        const controller = new SettingsController();
        controller.view.showSaveFeedback();
        controller.close();
        expect(document.getElementById('settings-save-status').hidden).toBe(true);
        expect(document.getElementById('save-shortcuts').disabled).toBe(false);
    });

    it('cleans custom selection tools before saving and reflects the saved list', async () => {
        const { saveCustomSelectionToolsToStorage } =
            await import('../../../shared/messaging/index.js');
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

        controller.saveSettings(formData);

        expect(saveCustomSelectionToolsToStorage).toHaveBeenCalledWith([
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
        const { saveConnectionSettingsToStorage } =
            await import('../../../shared/messaging/index.js');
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
        expect(saveConnectionSettingsToStorage).not.toHaveBeenCalled();
        document.getElementById('save-shortcuts').click();
        expect(saveConnectionSettingsToStorage).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'official', officialSelectedModel: target.model })
        );
        expect(notice.hidden).toBe(true);
        controller.close();
    });
});
