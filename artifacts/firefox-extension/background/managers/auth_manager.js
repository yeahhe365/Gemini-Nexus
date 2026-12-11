import {
    fetchGoogleAccounts,
    fetchRequestParams,
    probeGeminiAccounts,
} from '../../services/auth.js';
import { debugLog } from '../../shared/logging/debug.js';

function hasUploadTokenFields(context) {
    return (
        Object.prototype.hasOwnProperty.call(context, 'uploadPushId') &&
        Object.prototype.hasOwnProperty.call(context, 'uploadClientPctx')
    );
}

function normalizeAccountIndices(accountIndices) {
    const values = Array.isArray(accountIndices)
        ? accountIndices
        : String(accountIndices || '')
              .split(',')
              .map((accountIndex) => accountIndex.trim());
    const normalized = values.filter((accountIndex) => /^\d+$/.test(accountIndex));
    return normalized.length > 0 ? normalized : ['0'];
}

function createAuthContext(context = {}) {
    return {
        atValue: context.atValue,
        blValue: context.blValue,
        fSid: context.fSid,
        locale: context.locale,
        authUser: context.authUser,
        uploadPushId: context.uploadPushId,
        uploadClientPctx: context.uploadClientPctx,
    };
}

export class AuthManager {
    constructor() {
        this.currentContext = null;
        this.accountIndices = ['0'];
        this.currentAccountPointer = 0;
        this.isInitialized = false;
    }

    async ensureInitialized() {
        if (this.isInitialized) return;

        try {
            const stored = await chrome.storage.local.get([
                'geminiContext',
                'geminiAccountIndices',
                'geminiAccountPointer',
            ]);

            if (stored.geminiContext) {
                this.currentContext = stored.geminiContext;
            }

            this.accountIndices = normalizeAccountIndices(stored.geminiAccountIndices);
            if (typeof stored.geminiAccountPointer === 'number') {
                this.currentAccountPointer = stored.geminiAccountPointer;
            }
            if (
                this.currentAccountPointer < 0 ||
                this.currentAccountPointer >= this.accountIndices.length
            ) {
                this.currentAccountPointer = 0;
            }
            if (
                this.currentContext &&
                String(this.currentContext.authUser) !==
                    this.accountIndices[this.currentAccountPointer]
            ) {
                this.currentContext = null;
            }

            this.isInitialized = true;
        } catch (error) {
            console.error('Failed to restore auth session:', error);
        }
    }

    /**
     * Rotates to the next account index and returns it.
     */
    async rotateAccount() {
        // Refresh list from storage in case it changed
        try {
            const stored = await chrome.storage.local.get(['geminiAccountIndices']);
            this.accountIndices = normalizeAccountIndices(stored.geminiAccountIndices);
        } catch (error) {
            console.warn(
                '[Gemini Nexus] Failed to refresh account indices before rotation:',
                error
            );
        }
        if (this.accountIndices.length === 0) this.accountIndices = ['0'];

        this.currentAccountPointer = (this.currentAccountPointer + 1) % this.accountIndices.length;
        try {
            await chrome.storage.local.set({ geminiAccountPointer: this.currentAccountPointer });
        } catch (error) {
            console.warn('[Gemini Nexus] Failed to persist account rotation pointer:', error);
        }

        debugLog(
            `[Gemini Nexus] Rotated to account index: ${this.accountIndices[this.currentAccountPointer]}`
        );
        return this.accountIndices[this.currentAccountPointer];
    }

    async listAccounts() {
        let accounts;
        let resolvedAccounts;
        try {
            accounts = await fetchGoogleAccounts();
            resolvedAccounts = await Promise.all(
                accounts.map(async (account) => {
                    try {
                        const requestParams = await fetchRequestParams(account.index);
                        return {
                            ...account,
                            geminiAvailable: String(requestParams.authUserIndex) === account.index,
                        };
                    } catch {
                        return { ...account, geminiAvailable: false };
                    }
                })
            );
        } catch (error) {
            const probedAccounts = await probeGeminiAccounts();
            if (probedAccounts.length > 0) {
                resolvedAccounts = probedAccounts;
            } else {
                throw error;
            }
        }

        try {
            await chrome.storage.local.set({ geminiWebAccountsCache: resolvedAccounts });
        } catch (storageError) {
            console.warn(
                '[Gemini Nexus] Failed to cache discovered Gemini Web accounts:',
                storageError
            );
        }

        return resolvedAccounts;
    }

    async selectAccount(accountIndex, accountIndices) {
        await this.ensureInitialized();

        this.accountIndices = normalizeAccountIndices(accountIndices || this.accountIndices);
        const requestedIndex = String(accountIndex ?? this.accountIndices[0]);
        const pointer = this.accountIndices.indexOf(requestedIndex);
        if (pointer === -1) {
            throw new Error(`Gemini Web account index is not configured: ${requestedIndex}`);
        }

        this.currentAccountPointer = pointer;
        this.currentContext = null;

        try {
            await chrome.storage.local.set({
                geminiAccountIndices: this.accountIndices.join(','),
                geminiAccountPointer: this.currentAccountPointer,
            });
            await chrome.storage.local.remove(['geminiContext']);
        } catch (error) {
            console.warn('[Gemini Nexus] Failed to select Gemini Web account:', error);
        }

        return {
            accountIndex: requestedIndex,
            accountPointer: this.currentAccountPointer,
        };
    }

    /**
     * Gets credentials for the current account pointer.
     * If context is null, it fetches fresh tokens.
     */
    async getOrFetchContext() {
        const targetIndex = this.accountIndices[this.currentAccountPointer] || '0';
        if (
            this.currentContext?.atValue &&
            this.currentContext?.blValue &&
            this.currentContext?.fSid &&
            this.currentContext?.locale &&
            String(this.currentContext.authUser) === targetIndex &&
            hasUploadTokenFields(this.currentContext)
        ) {
            this.currentContext = createAuthContext(this.currentContext);
            return this.currentContext;
        }

        this.currentContext = null;
        try {
            const params = await fetchRequestParams(targetIndex);
            this.currentContext = createAuthContext({
                atValue: params.atValue,
                blValue: params.blValue,
                fSid: params.fSid,
                locale: params.locale,
                authUser: params.authUserIndex || targetIndex,
                uploadPushId: params.uploadPushId,
                uploadClientPctx: params.uploadClientPctx,
            });
            return this.currentContext;
        } catch (error) {
            console.warn(`Failed to fetch context for account ${targetIndex}:`, error);
            throw error;
        }
    }

    getCurrentIndex() {
        return this.accountIndices[this.currentAccountPointer] || '0';
    }

    async updateContext(newContext) {
        this.currentContext = createAuthContext(newContext);

        try {
            await chrome.storage.local.set({
                geminiContext: this.currentContext,
            });
        } catch (error) {
            console.warn('[Gemini Nexus] Failed to persist Web auth context:', error);
        }
    }

    async resetContext() {
        this.currentContext = null;
        // Do not remove geminiModel to preserve user preference in UI
        try {
            await chrome.storage.local.remove(['geminiContext']);
        } catch (error) {
            console.warn('[Gemini Nexus] Failed to clear Web auth context:', error);
        }

        // Rotate to spread load on reset
        if (this.accountIndices.length > 1) {
            await this.rotateAccount();
        }
    }

    forceContextRefresh() {
        this.currentContext = null;
    }
}
