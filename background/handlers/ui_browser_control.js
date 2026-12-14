export function handleToggleBrowserControl(context, request, sender, sendResponse) {
    const createDisabledErrorResponse = () => ({
        status: 'error',
        error: context.controlManager?.lastControlError || 'Browser control could not be enabled.',
    });

    try {
        let controlResult;
        let initialCreateForRetry = false;
        if (context.controlManager) {
            const targetSidePanelTabId = context.getTargetSidePanelTabId(request, sender);
            if (request.enabled) {
                context.controlManager.setOwnerSidePanelTabId?.(targetSidePanelTabId);
                const createDefaultTab = request.hostIsTab === true && !targetSidePanelTabId;
                initialCreateForRetry = createDefaultTab === true;
                controlResult = context.controlManager.enableControl({
                    createDefaultTab,
                });
            } else {
                controlResult = context.controlManager.disableControl();
            }
        }

        // A failed enable can complete after the user has already stopped (or
        // restarted) control. Never create a new tab for a superseded toggle.
        const epoch = context.controlManager?.getControlEpoch?.();
        const stale = () =>
            request.enabled && epoch !== context.controlManager?.getControlEpoch?.();
        if (controlResult && typeof controlResult.then === 'function') {
            controlResult
                .then(async (result) => {
                    if (stale()) return sendResponse({ status: 'cancelled' });
                    if (
                        request.enabled &&
                        result === false &&
                        !initialCreateForRetry &&
                        !context.controlManager.getTargetTabId?.()
                    ) {
                        try {
                            const retryResult = await context.controlManager.enableControl({
                                createDefaultTab: true,
                            });
                            if (stale()) return sendResponse({ status: 'cancelled' });
                            if (retryResult) {
                                sendResponse({ status: 'processed' });
                                return;
                            }
                        } catch (retryError) {
                            console.warn(
                                '[ui_browser_control] retry with new tab failed',
                                retryError
                            );
                        }
                    }
                    if (request.enabled && result === false) {
                        if (stale()) return sendResponse({ status: 'cancelled' });
                        await context.controlManager.disableControl?.();
                        sendResponse(createDisabledErrorResponse());
                        return;
                    }
                    sendResponse({ status: 'processed' });
                })
                .catch((error) => {
                    if (stale()) return sendResponse({ status: 'cancelled' });
                    console.error('Browser control toggle failed', error);
                    sendResponse({ status: 'error', error: error?.message || String(error) });
                });
        } else if (request.enabled && controlResult === false) {
            sendResponse(createDisabledErrorResponse());
        } else {
            sendResponse({ status: 'processed' });
        }
    } catch (error) {
        console.error('Browser control toggle failed', error);
        sendResponse({ status: 'error', error: error?.message || String(error) });
    }
}
