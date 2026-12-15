import { getPanelPathForTab } from '../managers/sidepanel_scope_manager.js';
import { respondWithUiTask } from './ui_async.js';

export function handleOpenSidePanel(context, request, sender, sendResponse) {
    respondWithUiTask(sendResponse, () => openSidePanel(context, request, sender), {
        errorLabel: 'Side panel open error',
    });
}

export function handleToggleSidePanelControl(context, request, sender, sendResponse) {
    respondWithUiTask(
        sendResponse,
        async () => {
            const result = await toggleSidePanelControl(context, request, sender);
            if (result?.status === 'error') {
                return result;
            }
            return { status: 'processed' };
        },
        {
            errorLabel: 'Side panel control toggle error',
        }
    );
}

export function handleToggleSidePanel(context, request, sender, sendResponse) {
    respondWithUiTask(sendResponse, () => toggleSidePanel(context, request, sender), {
        errorLabel: 'Side panel toggle error',
    });
}

// A new panel can become ready before or after openForTab resolves. Keep a
// one-shot action for its tab in the worker instead of broadcasting a chat ID.
const pendingActions = new Map();
const PANEL_ACTION_TTL_MS = 5000;

export function takeSidePanelAction(context, tabId, sender) {
    const pending = pendingActions.get(tabId);
    if (!pending?.ready || !sender.url) return null;
    const url = new URL(sender.url);
    const owner = url.searchParams.get('tabId');
    if (
        new URL(url.pathname, url).href !== chrome.runtime.getURL('sidepanel/index.html') ||
        url.searchParams.get('standalone') === '1' ||
        (owner !== null && Number(owner) !== tabId)
    )
        return null;

    pendingActions.delete(tabId);
    if (pending.expiresAt <= Date.now()) return null;
    if (pending.sessionId) return { action: 'SWITCH_SESSION', sessionId: pending.sessionId };
    if (pending.epoch !== context.controlManager?.getControlEpoch?.()) return null;
    return { action: 'ACTIVATE_BROWSER_CONTROL' };
}

async function openSidePanel(context, request, sender) {
    if (!sender.tab) {
        return { status: 'error', error: 'No active tab for side panel.' };
    }
    const { id: tabId, windowId } = sender.tab;
    const pending =
        request.sessionId || request.mode === 'browser_control'
            ? {
                  sessionId: request.sessionId,
                  epoch: context.controlManager?.getControlEpoch?.(),
                  expiresAt: Date.now() + PANEL_ACTION_TTL_MS,
              }
            : null;
    const clear = () => {
        if (pendingActions.get(tabId) === pending) pendingActions.delete(tabId);
    };
    if (pending) {
        pendingActions.set(tabId, pending);
        setTimeout(clear, PANEL_ACTION_TTL_MS);
    }

    try {
        if (context.sidePanelScopeManager) {
            await context.sidePanelScopeManager.openForTab(tabId, windowId);
        } else {
            chrome.sidePanel
                .setOptions({ tabId, enabled: true, path: getPanelPathForTab(tabId) })
                .catch(() => {});
            await chrome.sidePanel.open({ tabId, windowId });
        }
    } catch (error) {
        clear();
        console.error('Could not open side panel:', error);
        return { status: 'error', error: error.message || String(error) };
    }

    if (pending && pendingActions.get(tabId) === pending) {
        pending.ready = true;
        // A panel still loading will ask for the action when its UI is ready.
        chrome.runtime.sendMessage({ action: 'SIDE_PANEL_ACTION_PENDING', tabId }).catch(() => {});
    }
    return { status: 'opened' };
}

async function toggleSidePanel(context, request, sender) {
    if (!sender.tab) {
        return { status: 'error', error: 'No active tab for side panel.' };
    }

    if (context.sidePanelScopeManager?.toggleForTab) {
        return context.sidePanelScopeManager.toggleForTab(sender.tab.id, sender.tab.windowId);
    }

    return openSidePanel(context, request, sender);
}

export async function toggleSidePanelControl(context, request, sender) {
    if (!sender.tab) {
        return { status: 'error', error: 'No active tab for side panel.' };
    }

    const tabId = sender.tab.id;
    if (context.controlManager?.isOwnedByAnotherPanel?.(tabId)) {
        return { status: 'error', error: 'Browser control is already active in another panel.' };
    }
    const currentLock = context.controlManager?.getTargetTabId?.() ?? null;

    if (currentLock === tabId || context.controlManager?.ownerSidePanelTabId === tabId) {
        await closeControlledSidePanel(context, tabId);
        return { status: 'processed' };
    }

    // The owner is acquired by the panel's enable request, only after it opens.
    return openSidePanel(context, { ...request, mode: 'browser_control' }, sender);
}

async function closeControlledSidePanel(context, tabId) {
    if (context.controlManager) {
        const cleanup = context.controlManager.disableControl();
        const stopped = context.controlManager.getControlEpoch?.();
        await cleanup;
        if (stopped !== context.controlManager.getControlEpoch?.()) return;
    }

    if (context.sidePanelScopeManager?.closeForTab) {
        return context.sidePanelScopeManager.closeForTab(tabId);
    }
    try {
        await chrome.sidePanel.setOptions({ tabId, enabled: false });
        setTimeout(() => {
            chrome.sidePanel
                .setOptions({
                    tabId,
                    enabled: true,
                    path: getPanelPathForTab(tabId),
                })
                .catch(() => {});
        }, 250);
    } catch (error) {
        console.error('Failed to toggle side panel close:', error);
    }
}
