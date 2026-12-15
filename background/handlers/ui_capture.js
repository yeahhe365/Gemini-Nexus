import { getRequestTab } from '../control/tabs.js';
import { runUiTask } from './ui_async.js';

const DEFAULT_CAPTURE_ERROR = 'Capture failed';

function getCaptureError(result) {
    return result?.error || result?.message || DEFAULT_CAPTURE_ERROR;
}

function isSidePanelCapture(request) {
    return request?.source === 'sidepanel';
}

function notifyCaptureStartFailure(context, request, sender, tab, error) {
    const message = error || DEFAULT_CAPTURE_ERROR;

    if (isSidePanelCapture(request)) {
        chrome.runtime
            .sendMessage({
                action: 'SCREEN_CAPTURE_ERROR',
                requestId: request.requestId,
                error: message,
                tabId: context.getTargetSidePanelTabId(request, sender),
            })
            .catch(() => {});
        return;
    }

    if (tab?.id) {
        chrome.tabs
            .sendMessage(tab.id, {
                action: 'SHOW_EXTENSION_ERROR',
                ...(request.requestId && { source: request.source, requestId: request.requestId }),
                message,
            })
            .catch(() => {});
    }
}

export function handleInitiateCapture(context, request, sender) {
    runUiTask(async () => {
        let tab;
        try {
            tab = await getRequestTab(context, request, sender);
            if (!tab) throw new Error(DEFAULT_CAPTURE_ERROR);
            const route = { source: request.source, requestId: request.requestId };
            // Hide the previous overlay before taking the preview.
            const hidden = await chrome.tabs.sendMessage(tab.id, {
                action: 'HIDE_FOR_CAPTURE',
                ...route,
            });
            if (hidden?.status === 'stale') return;
            const capture = await context.imageHandler.captureScreenshot(tab);
            if (!capture?.base64 || capture.error) throw new Error(getCaptureError(capture));
            const result = await chrome.tabs.sendMessage(tab.id, {
                action: 'START_SELECTION',
                ...route,
                image: capture.base64,
                mode: request.mode,
                targetSidePanelTabId: context.getTargetSidePanelTabId(request, sender),
            });
            if (result?.status === 'stale' && isSidePanelCapture(request)) {
                await chrome.runtime.sendMessage({
                    action: 'SCREEN_CAPTURE_ERROR',
                    requestId: request.requestId,
                    cancelled: true,
                    tabId: tab.id,
                });
            }
        } catch (error) {
            notifyCaptureStartFailure(context, request, sender, tab, getCaptureError(error));
        }
    }, 'Capture initiation error');
}
