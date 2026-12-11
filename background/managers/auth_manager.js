import { fetchRequestParams } from '../../services/auth.js';
import { debugLog } from '../../shared/logging/debug.js';

function hasUploadTokenFields(context) {
    return (
        Object.prototype.hasOwnProperty.call(context, 'uploadPushId') &&
        Object.prototype.hasOwnProperty.call(context, 'uploadClientPctx')
    );
}

function createAuthContext(context = {}, accountIndex = '0') {
    return {
        atValue: context.atValue,
        blValue: context.blValue,
        fSid: context.fSid,
        locale: context.locale,
        authUser: String(context.authUser ?? accountIndex),
        uploadPushId: context.uploadPushId,
        uploadClientPctx: context.uploadClientPctx,
    };
}

function isUsableContext(context) {
    return Boolean(
        context?.atValue &&
            context?.blValue &&
            context?.fSid &&
            context?.locale &&
            hasUploadTokenFields(context)
    );
}

function normalizeAccountIndex(value) {
    const normalized = String(value ?? '0').trim();
    return /^\d+$/.test(normalized) ? normalized : '0';
}

function parseAccountIndices(value) {
    const indices = String(value || '0')
        .split(',')
        .map((item) => normalizeAccountIndex(item))
        .filter((item, index, all) => all.indexOf(item) === index);
    return indices.length > 0 ? indices : ['0'];
}

export class AuthManager {
    constructor() {
        this.contextsByAccount = new Map();
        this.inFlightFetches = new Map();
        this.accountIndices = ['0'];
        this.currentAccountPointer = 0;
        this.isInitialized = false;
        this.storageWriteQueue = Promise.resolve();
    }

    // Compatibility accessor for older call sites and tests. New request code
    // must pass its account index explicitly to avoid cross-account context reuse.
    get currentContext() {
        return this.contextsByAccount.get(this.getCurrentIndex()) || null;
    }

    set currentContext(context) {
        const accountIndex = normalizeAccountIndex(context?.authUser ?? this.getCurrentIndex());
        if (context) this.contextsByAccount.set(accountIndex, createAuthContext(context, accountIndex));
        else this.contextsByAccount.delete(accountIndex);
    }

    async ensureInitialized() {
        if (this.isInitialized) return;

        try {
            const stored = await chrome.storage.local.get([
                'geminiContext',
                'geminiContextsByAccount',
                'geminiAccountIndices',
            ]);

            this.accountIndices = parseAccountIndices(stored.geminiAccountIndices);
            const storedContexts = stored.geminiContextsByAccount;
            if (storedContexts && typeof storedContexts === 'object' && !Array.isArray(storedContexts)) {
                for (const [accountIndex, context] of Object.entries(storedContexts)) {
                    if (context && typeof context === 'object') {
                        const key = normalizeAccountIndex(accountIndex);
                        this.contextsByAccount.set(key, createAuthContext(context, key));
                    }
                }
            }

            // Migrate the former single-context storage key without assigning it
            // to another account when its recorded authUser is available.
            if (stored.geminiContext && typeof stored.geminiContext === 'object') {
                const legacyIndex = normalizeAccountIndex(
                    stored.geminiContext.authUser ?? this.getCurrentIndex()
                );
                if (!this.contextsByAccount.has(legacyIndex)) {
                    this.contextsByAccount.set(
                        legacyIndex,
                        createAuthContext(stored.geminiContext, legacyIndex)
                    );
                }
            }

            this.isInitialized = true;
        } catch (error) {
            console.error('Failed to restore auth session:', error);
            throw error;
        }
    }

    getAccountIndices() {
        return [...this.accountIndices];
    }

    getCurrentIndex() {
        return this.accountIndices[0] || '0';
    }

    async getOrFetchContext(accountIndex = this.getCurrentIndex()) {
        await this.ensureInitialized();
        const targetIndex = normalizeAccountIndex(accountIndex);
        const cached = this.contextsByAccount.get(targetIndex);
        if (isUsableContext(cached)) return cached;

        const existingFetch = this.inFlightFetches.get(targetIndex);
        if (existingFetch) return existingFetch;

        const task = (async () => {
            try {
                const params = await fetchRequestParams(targetIndex);
                const actualIndex = normalizeAccountIndex(params.authUserIndex ?? targetIndex);
                if (actualIndex !== targetIndex) {
                    throw new Error(
                        `Gemini Web account mismatch: requested account ${targetIndex}, Google returned account ${actualIndex}. Check the account index list in Settings.`
                    );
                }

                const context = createAuthContext(
                    {
                        atValue: params.atValue,
                        blValue: params.blValue,
                        fSid: params.fSid,
                        locale: params.locale,
                        authUser: actualIndex,
                        uploadPushId: params.uploadPushId,
                        uploadClientPctx: params.uploadClientPctx,
                    },
                    targetIndex
                );
                this.contextsByAccount.set(targetIndex, context);
                await this.persistContexts();
                return context;
            } catch (error) {
                console.warn(`Failed to fetch context for account ${targetIndex}:`, error);
                throw error;
            }
        })();

        this.inFlightFetches.set(targetIndex, task);
        try {
            return await task;
        } finally {
            if (this.inFlightFetches.get(targetIndex) === task) {
                this.inFlightFetches.delete(targetIndex);
            }
        }
    }

    async updateContext(newContext, accountIndex = newContext?.authUser ?? this.getCurrentIndex()) {
        await this.ensureInitialized();
        const targetIndex = normalizeAccountIndex(accountIndex);
        const context = createAuthContext(newContext, targetIndex);
        if (context.authUser !== targetIndex) {
            throw new Error(
                `Gemini Web context account mismatch: request account ${targetIndex}, response account ${context.authUser}.`
            );
        }
        this.contextsByAccount.set(targetIndex, context);
        await this.persistContexts();
    }

    async persistContexts() {
        const snapshot = Object.fromEntries(this.contextsByAccount.entries());
        const selectedContext = this.contextsByAccount.get(this.getCurrentIndex());
        const update = { geminiContextsByAccount: snapshot };
        if (selectedContext) update.geminiContext = selectedContext;

        const writeTask = this.storageWriteQueue
            .then(() => chrome.storage.local.set(update))
            .catch((error) => {
                console.warn('[Gemini Nexus] Failed to persist Web auth contexts:', error);
            });
        this.storageWriteQueue = writeTask.catch(() => {});
        await writeTask;
    }

    async resetContext(accountIndex = this.getCurrentIndex()) {
        await this.clearContext(accountIndex);
    }

    async clearContext(accountIndex = this.getCurrentIndex()) {
        await this.ensureInitialized();
        const targetIndex = normalizeAccountIndex(accountIndex);
        this.contextsByAccount.delete(targetIndex);

        const snapshot = Object.fromEntries(this.contextsByAccount.entries());
        const writeTask = this.storageWriteQueue
            .then(async () => {
                await chrome.storage.local.set({ geminiContextsByAccount: snapshot });
                if (targetIndex === this.getCurrentIndex()) {
                    await chrome.storage.local.remove(['geminiContext']);
                }
            })
            .catch((error) => {
                console.warn('[Gemini Nexus] Failed to clear Web auth context:', error);
            });
        this.storageWriteQueue = writeTask.catch(() => {});
        await writeTask;
    }

    forceContextRefresh(accountIndex = this.getCurrentIndex()) {
        this.contextsByAccount.delete(normalizeAccountIndex(accountIndex));
    }
}
