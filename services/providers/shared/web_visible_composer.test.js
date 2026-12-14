// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://gemini.google.com/app"}
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { prepareWebComposer, stageWebPrompt, submitWebPrompt } from './web_visible_composer.js';
const execute = (func) => Function(`return (${func.toString()})`)();
const prepare = execute(prepareWebComposer),
    stage = execute(stageWebPrompt),
    send = execute(submitWebPrompt);
const settings = { model: 'auto', accountIndex: '0', temporaryChat: false, thinkingLevel: null };
let submitted;
beforeEach(() => {
    history.replaceState({}, '', '/app');
    document.body.innerHTML = `<form><div role="textbox" contenteditable="true"></div><button type="button" class="input-area-switch" aria-expanded="false">Auto</button><button type="button" aria-label="Send message">Send</button></form>`;
    const picker = document.querySelector('.input-area-switch');
    submitted = vi.fn();
    document.querySelector('[aria-label="Send message"]').onclick = submitted;
    document.execCommand = (command, _, value) => {
        document.querySelector('[role=textbox]').textContent = value;
        return command === 'insertText';
    };
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const close = () => {
        menu.remove();
        picker.setAttribute('aria-expanded', 'false');
    };
    picker.onclick = () => {
        if (menu.isConnected) return close();
        document.body.append(menu);
        picker.setAttribute('aria-expanded', 'true');
    };
    menu.onkeydown = (event) => {
        if (event.key === 'Escape') close();
    };
    for (const [role, labels] of [
        ['menuitemradio', ['Auto', '4 Hydrogen', '4 Neon', '4 Carbon']],
        ['radio', ['Low', 'Medium', 'High']],
    ]) {
        for (const label of labels) {
            const item = document.createElement('button');
            item.setAttribute('role', role);
            item.textContent = label;
            item.setAttribute('aria-checked', String(label === labels[0]));
            item.onclick = () => {
                for (const other of menu.querySelectorAll(`[role=${role}]`))
                    other.setAttribute('aria-checked', String(other === item));
                if (role === 'menuitemradio') picker.textContent = label;
                else close();
            };
            menu.append(item);
        }
    }
});
afterEach(() => {
    delete globalThis.geminiNexusComposer;
    delete document.execCommand;
    vi.useRealTimers();
});
describe('Gemini Web visible model selection', () => {
    it.each([
        ['auto', null],
        ['hydrogen', 'low'],
        ['neon', 'medium'],
        ['carbon', 'high'],
    ])(
        'selects %s and confirms the level before submitting exactly once',
        async (model, thinkingLevel) => {
            expect(await prepare({ ...settings, model, thinkingLevel })).toBe('ready');
            expect(stage('first\nsecond')).toBe(true);
            expect(send()).toBe('sent');
            expect(send()).toBe('draft');
            expect(submitted).toHaveBeenCalledTimes(1);
            document.querySelector('.input-area-switch').click();
            expect(
                document
                    .querySelector('[role=menuitemradio][aria-checked=true]')
                    .textContent.toLowerCase()
            ).toContain(model);
            if (thinkingLevel)
                expect(
                    document
                        .querySelector('[role=radio][aria-checked=true]')
                        .textContent.toLowerCase()
                ).toBe(thinkingLevel);
        }
    );
    it('does not activate a locked option or enter any text', async () => {
        document.querySelector('.input-area-switch').click();
        const row = document.querySelectorAll('[role=menuitemradio]')[2];
        row.setAttribute('aria-disabled', 'true');
        row.onclick = vi.fn();
        expect(await prepare({ ...settings, model: 'neon', thinkingLevel: 'low' })).toBe('locked');
        expect(row.onclick).not.toHaveBeenCalled();
        expect(stage('no')).toBe(false);
    });
    it('rejects a mismatched level when the page never accepts the change', async () => {
        vi.useFakeTimers();
        document.querySelector('.input-area-switch').click();
        document.querySelectorAll('[role=radio]')[2].onclick = () => {};
        const status = prepare({ ...settings, model: 'carbon', thinkingLevel: 'high' });
        await vi.advanceTimersByTimeAsync(5500);
        expect(await status).toBe('thinking');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('stops when temporary mode cannot be verified or is turned off before sending', async () => {
        expect(await prepare({ ...settings, temporaryChat: true })).toBe('temporary');
        const button = document.createElement('button');
        button.setAttribute('aria-label', 'Temporary chat');
        button.onclick = () => button.setAttribute('aria-pressed', 'true');
        document.body.append(button);
        expect(await prepare({ ...settings, temporaryChat: true })).toBe('ready');
        expect(stage('test')).toBe(true);
        button.setAttribute('aria-pressed', 'false');
        expect(send()).toBe('temporary');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('never overwrites a draft or sends after a user changed models', async () => {
        const editor = document.querySelector('[role=textbox]');
        editor.textContent = 'existing';
        expect(await prepare(settings)).toBe('draft');
        editor.textContent = '';
        expect(await prepare(settings)).toBe('ready');
        expect(stage('test')).toBe(true);
        document.querySelector('.input-area-switch').textContent = '4 Neon';
        expect(send()).toBe('model');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('requires the specified account and a new chat', async () => {
        expect(await prepare({ ...settings, accountIndex: '1' })).toBe('page');
        history.replaceState({}, '', '/app/old');
        expect(await prepare(settings)).toBe('page');
    });
});
