import { getConnectionSettings } from '../../managers/session/settings_store.js';
import { listWebCapabilities } from '../../../services/providers/web_capabilities.js';

function isTrustedExtensionPage(sender) {
    return (
        sender?.id === chrome.runtime.id &&
        typeof sender.url === 'string' &&
        sender.url.startsWith(chrome.runtime.getURL(''))
    );
}

export class WebCapabilitiesHandler {
    constructor(authManager) {
        this.authManager = authManager;
        this.refreshPromise = null;
    }

    handle(request, sender, sendResponse) {
        if (!isTrustedExtensionPage(sender)) {
            sendResponse({
                action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                ok: false,
                error: 'This action is available only from Gemini Nexus.',
            });
            return false;
        }

        if (!this.refreshPromise) {
            const task = this.refresh();
            this.refreshPromise = task;
            task.finally(() => {
                if (this.refreshPromise === task) this.refreshPromise = null;
            }).catch(() => {});
        }

        this.refreshPromise
            .then((result) => {
                sendResponse({ action: 'WEB_CAPABILITIES_REFRESH_RESULT', ok: true, ...result });
            })
            .catch((error) => {
                sendResponse({
                    action: 'WEB_CAPABILITIES_REFRESH_RESULT',
                    ok: false,
                    error: error?.message || String(error),
                });
            });
        return true;
    }

    async refresh() {
        const settings = await getConnectionSettings({ provider: 'web' });
        const accountIndex = String(settings.webAccountIndex || '0');
        await this.authManager.ensureInitialized();

        let capabilities;
        try {
            const context = await this.authManager.getOrFetchContext(accountIndex);
            capabilities = await listWebCapabilities(context);
        } catch (error) {
            const message = String(error?.message || error);
            if (message.includes('WEB_RPC_HTTP_400')) {
                await this.authManager.clearContext(accountIndex);
                const refreshedContext = await this.authManager.getOrFetchContext(accountIndex);
                capabilities = await listWebCapabilities(refreshedContext);
            } else {
                if (message.includes('NEEDS_LOGIN')) {
                    await this.authManager.clearContext(accountIndex);
                }
                throw error;
            }
        }

        const existing = await chrome.storage.local.get([
            'geminiWebModelCatalogByAccount',
            'geminiWebSkillsByAccount',
            'geminiWebCapabilitiesUpdatedAtByAccount',
        ]);
        const modelCatalogByAccount = {
            ...(existing.geminiWebModelCatalogByAccount || {}),
            [accountIndex]: capabilities.models,
        };
        const skillsByAccount = { ...(existing.geminiWebSkillsByAccount || {}) };
        if (Array.isArray(capabilities.skills)) {
            skillsByAccount[accountIndex] = capabilities.skills;
        }
        const updatedAtByAccount = {
            ...(existing.geminiWebCapabilitiesUpdatedAtByAccount || {}),
            [accountIndex]: Date.now(),
        };

        await chrome.storage.local.set({
            geminiWebModelCatalogByAccount: modelCatalogByAccount,
            geminiWebSkillsByAccount: skillsByAccount,
            geminiWebCapabilitiesUpdatedAtByAccount: updatedAtByAccount,
        });

        return {
            accountIndex,
            modelCount: capabilities.models.filter((model) => model.supported).length,
            skillCount: Array.isArray(skillsByAccount[accountIndex])
                ? skillsByAccount[accountIndex].length
                : 0,
            skillsWarning: capabilities.skillsError || null,
        };
    }
}
