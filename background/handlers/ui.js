import { handleToggleBrowserControl } from './ui_browser_control.js';
import { handleInitiateCapture } from './ui_capture.js';
import {
    handleFetchGeneratedImage,
    handleFetchImage,
    handleGwrExtensionXhrRequest,
} from './ui_image_fetching.js';
import {
    handleMcpListTools,
    handleMcpTestConnection,
    handleMcpDisconnect,
} from './ui_mcp_tools.js';
import { handleCheckPageContext, handleGetActiveSelection } from './ui_page_context.js';
import { handleProviderModelList } from './ui_provider_models.js';
import {
    handleOpenSidePanel,
    takeSidePanelAction,
    handleToggleSidePanel,
    handleToggleSidePanelControl,
} from './ui_sidepanel.js';
import { handleGetOpenTabs, handleSwitchTab } from './ui_tab_actions.js';
import { createUiMessageContext } from './ui_context.js';

// These handlers can reply asynchronously. Chrome needs the listener to
// return true even when the handler itself returns nothing.
const UI_REQUESTS = new Map([
    ['FETCH_IMAGE', handleFetchImage],
    ['FETCH_GENERATED_IMAGE', handleFetchGeneratedImage],
    ['GWR_EXTENSION_GM_XHR_REQUEST', handleGwrExtensionXhrRequest],
    ['OPEN_SIDE_PANEL', handleOpenSidePanel],
    ['TOGGLE_SIDE_PANEL', handleToggleSidePanel],
    ['TOGGLE_SIDE_PANEL_CONTROL', handleToggleSidePanelControl],
    ['GET_ACTIVE_SELECTION', handleGetActiveSelection],
    ['CHECK_PAGE_CONTEXT', handleCheckPageContext],
    ['GET_OPEN_TABS', handleGetOpenTabs],
    ['SWITCH_TAB', handleSwitchTab],
    ['TOGGLE_BROWSER_CONTROL', handleToggleBrowserControl],
]);

const MCP_REQUESTS = new Map([
    ['MCP_TEST_CONNECTION', handleMcpTestConnection],
    ['MCP_LIST_TOOLS', handleMcpListTools],
    ['MCP_DISCONNECT', handleMcpDisconnect],
]);

export class UIMessageHandler {
    constructor(imageHandler, controlManager, mcpManager, sidePanelScopeManager, sessionHandler) {
        this.imageHandler = imageHandler;
        this.controlManager = controlManager;
        this.mcpManager = mcpManager;
        this.sidePanelScopeManager = sidePanelScopeManager;
        this.sessionHandler = sessionHandler;
    }

    handle(request, sender, sendResponse) {
        const { action } = request;
        const handleUi = UI_REQUESTS.get(action);
        if (handleUi) {
            handleUi(createUiMessageContext(this), request, sender, sendResponse);
            return true;
        }
        const handleMcp = MCP_REQUESTS.get(action);
        if (handleMcp) {
            handleMcp(this.mcpManager, request, sendResponse);
            return true;
        }
        if (action === 'GET_PROVIDER_MODELS') {
            handleProviderModelList(request, sendResponse);
            return true;
        }

        switch (action) {
            case 'TAKE_SIDE_PANEL_ACTION':
                sendResponse(
                    takeSidePanelAction(createUiMessageContext(this), request.tabId, sender)
                );
                break;
            case 'SIDE_PANEL_CLOSED':
                this.#closePanel(request, sender);
                sendResponse({ status: 'processed' });
                break;
            case 'INITIATE_CAPTURE':
                handleInitiateCapture(createUiMessageContext(this), request, sender);
                break;
        }
        return false;
    }

    #closePanel(request, sender) {
        this.sidePanelScopeManager?.markClosedForTab?.(request.tabId);
        const owner = this.controlManager?.ownerSidePanelTabId;
        const closingPanel = sender?.tab?.id ?? request.tabId;
        if (Number.isInteger(owner) && owner !== closingPanel) return;

        this.sessionHandler?.cancelSidePanelRun?.(undefined, sender?.documentId);
        if (!Number.isInteger(owner)) return;
        Promise.resolve(this.controlManager.disableControl()).catch((error) => {
            console.warn('Could not release browser control after panel close:', error);
        });
    }
}
