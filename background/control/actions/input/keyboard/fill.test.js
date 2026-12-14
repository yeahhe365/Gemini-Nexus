// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { handleFillElement, handleFillForm } from './fill.js';

// Like CDP, keep the original node references after a page replaces a field.
function createHandler(html) {
    document.body.innerHTML = html;
    const nodes = new Map(Array.from(document.querySelectorAll('[id]'), (node) => [node.id, node]));
    return {
        getObjectIdFromUid: vi.fn(async (uid) => {
            if (!nodes.has(uid)) throw new Error(`Element ${uid} is detached from the DOM.`);
            return nodes.get(uid);
        }),
        waitHelper: { execute: vi.fn(async (fn) => fn()) },
        cmd: vi.fn(async (method, params) => {
            expect(method).toBe('Runtime.callFunctionOn');
            const injected = new Function(`return (${params.functionDeclaration})`)();
            return {
                result: {
                    value: injected.apply(
                        params.objectId,
                        params.arguments.map((arg) => arg.value)
                    ),
                },
            };
        }),
    };
}

const field = (id) => document.getElementById(id);
const fill = (handler, value, uid = 'target') => handleFillElement(handler, { uid, value });

describe('handleFillElement', () => {
    it('rejects malformed values before interacting with the page', async () => {
        const handler = createHandler('<input id="target">');
        await expect(fill(handler, undefined)).rejects.toThrow("'value' must be a string.");
        expect(handler.getObjectIdFromUid).not.toHaveBeenCalled();
    });

    it('does not type into another field after a page replaces a control', async () => {
        const handler = createHandler('<input id="first" value="012345"><input id="target">');
        field('first').focus();
        field('target').replaceWith(field('target').cloneNode());
        await expect(fill(handler, 'ABCD')).rejects.toThrow('detached from the DOM');
        expect(field('first').value).toBe('012345');
        expect(field('target').value).toBe('');
    });

    it.each(['focus', 'beforeinput'])(
        'refuses edits after focus is diverted during %s',
        async (event) => {
            const handler = createHandler('<input id="first" value="stay"><input id="target">');
            field('target').addEventListener(event, () => field('first').focus());
            await expect(fill(handler, 'ABCD')).rejects.toThrow(/focus/);
            expect(field('first').value).toBe('stay');
            expect(field('target').value).toBe('');
        }
    );

    it.each([
        ['<input disabled id="target" value="old">', /disabled/],
        ['<input id="target" readonly value="old">', /read-only/],
        ['<input id="target" maxlength="4" value="old">', /maxlength/],
        ['<fieldset disabled><input id="target" value="old"></fieldset>', /disabled/],
        ['<div aria-disabled="true"><input id="target" value="old"></div>', /disabled/],
        ['<input type="button" id="target" value="old">', /not an editable/],
    ])('rejects unavailable targets without altering their values (%s)', async (html, reason) => {
        const handler = createHandler(html);
        await expect(fill(handler, 'ABCDE')).rejects.toThrow(reason);
        expect(field('target').value).toBe('old');
    });

    it('delivers change events to controlled inputs and preserves Unicode', async () => {
        const handler = createHandler('<input role="combobox" id="target" value="old">');
        const input = field('target');
        const instanceSetter = vi.fn();
        Object.defineProperty(input, 'value', {
            get: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get,
            set: instanceSetter,
        });
        const events = [];
        for (const type of ['beforeinput', 'input', 'change'])
            input.addEventListener(type, () => events.push([type, input.value]));
        await expect(fill(handler, '中文样例')).resolves.toBe('Filled element target');
        expect(instanceSetter).not.toHaveBeenCalled();
        expect(events).toEqual([
            ['beforeinput', 'old'],
            ['input', '中文样例'],
            ['change', '中文样例'],
        ]);
        await fill(handler, '');
        expect(input.value).toBe('');
    });

    it('honors cancelled beforeinput and catches a deferred controlled-input rollback', async () => {
        const handler = createHandler('<input id="target" value="old">');
        const input = field('target');
        input.addEventListener('beforeinput', (event) => event.preventDefault(), { once: true });
        await expect(fill(handler, 'new')).rejects.toThrow('rejected');
        expect(input.value).toBe('old');
        handler.waitHelper.execute.mockImplementation(async (fn) => {
            await fn();
            input.value = 'old';
        });
        await expect(fill(handler, 'new')).rejects.toThrow('did not retain');
    });

    it('accepts newlines in textareas and rejects an invalid number before writing', async () => {
        const handler = createHandler(
            '<textarea id="target"></textarea><input id="n" type="number" value="42">'
        );
        await fill(handler, '甲\r\n乙');
        expect(field('target').value).toBe('甲\n乙');
        await expect(fill(handler, 'abc', 'n')).rejects.toThrow('format');
        expect(field('n').value).toBe('42');
    });

    it('fills checkboxes and verifies switches without forcing disabled or unresponsive toggles', async () => {
        const handler = createHandler(
            '<input id="target" type="checkbox"><input id="off" type="checkbox" disabled><button id="sw" role="switch" aria-checked="false"></button>'
        );
        await fill(handler, 'true');
        expect(field('target').checked).toBe(true);
        await fill(handler, 'false');
        expect(field('target').checked).toBe(false);
        await expect(fill(handler, 'true', 'off')).rejects.toThrow('disabled');
        expect(field('off').checked).toBe(false);
        await expect(fill(handler, 'true', 'sw')).rejects.toThrow('toggle state');
        expect(field('sw').getAttribute('aria-checked')).toBe('false');
        field('sw').addEventListener('click', () =>
            field('sw').setAttribute('aria-checked', 'true')
        );
        await fill(handler, 'true', 'sw');
    });
});

const cities = `<select id="target"><option value="sz">Suzhou</option><option value="sh" label="Shanghai">SH</option><option value="nb" disabled>Ningbo</option><optgroup disabled><option value="hz">Hangzhou</option></optgroup></select>`;
describe('select options', () => {
    it.each(['missing', 'Ningbo', 'nb', 'hz', 'Hangzhou'])(
        'rejects %s and keeps the original selection',
        async (choice) => {
            const handler = createHandler(cities);
            const changed = vi.fn();
            field('target').addEventListener('change', changed);
            await expect(fill(handler, choice)).rejects.toThrow(/matching option/);
            expect(field('target').value).toBe('sz');
            expect(changed).not.toHaveBeenCalled();
        }
    );

    it.each(['sh', 'Shanghai', 'SH'])('selects a valid value or label (%s)', async (choice) => {
        const handler = createHandler(cities);
        await fill(handler, choice);
        expect(field('target').value).toBe('sh');
    });
});

describe('handleFillForm', () => {
    it('does not write or advance after cancellation during cursor motion', async () => {
        const handler = createHandler('<input id="first" value="old"><input id="second">');
        let cancelled = false;
        handler.connection = { isActionCancelled: () => cancelled };
        handler.moveCursorToElement = async () => {
            cancelled = true;
        };
        const result = await handleFillForm(handler, {
            elements: [
                { uid: 'first', value: 'new' },
                { uid: 'second', value: 'next' },
            ],
        });
        expect(result).toContain('Filling cancelled');
        expect(handler.cmd).not.toHaveBeenCalled();
        expect(handler.getObjectIdFromUid).toHaveBeenCalledTimes(1);
        expect(field('first').value).toBe('old');
    });

    it('does not advance when cancelled as the first edit settles', async () => {
        const handler = createHandler('<input id="first"><input id="second">');
        let cancelled = false;
        handler.connection = { isActionCancelled: () => cancelled };
        handler.waitHelper.execute.mockImplementation(async (fn) => {
            await fn();
            cancelled = true;
        });
        const result = await handleFillForm(handler, {
            elements: [
                { uid: 'first', value: 'written' },
                { uid: 'second', value: 'next' },
            ],
        });
        expect(result).toContain('Filling cancelled');
        expect(handler.getObjectIdFromUid).toHaveBeenCalledTimes(1);
        expect(field('first').value).toBe('written');
        expect(field('second').value).toBe('');
    });

    it('validates all entries before the first write', async () => {
        const handler = createHandler('<input id="target">');
        expect(
            await handleFillForm(handler, {
                elements: [{ uid: 'target', value: 'hello' }, { uid: 'missing' }],
            })
        ).toBe("Error: Each form element requires a string 'value'.");
        expect(handler.getObjectIdFromUid).not.toHaveBeenCalled();
    });
    it.each(['<input id="second" disabled>', ''])(
        'halts on a disabled or stale second field (%s)',
        async (html) => {
            const handler = createHandler(
                `<input id="first">${html}<input id="third" value="unchanged">`
            );
            const result = await handleFillForm(handler, {
                elements: [
                    { uid: 'first', value: 'ABCDE' },
                    { uid: 'second', value: 'XYZ' },
                    { uid: 'third', value: 'must not run' },
                ],
            });
            expect(result).toContain('Error filling form element 2/3 (second)');
            expect(result).toContain('take_snapshot before retrying');
            expect(field('first').value).toBe('ABCDE');
            expect(field('third').value).toBe('unchanged');
            expect(handler.getObjectIdFromUid).toHaveBeenCalledTimes(2);
        }
    );
});
