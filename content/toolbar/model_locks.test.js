// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';

beforeAll(async () => {
    await import('../../shared/config/constants_global.js');
    await import('../../shared/models/web_model_catalog.js');
    await import('./model_options.js');
    await import('./i18n.js');
    await import('./view/index.js');
    await import('./ui/toolbar_ui.js');
});

it('keeps locked Web choices selected, localizes the reason and never locks API choices', () => {
    const select = document.createElement('select');
    const ui = Object.create(window.GeminiToolbarUI.prototype);
    ui.view = Object.create(window.GeminiToolbarView.prototype);
    ui.view.elements = { askModelSelect: select };
    const change = vi.fn();
    select.addEventListener('change', change);
    window.GeminiToolbarI18n.setLanguagePreference('zh');
    ui.updateModelList({ provider: 'web' }, 'carbon');
    ui.updateWebModelLocks(['carbon']);
    expect(select.value).toBe('carbon');
    expect(select.selectedOptions[0].disabled).toBe(true);
    expect(select.selectedOptions[0].text).toMatch(/🔒.*4 Carbon.*当前账号不可用/);
    expect(select.options[0].disabled).toBe(false);
    ui.updateModelList({ provider: 'openai', openaiModel: 'carbon' }, 'carbon');
    expect(select.options[0].disabled).toBe(false);
    expect(select.options[0].text).toBe('carbon');
    window.GeminiToolbarI18n.setLanguagePreference('en');
    ui.updateModelList({ provider: 'web' }, 'carbon');
    expect(select.selectedOptions[0].text).toContain('Unavailable for this account');
    ui.updateWebModelLocks([]);
    expect(select.selectedOptions[0].disabled).toBe(false);
    expect(select.selectedOptions[0].text).toBe('4 Carbon');
    expect(change).not.toHaveBeenCalled();
});
