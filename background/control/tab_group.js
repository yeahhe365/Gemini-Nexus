import { debugLog } from '../../shared/logging/debug.js';
import { saveControlState } from './control_state.js';

export function rememberControlledWindow(control, tab) {
    if (Number.isInteger(tab?.windowId) && tab.windowId > 0) control.controlWindowId = tab.windowId;
}

function resetGroup(control) {
    control.controlGroupTabId = null;
    control.controlGroupId = null;
}

export async function clearNativeTabGroup(control) {
    const tabId = control.controlGroupTabId;
    const groupId = control.getControlledGroupId();
    // Release the old group before yielding. A new task may start during query().
    resetGroup(control);
    if (!chrome.tabs?.ungroup || (!tabId && groupId === null)) return;

    try {
        if (groupId === null || !chrome.tabs.query) {
            if (tabId) await chrome.tabs.ungroup(tabId);
            return;
        }
        // Group IDs span windows. A popup may already have replaced the opener.
        const tabs = await chrome.tabs.query({ groupId });
        const ids = tabs
            .map((tab) => tab.id)
            .filter((id) => Number.isInteger(id) && id > 0 && id !== control.lockedTabId);
        if (ids.length) await chrome.tabs.ungroup(ids.length === 1 ? ids[0] : ids);
    } catch (error) {
        debugLog('[ControlManager] Could not clear tab group indicator:', error);
    }
}

async function removeStaleGroup(control, tabId, groupId) {
    if (control.lockedTabId === tabId || !chrome.tabs.ungroup) return;
    const current = await chrome.tabs.get(tabId);
    if (current.groupId === groupId && control.lockedTabId !== tabId) {
        await chrome.tabs.ungroup(tabId);
    }
}

export async function applyNativeTabGroup(control, tab) {
    const epoch = control.controlEpoch;
    const previousWindowId = control.getControlledWindowId();
    rememberControlledWindow(control, tab);
    if (control.nativeGroupDisabledForTabId === tab.id) return clearNativeTabGroup(control);
    if (!tab.id || !chrome.tabs?.group || !chrome.tabGroups?.update) {
        resetGroup(control);
        return;
    }

    control.controlGroupTabId = tab.id;
    try {
        let groupId = control.getControlledGroupId();
        const changedWindow =
            previousWindowId !== null &&
            Number.isInteger(tab.windowId) &&
            previousWindowId !== tab.windowId;
        if (groupId !== null && changedWindow) {
            await clearNativeTabGroup(control);
            if (control.controlEpoch !== epoch || control.lockedTabId !== tab.id) return;
            control.controlGroupTabId = tab.id;
            groupId = null;
        }
        const request = { tabIds: [tab.id] };
        if (groupId !== null) request.groupId = groupId;
        const assignedId = await chrome.tabs.group(request);
        if (control.controlEpoch !== epoch || !control.lockedTabId) {
            await removeStaleGroup(control, tab.id, assignedId);
            return;
        }
        control.controlGroupId = assignedId;
        saveControlState(control);
        await chrome.tabGroups.update(assignedId, {
            title: control.controlTaskTitle,
            color: 'green',
            collapsed: false,
        });
    } catch (error) {
        if (epoch === control.controlEpoch && control.controlGroupTabId === tab.id)
            resetGroup(control);
        debugLog('[ControlManager] Could not apply tab group indicator:', error);
    }
}
