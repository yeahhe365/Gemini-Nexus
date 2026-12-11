import { PromptBuilder } from './prompt/builder.js';
import { getHistory } from '../../managers/session/history_store.js';
import { prepareWebRequest } from '../../managers/session/web_request.js';
import { getConnectionSettings } from '../../managers/session/settings_store.js';
import { getConnectionProvider } from '../../../shared/settings/connection.js';
import { normalizeUserAttachments } from '../../../shared/attachments/index.js';
import {
    getWebNativeThinkingLevel,
    normalizeWebThinkingLevelForModel,
} from '../../../shared/models/web_thinking.js';
import { getWebModelHeaderConfig } from '../../../shared/models/web_models.js';

export class PromptPreviewHandler {
    constructor(controlManager, mcpManager) {
        this.builder = new PromptBuilder(controlManager, mcpManager);
    }

    handle(request, sender, sendResponse) {
        const reply = (result) =>
            sendResponse({
                action: 'PROMPT_PREVIEW_RESULT',
                requestId: request.requestId,
                ...result,
            });

        // Only extension pages may read local conversation history through this route.
        if (
            sender?.id !== chrome.runtime.id ||
            !sender.url?.startsWith(chrome.runtime.getURL(''))
        ) {
            reply({ status: 'error' });
            return true;
        }

        this.build(request)
            .then(reply)
            .catch(() => reply({ status: 'error' }));
        return true;
    }

    async build(request) {
        const stored = await chrome.storage.local.get(['geminiProvider', 'geminiUseOfficialApi']);
        if (getConnectionProvider(stored) !== 'web') {
            return { status: 'unsupported', reason: 'provider' };
        }
        // A preview must never attach a debugger, execute tools, or contact an MCP server.
        if (request.enableBrowserControl || request.enableMcpTools) {
            return { status: 'unsupported', reason: 'dynamic-tools' };
        }

        const settings = await getConnectionSettings({ provider: 'web' });
        const built = await this.builder.build(request);
        // The current draft has not been persisted yet, so all stored messages
        // belong to previous turns, including a repeated identical question.
        const history = await getHistory(request.sessionId);
        const { fullText, webOptions } = prepareWebRequest(
            { ...request, text: built.userPrompt, systemInstruction: built.systemInstruction },
            settings,
            history
        );

        const modelConfig = getWebModelHeaderConfig(request.model);
        if (!modelConfig) return { status: 'unsupported', reason: 'model' };
        const thinkingLevel = normalizeWebThinkingLevelForModel(
            request.model,
            webOptions.thinkingLevel
        );
        const attachments = normalizeUserAttachments(request.files).map((attachment) => ({
            name: attachment.name,
            type: attachment.type,
            supported: attachment.type.startsWith('image/'),
        }));

        return {
            status: 'success',
            preview: {
                provider: 'web',
                model: request.model,
                modelMode: modelConfig.mode,
                thinkingLevel,
                nativeThinkingLevel: getWebNativeThinkingLevel(request.model, thinkingLevel),
                temporaryChat: webOptions.temporaryChat === true,
                historyMessages: history.length,
                attachments,
                text: fullText,
            },
        };
    }
}
