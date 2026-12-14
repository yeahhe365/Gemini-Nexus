import { describe, expect, it, vi } from 'vitest';
import { MouseActions } from './mouse.js';

function createActions() {
    const connection = {
        sendCommand: vi.fn((method) => {
            if (method === 'DOM.resolveNode') {
                return Promise.resolve({ object: { objectId: 'object-1' } });
            }
            if (method === 'DOM.getBoxModel') {
                return Promise.resolve({
                    model: {
                        content: [0, 10, 20, 10, 20, 30, 0, 30],
                    },
                });
            }
            return Promise.resolve({ result: { value: true } });
        }),
    };
    const snapshotManager = {
        getBackendNodeId: vi.fn(() => 123),
    };
    const waitHelper = {
        execute: vi.fn(async (fn) => fn()),
    };
    return {
        actions: new MouseActions(connection, snapshotManager, waitHelper),
        connection,
    };
}

describe('MouseActions', () => {
    it('hovers over an element center using trusted mouse events', async () => {
        const { actions, connection } = createActions();

        const result = await actions.hoverElement({ uid: '1_2' });

        expect(result).toBe('Hovered element 1_2 at 10,20');
        expect(connection.sendCommand).toHaveBeenCalledWith('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: 10,
            y: 20,
        });
    });
});

function dispatches(connection) {
    return connection.sendCommand.mock.calls
        .filter(([method]) => method === 'Input.dispatchMouseEvent')
        .map(([, params]) => [params.type, params.clickCount]);
}

describe('MouseActions.clickElement', () => {
    it('performs a real double click with both counts', async () => {
        const { actions, connection } = createActions();
        expect(await actions.clickElement({ uid: '1_2', dblClick: true })).toContain(
            'Double Click'
        );
        expect(dispatches(connection)).toEqual([
            ['mouseMoved', undefined],
            ['mousePressed', 1],
            ['mouseReleased', 1],
            ['mousePressed', 2],
            ['mouseReleased', 2],
        ]);
    });

    it.each(['disabled', 'obscured', 'detached', false, undefined])(
        'refuses a failed hit test (%s) without synthetic clicks',
        async (status) => {
            const { actions, connection } = createActions();
            const original = connection.sendCommand.getMockImplementation();
            connection.sendCommand.mockImplementation(async (method, params) => {
                if (method === 'Runtime.callFunctionOn') return { result: { value: status } };
                return original(method, params);
            });
            await expect(actions.clickElement({ uid: '1_2' })).rejects.toThrow('No click was sent');
            expect(dispatches(connection)).toEqual([]);
            const checks = connection.sendCommand.mock.calls.filter(
                ([m]) => m === 'Runtime.callFunctionOn'
            );
            expect(checks).toHaveLength(1);
            expect(checks[0][1].functionDeclaration).not.toContain('dispatchEvent');
        }
    );

    it('does not click a popup that opens when the mouse moves onto the target', async () => {
        const { actions, connection } = createActions();
        const original = connection.sendCommand.getMockImplementation();
        connection.sendCommand.mockImplementation(async (method, params) => {
            if (method === 'Runtime.callFunctionOn' && dispatches(connection).length) {
                return { result: { value: 'obscured' } };
            }
            return original(method, params);
        });
        await expect(actions.clickElement({ uid: '1_2' })).rejects.toThrow('obscured');
        expect(dispatches(connection)).toEqual([['mouseMoved', undefined]]);
    });

    it('stops and reports partial execution if the target disappears after a first click', async () => {
        const { actions, connection } = createActions();
        const original = connection.sendCommand.getMockImplementation();
        connection.sendCommand.mockImplementation(async (method, params) => {
            if (method === 'Runtime.callFunctionOn' && dispatches(connection).length === 3) {
                return { result: { value: 'detached' } };
            }
            return original(method, params);
        });
        await expect(actions.clickElement({ uid: '1_2', dblClick: true })).rejects.toThrow(
            'first click was sent'
        );
        expect(dispatches(connection)).toEqual([
            ['mouseMoved', undefined],
            ['mousePressed', 1],
            ['mouseReleased', 1],
        ]);
    });
});

describe('MouseActions cancellation', () => {
    it('does not resolve a target after cancellation', async () => {
        const { actions, connection } = createActions();
        connection.isActionCancelled = () => true;
        await expect(actions.clickElement({ uid: '1_2' })).rejects.toThrow('cancelled');
        expect(connection.sendCommand).not.toHaveBeenCalled();
    });

    it.each(['clickElement', 'hoverElement'])('stops %s after cursor animation', async (action) => {
        const { actions, connection } = createActions();
        let cancelled = false;
        connection.isActionCancelled = () => cancelled;
        actions.moveCursorToPoint = async () => {
            cancelled = true;
        };
        await expect(actions[action]({ uid: '1_2' })).rejects.toThrow('cancelled');
        expect(dispatches(connection)).toEqual([]);
        expect(connection.sendCommand.mock.calls.map(([method]) => method)).not.toContain(
            'Runtime.callFunctionOn'
        );
    });

    it('rechecks cancellation after the final hit test', async () => {
        const { actions, connection } = createActions();
        let cancelled = false;
        connection.isActionCancelled = () => cancelled;
        const original = connection.sendCommand.getMockImplementation();
        connection.sendCommand.mockImplementation(async (method, params) => {
            if (method === 'Runtime.callFunctionOn' && dispatches(connection).length)
                cancelled = true;
            return original(method, params);
        });
        await expect(actions.clickElement({ uid: '1_2' })).rejects.toThrow('cancelled');
        expect(dispatches(connection)).toEqual([['mouseMoved', undefined]]);
    });

    it.each(['mousePressed', 'mouseReleased'])(
        'releases any held button and skips a second click after stop during %s',
        async (stoppedAt) => {
            const { actions, connection } = createActions();
            connection.isActionCancelled = () =>
                dispatches(connection).some(([type]) => type === stoppedAt);
            await expect(actions.clickElement({ uid: '1_2', dblClick: true })).rejects.toThrow(
                'cancelled'
            );
            expect(dispatches(connection)).toEqual([
                ['mouseMoved', undefined],
                ['mousePressed', 1],
                ['mouseReleased', 1],
            ]);
            const release = connection.sendCommand.mock.calls.find(
                ([, params]) => params?.type === 'mouseReleased'
            )[1];
            expect(release).toMatchObject(
                stoppedAt === 'mousePressed' ? { x: -1, y: -1 } : { x: 10, y: 20 }
            );
        }
    );
});
