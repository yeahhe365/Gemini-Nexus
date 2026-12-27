import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserControlManager, DEFAULT_BROWSER_CONTROL_START_URL } from './control_manager.js';
import { cursorController } from '../control/cursor_controller.js';

vi.mock('../control/cursor_controller.js', () => ({
    cursorController: {
        showThinking: vi.fn(() => Promise.resolve()),
        moveCursorTo: vi.fn(() => Promise.resolve()),
        hideCursor: vi.fn(() => Promise.resolve()),
        ensureInjected: vi.fn(() => Promise.resolve(true)),
    },
}));

function setupChrome() {
    globalThis.chrome = {
        debugger: {
            onEvent: { addListener: vi.fn() },
            onDetach: { addListener: vi.fn() },
            attach: vi.fn((target, version, callback) => callback()),
            detach: vi.fn((target, callback) => callback?.()),
            sendCommand: vi.fn((target, method, params, callback) => callback({})),
        },
        runtime: {
            sendMessage: vi.fn(() => Promise.resolve()),
            lastError: null,
        },
        tabs: {
            get: vi.fn(() =>
                Promise.resolve({
                    id: 42,
                    title: 'OpenAI News | OpenAI',
                    url: 'https://openai.com/news/',
                    active: true,
                    windowId: 1,
                })
            ),
            query: vi.fn(() =>
                Promise.resolve([
                    {
                        id: 42,
                        title: 'OpenAI News | OpenAI',
                        url: 'https://openai.com/news/',
                        active: true,
                        windowId: 1,
                    },
                ])
            ),
            create: vi.fn(() =>
                Promise.resolve({
                    id: 700,
                    title: 'Google Search',
                    url: DEFAULT_BROWSER_CONTROL_START_URL,
                    active: false,
                    windowId: 1,
                })
            ),
            onUpdated: { addListener: vi.fn() },
            onRemoved: { addListener: vi.fn() },
        },
        tabGroups: {
            update: vi.fn(() => Promise.resolve()),
        },
    };
}

describe('BrowserControlManager native tab group indicator', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        setupChrome();
    });

    it('groups the controlled tab with a green task title', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        const manager = new BrowserControlManager();

        manager.setControlTaskTitle('Scroll OpenAI news');
        manager.setTargetTab(42);
        await Promise.resolve();
        await Promise.resolve();

        expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [42] });
        expect(chrome.tabGroups.update).toHaveBeenCalledWith(9, {
            title: 'Scroll OpenAI news',
            color: 'green',
            collapsed: false,
        });
    });

    it('ungroups the previously controlled tab when control stops', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        chrome.tabs.ungroup = vi.fn(() => Promise.resolve());
        const manager = new BrowserControlManager();

        manager.setTargetTab(42);
        await Promise.resolve();
        await Promise.resolve();

        manager.setTargetTab(null);
        await Promise.resolve();

        expect(chrome.tabs.ungroup).toHaveBeenCalledWith(42);
    });

    it('keeps previously controlled tabs in the same group when switching control targets', async () => {
        chrome.tabs.group = vi.fn(({ groupId, tabIds }) =>
            Promise.resolve(Number.isInteger(groupId) ? groupId : 9)
        );
        const manager = new BrowserControlManager();

        manager.setTargetTab(42);
        await Promise.resolve();
        await Promise.resolve();

        chrome.tabs.get = vi.fn(() =>
            Promise.resolve({
                id: 77,
                title: 'Second tab',
                url: 'https://second.test/',
                active: false,
            })
        );

        manager.setTargetTab(77);
        await Promise.resolve();
        await Promise.resolve();

        expect(chrome.tabs.group).toHaveBeenNthCalledWith(1, { tabIds: [42] });
        expect(chrome.tabs.group).toHaveBeenNthCalledWith(2, { groupId: 9, tabIds: [77] });
    });

    it('ignores stale async tab lookups after the control target changes', async () => {
        const pendingTabLookups = new Map();
        chrome.tabs.get = vi.fn(
            (tabId) =>
                new Promise((resolve) => {
                    pendingTabLookups.set(tabId, resolve);
                })
        );
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        const manager = new BrowserControlManager();

        manager.setTargetTab(42);
        manager.setTargetTab(77);

        pendingTabLookups.get(77)({
            id: 77,
            title: 'Current tab',
            url: 'https://current.test/',
            active: true,
            windowId: 1,
        });
        await Promise.resolve();
        await Promise.resolve();

        pendingTabLookups.get(42)({
            id: 42,
            title: 'Stale tab',
            url: 'https://stale.test/',
            active: false,
            windowId: 1,
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(manager.lockedTabId).toBe(77);
        expect(manager.connection.targetTabId).toBe(77);
        expect(chrome.tabs.group).toHaveBeenCalledTimes(1);
        expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [77] });
        expect(chrome.tabs.group).not.toHaveBeenCalledWith({ groupId: 9, tabIds: [42] });
        expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'TAB_LOCKED',
                tab: expect.objectContaining({ id: 77 }),
            })
        );
    });

    it('does not fail when tab group APIs are unavailable', async () => {
        delete chrome.tabs.group;
        delete chrome.tabGroups;
        const manager = new BrowserControlManager();

        expect(() => manager.setTargetTab(42)).not.toThrow();
        await Promise.resolve();
    });

    it('creates a background Google search tab for standalone chat browser control', async () => {
        chrome.tabs.group = vi.fn(({ groupId }) => Promise.resolve(groupId ?? 9));
        chrome.tabs.get = vi.fn((tabId) =>
            Promise.resolve(
                tabId === 700
                    ? {
                          id: 700,
                          title: 'Google Search',
                          url: DEFAULT_BROWSER_CONTROL_START_URL,
                          active: false,
                          windowId: 1,
                      }
                    : {
                          id: 42,
                          title: 'Gemini Nexus',
                          url: 'chrome-extension://id/sidepanel/index.html',
                          active: true,
                          windowId: 1,
                      }
            )
        );
        const manager = new BrowserControlManager();

        const enabled = await manager.enableControl({ createDefaultTab: true });
        await Promise.resolve();
        await Promise.resolve();

        expect(chrome.tabs.create).toHaveBeenCalledWith({
            url: DEFAULT_BROWSER_CONTROL_START_URL,
            active: false,
            windowId: 1,
        });
        expect(enabled).toBe(true);
        expect(manager.getTargetTabId()).toBe(700);
        expect(manager.connection.currentTabId).toBe(700);
        expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [700] });
        expect(chrome.tabGroups.update).toHaveBeenCalledWith(9, {
            title: 'Browser control',
            color: 'green',
            collapsed: false,
        });
    });

    it('starts on the bound page even when another window has focus, then keeps manual switches', async () => {
        chrome.tabs.get.mockImplementation(async (id) => ({
            id,
            windowId: 3,
            url: 'https://page.test',
        }));
        const manager = new BrowserControlManager();
        manager.setOwnerSidePanelTabId(21);
        expect(await manager.enableControl()).toBe(true);
        expect(manager.connection.currentTabId).toBe(21);
        expect(manager.isOwnedByAnotherPanel(42)).toBe(true);
        expect(manager.isOwnedByAnotherPanel(undefined)).toBe(true);
        manager.setTargetTab(23);
        expect(await manager.enableControl()).toBe(true);
        expect(manager.connection.currentTabId).toBe(23);
        expect(manager.isOwnedByAnotherPanel(21)).toBe(false);
        await manager.disableControl();
        expect(manager.isOwnedByAnotherPanel(42)).toBe(false);
        manager.setOwnerSidePanelTabId(90);
        expect(await manager.enableControl({ targetTabId: 24 })).toBe(true);
        expect(manager.connection.currentTabId).toBe(24);
        expect(manager.ownerSidePanelTabId).toBe(90);
    });

    it('keeps normal browser control on the active webpage without creating a default tab', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        const manager = new BrowserControlManager();

        const enabled = await manager.enableControl();
        await Promise.resolve();
        await Promise.resolve();

        expect(enabled).toBe(true);
        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(manager.getTargetTabId()).toBe(42);
        expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [42] });
    });

    it('rejects switching control to a tab outside the controlled group', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        chrome.tabs.query = vi.fn(({ groupId }) => {
            if (groupId === 9) {
                return Promise.resolve([{ id: 42, title: 'Inside', url: 'https://inside.test/' }]);
            }
            return Promise.resolve([]);
        });
        const manager = new BrowserControlManager();
        manager.dispatcher.dispatch = vi.fn(() =>
            Promise.resolve({
                output: 'Selected outside',
                _meta: { switchTabId: 99 },
            })
        );
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 42;
        manager.controlGroupId = 9;

        const result = await manager.execute({ name: 'select_page', args: { index: 1 } });

        expect(result).toBe('Error: Target tab is outside the controlled tab group.');
        expect(manager.lockedTabId).toBe(42);
    });

    it('allows tool-created popup tabs to become the controlled target outside the current group', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        chrome.tabs.query = vi.fn(({ groupId }) => {
            if (groupId === 9) {
                return Promise.resolve([{ id: 42, title: 'Inside', url: 'https://inside.test/' }]);
            }
            return Promise.resolve([]);
        });
        const manager = new BrowserControlManager();
        manager.dispatcher.dispatch = vi.fn(() =>
            Promise.resolve({
                output: 'Created worker',
                _meta: { switchTabId: 99, allowOutsideControlledGroup: true },
            })
        );
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 42;
        manager.controlGroupId = 9;

        const result = await manager.execute({ name: 'new_page', args: { background: true } });

        expect(result).toBe('Created worker');
        expect(manager.lockedTabId).toBe(99);
    });

    it('clears the controlled target when a page-management tool closes the last page', async () => {
        const manager = new BrowserControlManager();
        manager.dispatcher.dispatch = vi.fn(() =>
            Promise.resolve({
                output: 'Closed page 0: Last tab. No controlled pages remain.',
                _meta: { clearTarget: true },
            })
        );
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 42;
        manager.connection.targetTabId = 42;

        const result = await manager.execute({ name: 'close_page', args: { index: 0 } });

        expect(result).toBe('Closed page 0: Last tab. No controlled pages remain.');
        expect(manager.lockedTabId).toBeNull();
        expect(manager.connection.targetTabId).toBeNull();
    });

    it('runs browser-control tool executions sequentially against the shared debugger session', async () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 42;
        let releaseFirst;
        const executionOrder = [];
        manager.dispatcher.dispatch = vi.fn(async (name) => {
            executionOrder.push(`${name}:start`);
            if (name === 'click') {
                await new Promise((resolve) => {
                    releaseFirst = resolve;
                });
            }
            executionOrder.push(`${name}:end`);
            return `${name} done`;
        });
        manager.ensureConnection = vi.fn(() => Promise.resolve(true));

        const first = manager.execute({ name: 'click', args: { uid: '1_2' } });
        const second = manager.execute({ name: 'take_snapshot', args: {} });

        await vi.waitFor(() => expect(executionOrder).toEqual(['click:start']));

        releaseFirst();

        await expect(first).resolves.toBe('click done');
        await expect(second).resolves.toBe('take_snapshot done');
        expect(executionOrder).toEqual([
            'click:start',
            'click:end',
            'take_snapshot:start',
            'take_snapshot:end',
        ]);
    });

    it('runs page-management tools even when the current tab cannot attach a debugger', async () => {
        const manager = new BrowserControlManager();
        manager.ensureConnection = vi.fn(() => Promise.resolve(false));
        manager.dispatcher.dispatch = vi.fn(() =>
            Promise.resolve('0: Extensions (chrome://extensions/)')
        );
        manager.lockedTabId = 42;

        const result = await manager.execute({ name: 'list_pages', args: {} });

        expect(result).toBe('0: Extensions (chrome://extensions/)');
        expect(manager.dispatcher.dispatch).toHaveBeenCalledWith(
            'list_pages',
            {},
            { isCancelled: expect.any(Function) }
        );
    });

    it('keeps the intended target on the connection when locking without debugger attachment', () => {
        const manager = new BrowserControlManager();

        manager.setTargetTab(42);

        expect(manager.connection.targetTabId).toBe(42);
    });

    it('does not force background popup tabs into the existing native tab group', async () => {
        chrome.tabs.group = vi.fn(() => Promise.resolve(9));
        chrome.tabs.ungroup = vi.fn(async () => {});
        chrome.tabs.query.mockImplementation(async ({ groupId, windowId }) =>
            groupId === 9 && (!windowId || windowId === 1) ? [{ id: 42 }] : []
        );
        chrome.tabs.get = vi.fn((tabId) =>
            Promise.resolve({
                id: tabId,
                title: tabId === 99 ? 'Worker' : 'Inside',
                url: `https://${tabId}.test/`,
                active: false,
                windowId: tabId === 99 ? 55 : 1,
            })
        );
        const manager = new BrowserControlManager();
        manager.dispatcher.dispatch = vi.fn(() =>
            Promise.resolve({
                output: 'Created worker',
                _meta: { switchTabId: 99, allowOutsideControlledGroup: true },
            })
        );
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 42;
        manager.controlGroupId = 9;
        manager.controlWindowId = 1;

        const result = await manager.execute({ name: 'new_page', args: { background: true } });
        await Promise.resolve();

        expect(result).toBe('Created worker');
        expect(manager.lockedTabId).toBe(99);
        expect(manager.getControlledGroupId()).toBe(null);
        expect(manager.getControlledWindowId()).toBe(55);
        expect(chrome.tabs.group).not.toHaveBeenCalled();
        expect(chrome.tabs.ungroup).toHaveBeenCalledExactlyOnceWith(42);
    });

    it('reattaches before taking a snapshot when the locked tab changed', async () => {
        const manager = new BrowserControlManager();
        chrome.tabs.get = vi.fn((tabId) =>
            Promise.resolve({
                id: tabId,
                title: `Tab ${tabId}`,
                url: `https://tab-${tabId}.test/`,
                active: tabId === 77,
                windowId: 1,
            })
        );
        const attach = vi.spyOn(manager.connection, 'attach').mockImplementation(async (tabId) => {
            manager.connection.attached = true;
            manager.connection.currentTabId = tabId;
            return true;
        });
        manager.snapshotManager.takeSnapshot = vi.fn(() => Promise.resolve('new snapshot'));
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.lockedTabId = 77;

        const snapshot = await manager.getSnapshot();

        expect(attach).toHaveBeenCalledWith(77, expect.any(Function));
        expect(snapshot).toBe('new snapshot');
    });

    it('does not report a debugger connection as enabled when attach fails', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chrome.debugger.attach = vi.fn((target, version, callback) => {
            chrome.runtime.lastError = { message: 'Another debugger is already attached.' };
            callback();
            chrome.runtime.lastError = null;
        });
        const manager = new BrowserControlManager();
        manager.lockedTabId = 42;
        manager.connection.targetTabId = 42;

        try {
            const enabled = await manager.ensureConnection();

            expect(enabled).toBe(false);
            expect(manager.connection.attached).toBe(false);
            expect(manager.connection.currentTabId).toBeNull();
            expect(warnSpy).toHaveBeenCalledWith(
                '[BrowserConnection] Attach failed:',
                'Another debugger is already attached.'
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('returns true when the debugger is already attached to the requested tab', async () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;

        await expect(manager.connection.attach(42)).resolves.toBe(true);
        expect(chrome.debugger.attach).not.toHaveBeenCalled();
    });

    it('does not enable retired diagnostics domains when attaching debugger', async () => {
        const manager = new BrowserControlManager();

        await manager.connection.attach(42);

        const enabledMethods = chrome.debugger.sendCommand.mock.calls.map((call) => call[1]);
        expect(enabledMethods).toContain('Runtime.enable');
        expect(enabledMethods).toContain('Page.enable');
        expect(enabledMethods).toContain('Target.setAutoAttach');
        expect(enabledMethods).not.toContain('Network.enable');
        expect(enabledMethods).not.toContain('Log.enable');
        expect(enabledMethods).not.toContain('Audits.enable');
    });

    it('shows the thinking cursor when a fresh debugger attach succeeds', async () => {
        const manager = new BrowserControlManager();
        cursorController.showThinking.mockClear();

        await manager.connection.attach(42);

        expect(cursorController.showThinking).toHaveBeenCalledTimes(1);
        expect(cursorController.showThinking).toHaveBeenCalledWith(42);
    });

    it('does not show thinking cursor on same-tab reattach fast path', async () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        cursorController.showThinking.mockClear();

        await manager.connection.attach(42);

        expect(cursorController.showThinking).not.toHaveBeenCalled();
    });

    it('hides the cursor on the previous tab when the controlled target changes', async () => {
        const manager = new BrowserControlManager();
        cursorController.hideCursor.mockClear();

        manager.setTargetTab(42);
        manager.setTargetTab(null);
        await Promise.resolve();

        expect(cursorController.hideCursor).toHaveBeenCalledWith(42);
    });

    it('hides the cursor when control stops and the debugger detaches on request', async () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.connection.targetTabId = 42;
        manager.lockedTabId = 42;
        cursorController.hideCursor.mockClear();

        await manager.disableControl();

        expect(cursorController.hideCursor).toHaveBeenCalledWith(42);
    });

    it('suspendCleanup hides the cursor before detaching', () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.connection.targetTabId = 42;
        manager.lockedTabId = 42;
        cursorController.hideCursor.mockClear();

        manager.suspendCleanup();

        expect(cursorController.hideCursor).toHaveBeenCalledWith(42);
    });

    it('suspendCleanup detaches the controlled tab without awaiting a promise', () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = true;
        manager.connection.currentTabId = 42;
        manager.connection.targetTabId = 42;
        manager.lockedTabId = 42;

        manager.suspendCleanup();

        expect(chrome.debugger.detach).toHaveBeenCalledWith({ tabId: 42 }, expect.any(Function));
        expect(manager.connection.attached).toBe(false);
        expect(manager.connection.currentTabId).toBeNull();
    });

    it('suspendCleanup falls back to targetTabId when not marked attached', () => {
        const manager = new BrowserControlManager();
        manager.connection.attached = false;
        manager.connection.currentTabId = null;
        manager.connection.targetTabId = 99;

        manager.suspendCleanup();

        expect(chrome.debugger.detach).toHaveBeenCalledWith({ tabId: 99 }, expect.any(Function));
    });
});

describe('BrowserControlManager target and task lifetime', () => {
    const allTabs = [
        { id: 42, title: 'Alpha', url: 'https://alpha.test/', active: true, windowId: 1 },
        { id: 77, title: 'Bravo', url: 'https://bravo.test/', active: false, windowId: 1 },
    ];
    let manager;
    beforeEach(async () => {
        vi.clearAllMocks();
        setupChrome();
        chrome.tabs.query.mockResolvedValue(allTabs);
        chrome.tabs.get.mockImplementation(async (id) => allTabs.find((tab) => tab.id === id));
        chrome.tabs.group = vi.fn(async () => 9);
        chrome.tabs.ungroup = vi.fn(async () => {});
        manager = new BrowserControlManager();
        manager.snapshotManager.takeSnapshot = vi.fn(
            async () => `snapshot ${manager.connection.currentTabId}`
        );
        await manager.enableControl();
    });

    it('retains the selected tab and group across the old debugger detach and subsequent snapshots', async () => {
        const epoch = manager.getControlEpoch();
        expect(await manager.execute({ name: 'select_page', args: { index: 1 } })).toContain(
            'Bravo'
        );
        for (let i = 0; i < 2; i++) {
            expect(await manager.execute({ name: 'take_snapshot', args: {} })).toBe('snapshot 77');
            expect(manager.getTargetTabId()).toBe(77);
            expect(manager.connection.targetTabId).toBe(77);
            expect(manager.getControlledGroupId()).toBe(9);
            expect(manager.isControlEpochCurrent(epoch)).toBe(true);
        }
        expect(chrome.tabs.ungroup).not.toHaveBeenCalled();
    });

    it('releases the switched target when its owning tab closes without a pagehide message', async () => {
        manager.setOwnerSidePanelTabId(42);
        manager.setTargetTab(77);
        expect(await manager.ensureConnection()).toBe(true);
        const epoch = manager.getControlEpoch();
        chrome.tabs.onRemoved.addListener.mock.calls[0][0](42);
        expect(manager.isControlEpochCurrent(epoch)).toBe(false);
        expect(manager.getTargetTabId()).toBeNull();
        expect(manager.ownerSidePanelTabId).toBeNull();
        await vi.waitFor(() => expect(manager.connection.attached).toBe(false));
    });

    it('preserves the task when the tool closes its own tab and picks the successor', async () => {
        const epoch = manager.getControlEpoch();
        chrome.tabs.remove = vi.fn(async (id) => {
            chrome.debugger.onDetach.addListener.mock.calls[0][0]({ tabId: id }, 'target_closed');
            chrome.tabs.onRemoved.addListener.mock.calls[0][0](id);
        });
        expect(await manager.execute({ name: 'close_page', args: { index: 0 } })).toContain(
            'Selected page: Bravo'
        );
        expect(await manager.getSnapshot()).toBe('snapshot 77');
        expect(manager.isControlEpochCurrent(epoch)).toBe(true);
        expect(manager.getControlledGroupId()).toBe(9);
    });

    it('does not reacquire the active tab after the last controlled page is closed', async () => {
        const epoch = manager.getControlEpoch();
        chrome.tabs.query.mockResolvedValue([allTabs[0]]);
        chrome.tabs.remove = vi.fn(async (id) =>
            chrome.tabs.onRemoved.addListener.mock.calls[0][0](id)
        );
        expect(await manager.execute({ name: 'close_page', args: { index: 0 } })).toContain(
            'No controlled pages remain'
        );
        expect(await manager.getSnapshot()).toBeNull();
        expect(await manager.execute({ name: 'new_page', args: {} })).toMatch(/^Error/);
        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(manager.isControlEpochCurrent(epoch)).toBe(true);
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
            expect.objectContaining({ tab: null, closedByTool: true })
        );
        await manager.enableControl();
        expect(manager.isControlEpochCurrent(epoch)).toBe(false);
        expect(
            await manager.execute({ name: 'new_page', args: {} }, { controlEpoch: epoch })
        ).toMatch(/^Error/);
        expect(chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('discards opener snapshots on a failed automatic target refresh', async () => {
        manager.snapshotManager.takeSnapshot.mockResolvedValue('Error: page changed');
        const output = await manager._refreshSnapshotAfterTabSwitch(
            'Done.\n\n## Latest page snapshot\nOld tree',
            'run_steps'
        );
        expect(output).toBe('Done.');
    });

    it.each(['detach', 'remove', 'stop'])(
        'rejects model replies after %s even after an explicit restart',
        async (reason) => {
            const controlEpoch = manager.getControlEpoch();
            manager.setOwnerSidePanelTabId(101);
            manager.setOwnerSidePanelTabId(null);
            if (reason === 'stop') await manager.disableControl();
            if (reason === 'remove') chrome.tabs.onRemoved.addListener.mock.calls[0][0](42);
            if (reason === 'detach')
                chrome.debugger.onDetach.addListener.mock.calls[0][0](
                    { tabId: 42 },
                    'canceled_by_user'
                );
            expect(manager.isControlEpochCurrent(controlEpoch)).toBe(false);
            expect(manager.ownerSidePanelTabId).toBeNull();
            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'TAB_LOCKED', tabId: 101, tab: null })
            );
            expect(await manager.getSnapshot()).toBeNull();
            expect(await manager.execute({ name: 'new_page', args: {} })).toMatch(/^Error/);
            expect(await manager.enableControl()).toBe(true);
            expect(await manager.execute({ name: 'new_page', args: {} }, { controlEpoch })).toMatch(
                /^Error/
            );
            expect(await manager.getSnapshot({ controlEpoch })).toBeNull();
            expect(chrome.tabs.create).not.toHaveBeenCalled();
            expect(await manager.getSnapshot()).toBe('snapshot 42');
        }
    );

    it('requires explicit activation before a stopped session can acquire a target', async () => {
        await manager.disableControl();
        const stopped = manager.getControlEpoch();
        manager.setTargetTab(77);
        expect(manager.getTargetTabId()).toBeNull();
        expect(manager.connection.targetTabId).toBeNull();
        expect(manager.isControlEpochCurrent(stopped)).toBe(false);
        expect(await manager.enableControl()).toBe(true);
        expect(manager.getTargetTabId()).toBe(42);
        expect(manager.isControlEpochCurrent(stopped)).toBe(false);
    });

    it('cancels the old task when the user manually selects a different tab', async () => {
        const controlEpoch = manager.getControlEpoch();
        manager.setTargetTab(77);
        expect(
            await manager.execute({ name: 'take_snapshot', args: {} }, { controlEpoch })
        ).toMatch(/^Error/);
        expect(await manager.getSnapshot()).toBe('snapshot 77');
    });

    it('cancels pending work and queued actions before they can claim a new tab', async () => {
        let resolve;
        const action = vi.spyOn(manager.dispatcher, 'dispatch').mockImplementationOnce(
            () =>
                new Promise((r) => {
                    resolve = r;
                })
        );
        const first = manager.execute({ name: 'new_page', args: {} });
        const second = manager.execute({ name: 'take_snapshot', args: {} });
        await vi.waitFor(() => expect(action).toHaveBeenCalledOnce());
        expect(manager.connection.isActionCancelled()).toBe(false);
        await manager.disableControl();
        await manager.enableControl();
        expect(manager.connection.isActionCancelled()).toBe(true);
        resolve({ output: 'stale response', _meta: { switchTabId: 77 } });
        await expect(first).resolves.toMatch(/^Error/);
        await expect(second).resolves.toMatch(/^Error/);
        expect(manager.connection.isActionCancelled).toBeNull();
        expect(manager.getTargetTabId()).toBe(42);
        expect(action).toHaveBeenCalledOnce();
    });

    it('does not attach a new debugger when stopped before tab lookup resolves', async () => {
        await manager.disableControl();
        chrome.debugger.attach.mockClear();
        const pending = manager.enableControl();
        await manager.disableControl();
        expect(await pending).toBe(false);
        expect(manager.getTargetTabId()).toBeNull();
        expect(chrome.debugger.attach).not.toHaveBeenCalled();
    });

    it('disposes Chrome attachment if the user stops while its callback is pending', async () => {
        await manager.disableControl();
        let done;
        chrome.debugger.attach.mockImplementationOnce((target, version, cb) => {
            done = cb;
        });
        const pending = manager.enableControl();
        await vi.waitFor(() => expect(done).toBeDefined());
        const stopped = manager.disableControl();
        done();
        await stopped;
        expect(await pending).toBe(false);
        expect(manager.connection.currentTabId).toBeNull();
        expect(manager.connection.attached).toBe(false);
        expect(manager.controlGroupId).toBeNull();
        expect(manager.getTargetTabId()).toBeNull();
    });

    it('preserves images and switching metadata from run_steps', async () => {
        vi.spyOn(manager.dispatcher, 'dispatch').mockResolvedValueOnce({
            output: 'step finished',
            images: ['png'],
            _meta: { switchTabId: 77 },
        });
        expect(await manager.execute({ name: 'run_steps', args: {} })).toEqual({
            text: 'step finished',
            images: ['png'],
        });
        expect(manager.getTargetTabId()).toBe(77);
    });

    it.each([42, 77])(
        'drops a restored job if tab %i closed while the worker was asleep',
        async (closedId) => {
            chrome.tabs.get.mockImplementation(async (id) => {
                if (id === closedId) throw new Error('Tab closed');
                return { id };
            });
            chrome.storage = {
                session: {
                    get: (_, read) =>
                        read({
                            geminiControlState: {
                                lockedTabId: 42,
                                ownerSidePanelTabId: 77,
                                controlGroupId: 9,
                            },
                        }),
                    set: vi.fn(async () => {}),
                },
            };
            const restored = new BrowserControlManager();
            await vi.waitFor(() => expect(restored.getTargetTabId()).toBeNull());
            expect(restored.ownerSidePanelTabId).toBeNull();
            expect(restored.getControlledGroupId()).toBeNull();
            expect(chrome.storage.session.set).toHaveBeenCalledWith({
                geminiControlState: expect.objectContaining({
                    lockedTabId: null,
                    ownerSidePanelTabId: null,
                }),
            });
        }
    );

    it('keeps a new job if a restored tab lookup fails after restarting', async () => {
        let failed;
        chrome.tabs.get.mockImplementationOnce(
            () =>
                new Promise((_, reject) => {
                    failed = reject;
                })
        );
        chrome.storage = {
            session: {
                get: (_, read) =>
                    read({ geminiControlState: { lockedTabId: 42, ownerSidePanelTabId: 42 } }),
                set: vi.fn(async () => {}),
            },
        };
        const restored = new BrowserControlManager();
        await restored.disableControl();
        restored.setOwnerSidePanelTabId(42);
        expect(await restored.enableControl()).toBe(true);
        failed(new Error('Stale lookup'));
        await Promise.resolve();
        expect(restored.getTargetTabId()).toBe(42);
        expect(restored.ownerSidePanelTabId).toBe(42);
    });

    it('hides a stale cursor when restoring control state after a worker restart', () => {
        chrome.storage = {
            session: {
                get: (_, read) => read({ geminiControlState: { lockedTabId: 42 } }),
                set: vi.fn(async () => {}),
            },
        };
        cursorController.hideCursor.mockClear();

        const restored = new BrowserControlManager();

        expect(restored.getTargetTabId()).toBe(42);
        expect(cursorController.hideCursor).toHaveBeenCalledWith(42);
    });

    it('ignores delayed startup storage after a newer stop and persists an empty lock', async () => {
        let restore;
        chrome.storage = {
            session: {
                get: vi.fn((keys, cb) => {
                    restore = cb;
                }),
                set: vi.fn(async () => {}),
            },
        };
        const starting = new BrowserControlManager();
        await starting.disableControl();
        restore({
            geminiControlState: { lockedTabId: 42, controlGroupId: 9, ownerSidePanelTabId: 101 },
        });
        expect(starting.getTargetTabId()).toBeNull();
        expect(starting.getControlledGroupId()).toBeNull();
        expect(chrome.storage.session.set).toHaveBeenLastCalledWith({
            geminiControlState: {
                lockedTabId: null,
                controlWindowId: null,
                controlGroupId: null,
                controlGroupTabId: null,
                ownerSidePanelTabId: null,
            },
        });
    });
});
