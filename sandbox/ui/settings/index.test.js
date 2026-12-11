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

    it('does not open the sidepanel settings modal when the sidebar settings button is clicked', () => {
        new SettingsController();

        document.getElementById('settings-btn').click();

        expect(document.getElementById('settings-modal').classList.contains('visible')).toBe(false);
    });

    it('cleans account indices before saving and reflects the saved value in the form', async () => {
        const { saveAccountIndicesToStorage } = await import('../../../shared/messaging/index.js');
        const controller = new SettingsController();
        const formData = controller.view.getFormData();
        formData.accountIndices = '0, abc, 2';

        controller.saveSettings(formData);

        const { sendToBackground } = await import('../../../shared/messaging/index.js');

        expect(saveAccountIndicesToStorage).toHaveBeenCalledWith('0,2');
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'SELECT_GEMINI_WEB_ACCOUNT',
            accountIndex: '0',
            accountIndices: '0,2',
        });
        expect(document.getElementById('account-indices-input').value).toBe('0,2');
    });

    it('updates the Gemini Web account selector while editing account indices', () => {
        new SettingsController();
        const indicesInput = document.getElementById('account-indices-input');
        const accountSelect = document.getElementById('web-account-select');

        indicesInput.value = '0, 2';
        indicesInput.dispatchEvent(new Event('input'));

        expect([...accountSelect.options].map((option) => option.value)).toEqual(['0', '2']);
    });

    it('uses cached web accounts on open without triggering an automatic refresh', async () => {
        const { sendToBackground } = await import('../../../shared/messaging/index.js');
        const controller = new SettingsController();
        controller.updateAccountIndices('0,1');
        controller.updateWebAccountSelection({ accountPointer: 1 });
        controller.updateCachedWebAccounts([
            {
                index: '0',
                email: 'first@example.com',
                displayName: 'First User',
                geminiAvailable: true,
            },
            {
                index: '1',
                email: 'second@example.com',
                displayName: 'Second User',
                geminiAvailable: true,
            },
        ]);

        controller.open();

        expect(sendToBackground).not.toHaveBeenCalledWith({ action: 'LIST_GEMINI_WEB_ACCOUNTS' });
        const accountSelect = document.getElementById('web-account-select');
        expect(accountSelect.value).toBe('1');
        expect(accountSelect.options[1].textContent).toBe('Second User — second@example.com');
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
        expect(document.getElementById('shortcut-browser-control').value).toBe('Ctrl+B');
        expect(document.getElementById('shortcut-ocr-capture').value).toBe('Alt+O');
    });
});
