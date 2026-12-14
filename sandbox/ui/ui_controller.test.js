// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { UIController } from './ui_controller.js';
import { ChatTemplate } from './templates/chat.js';
import { FooterTemplate } from './templates/footer.js';
import { applyTranslations, setLanguagePreference } from '../core/i18n.js';

describe('attachment affordances', () => {
    it('keeps file suggestions consistent with the active adapter and preserves drafts across language changes', () => {
        document.body.innerHTML = ChatTemplate + FooterTemplate;
        const controller = Object.create(UIController.prototype);
        controller.inputFn = document.getElementById('prompt');
        controller.inputFn.value = 'draft';
        const upload = document.querySelector('[data-empty-action="upload"]');
        for (const provider of ['web', 'anthropic', 'openai', 'deepseek']) {
            controller.updateAttachmentHints(provider);
            expect(upload.textContent).toContain('Analyze an image');
            expect(upload.textContent).not.toContain('PDF');
            expect(controller.inputFn.placeholder).toContain('image');
        }
        controller.updateAttachmentHints('official');
        expect(upload.textContent).toContain('PDF');
        setLanguagePreference('zh');
        applyTranslations();
        expect(controller.inputFn.placeholder).toContain('文件');
        expect(upload.textContent).toContain('分析文件');
        controller.updateAttachmentHints('web');
        expect(upload.textContent).toContain('分析图片');
        expect(controller.inputFn.value).toBe('draft');
        setLanguagePreference('en');
    });
});

describe('UIController browser control visibility', () => {
    it('keeps the legacy switcher hidden with the hidden attribute', () => {
        const tabSwitcherBtn = document.createElement('button');
        const tabSelector = { setControlVisible: vi.fn() };
        const controller = Object.create(UIController.prototype);
        controller.tabSwitcherBtn = tabSwitcherBtn;
        controller.tabSelector = tabSelector;

        controller.setBrowserControlVisible(true);

        expect(tabSelector.setControlVisible).toHaveBeenCalledWith(true);
        expect(tabSwitcherBtn.hidden).toBe(true);
        expect(tabSwitcherBtn.style.display).toBe('');
    });
});

describe('UIController host context', () => {
    it('marks tab-hosted sidepanel pages so tab-only controls can be hidden', () => {
        const controller = Object.create(UIController.prototype);

        controller.setHostContext({ isTab: true });
        expect(document.body.classList.contains('host-tab')).toBe(true);

        controller.setHostContext({ isTab: false });
        expect(document.body.classList.contains('host-tab')).toBe(false);
    });

    it('marks whether the chat has a real webpage context', () => {
        const controller = Object.create(UIController.prototype);
        document.body.innerHTML =
            '<button id="page-context-btn" class="active" aria-pressed="true" title="Toggle"></button>';
        const btn = document.getElementById('page-context-btn');

        controller.setPageContextAvailable(true);
        expect(document.body.classList.contains('has-page-context')).toBe(true);
        expect(btn.disabled).toBe(false);

        controller.setPageContextAvailable(false);
        expect(document.body.classList.contains('has-page-context')).toBe(false);
        expect(btn.disabled).toBe(true);
        expect(btn.dataset.i18nTitle).toBe('pageContextUnavailableTooltip');
        expect(btn.classList.contains('active')).toBe(false);
        expect(btn.getAttribute('aria-pressed')).toBe('false');
    });
});
