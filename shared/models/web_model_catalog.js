(function () {
    // These are local picker keys, independent of both API IDs and past Web identifiers.
    // https://support.google.com/gemini/answer/18648722?hl=en (2026-12-14)
    const DEFAULT_WEB_MODEL = 'auto';
    const WEB_MODEL_OPTIONS = Object.freeze(
        [
            { value: 'auto', label: 'Auto' },
            { value: 'hydrogen', label: '4 Hydrogen' },
            { value: 'neon', label: '4 Neon' },
            { value: 'carbon', label: '4 Carbon' },
        ].map((option) => Object.freeze(option))
    );

    const WEB_AVAILABILITY_KEYS = Object.freeze([
        'geminiAccountIndices',
        'geminiAccountPointer',
        'geminiWebModelAvailability',
    ]);
    const AVAILABILITY_TTL = 10 * 60 * 1000;

    // Editing the configured list can leave the previous pointer out of range.
    // Resolve it identically when dispatching a request and displaying model access.
    function getWebAccountIndex(stored = {}) {
        const indices = String(stored.geminiAccountIndices ?? '')
            .split(',')
            .map((index) => index.trim())
            .filter(Boolean);
        const pointer = stored.geminiAccountPointer;
        return (Number.isInteger(pointer) && indices[pointer]) || indices[0] || '0';
    }

    // Only carry confirmed locks for this account across the sandbox boundary.
    function getWebModelLocks(stored = {}) {
        const snapshot = stored.geminiWebModelAvailability;
        if (!Number.isFinite(snapshot?.checkedAt)) return null;
        const now = Date.now();
        const expiresAt = snapshot.checkedAt + AVAILABILITY_TTL;
        if (snapshot.checkedAt > now || expiresAt <= now) return null;
        if (snapshot.accountIndex !== getWebAccountIndex(stored)) return null;
        const values = getSupportedWebModelValues().filter(
            (value) => snapshot.models?.[value] === false
        );
        return values.length ? { values, expiresAt } : null;
    }

    // Expire locks even when the picker stays open and no storage events fire.
    function createWebModelLockUpdater(apply) {
        let timer;
        let current = [];
        return function update(locks) {
            clearTimeout(timer);
            const remaining = locks?.expiresAt - Date.now();
            const values = remaining > 0 ? locks.values : [];
            if (values.length) timer = setTimeout(() => update(null), remaining);
            if (values.join() === current.join()) return;
            current = values;
            apply(values);
        };
    }

    // Upgrade saved preferences only. Do not infer access or reuse a different model on failure.
    const SAVED_SELECTIONS = new Map([
        ['56fdd199312815e2', 'hydrogen'],
        ['gemini-3.8-flash', 'hydrogen'],
        ['gemini-3.7-flash', 'hydrogen'],
        ['8c46e95b1a07cecc', 'auto'],
        ['cf41b0e0dd7d53e5', 'auto'],
        ['gemini-3.5-flash-lite', 'auto'],
        ['e6fa609c3fa255c0', 'auto'],
        ['gemini-3.1-pro', 'auto'],
        ['gemini-3-pro', 'auto'],
        ['gemini-3.1-pro-preview', 'auto'],
        ['95a4c0abcba24364', 'neon'],
        ['argon', 'neon'],
        ['gemini-4', 'neon'],
        ['gemini-4-argon', 'neon'],
        ['4-argon', 'neon'],
    ]);
    for (const { value } of WEB_MODEL_OPTIONS) {
        SAVED_SELECTIONS.set(value, value);
        if (value !== DEFAULT_WEB_MODEL) {
            SAVED_SELECTIONS.set(`gemini-4-${value}`, value);
            SAVED_SELECTIONS.set(`4-${value}`, value);
        }
    }
    function normalizeWebModel(model) {
        const name = String(model || '').trim() || DEFAULT_WEB_MODEL;
        return SAVED_SELECTIONS.get(name.toLowerCase()) ?? name;
    }
    function getSupportedWebModelValues() {
        return WEB_MODEL_OPTIONS.map(({ value }) => value);
    }

    // Legacy metadata is kept separate from the interactive picker.
    const LEGACY_WEB_MODEL_ALIASES = Object.freeze({
        // Gemini 4 Hydrogen is the default and shares the old Flash hash.
        'gemini-4-hydrogen': '56fdd199312815e2',
        '4-hydrogen': '56fdd199312815e2',
        hydrogen: '56fdd199312815e2',
        'gemini-3.8-flash': '56fdd199312815e2',
        'gemini-3.7-flash': '56fdd199312815e2',
        // The picker now ships the Flash-Lite hash directly; the older hash still
        // resolves because Google keeps serving it for the same mode.
        'gemini-3.5-flash-lite': '8c46e95b1a07cecc',
        cf41b0e0dd7d53e5: '8c46e95b1a07cecc',
        'gemini-3.1-pro': 'e6fa609c3fa255c0',
        'gemini-3-pro': 'e6fa609c3fa255c0',
        'gemini-3.1-pro-preview': 'e6fa609c3fa255c0',
        // The picker ships 4 Argon under the symbolic mode id `argon`; the older
        // hash still routes here so saved selections keep working.
        'gemini-4-argon': 'argon',
        'gemini-4': 'argon',
        '4-argon': 'argon',
        '95a4c0abcba24364': 'argon',
        // Mode 8 is the top-tier slot: it resolves to 4 Argon on AI Pro accounts
        // and to 4 Carbon on AI Ultra accounts.
        'gemini-4-carbon': 'argon',
        '4-carbon': 'argon',
    });

    const WEB_MODEL_HEADER_CONFIGS = Object.freeze({
        // Gemini 4 Hydrogen: everyday help slot and the default Web model.
        '56fdd199312815e2': Object.freeze({
            hash: '56fdd199312815e2',
            // The live request uses different legacy and native mode fields.
            legacyMode: 2,
            mode: 1,
            capabilities: Object.freeze([4, 5, 6, 8, 4, 5, 6, 8]),
            fastThinkingLevel: 'low',
        }),
        // Gemini 3.5 Flash-Lite: quick answers slot.
        '8c46e95b1a07cecc': Object.freeze({
            hash: '8c46e95b1a07cecc',
            mode: 6,
            fastThinkingLevel: 'minimal',
        }),
        // Gemini 3.1 Pro: deep research slot.
        e6fa609c3fa255c0: Object.freeze({
            hash: 'e6fa609c3fa255c0',
            mode: 3,
            fastThinkingLevel: 'low',
        }),
        // Gemini 4 Argon: code and analysis slot (Ultra accounts get 4 Carbon).
        argon: Object.freeze({
            hash: 'argon',
            mode: 8,
            fastThinkingLevel: 'low',
        }),
    });

    function legacyModel(model) {
        const normalized = String(model || '').trim();
        return LEGACY_WEB_MODEL_ALIASES[normalized] || normalized;
    }

    function createWebModelOptions() {
        return WEB_MODEL_OPTIONS.map((option) => ({ ...option }));
    }

    function createWebModelOptionMarkup() {
        return WEB_MODEL_OPTIONS.map(
            (option) => `<option value="${option.value}">${option.label}</option>`
        ).join('');
    }

    function getWebModelHeaderConfig(model) {
        const normalized = legacyModel(model);
        const config = WEB_MODEL_HEADER_CONFIGS[normalized];
        return config ? { ...config } : null;
    }

    function getLegacyWebModelValues() {
        return Object.keys(WEB_MODEL_HEADER_CONFIGS);
    }

    globalThis.GeminiNexusWebModelCatalog = Object.freeze({
        DEFAULT_WEB_MODEL,
        WEB_AVAILABILITY_KEYS,
        getWebAccountIndex,
        getWebModelLocks,
        createWebModelLockUpdater,
        createWebModelOptions,
        createWebModelOptionMarkup,
        getSupportedWebModelValues,
        getLegacyWebModelValues,
        getWebModelHeaderConfig,
        normalizeWebModel,
    });
})();
