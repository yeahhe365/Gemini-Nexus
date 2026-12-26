// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_OFFICIAL_MODELS,
    DEDICATED_API_PROVIDERS,
    DEDICATED_API_PROVIDER_IDS,
} from '../../../../shared/config/constants.js';
import { applyTranslations, setLanguagePreference } from '../../../core/i18n.js';
import { ConnectionSettingsTemplate } from '../../templates/settings/connection.js';
import { ConnectionSection } from './connection.js';

import { sendToBackground } from '../../../../shared/messaging/index.js';

vi.mock('../../../../shared/messaging/index.js', () => ({ sendToBackground: vi.fn() }));

describe('connection model presets', () => {
    let section;

    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = ConnectionSettingsTemplate;
        section = new ConnectionSection();
    });

    afterEach(() => {
        section.modelEditor.reset();
        vi.useRealTimers();
        document.body.replaceChildren();
        setLanguagePreference('system');
    });

    function switchProvider(provider) {
        const select = section.elements.providerSelect;
        select.value = provider;
        select.dispatchEvent(new Event('change'));
    }

    it('adds missing Gemini presets after custom models and returns focus to the input', () => {
        const { officialModel, officialAddPresets } = section.elements;
        const models = DEFAULT_OFFICIAL_MODELS.split(', ');
        const existing = models.pop();
        section.setData({ provider: 'official', officialModel: `custom,  ${existing}, other, ` });
        expect(officialAddPresets.hidden).toBe(false);
        officialAddPresets.focus();
        officialAddPresets.click();
        expect(document.activeElement).toBe(officialModel);
        expect(officialAddPresets.hidden).toBe(true);
        expect(section.getData().officialModel).toBe(
            ['custom', existing, 'other', ...models].join(', ')
        );
        officialModel.value = '';
        officialModel.dispatchEvent(new Event('input'));
        expect(officialAddPresets.hidden).toBe(false);
        officialAddPresets.click();
        expect(officialModel.value).toBe(DEFAULT_OFFICIAL_MODELS);
    });

    it.each(DEDICATED_API_PROVIDER_IDS)(
        'preserves the selection, edits and model order for %s',
        (provider) => {
            const defaults = DEDICATED_API_PROVIDERS[provider].defaultModels;
            const { dedicatedApiAddPresets, dedicatedApiModel, officialAddPresets } =
                section.elements;
            section.setData({
                provider,
                dedicatedApiProviders: {
                    [provider]: { model: 'private-a, private-b', selectedModel: 'private-b' },
                },
            });
            expect(dedicatedApiAddPresets.hidden).toBe(false);
            expect(officialAddPresets.hidden).toBe(true);
            dedicatedApiAddPresets.click();
            expect(dedicatedApiAddPresets.hidden).toBe(true);
            expect(dedicatedApiModel.value).toBe(`private-a, private-b, ${defaults}`);
            switchProvider('web');
            switchProvider(provider);
            expect(section.getData().dedicatedApiProviders[provider]).toMatchObject({
                model: `private-a, private-b, ${defaults}`,
                selectedModel: 'private-b',
            });
            expect(dedicatedApiAddPresets.hidden).toBe(true);
        }
    );

    it('reacts to typing and switching providers without leaking presets to unrelated fields', () => {
        section.setData({ provider: 'deepseek' });
        const { dedicatedApiModel, dedicatedApiAddPresets, officialAddPresets } = section.elements;
        expect(dedicatedApiAddPresets.hidden).toBe(true);
        dedicatedApiModel.value = 'custom';
        dedicatedApiModel.dispatchEvent(new Event('input'));
        expect(dedicatedApiAddPresets.hidden).toBe(false);
        for (const provider of ['zhipu', 'openai', 'web', 'official']) {
            switchProvider(provider);
            expect(officialAddPresets.hidden).toBe(true);
            expect(dedicatedApiAddPresets.hidden).toBe(true);
        }
        switchProvider('deepseek');
        expect(dedicatedApiAddPresets.hidden).toBe(false);
        expect(dedicatedApiModel.value).toBe('custom');
    });

    it('localizes both buttons and the Web availability note', () => {
        section.setData({ provider: 'web' });
        const { webFields, officialAddPresets, dedicatedApiAddPresets, providerSelect } =
            section.elements;
        setLanguagePreference('zh');
        applyTranslations();
        expect(providerSelect.selectedOptions[0].textContent).toBe('Gemini 网页版');
        expect(webFields.textContent).toContain('套餐和剩余额度');
        expect(webFields.textContent).toContain('当前账号的模型菜单');
        expect(officialAddPresets.textContent).toBe('补充预设');
        expect(dedicatedApiAddPresets.textContent).toBe('补充预设');
        setLanguagePreference('en');
        applyTranslations();
        expect(webFields.textContent).toContain('available to your account');
        expect(webFields.textContent).toContain('plan and remaining usage');
        expect(officialAddPresets.textContent).toBe('Add presets');
    });
    function request(prefix = 'dedicated-api') {
        document.getElementById(`${prefix}-refresh-models`).click();
        const { provider, requestId } = sendToBackground.mock.lastCall[0];
        return { provider, requestId };
    }

    function type(input, value) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    it.each(['official', 'openai', 'openai_official', 'deepseek', 'openrouter', 'anthropic'])(
        'previews %s without applying selections before a user choice',
        (provider) => {
            const prefix = ['official', 'openai'].includes(provider) ? provider : 'dedicated-api';
            section.setData({ provider });
            const field = (suffix) => document.getElementById(`${prefix}-${suffix}`);
            const input = field('model');
            const key =
                provider === 'official'
                    ? document.getElementById('api-key-input')
                    : field('api-key');
            type(key, 'dummy-key');
            type(field('base-url'), 'https://example.test/v1');
            type(input, 'z, custom, up');
            const pending = request(prefix);
            expect(sendToBackground).toHaveBeenCalledWith({
                action: 'GET_PROVIDER_MODELS',
                provider,
                requestId: expect.any(String),
                baseUrl: 'https://example.test/v1',
                apiKey: 'dummy-key',
            });
            expect(field('refresh-models').disabled).toBe(true);
            section.modelEditor.receive({
                ...pending,
                ok: true,
                models: ['remote', 'remote', 'custom'],
            });
            expect(input.value).toBe('z, custom, up');
            expect(field('refresh-models').disabled).toBe(false);
            const options = field('model-options');
            expect(options.querySelectorAll('input[value="remote"]')).toHaveLength(1);
            expect(options.querySelector('input[value="custom"]').checked).toBe(true);
            const remote = options.querySelector('input[value="remote"]');
            remote.focus();
            remote.click();
            expect(input.value).toBe('z, custom, up, remote');
            expect(document.activeElement).toBe(remote);
            options.querySelector('input[value="custom"]').click();
            expect(input.value).toBe('z, up, remote');
            field('model-undo').click();
            expect(input.value).toBe('z, custom, up, remote');
            field('model-undo').click();
            expect(input.value).toBe('z, custom, up');
            expect(sendToBackground).toHaveBeenCalledTimes(1);
        }
    );

    it('filters the list without modifying the draft and keeps focus when removing selections', () => {
        section.setData({ provider: 'official', officialModel: 'mine/a, mine/b' });
        const el = (suffix) => document.getElementById(`official-model-${suffix}`);
        const filter = el('selected');
        const rows = () => [...el('options').querySelectorAll('input')];
        filter.click();
        expect(filter.getAttribute('aria-pressed')).toBe('true');
        expect(rows().map((entry) => entry.value)).toEqual(['mine/a', 'mine/b']);
        expect(section.getData().officialModel).toBe('mine/a, mine/b');
        type(el('search'), 'mine/b');
        expect(rows().map((entry) => entry.value)).toEqual(['mine/b']);
        type(el('search'), '');
        rows()[0].click();
        expect(document.activeElement.value).toBe('mine/b');
        rows()[0].click();
        expect(document.activeElement).toBe(filter);
        expect(el('options').textContent).toContain('No models selected');
        el('undo').click();
        expect(rows()[0].checked).toBe(true);
        expect(el('count').textContent).toBe('1 selected');
        filter.click();
        expect(rows().find((entry) => entry.value === 'mine/a').checked).toBe(false);
        expect(section.getData().officialModel).toBe('mine/b');
        filter.click();
        switchProvider('openrouter');
        switchProvider('official');
        expect(filter.getAttribute('aria-pressed')).toBe('false');
        expect(rows().length).toBeGreaterThan(2);
        expect(sendToBackground).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'GET_PROVIDER_MODELS' })
        );
    });

    it('accepts one pasted ID per line, keeps the caret in place and supports undo', () => {
        section.setData({ provider: 'openai', openaiModel: 'existing' });
        const { openaiModel } = section.elements;
        openaiModel.value = 'alpha\r\nbeta\ngamma';
        openaiModel.setSelectionRange(6, 6);
        openaiModel.dispatchEvent(new Event('input'));
        expect(openaiModel.selectionStart).toBe(6);
        expect(section.getData().openaiModel).toBe('alpha,beta,gamma');
        expect(document.getElementById('openai-model-count').textContent).toBe('3 selected');
        document.getElementById('openai-model-undo').click();
        expect(section.getData().openaiModel).toBe('existing');
    });

    it('keeps the local provider mark and filter text aligned with the selection and language', () => {
        section.setData({ provider: 'openrouter' });
        const mark = () => document.querySelector('#connection-provider-icon img');
        const routerIcon = mark().src;
        expect(mark().classList.contains('mono-mark')).toBe(true);
        switchProvider('deepseek');
        const deepSeekIcon = mark().src;
        expect(deepSeekIcon).not.toBe(routerIcon);
        setLanguagePreference('zh');
        applyTranslations();
        document.dispatchEvent(new Event('gemini-language-changed'));
        const filter = document.getElementById('dedicated-api-model-selected');
        expect(filter.title).toBe('仅显示已选模型');
        expect(filter.textContent).toContain('已选 2 个');
        switchProvider('web');
        expect(mark().src).not.toBe(deepSeekIcon);
        switchProvider('openrouter');
        expect(mark().src).toBe(routerIcon);
    });

    it('keeps focus in search while choosing a composition candidate', () => {
        section.setData({ provider: 'openai', openaiModel: 'alpha,beta' });
        const search = document.getElementById('openai-model-search');
        search.focus();
        const arrow = new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            isComposing: true,
            cancelable: true,
        });
        search.dispatchEvent(arrow);
        expect(arrow.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(search);
    });

    it('keeps a bounded view, filters all 5,000 results and supports keyboard navigation', () => {
        section.setData({ provider: 'openai' });
        const pending = request('openai');
        const models = Array.from({ length: 5000 }, (_, i) => `remote/${i}`);
        section.modelEditor.receive({ ...pending, ok: true, models });
        const list = document.getElementById('openai-model-options');
        const search = document.getElementById('openai-model-search');
        expect(list.querySelectorAll('input').length).toBe(60);
        list.querySelector('button').click();
        expect(document.activeElement.value).toBe('remote/60');
        const press = (key) =>
            document.activeElement.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
        press('ArrowDown');
        expect(document.activeElement.value).toBe('remote/61');
        press('Home');
        expect(document.activeElement.value).toBe('remote/0');
        press('ArrowUp');
        expect(document.activeElement).toBe(search);
        type(search, 'REMOTE/4999');
        expect(list.querySelectorAll('input')).toHaveLength(1);
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
        expect(document.activeElement.value).toBe('remote/4999');
        type(search, 'no such model');
        expect(list.textContent).toContain('No matches');
        setLanguagePreference('zh');
        document.dispatchEvent(new Event('gemini-language-changed'));
        expect(list.textContent).toContain('没有匹配');
    });

    it('isolates draft history and ignores responses after source, endpoint and key changes', () => {
        section.setData({ provider: 'openrouter' });
        const {
            dedicatedApiModel,
            dedicatedApiKey,
            dedicatedApiBaseUrl,
            dedicatedApiModelListStatus,
        } = section.elements;
        const stale = [request()];
        type(dedicatedApiModel, 'a, b');
        switchProvider('zhipu');
        expect(section.elements.dedicatedApiRefreshModels.hidden).toBe(true);
        type(dedicatedApiModel, 'other');
        switchProvider('openrouter');
        stale.push(request());
        type(dedicatedApiKey, 'updated');
        stale.push(request());
        type(dedicatedApiBaseUrl, 'https://new.test/v1');
        const active = request();
        for (const prior of stale)
            section.modelEditor.receive({ ...prior, ok: true, models: ['stale'] });
        expect(dedicatedApiModelListStatus.textContent).toContain('Fetching');
        section.modelEditor.receive({ ...active, ok: true, models: ['current'] });
        expect(document.getElementById('dedicated-api-model-options').textContent).toContain(
            'current'
        );
        expect(dedicatedApiModel.value).toBe('a, b');
        document.getElementById('dedicated-api-model-undo').click();
        expect(dedicatedApiModel.value).toBe(DEDICATED_API_PROVIDERS.openrouter.defaultModels);
        switchProvider('zhipu');
        expect(dedicatedApiModel.value).toBe('other');
    });

    it.each(['dedicatedApiBaseUrl', 'dedicatedApiKey'])(
        'rechecks %s when autofill changes it without an input event',
        (field) => {
            section.setData({ provider: 'openrouter' });
            const pending = request();
            section.elements[field].value = 'updated';
            section.modelEditor.receive({ ...pending, ok: true, models: ['old-endpoint'] });
            expect(
                document.getElementById('dedicated-api-model-options').textContent
            ).not.toContain('old-endpoint');
            expect(section.elements.dedicatedApiRefreshModels.disabled).toBe(false);
        }
    );

    it('retains input on empty, failed and timed-out refreshes', () => {
        vi.useFakeTimers();
        section.setData({ provider: 'openrouter' });
        const { dedicatedApiModel, dedicatedApiRefreshModels, dedicatedApiModelListStatus } =
            section.elements;
        const original = dedicatedApiModel.value;
        section.modelEditor.receive({ ...request(), ok: true, models: [] });
        expect(dedicatedApiModelListStatus.textContent).toContain('no chat models');
        section.modelEditor.receive({
            ...request(),
            ok: false,
            errorCode: 'http',
            error: 'HTTP 403',
        });
        expect(dedicatedApiModelListStatus.textContent).toContain('HTTP 403');
        const pending = request();
        vi.advanceTimersByTime(21000);
        expect(dedicatedApiRefreshModels.disabled).toBe(false);
        section.modelEditor.receive({ ...pending, ok: true, models: ['ignored'] });
        expect(dedicatedApiModelListStatus.textContent).toContain('timed out');
        expect(dedicatedApiModel.value).toBe(original);
    });
});
