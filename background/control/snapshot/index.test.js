import { describe, expect, it, vi } from 'vitest';
import { EXTENSION_UI_HIDE_SELECTOR, SnapshotManager } from './index.js';

function createSnapshotConnection(getNodes) {
    let listener = null;
    return {
        onDetach: vi.fn(),
        addListener: vi.fn((callback) => {
            listener = callback;
        }),
        emit(method, params = {}) {
            listener?.(method, params);
        },
        sendCommand: vi.fn((method) => {
            if (method === 'Accessibility.getFullAXTree') {
                return Promise.resolve({ nodes: getNodes() });
            }
            return Promise.resolve({});
        }),
    };
}

describe('SnapshotManager extension UI hiding', () => {
    it('hides then restores extension hosts around Accessibility.getFullAXTree', async () => {
        const callOrder = [];
        const connection = {
            onDetach: vi.fn(),
            addListener: vi.fn(),
            sendCommand: vi.fn(async (method, params) => {
                callOrder.push(method);
                if (method === 'Runtime.evaluate') {
                    callOrder.push(
                        params?.expression?.includes('aria-hidden')
                            ? 'eval-hide-or-restore'
                            : 'eval-other'
                    );
                    return { result: { value: 1 } };
                }
                if (method === 'Accessibility.getFullAXTree') {
                    return {
                        nodes: [
                            {
                                nodeId: 'root',
                                role: { value: 'RootWebArea' },
                                name: { value: 'Page' },
                                childIds: [],
                            },
                        ],
                    };
                }
                return {};
            }),
        };

        const manager = new SnapshotManager(connection);
        const snapshot = await manager.takeSnapshot();

        expect(snapshot).toContain('RootWebArea');
        const axIndex = callOrder.indexOf('Accessibility.getFullAXTree');
        expect(axIndex).toBeGreaterThan(-1);
        // Two Runtime.evaluate calls (hide + restore) surround the AX tree fetch.
        const evalIndexes = callOrder
            .map((name, index) => (name === 'Runtime.evaluate' ? index : -1))
            .filter((index) => index >= 0);
        expect(evalIndexes.length).toBeGreaterThanOrEqual(2);
        expect(evalIndexes[0]).toBeLessThan(axIndex);
        expect(evalIndexes[evalIndexes.length - 1]).toBeGreaterThan(axIndex);
        expect(EXTENSION_UI_HIDE_SELECTOR).toContain('gemini-nexus-toolbar-host');
        expect(EXTENSION_UI_HIDE_SELECTOR).toContain('data-gemini-nexus-ui');
    });
});

describe('SnapshotManager option UIDs', () => {
    it('resolves identical option labels under their own controls', async () => {
        const nodes = [
            {
                nodeId: 'root',
                role: { value: 'RootWebArea' },
                name: { value: 'Page' },
                childIds: ['select-b', 'select-a'],
            },
            {
                nodeId: 'select-b',
                backendDOMNodeId: 201,
                role: { value: 'combobox' },
                name: { value: 'Billing state' },
                childIds: ['option-b-ca'],
            },
            {
                nodeId: 'option-b-ca',
                backendDOMNodeId: 202,
                role: { value: 'option' },
                name: { value: 'CA' },
            },
            {
                nodeId: 'select-a',
                backendDOMNodeId: 101,
                role: { value: 'combobox' },
                name: { value: 'Shipping state' },
                childIds: ['option-a-ca'],
            },
            {
                nodeId: 'option-a-ca',
                backendDOMNodeId: 102,
                role: { value: 'option' },
                name: { value: 'CA' },
            },
        ];
        const connection = createSnapshotConnection(() => nodes);
        const manager = new SnapshotManager(connection);

        const snapshot = await manager.takeSnapshot();
        const billing = snapshot.match(/combobox "Billing state"\n    uid=(\d+_\d+) option CA/);
        const shipping = snapshot.match(/combobox "Shipping state"\n    uid=(\d+_\d+) option CA/);
        expect(manager.getBackendNodeId(billing?.[1])).toBe(202);
        expect(manager.getBackendNodeId(shipping?.[1])).toBe(102);
    });
});

describe('SnapshotManager stable UIDs', () => {
    async function getSaveButtonUid(manager) {
        const snapshot = await manager.takeSnapshot();
        const uid = snapshot.match(/uid=(\d+_\d+) button Save/)?.[1];
        expect(manager.getBackendNodeId(uid)).toBe(501);
        return uid;
    }

    it('keeps the same UID for the same backend node across same-document snapshots', async () => {
        const firstNodes = [
            {
                nodeId: 'root-1',
                role: { value: 'RootWebArea' },
                name: { value: 'Page' },
                childIds: ['button-1'],
            },
            {
                nodeId: 'button-1',
                backendDOMNodeId: 501,
                role: { value: 'button' },
                name: { value: 'Save' },
            },
        ];
        const secondNodes = [
            {
                nodeId: 'root-2',
                role: { value: 'RootWebArea' },
                name: { value: 'Page updated' },
                childIds: ['button-2'],
            },
            {
                nodeId: 'button-2',
                backendDOMNodeId: 501,
                role: { value: 'button' },
                name: { value: 'Save' },
            },
        ];
        let nodes = firstNodes;
        const connection = createSnapshotConnection(() => nodes);
        const manager = new SnapshotManager(connection);

        const firstUid = await getSaveButtonUid(manager);

        nodes = secondNodes;
        const secondUid = await getSaveButtonUid(manager);

        expect(secondUid).toBe(firstUid);
        expect(manager.getBackendNodeId(firstUid)).toBe(501);
    });

    it('clears stable UID mappings after a cross-document navigation starts', async () => {
        const nodes = [
            {
                nodeId: 'root',
                role: { value: 'RootWebArea' },
                name: { value: 'Page' },
                childIds: ['button'],
            },
            {
                nodeId: 'button',
                backendDOMNodeId: 501,
                role: { value: 'button' },
                name: { value: 'Save' },
            },
        ];
        const connection = createSnapshotConnection(() => nodes);
        const manager = new SnapshotManager(connection);

        const firstUid = await getSaveButtonUid(manager);

        connection.emit('Page.frameStartedNavigating', {
            navigationType: 'differentDocument',
        });
        const secondUid = await getSaveButtonUid(manager);

        expect(secondUid).not.toBe(firstUid);
    });

    it('throws Stale Element Reference after nav reset empties maps (version bump)', async () => {
        const nodes = [
            {
                nodeId: 'root',
                role: { value: 'RootWebArea' },
                name: { value: 'Page' },
                childIds: ['button'],
            },
            {
                nodeId: 'button',
                backendDOMNodeId: 501,
                role: { value: 'button' },
                name: { value: 'Save' },
            },
        ];
        const connection = createSnapshotConnection(() => nodes);
        const manager = new SnapshotManager(connection);

        const uid = await getSaveButtonUid(manager);

        connection.emit('Page.frameStartedNavigating', {
            navigationType: 'differentDocument',
        });

        expect(() => manager.getBackendNodeId(uid)).toThrow(/Stale Element Reference/);
    });

    it('detects UID resolution error messages', () => {
        expect(
            SnapshotManager.isUidResolutionError(
                "Element '3_64' not found in current snapshot. Please verify the UID"
            )
        ).toBe(true);
        expect(
            SnapshotManager.isUidResolutionError(
                new Error("Stale Element Reference: UID '1_2' belongs to an older snapshot")
            )
        ).toBe(true);
        expect(SnapshotManager.isUidResolutionError('Error: Target tab is outside')).toBe(false);
    });
});

describe('SnapshotManager long pages', () => {
    function createLongPage({ role = 'button', layout = true } = {}) {
        const controls = Array.from({ length: 4002 }, (_, index) => ({
            nodeId: `node-${index}`,
            backendDOMNodeId: index + 10,
            role: { value: role },
            name: { value: `Item-${index}` },
        }));
        const nodes = [
            {
                nodeId: 'root',
                role: { value: 'RootWebArea' },
                childIds: controls.map((n) => n.nodeId),
            },
            ...controls,
        ];
        const connection = createSnapshotConnection(() => nodes);
        let pageY = 0;
        connection.sendCommand.mockImplementation(async (method) => {
            if (method === 'Accessibility.getFullAXTree') return { nodes };
            if (method === 'Page.getLayoutMetrics')
                return {
                    cssVisualViewport: { pageX: 20, pageY, clientWidth: 300, clientHeight: 100 },
                };
            if (method === 'DOMSnapshot.captureSnapshot') {
                if (!layout) throw new Error('Unsupported');
                return {
                    documents: [
                        {
                            nodes: { backendNodeId: [4011, 4010, 4009, 10, 11] },
                            layout: {
                                nodeIndex: [3, 2, 0, 1, 4],
                                bounds: [
                                    [36, 0, 90, 20],
                                    [0, 500, 20, 40],
                                    [300, 599, 50, 40],
                                    [50, 600, 50, 40],
                                    [55, 540, 50, 0],
                                ],
                            },
                        },
                    ],
                };
            }
            return {};
        });
        return {
            manager: new SnapshotManager(connection),
            connection,
            controls,
            scroll: (y) => (pageY = y),
        };
    }

    it('keeps the 4000-node cap and exposes the current viewport after scrolling', async () => {
        const { manager, scroll } = createLongPage();
        const first = await manager.takeSnapshot();
        expect(first).toContain('uid=1_1 RootWebArea');
        expect(first).toContain('button Item-0 inViewport');
        expect(first).not.toContain('Item-4001');
        const displacedId = first.match(/uid=(\d+_\d+) button Item-3998/)?.[1];
        expect(manager.getBackendNodeId(displacedId)).toBe(4008);
        scroll(500);
        const second = await manager.takeSnapshot();
        expect(second.match(/uid=/g)).toHaveLength(4000);
        expect(second.match(/inViewport$/gm)).toHaveLength(1);
        expect(second).toMatch(/button Item-4001 inViewport/);
        expect(second).not.toContain('Item-4000');
        expect(second).not.toContain('Item-3999');
        expect(second).toContain('uid=1_2 button Item-0\n');
        const lastId = second.match(/uid=(\d+_\d+) button Item-4001/)?.[1];
        expect(manager.getBackendNodeId(lastId)).toBe(4011);
        expect(() => manager.getBackendNodeId(displacedId)).toThrow(/Stale Element Reference/);
        scroll(0);
        await manager.takeSnapshot();
        expect(manager.getBackendNodeId(displacedId)).toBe(4008);
    });

    it('retains controls and text in document order when layout is unavailable', async () => {
        const { manager, controls } = createLongPage({ role: 'StaticText', layout: false });
        controls.at(-1).role.value = 'button';
        const snapshot = await manager.takeSnapshot();
        expect(snapshot).toMatch(/StaticText Item-0[\s\S]*button Item-4001/);
        expect(snapshot).toContain('Controls were prioritized');
        expect(snapshot).not.toContain('inViewport');
        expect(manager.uidToAxNode.size).toBe(4000);
    });

    it('skips layout queries for trees within budget after filtering', async () => {
        const { manager, connection, controls } = createLongPage();
        for (const control of controls.slice(0, 3)) control.ignored = true;
        const snapshot = await manager.takeSnapshot();
        expect(snapshot).not.toContain('truncated');
        expect(snapshot).toContain('button Item-4001');
        expect(connection.sendCommand.mock.calls.map(([method]) => method)).not.toContain(
            'DOMSnapshot.captureSnapshot'
        );
    });

    it('discards an obsolete long-page snapshot when navigation interrupts layout', async () => {
        const { manager, connection } = createLongPage();
        const send = connection.sendCommand.getMockImplementation();
        connection.sendCommand.mockImplementation(async (method) => {
            if (method === 'Page.getLayoutMetrics')
                connection.emit('Page.frameNavigated', { frame: { id: 'new' } });
            return send(method);
        });
        expect(await manager.takeSnapshot()).toMatch(/^Error: Page changed/);
        expect(manager.uidToAxNode.size).toBe(0);
        expect(manager.backendNodeIdToUid.size).toBe(0);
    });
});
