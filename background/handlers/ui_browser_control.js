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
            if (context.controlManager.isOwnedByAnotherPanel?.(targetSidePanelTabId)) {
                sendResponse(
                    request.enabled
                        ? {
                              status: 'error',
                              error: 'Browser control is already active in another panel.',
                          }
                        : { status: 'cancelled' }
                );
                return;
            }
            if (request.enabled) {
                context.controlManager.setOwnerSidePanelTabId?.(targetSidePanelTabId);
                // A standalone extension tab owns the job but is never its webpage target.
                const createDefaultTab = request.hostIsTab === true && !request.sidePanelTabId;
                initialCreateForRetry = createDefaultTab === true;
                controlResult = context.controlManager.enableControl({
                    createDefaultTab,
                    ...(request.hostIsTab === true &&
                        request.sidePanelTabId &&
                        sender?.tab?.id && {
                            targetTabId: request.sidePanelTabId,
                        }),
                });
            } else {
                controlResult = context.controlManager.disableControl();
            }
        }

        // A failed enable can complete after the user has already stopped (or
        // restarted) control. Never create a new tab for a superseded toggle.
        const getEpoch = () => context.controlManager?.getControlEpoch?.();
        const epoch = getEpoch();
        const stale = () => epoch !== getEpoch();
        const finishFailedEnable = async (response) => {
            // Stopping invalidates the job synchronously. If a new start wins
            // during cleanup, its switch must not be reset by our old error.
            const cleanup = context.controlManager.disableControl?.();
            const stopped = getEpoch();
            await cleanup;
            sendResponse(stopped === getEpoch() ? response : { status: 'cancelled' });
        };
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
                        return finishFailedEnable(createDisabledErrorResponse());
                    }
                    sendResponse({ status: 'processed' });
                })
                .catch((error) => {
                    if (stale()) return sendResponse({ status: 'cancelled' });
                    console.error('Browser control toggle failed', error);
                    const response = { status: 'error', error: error?.message || String(error) };
                    if (request.enabled) return finishFailedEnable(response);
                    sendResponse(response);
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
