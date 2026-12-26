import { DEFAULT_OFFICIAL_MODELS, supportsModelList } from '../../../../shared/config/constants.js';
import { getDedicatedApiProviderConfig } from '../../../../shared/settings/dedicated_providers.js';
import { sendToBackground } from '../../../../shared/messaging/index.js';
import { createPrefixedId } from '../../../../shared/utils/index.js';
import { formatT, t } from '../../../core/i18n.js';
import { getSettingsElement } from '../dom.js';
import {
    bindModelNavigation,
    renderModelOptions,
    MODEL_PAGE_SIZE,
} from './provider_model_list_view.js';

const HISTORY_LIMIT = 30;
const errorMessages = new Map([
    ['missingKey', () => t('modelListMissingKey')],
    ['invalidUrl', () => t('modelListInvalidUrl')],
    ['timeout', () => t('modelListTimeout')],
    ['network', () => t('modelListNetwork')],
    ['invalidResponse', () => t('modelListInvalid')],
    ['empty', () => t('modelListEmpty')],
]);

function parseIds(value) {
    return value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
}

function editorFields(prefix, input, baseUrl, apiKey) {
    if (!input) return null;
    const element = (suffix) => getSettingsElement(`${prefix}-${suffix}`);
    return {
        input,
        baseUrl,
        apiKey,
        presets: element('add-presets'),
        refresh: element('refresh-models'),
        status: element('model-list-status'),
        count: element('model-count'),
        selectedOnly: element('model-selected'),
        search: element('model-search'),
        list: element('model-options'),
        undo: element('model-undo'),
        defaults: element('model-defaults'),
    };
}

function modelListStatus(pending, { error, remote }) {
    if (pending) return t('modelListFetching');
    if (error) return (errorMessages.get(error.code)?.() || t('modelListFailed')) + error.details;
    return remote.size ? formatT('modelListUpdated', { count: remote.size }) : '';
}

function remoteModelIds(models) {
    const ids = new Set();
    if (!Array.isArray(models)) return ids;
    for (const model of models) {
        if (typeof model !== 'string' || model.includes(',')) continue;
        const id = model.trim();
        if (id) ids.add(id);
    }
    return ids;
}

// The comma-separated field remains the form's source of truth. Remote results
// and undo history live only in this editor, never in the saved settings.
export class ModelListEditor {
    constructor(elements) {
        this.forms = {
            official: editorFields(
                'official',
                elements.officialModel,
                elements.officialBaseUrl,
                elements.apiKeyInput
            ),
            openai: editorFields(
                'openai',
                elements.openaiModel,
                elements.openaiBaseUrl,
                elements.openaiApiKey
            ),
            dedicated: editorFields(
                'dedicated-api',
                elements.dedicatedApiModel,
                elements.dedicatedApiBaseUrl,
                elements.dedicatedApiKey
            ),
        };
        this.reset();
        for (const form of Object.values(this.forms)) {
            if (form?.list) this.bind(form);
        }
        document.addEventListener('gemini-language-changed', () => {
            if (this.form?.input.isConnected) this.render();
        });
    }

    reset() {
        this.cancelRequest();
        this.drafts = new Map();
        this.form = null;
        this.draft = null;
    }

    show(provider) {
        this.cancelRequest();
        this.provider = provider;
        const config = getDedicatedApiProviderConfig(provider);
        this.form = this.forms[config ? 'dedicated' : provider];
        for (const form of Object.values(this.forms)) {
            if (form?.presets) form.presets.hidden = true;
        }
        if (!this.form?.list) return;
        const { input, refresh, search, selectedOnly } = this.form;
        const defaults = provider === 'official' ? DEFAULT_OFFICIAL_MODELS : config?.defaultModels;
        this.presets = new Set(parseIds(defaults || ''));
        this.draft = this.drafts.get(provider) || {
            value: input.value,
            history: [],
            initial: parseIds(input.value),
            remote: new Set(),
        };
        this.drafts.set(provider, this.draft);
        this.draft.typing = false;
        refresh.hidden = !supportsModelList(provider);
        selectedOnly.setAttribute('aria-pressed', 'false');
        search.value = '';
        this.resetPage();
        this.render();
    }

    bind(form) {
        const { input, search, list, undo, refresh, presets, baseUrl, apiKey, selectedOnly } = form;
        bindModelNavigation(form);
        const applyFilter = () => {
            this.resetPage();
            this.renderList();
        };
        search.addEventListener('input', applyFilter);
        selectedOnly.addEventListener('click', () => {
            selectedOnly.setAttribute('aria-pressed', String(!this.showSelectedOnly()));
            applyFilter();
        });
        list.addEventListener('change', ({ target }) => {
            if (target.type === 'checkbox') this.toggleModel(target);
        });
        input.addEventListener('input', () => {
            if (this.form !== form || !this.draft) return;
            // Keep a comma-separated value even when pasting IDs one per line.
            if (input.value.includes('\n')) {
                const cursor = input.selectionStart;
                input.value = input.value.replaceAll('\n', ',');
                input.setSelectionRange(cursor, cursor);
            }
            this.edit(input.value, { typing: true });
        });
        input.addEventListener('blur', () => {
            if (this.form === form) this.draft.typing = false;
        });
        presets?.addEventListener('click', () => {
            const models = parseIds(input.value);
            this.edit([...models, ...this.missingPresets(new Set(models))].join(', '));
            input.focus();
        });
        undo.addEventListener('click', () => {
            if (!this.draft.history.length) return;
            input.value = this.draft.value = this.draft.history.pop();
            this.draft.typing = false;
            this.render();
            if (undo.hidden) input.focus();
        });
        refresh.addEventListener('click', () => this.refresh());
        for (const field of [baseUrl, apiKey]) {
            field.addEventListener('input', () => {
                if (this.form === form) this.clearRemote();
            });
        }
    }

    toggleModel(target) {
        const { input, list, selectedOnly } = this.form;
        const models = parseIds(input.value);
        const next = target.checked
            ? [...models, target.value]
            : models.filter((id) => id !== target.value);
        if (!this.showSelectedOnly()) {
            // Reusing the row preserves keyboard focus and pointer position.
            this.edit(next.join(', '), { keepRows: true });
            return;
        }
        // The deselected row disappears from the filtered list.
        const index = [...list.querySelectorAll('input')].indexOf(target);
        this.edit(next.join(', '));
        const inputs = list.querySelectorAll('input');
        (inputs[index] || inputs[index - 1] || selectedOnly).focus();
    }

    edit(value, { typing = false, keepRows = false } = {}) {
        const draft = this.draft;
        if (value !== draft.value && !(typing && draft.typing)) {
            draft.history.push(draft.value);
            if (draft.history.length > HISTORY_LIMIT) draft.history.shift();
        }
        draft.typing = typing;
        this.form.input.value = draft.value = value;
        this.render(keepRows);
    }

    missingPresets(selected) {
        return [...this.presets].filter((id) => !selected.has(id));
    }

    render(keepRows = false) {
        const { refresh, input, count, undo, presets, defaults, status } = this.form;
        const { error, history } = this.draft;
        const selected = new Set(parseIds(input.value));
        count.textContent = formatT('modelListCount', { count: selected.size });
        this.form.selectedOnly.title = t('modelListSelectedOnly');
        if (presets) presets.hidden = !this.missingPresets(selected).length;
        undo.hidden = !history.length;
        defaults.hidden = selected.size > 0 || !this.presets.size;
        refresh.disabled = Boolean(this.pending);
        status.classList.toggle('is-error', Boolean(error));
        status.textContent = modelListStatus(this.pending, this.draft);
        status.hidden = !status.textContent;
        if (!keepRows) this.renderList(selected);
    }

    showSelectedOnly() {
        return this.form.selectedOnly.getAttribute('aria-pressed') === 'true';
    }

    resetPage() {
        this.limit = MODEL_PAGE_SIZE;
        this.form.list.scrollTop = 0;
    }

    renderList(selected = new Set(parseIds(this.form.input.value))) {
        const { provider, presets, form, limit } = this;
        renderModelOptions(form, {
            provider,
            selected,
            presets,
            limit,
            selectedOnly: this.showSelectedOnly(),
            remote: this.draft.remote,
            initial: this.draft.initial,
            onMore: () => {
                this.limit += MODEL_PAGE_SIZE;
                this.renderList();
                form.list.children[limit].querySelector('input').focus();
            },
        });
    }

    clearRemote() {
        this.cancelRequest();
        this.draft.remote.clear();
        this.draft.error = null;
        this.render();
    }

    cancelRequest() {
        clearTimeout(this.timeout);
        this.pending = null;
    }

    refresh() {
        const { provider, form } = this;
        if (!form || this.pending || !supportsModelList(provider)) return;
        const requestId = createPrefixedId('models');
        this.pending = {
            provider,
            requestId,
            baseUrl: form.baseUrl.value.trim(),
            apiKey: form.apiKey.value.trim(),
        };
        this.draft.error = null;
        this.render(true);
        // The background worker times out first. Recover even if the bridge disappears.
        this.timeout = setTimeout(
            () => this.receive({ provider, requestId, errorCode: 'timeout' }),
            20000
        );
        sendToBackground({ action: 'GET_PROVIDER_MODELS', ...this.pending });
    }

    receive(result) {
        const { pending, form } = this;
        if (
            !pending ||
            result?.requestId !== pending.requestId ||
            result.provider !== pending.provider
        )
            return;
        // Autofill can replace a field without dispatching an input event.
        if (
            form.baseUrl.value.trim() !== pending.baseUrl ||
            form.apiKey.value.trim() !== pending.apiKey
        ) {
            this.clearRemote();
            return;
        }
        this.cancelRequest();
        const ids = remoteModelIds(result.models);
        if (result.ok && ids.size) {
            this.resetPage();
            this.draft.remote = ids;
            this.draft.error = null;
        } else {
            const code = result.ok ? 'empty' : result.errorCode;
            const details =
                result.errorCode === 'http' && /^HTTP \d{3}$/.test(result.error)
                    ? ` (${result.error})`
                    : '';
            this.draft.error = { code, details };
        }
        this.render();
    }
}
