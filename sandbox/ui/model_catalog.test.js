// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { modelCatalog, filterModelCatalog } from './model_catalog.js';
import { HeaderTemplate } from './templates/header.js';
import { initModelPicker, updateWebModelLocks } from './model_picker.js';
import { setLanguagePreference } from '../core/i18n.js';

const el = (id) => document.getElementById(id);
const type = (value) => {
    const input = el('model-picker-search');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
};
const press = (key, options = {}) =>
    el('model-picker-search').dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    );

describe('cross-provider catalog', () => {
    it('keeps exact provider IDs, plain custom names and no connection information', () => {
        const catalog = modelCatalog({
            officialModel: 'custom, custom, gemini-4-neon',
            apiKey: 'example-key',
            openaiModel: 'custom',
            openaiBaseUrl: 'https://example.invalid',
        });
        expect(catalog).toHaveLength(40);
        expect(JSON.stringify(catalog)).not.toMatch(/example-key|example.invalid/);
        expect(filterModelCatalog(catalog, 'Gemini 4 NEON').map((row) => row.value)).toEqual([
            'neon',
            'gemini-4-neon',
            'google/gemini-4-neon',
        ]);
        expect(filterModelCatalog(catalog, '智谱 5.4').map((row) => row.value)).toEqual([
            'glm-5.4',
        ]);
        expect(filterModelCatalog(catalog, 'deepseek v4.1').map((row) => row.provider)).toEqual([
            'deepseek',
            'openrouter',
        ]);
        expect(filterModelCatalog(catalog, 'custom').map((row) => row.provider)).toEqual([
            'official',
            'openai',
        ]);
    });

    let picker, review, change;
    beforeEach(() => {
        document.body.innerHTML = HeaderTemplate;
        picker = initModelPicker(el('model-select'));
        review = vi.fn();
        change = vi.fn();
        picker.setCatalog(modelCatalog(), review);
        picker.select.addEventListener('change', change);
        picker.trigger.click();
    });
    it('shows localized availability for the four web options and finds Auto in Chinese', () => {
        const hints = () =>
            Array.from(
                picker.listbox.querySelectorAll('.model-picker-web-hint'),
                (hint) => hint.textContent
            );
        try {
            setLanguagePreference('en');
            document.dispatchEvent(new Event('gemini-language-changed'));
            expect(hints()).toEqual([
                expect.stringContaining('thinking level'),
                expect.stringContaining('Plus'),
                expect.stringContaining('Pro'),
                expect.stringContaining('Ultra'),
            ]);
            type('自动');
            expect(picker.rows.map((row) => row.value)).toEqual(['auto']);
            setLanguagePreference('zh');
            document.dispatchEvent(new Event('gemini-language-changed'));
            expect(hints()).toEqual([expect.stringContaining('自动选择')]);
            type('网页版 深入分析');
            expect(picker.rows.map((row) => row.value)).toEqual(['neon']);
            expect(hints()).toEqual([expect.stringContaining('Pro 起')]);
            press('Enter');
            expect(picker.select.value).toBe('neon');
            expect(change).toHaveBeenCalledTimes(1);
            expect(review).not.toHaveBeenCalled();
        } finally {
            setLanguagePreference('system');
        }
    });
    it('locks the current Web model without changing the selection, active search or API rows', () => {
        vi.useFakeTimers();
        try {
            picker.select.value = 'neon';
            picker.sync();
            type('neon');
            setLanguagePreference('zh');
            updateWebModelLocks(picker.select, { values: ['neon'], expiresAt: Date.now() + 500 });
            expect(picker.select.value).toBe('neon');
            expect(picker.select.options[2].disabled).toBe(true);
            expect(picker.current.querySelector('.model-picker-lock svg')).not.toBeNull();
            expect(picker.search.value).toBe('neon');
            const [web, official, router] = picker.listbox.children;
            expect(web.textContent).toContain('当前账号不可用');
            expect(web.disabled).toBe(true);
            expect(web.querySelector('.model-picker-lock svg')).not.toBeNull();
            expect(web.getAttribute('aria-disabled')).toBe('true');
            expect(official.disabled || router.disabled).toBe(false);
            web.click();
            press('Enter');
            expect(change).not.toHaveBeenCalled();
            expect(review).not.toHaveBeenCalled();
            expect(picker.isOpen).toBe(true);
            setLanguagePreference('en');
            document.dispatchEvent(new Event('gemini-language-changed'));
            expect(picker.listbox.children[0].textContent).toContain(
                'Unavailable for this account'
            );
            press('ArrowDown');
            const active = picker.activeIndex;
            vi.advanceTimersByTime(500);
            expect(picker.activeIndex).toBe(active);
            expect(picker.listbox.children[0].disabled).toBe(false);
            expect(picker.current.textContent).toBe('4 Neon');
            expect(change).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
            setLanguagePreference('en');
        }
    });

    it('blocks reviews for locked Web rows while preserving a matching API selection', () => {
        picker.select.dataset.provider = 'openai';
        picker.select.innerHTML = '<option value="neon">4 Neon</option>';
        picker.sync();
        type('neon');
        updateWebModelLocks(picker.select, { values: ['neon'], expiresAt: Date.now() + 500 });
        expect(picker.select.options[0].disabled).toBe(false);
        expect(picker.current.querySelector('.model-picker-lock')).toBeNull();
        const index = picker.rows.findIndex((row) => row.provider === 'web');
        expect(picker.listbox.children[index].disabled).toBe(true);
        picker.choose(index);
        expect(review).not.toHaveBeenCalled();
        updateWebModelLocks(picker.select, null);
        picker.choose(index);
        expect(review).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'web', model: 'neon' })
        );
    });

    it('finds the same model from three providers and reviews without silently switching', () => {
        expect(document.activeElement).toBe(picker.search);
        type('neon');
        expect(picker.rows.map((row) => row.provider)).toEqual(['web', 'official', 'openrouter']);
        expect(picker.listbox.querySelectorAll('.model-picker-web-hint')).toHaveLength(1);
        press('End', { ctrlKey: true });
        press('Enter');
        expect(review).toHaveBeenCalledWith({
            provider: 'openrouter',
            model: 'google/gemini-4-neon',
            label: 'Gemini 4 Neon',
        });
        expect(change).not.toHaveBeenCalled();
        expect(picker.menu.hidden).toBe(true);
        expect(document.activeElement).toBe(picker.trigger);
    });
    it('honors an explicit scope while typing and leaves the draft alone on Escape', () => {
        type('neon');
        expect(picker.scope.getAttribute('aria-pressed')).toBe('true');
        picker.local.click();
        expect(picker.local.getAttribute('aria-pressed')).toBe('true');
        expect(picker.scope.getAttribute('aria-pressed')).toBe('false');
        type('carbon');
        expect(picker.rows.map((row) => row.value)).toEqual(['carbon']);
        type('argon');
        expect(picker.empty.hidden).toBe(false);
        expect(picker.search.hasAttribute('aria-activedescendant')).toBe(false);
        press('Enter');
        expect(picker.isOpen).toBe(true);
        press('Escape');
        expect(picker.search.value).toBe('');
        expect(change).not.toHaveBeenCalled();
        expect(review).not.toHaveBeenCalled();
    });
    it('ignores IME confirmation and selects the original native index after filtering', () => {
        type('Hydrogen');
        press('Enter', { isComposing: true });
        expect(picker.isOpen).toBe(true);
        press('Enter');
        expect(picker.select.selectedIndex).toBe(1);
        expect(change).toHaveBeenCalledTimes(1);
        expect(review).not.toHaveBeenCalled();
    });
    it('bounds DOM size even with a large list and selects the last result across pages', () => {
        picker.setCatalog(
            modelCatalog({
                openaiModel: Array.from({ length: 5000 }, (_, i) => `custom-${i}`).join(','),
            }),
            review
        );
        picker.scope.click();
        expect(picker.listbox.children).toHaveLength(60);
        picker.next.click();
        expect(picker.previous.hidden).toBe(false);
        press('End');
        const end = el(picker.search.getAttribute('aria-activedescendant'));
        expect(end.textContent).toContain('custom-4999');
        press('Enter');
        expect(review).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'openai', model: 'custom-4999' })
        );
    });
});
