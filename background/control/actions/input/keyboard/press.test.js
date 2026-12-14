import { describe, expect, it, vi } from 'vitest';
import { KeyboardActions } from './index.js';
import { handlePressKey } from './press.js';

function createHandler() {
    return {
        cmd: vi.fn(() => Promise.resolve({})),
        bringPageToFront: vi.fn(() => Promise.resolve()),
        waitHelper: {
            execute: vi.fn(async (fn) => fn()),
        },
    };
}

describe('handlePressKey', () => {
    it('returns a clear error when key is missing', async () => {
        const handler = createHandler();

        const result = await handlePressKey(handler, {});

        expect(result).toBe("Error pressing key : 'key' must be a non-empty string.");
        expect(handler.cmd).not.toHaveBeenCalled();
    });

    it('releases only the held modifiers when the action is cancelled', async () => {
        const sendCommand = vi.fn(async () => ({}));
        const connection = {
            sendCommand,
            isActionCancelled: () => sendCommand.mock.calls.length > 0,
        };
        const handler = new KeyboardActions(connection, {}, createHandler().waitHelper);
        handler.bringPageToFront = vi.fn(async () => {});
        expect(await handler.pressKey({ key: 'Control+Shift+R' })).toMatch(/cancelled/);
        expect(sendCommand.mock.calls.map(([, p]) => [p.key, p.type])).toEqual([
            ['Control', 'keyDown'],
            ['Control', 'keyUp'],
        ]);
    });

    it('dispatches modifier combinations in order', async () => {
        const handler = createHandler();

        const result = await handlePressKey(handler, { key: 'Control+Shift+R' });

        expect(result).toBe('Pressed key: Control+Shift+R');
        expect(handler.cmd.mock.calls.map((call) => [call[0], call[1].type, call[1].key])).toEqual([
            ['Input.dispatchKeyEvent', 'keyDown', 'Control'],
            ['Input.dispatchKeyEvent', 'keyDown', 'Shift'],
            ['Input.dispatchKeyEvent', 'keyDown', 'R'],
            ['Input.dispatchKeyEvent', 'keyUp', 'R'],
            ['Input.dispatchKeyEvent', 'keyUp', 'Shift'],
            ['Input.dispatchKeyEvent', 'keyUp', 'Control'],
        ]);
    });
});
