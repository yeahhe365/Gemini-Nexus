const FORWARDED_RESPONSE_ACTIONS = new Set([
    'FETCH_IMAGE',
    'FETCH_GENERATED_IMAGE',
    'GET_LOGS',
    'CHECK_PAGE_CONTEXT',
    'MCP_TEST_CONNECTION',
    'MCP_LIST_TOOLS',
    'GET_PROVIDER_MODELS',
    'SELECT_GEMINI_WEB_ACCOUNT',
    'LIST_GEMINI_WEB_ACCOUNTS',
]);

const HOST_ROUTED_ACTIONS = new Set(['GET_OPEN_TABS', 'SWITCH_TAB']);
const MISSING_RECEIVER_ERROR = /could not establish connection\. receiving end does not exist/i;
const BACKGROUND_STARTUP_RETRY_DELAY_MS = 100;

function getErrorMessage(error, fallback = 'Background request failed') {
    return error?.message || error || fallback;
}

function getMessageTargetTabId(state) {
    return typeof state.getMessageTargetTabId === 'function'
        ? state.getMessageTargetTabId()
        : state.getCurrentTabId();
}

function shouldRouteToHostTab(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (HOST_ROUTED_ACTIONS.has(payload.action)) return true;
    return payload.action === 'SEND_PROMPT' && payload.enableBrowserControl === true;
}

function shouldRequirePageContextRoute(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (payload.action === 'TOGGLE_BROWSER_CONTROL') return true;
    return payload.action === 'SEND_PROMPT' && payload.enableBrowserControl === true;
}

function attachCurrentTabContext(state, payload) {
    if (!payload || typeof payload !== 'object' || payload.sidePanelTabId != null) {
        return payload;
    }

    const tabId = shouldRequirePageContextRoute(payload)
        ? state.getCurrentTabId()
        : shouldRouteToHostTab(payload)
          ? getMessageTargetTabId(state)
          : state.getCurrentTabId();
    if (!Number.isInteger(tabId) || tabId <= 0) {
        return payload;
    }

    return {
        ...payload,
        sidePanelTabId: tabId,
    };
}

function postBackgroundRequestError(bridge, payload, error) {
    bridge.postBackgroundMessage({
        action: 'BACKGROUND_REQUEST_ERROR',
        requestAction: payload?.action || null,
        error: getErrorMessage(error),
    });
}

function postBrowserControlToggleResult(bridge, payload, response = {}) {
    bridge.postBackgroundMessage({
        action: 'BROWSER_CONTROL_TOGGLE_RESULT',
        enabled: payload.enabled === true,
        status: response.status || 'processed',
        error: response.error || null,
    });
}

export function isMessageForCurrentTab(state, message) {
    if (!message || !Object.prototype.hasOwnProperty.call(message, 'tabId')) {
        return true;
    }

    const messageTargetTabId = getMessageTargetTabId(state);
    return message.tabId == null || message.tabId === messageTargetTabId;
}

function isMissingReceiverError(error) {
    return MISSING_RECEIVER_ERROR.test(getErrorMessage(error, ''));
}

function waitForBackgroundStartup() {
    return new Promise((resolve) => setTimeout(resolve, BACKGROUND_STARTUP_RETRY_DELAY_MS));
}

async function sendToBackgroundWithRetry(payload) {
    try {
        return await chrome.runtime.sendMessage(payload);
    } catch (error) {
        // Firefox can report no receiver while its MV3 service worker is starting.
        // The rejected message was not delivered, so one delayed retry is safe.
        if (!isMissingReceiverError(error)) throw error;
        await waitForBackgroundStartup();
        return chrome.runtime.sendMessage(payload);
    }
}

export function forwardToBackground(bridge, payload) {
    const scopedPayload = attachCurrentTabContext(bridge.state, payload);
    sendToBackgroundWithRetry(scopedPayload)
        .then((response) => {
            if (response && scopedPayload.action === 'TOGGLE_BROWSER_CONTROL') {
                postBrowserControlToggleResult(bridge, scopedPayload, response);
                return;
            }
            if (response?.status === 'error') {
                postBackgroundRequestError(bridge, scopedPayload, response.error);
                return;
            }
            if (response && FORWARDED_RESPONSE_ACTIONS.has(scopedPayload.action)) {
                bridge.postBackgroundMessage(response);
            }
        })
        .catch((error) => {
            if (scopedPayload?.action === 'TOGGLE_BROWSER_CONTROL') {
                postBrowserControlToggleResult(bridge, scopedPayload, {
                    status: 'error',
                    error: error?.message || String(error),
                });
                return;
            }
            postBackgroundRequestError(bridge, scopedPayload, error);
        });
}
