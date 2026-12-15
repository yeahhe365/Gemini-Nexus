import {
    DEFAULT_OFFICIAL_MODELS,
    getApiModelLabel,
    supportsModelList,
} from '../../../../shared/config/constants.js';
import { getDedicatedApiProviderConfig } from '../../../../shared/settings/dedicated_providers.js';
import { sendToBackground } from '../../../../shared/messaging/index.js';
import { createPrefixedId } from '../../../../shared/utils/index.js';
import { formatT, t } from '../../../core/i18n.js';
import { modelIcon } from '../../model_icon.js';

const PAGE_SIZE = 60;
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
    const element = (suffix) => document.getElementById(`${prefix}-${suffix}`);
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

function modelRow(provider, id, checked, source) {
    const row = document.createElement('label');
    row.className = 'model-editor-option';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = id;
    box.checked = checked;
    const name = document.createElement('span');
    name.textContent = getApiModelLabel(provider, id);
    if (name.textContent !== id) {
        const code = document.createElement('small');
        code.textContent = id;
        name.append(code);
    }
    const badge = document.createElement('small');
    badge.textContent = source;
    row.append(modelIcon(provider, id), name, badge, box);
    return row;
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
        const { input, refresh, search, list } = this.form;
        this.presets = new Set(
            parseIds(
                provider === 'official' ? DEFAULT_OFFICIAL_MODELS : config?.defaultModels || ''
            )
        );
        this.draft = this.drafts.get(provider) || {
            value: input.value,
            history: [],
            initial: parseIds(input.value),
            remote: new Set(),
        };
        this.drafts.set(provider, this.draft);
        this.draft.typing = false;
        refresh.hidden = !supportsModelList(provider);
        this.form.selectedOnly.setAttribute('aria-pressed', 'false');
        search.value = '';
        list.scrollTop = 0;
        this.limit = PAGE_SIZE;
        this.render();
    }

    bind(form) {
        const { input, search, list, undo, refresh, presets, baseUrl, apiKey, selectedOnly } = form;
        selectedOnly.addEventListener('click', () => {
            selectedOnly.setAttribute('aria-pressed', String(!this.showSelectedOnly()));
            this.limit = PAGE_SIZE;
            list.scrollTop = 0;
            this.renderList();
        });
        input.addEventListener('input', () => {
            if (this.form !== form || !this.draft) return;
            // Keep a comma-separated value even when pasting IDs one per line.
            if (input.value.includes('\n')) {
                const cursor = input.selectionStart;
                input.value = input.value.replaceAll('\n', ',');
                input.setSelectionRange(cursor, cursor);
            }
            this.edit(input.value, true);
        });
        input.addEventListener('blur', () => {
            if (this.form === form) this.draft.typing = false;
        });
        search.addEventListener('input', () => {
            this.limit = PAGE_SIZE;
            list.scrollTop = 0;
            this.renderList();
        });
        search.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && search.value) event.stopPropagation();
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                list.querySelector('input')?.focus();
            }
        });
        list.addEventListener('keydown', (event) => {
            if (event.target.type !== 'checkbox' || event.altKey || event.ctrlKey || event.metaKey)
                return;
            const row = event.target.closest('label');
            let next;
            if (event.key === 'ArrowDown') next = row.nextElementSibling;
            else if (event.key === 'ArrowUp') next = row.previousElementSibling || search;
            else if (event.key === 'Home') next = list.firstElementChild;
            else if (event.key === 'End') next = list.lastElementChild;
            else return;
            event.preventDefault();
            (next?.querySelector('input') || next)?.focus();
        });
        list.addEventListener('change', ({ target }) => {
            if (target.type !== 'checkbox') return;
            const models = parseIds(input.value);
            const next = target.checked
                ? [...models, target.value]
                : models.filter((id) => id !== target.value);
            if (this.showSelectedOnly()) {
                const index = [...list.querySelectorAll('input')].indexOf(target);
                this.edit(next.join(', '));
                const inputs = list.querySelectorAll('input');
                (inputs[index] || inputs[index - 1] || selectedOnly).focus();
                return;
            }
            // Keep the row in place for repeated keyboard and pointer selection.
            this.edit(next.join(', '), false, true);
        });
        presets?.addEventListener('click', () => {
            const models = parseIds(input.value);
            this.edit([...models, ...this.missing()].join(', '));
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

    clearRemote() {
        this.cancelRequest();
        this.draft.remote.clear();
        this.draft.error = null;
        this.render();
    }

    edit(value, typing = false, keepRows = false) {
        const draft = this.draft;
        if (value !== draft.value && !(typing && draft.typing)) {
            draft.history.push(draft.value);
            if (draft.history.length > 30) draft.history.shift();
        }
        draft.typing = typing;
        this.form.input.value = draft.value = value;
        this.render(keepRows);
    }

    missing() {
        const current = new Set(parseIds(this.form.input.value));
        return [...this.presets].filter((id) => !current.has(id));
    }

    render(keepRows = false) {
        const { refresh, input, count, undo, presets, defaults, status } = this.form;
        const { remote, error, history } = this.draft;
        const selected = new Set(parseIds(input.value));
        count.textContent = formatT('modelListCount', { count: selected.size });
        this.form.selectedOnly.title = t('modelListSelectedOnly');
        if (presets) presets.hidden = !this.missing().length;
        undo.hidden = !history.length;
        defaults.hidden = selected.size > 0 || !this.presets.size;
        refresh.disabled = Boolean(this.pending);
        status.classList.toggle('is-error', Boolean(error));
        status.textContent = this.pending
            ? t('modelListFetching')
            : error
              ? (errorMessages.get(error.code)?.() || t('modelListFailed')) + error.details
              : remote.size
                ? formatT('modelListUpdated', { count: remote.size })
                : '';
        status.hidden = !status.textContent;
        if (!keepRows) this.renderList();
    }

    showSelectedOnly() {
        return this.form.selectedOnly.getAttribute('aria-pressed') === 'true';
    }

    renderList() {
        const { input, list, search } = this.form;
        const { remote, initial } = this.draft;
        const selected = new Set(parseIds(input.value));
        const query = search.value.trim().toLowerCase();
        const ids = this.showSelectedOnly()
            ? selected
            : new Set([...selected, ...remote, ...this.presets, ...initial]);
        const rows = document.createDocumentFragment();
        let matches = 0;
        for (const id of ids) {
            if (
                query &&
                !id.toLowerCase().includes(query) &&
                !getApiModelLabel(this.provider, id).toLowerCase().includes(query)
            )
                continue;
            if (++matches > this.limit) continue;
            const source = remote.has(id)
                ? t('modelListApi')
                : this.presets.has(id)
                  ? t('modelListPreset')
                  : t('modelListCustom');
            rows.append(modelRow(this.provider, id, selected.has(id), source));
        }
        if (!matches) {
            const empty = document.createElement('div');
            empty.className = 'model-editor-empty';
            empty.setAttribute('role', 'status');
            empty.textContent =
                !ids.size && this.showSelectedOnly()
                    ? t('modelListNoSelection')
                    : query
                      ? t('modelListNoMatch')
                      : t('modelListStart');
            rows.append(empty);
        } else if (matches > this.limit) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'btn-secondary settings-small-button';
            more.textContent = formatT('modelListMore', {
                count: Math.min(PAGE_SIZE, matches - this.limit),
            });
            more.addEventListener('click', () => {
                const start = this.limit;
                this.limit += PAGE_SIZE;
                this.renderList();
                list.children[start].querySelector('input').focus();
            });
            rows.append(more);
        }
        list.replaceChildren(rows);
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
        const ids = new Set(
            Array.isArray(result.models)
                ? result.models
                      .filter((id) => typeof id === 'string' && id.trim() && !id.includes(','))
                      .map((id) => id.trim())
                : []
        );
        if (result.ok && ids.size) {
            this.limit = PAGE_SIZE;
            this.form.list.scrollTop = 0;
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
