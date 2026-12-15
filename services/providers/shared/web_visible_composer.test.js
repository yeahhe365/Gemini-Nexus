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
            expect(stage('first\nsecond')).toBe('staged');
            expect(send()).toBe('sent');
            expect(send()).toBe('changed');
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
    it.each([
        [180, 'false', '<button role="radio" aria-checked="true">低</button>'],
        [180, 'true', '<button role="radio" aria-checked="true">低</button>'],
        [0, 'false', '<button role="radio" aria-checked="true" aria-label="低">✓</button>'],
    ])('verifies Hydrogen Low after %i ms (aria-expanded=%s)', async (delay, expanded, low) => {
        vi.useFakeTimers();
        const picker = document.querySelector('.input-area-switch');
        picker.textContent = '自动';
        picker.click();
        const menu = document.querySelector('[role=menu]');
        menu.innerHTML = `<gem-menu-item role="menuitemradio" aria-checked="true">自动</gem-menu-item>
            <gem-menu-item role="menuitemradio" aria-checked="false">日常帮助\n4 Hydrogen</gem-menu-item>`;
        const [auto, hydrogen] = menu.children;
        hydrogen.onclick = () => {
            auto.setAttribute('aria-checked', 'false');
            hydrogen.setAttribute('aria-checked', 'true');
            picker.textContent = '4 Hydrogen';
            picker.setAttribute('aria-expanded', expanded);
            const finishClose = () => {
                picker.setAttribute('aria-expanded', 'false');
                menu.remove();
                menu.insertAdjacentHTML('beforeend', low);
            };
            if (delay) setTimeout(finishClose, delay);
            else finishClose();
        };
        picker.click();
        const opens = vi.spyOn(picker, 'click');
        const status = prepare({ ...settings, model: 'hydrogen', thinkingLevel: 'low' });
        await vi.advanceTimersByTimeAsync(6000);
        expect(await status).toBe('ready');
        expect(opens).toHaveBeenCalledTimes(2);
        expect(menu.isConnected).toBe(false);
        expect(submitted).not.toHaveBeenCalled();
    });
    it('does not trust a checked level in a closing menu when Gemini rejects it', async () => {
        vi.useFakeTimers();
        const picker = document.querySelector('.input-area-switch');
        picker.click();
        const menu = document.querySelector('[role=menu]');
        const high = menu.querySelectorAll('[role=radio]')[2];
        high.onclick = () => {
            high.setAttribute('aria-checked', 'true');
            picker.setAttribute('aria-expanded', 'false');
            setTimeout(() => {
                menu.remove();
                high.setAttribute('aria-checked', 'false');
            }, 180);
        };
        const status = prepare({ ...settings, model: 'hydrogen', thinkingLevel: 'high' });
        await vi.advanceTimersByTimeAsync(6000);
        expect(await status).toBe('thinking');
        expect(stage('test')).toBe('changed');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('does not activate a locked option or enter any text', async () => {
        document.querySelector('.input-area-switch').click();
        const row = document.querySelectorAll('[role=menuitemradio]')[2];
        row.setAttribute('aria-disabled', 'true');
        row.onclick = vi.fn();
        expect(await prepare({ ...settings, model: 'neon', thinkingLevel: 'low' })).toBe('locked');
        expect(row.onclick).not.toHaveBeenCalled();
        expect(stage('no')).toBe('changed');
    });
    it('captures visible models and lock icons without opening or selecting anything extra', async () => {
        const picker = document.querySelector('.input-area-switch');
        picker.click();
        const [auto, hydrogen, neon, carbon] = document.querySelectorAll('[role=menuitemradio]');
        auto.textContent = '自动';
        hydrogen.innerHTML =
            '日常帮助\n4 Hydrogen<mat-icon aria-hidden="true" fonticon="lock"></mat-icon>';
        neon.setAttribute('role', 'option');
        neon.textContent = '';
        neon.setAttribute('aria-label', '4 Neon');
        carbon.hidden = true;
        const click = vi.fn();
        for (const item of [auto, hydrogen, neon, carbon]) item.onclick = click;
        picker.click();
        const opens = vi.spyOn(picker, 'click');
        expect(await prepare({ ...settings, captureAvailability: true })).toEqual({
            status: 'ready',
            availability: { auto: true, hydrogen: false, neon: true },
        });
        expect(opens).toHaveBeenCalledOnce();
        expect(click).not.toHaveBeenCalled();
        expect(stage('test')).toBe('staged');
    });
    it('reports a locked request and skips temporarily disabled models without writing', async () => {
        document.querySelector('.input-area-switch').click();
        const [, hydrogen, neon, carbon] = document.querySelectorAll('[role=menuitemradio]');
        hydrogen.disabled = true;
        neon.setAttribute('aria-disabled', 'true');
        carbon.innerHTML = '4 Carbon<mat-icon data-mat-icon-name="lock"></mat-icon>';
        carbon.setAttribute('aria-disabled', 'true');
        carbon.onclick = vi.fn();
        expect(await prepare({ ...settings, model: 'carbon', captureAvailability: true })).toEqual({
            status: 'locked',
            availability: { auto: true, carbon: false },
        });
        expect(carbon.onclick).not.toHaveBeenCalled();
        expect(stage('test')).toBe('changed');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('keeps a disabled-only request blocked without caching the model as locked', async () => {
        document.querySelector('.input-area-switch').click();
        const [, hydrogen, neon, carbon] = document.querySelectorAll('[role=menuitemradio]');
        hydrogen.setAttribute('aria-disabled', 'true');
        neon.remove();
        carbon.remove();
        expect(
            await prepare({ ...settings, model: 'hydrogen', captureAvailability: true })
        ).toEqual({
            status: 'locked',
            availability: { auto: true },
        });
        expect(stage('test')).toBe('changed');
    });
    it('omits missing or ambiguous models even when the requested option is absent', async () => {
        vi.useFakeTimers();
        document.querySelector('.input-area-switch').click();
        const menu = document.querySelector('[role=menu]');
        menu.innerHTML = `<button role="menuitemradio">Auto</button>
            <button role="menuitemradio">4 Hydrogen</button>
            <button role="menuitemradio">4 Hydrogen<mat-icon fonticon="lock"></mat-icon></button>
            <button role="option">4 Neon / 4 Hydrogen</button>`;
        const result = prepare({ ...settings, model: 'carbon', captureAvailability: true });
        await vi.advanceTimersByTimeAsync(5000);
        expect(await result).toEqual({ status: 'menu', availability: { auto: true } });
        expect(stage('test')).toBe('changed');
    });
    it.each(['Auto', '4 Neon / Auto'])(
        'does not use the first matching row when the menu is ambiguous (%s)',
        async (label) => {
            vi.useFakeTimers();
            document.querySelector('.input-area-switch').click();
            const menu = document.querySelector('[role=menu]');
            const auto = menu.firstElementChild;
            if (label === 'Auto') menu.append(auto.cloneNode(true));
            else auto.textContent = label;
            const pending = prepare({ ...settings, captureAvailability: true });
            await vi.advanceTimersByTimeAsync(10000);
            expect(await pending).toMatchObject({ status: 'menu' });
            expect(stage('sample')).toBe('changed');
            expect(submitted).not.toHaveBeenCalled();
        }
    );
    it('keeps the string status when no menu can be read', async () => {
        expect(await prepare({ ...settings, accountIndex: '1', captureAvailability: true })).toBe(
            'page'
        );
    });
    it.each(['duplicate', 'conflicting label', 'redraw'])(
        'requires one unambiguous thinking level before changing it (%s)',
        async (scenario) => {
            vi.useFakeTimers();
            document.querySelector('.input-area-switch').click();
            const menu = document.querySelector('[role=menu]');
            const high = menu.querySelectorAll('[role=radio]')[2];
            const stale = high.cloneNode(true);
            if (scenario === 'conflicting label') high.setAttribute('aria-label', 'Low');
            else menu.prepend(stale);
            const blocked = scenario === 'conflicting label' ? high : stale;
            const click = vi.spyOn(blocked, 'click');
            if (scenario === 'redraw') setTimeout(() => stale.remove(), 450);
            const pending = prepare({ ...settings, model: 'neon', thinkingLevel: 'high' });
            await vi.advanceTimersByTimeAsync(10000);
            expect(click).not.toHaveBeenCalled();
            expect(await pending).toBe(scenario === 'redraw' ? 'ready' : 'thinking');
            if (scenario !== 'redraw') expect(stage('sample')).toBe('changed');
            expect(submitted).not.toHaveBeenCalled();
        }
    );
    it('rejects a mismatched level when the page never accepts the change', async () => {
        vi.useFakeTimers();
        document.querySelector('.input-area-switch').click();
        document.querySelectorAll('[role=radio]')[2].onclick = () => {};
        const status = prepare({ ...settings, model: 'carbon', thinkingLevel: 'high' });
        await vi.advanceTimersByTimeAsync(5500);
        expect(await status).toBe('thinking');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('reports a site already in temporary mode for read-only recovery decisions', async () => {
        document.body.append(document.createElement('temporary-chat-header'));
        expect(await prepare({ ...settings, captureAvailability: true })).toMatchObject({
            status: 'ready',
            temporary: true,
        });
    });
    it('stops when temporary mode cannot be verified or is turned off before sending', async () => {
        expect(await prepare({ ...settings, temporaryChat: true })).toBe('temporary');
        const button = document.createElement('button');
        button.setAttribute('aria-label', 'Temporary chat');
        button.onclick = () => button.setAttribute('aria-pressed', 'true');
        document.body.append(button);
        expect(await prepare({ ...settings, temporaryChat: true })).toBe('ready');
        expect(stage('test')).toBe('staged');
        button.setAttribute('aria-pressed', 'false');
        expect(send()).toBe('temporary');
        expect(submitted).not.toHaveBeenCalled();
    });
    it.each(['  ', '\n', '<p>&nbsp;</p>', '<p><br></p><p><br></p>', '<p>\u200b</p>'])(
        'replaces only empty markup %j in the selected editor',
        async (html) => {
            const field = document.querySelector('[role=textbox]');
            field.className = 'ql-editor ql-blank';
            field.innerHTML = html;
            expect(await prepare(settings)).toBe('ready');
            const write = document.execCommand;
            document.execCommand = (...args) => {
                const range = window.getSelection().getRangeAt(0);
                expect(range.startContainer).toBe(field);
                expect(range.startOffset).toBe(0);
                expect(range.endContainer).toBe(field);
                expect(range.endOffset).toBe(field.childNodes.length);
                return write(...args);
            };
            expect(stage('one\n\ntwo')).toBe('staged');
            expect(send()).toBe('sent');
            expect(submitted).toHaveBeenCalledOnce();
        }
    );
    it('waits for temporary initialization text to disappear without clearing it', async () => {
        vi.useFakeTimers();
        const field = document.querySelector('[role=textbox]');
        field.textContent = 'loading';
        const pending = prepare(settings);
        await vi.advanceTimersByTimeAsync(300);
        expect(field.textContent).toBe('loading');
        expect(document.querySelector('[role=menu]')).toBeNull();
        field.innerHTML = '<p><br></p>';
        await vi.advanceTimersByTimeAsync(150);
        expect(await pending).toBe('ready');
    });
    it.each([
        '<span contenteditable="false"></span>',
        '<p><img></p>',
        '<p>\u200b</p>',
        '<p>\u200b saved</p>',
    ])('preserves non-text content and ambiguous drafts %j', async (html) => {
        vi.useFakeTimers();
        const field = document.querySelector('[role=textbox]');
        if (html.includes('saved')) field.className = 'ql-editor ql-blank';
        field.innerHTML = html;
        const pending = prepare(settings);
        await vi.advanceTimersByTimeAsync(1200);
        expect(await pending).toBe('existing');
        expect(stage('test')).toBe('changed');
        expect(field.innerHTML).toBe(html);
        expect(submitted).not.toHaveBeenCalled();
    });
    it('blocks recovered attachments before writing, and newly added ones before sending', async () => {
        const preview = document.createElement('uploader-file-preview');
        expect(await prepare(settings)).toBe('ready');
        document.querySelector('form').append(preview);
        expect(stage('hello')).toBe('existing');
        expect(document.querySelector('[role=textbox]').textContent).toBe('');
        preview.hidden = true;
        expect(stage('hello')).toBe('staged');
        preview.hidden = false;
        expect(send()).toBe('attachment');
        preview.remove();
        document.querySelector('[role=textbox]').append(document.createElement('img'));
        expect(send()).toBe('draft');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('never overwrites a draft or sends after a user changed models', async () => {
        vi.useFakeTimers();
        const editor = document.querySelector('[role=textbox]');
        editor.textContent = 'existing';
        const ready = prepare(settings);
        await vi.advanceTimersByTimeAsync(1200);
        expect(await ready).toBe('existing');
        editor.textContent = '';
        expect(await prepare(settings)).toBe('ready');
        expect(stage('test')).toBe('staged');
        document.querySelector('.input-area-switch').textContent = '4 Neon';
        expect(send()).toBe('model');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('requires the specified account and a new chat', async () => {
        expect(await prepare({ ...settings, accountIndex: '1' })).toBe('page');
        history.replaceState({}, '', '/app/old');
        expect(await prepare(settings)).toBe('page');
    });
    it('waits for the editor to reappear after closing the model menu', async () => {
        vi.useFakeTimers();
        const field = document.querySelector('[role=textbox]');
        document.querySelector('.input-area-switch').click();
        document.querySelector('[role=menu]').addEventListener('keydown', () => {
            field.remove();
            setTimeout(() => document.querySelector('form').prepend(field), 600);
        });
        const ready = prepare(settings);
        await vi.advanceTimersByTimeAsync(700);
        expect(await ready).toBe('ready');
        expect(stage('text')).toBe('staged');
        expect(send()).toBe('sent');
    });
    it('opens a picker that was not interactive on first render', async () => {
        vi.useFakeTimers();
        const picker = document.querySelector('.input-area-switch');
        const open = picker.onclick;
        picker.onclick = () => {
            picker.onclick = open;
        };
        const ready = prepare(settings);
        await vi.advanceTimersByTimeAsync(5000);
        expect(await ready).toBe('ready');
    });
    it('accepts equivalent recreated controls, paragraphs, blank lines and nonbreaking spaces', async () => {
        expect(await prepare(settings)).toBe('ready');
        const picker = document.querySelector('.input-area-switch');
        picker.replaceWith(picker.cloneNode(true));
        const editor = document.querySelector('[role=textbox]');
        expect(stage('first line\r\n\r\nsecond')).toBe('staged');
        const replacement = editor.cloneNode(false);
        replacement.innerHTML = '<p>first&nbsp;line</p><p><br></p><p><span>second</span></p>';
        editor.replaceWith(replacement);
        expect(send()).toBe('sent');
        expect(submitted).toHaveBeenCalledOnce();
    });
    it.each(['firstsecond', 'first\nsecond', 'first\n\nchanged', 'first\n\nsecond '])(
        'blocks a modified draft %j',
        async (value) => {
            expect(await prepare(settings)).toBe('ready');
            expect(stage('first\n\nsecond')).toBe('staged');
            document.querySelector('[role=textbox]').textContent = value;
            expect(send()).toBe('draft');
            expect(submitted).not.toHaveBeenCalled();
        }
    );
    it('does not insert text into a restored draft or another focused control', async () => {
        expect(await prepare(settings)).toBe('ready');
        document.execCommand = vi.fn();
        const field = document.querySelector('[role=textbox]');
        field.onfocus = () => document.querySelector('.input-area-switch').focus();
        expect(stage('sample')).toBe('editor');
        field.onfocus = () => {
            field.textContent = 'restored';
        };
        expect(stage('sample')).toBe('existing');
        expect(document.execCommand).not.toHaveBeenCalled();
    });
    it('blocks a form replacement, ambiguous editors and navigation in the same document', async () => {
        expect(await prepare(settings)).toBe('ready');
        expect(stage('test')).toBe('staged');
        const form = document.querySelector('form');
        const other = form.cloneNode(true);
        document.body.append(other);
        expect(send()).toBe('editor');
        form.remove();
        expect(send()).toBe('changed');
        history.replaceState({}, '', '/u/1/app');
        expect(send()).toBe('page');
        expect(submitted).not.toHaveBeenCalled();
    });
    it('waits for a unique enabled button in the same form', async () => {
        expect(await prepare(settings)).toBe('ready');
        expect(stage('test')).toBe('staged');
        const button = document.querySelector('[aria-label="Send message"]');
        button.setAttribute('aria-label', '发送消息');
        button.disabled = true;
        document.body.append(button.cloneNode(true));
        expect(send()).toBe('send');
        button.disabled = false;
        const duplicate = button.cloneNode(true);
        button.after(duplicate);
        expect(send()).toBe('send');
        duplicate.hidden = true;
        expect(send()).toBe('sent');
        expect(submitted).toHaveBeenCalledOnce();
    });
    it('waits for a stale picker label to match the confirmed model', async () => {
        vi.useFakeTimers();
        const picker = document.querySelector('.input-area-switch');
        picker.click();
        document.querySelector('[role=menu]').addEventListener('keydown', () => {
            picker.textContent = 'Auto';
            setTimeout(() => {
                picker.textContent = '4 Hydrogen';
            }, 600);
        });
        const ready = prepare({ ...settings, model: 'hydrogen', thinkingLevel: 'low' });
        await vi.advanceTimersByTimeAsync(700);
        expect(await ready).toBe('ready');
        expect(stage('sample')).toBe('staged');
        expect(send()).toBe('sent');
    });
    it('does not click Stop when the wrapper still has the Send class', async () => {
        expect(await prepare(settings)).toBe('ready');
        expect(stage('sample')).toBe('staged');
        const button = document.querySelector('[aria-label="Send message"]');
        button.className = 'send-button';
        button.setAttribute('aria-label', '停止生成');
        expect(send()).toBe('send');
        expect(submitted).not.toHaveBeenCalled();
    });
});
