import { getApiModelLabel } from '../../../../shared/config/constants.js';
import { isImeEvent } from '../../../core/input_helpers.js';
import { formatT, t } from '../../../core/i18n.js';
import { modelIcon } from '../../model_icon.js';

export const MODEL_PAGE_SIZE = 60;

export function bindModelNavigation({ search, list }) {
    search.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || isImeEvent(event)) return;
        if (event.key === 'Escape' && search.value) event.stopPropagation();
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            list.querySelector('input')?.focus();
        }
    });
    list.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || isImeEvent(event)) return;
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

function sourceLabel(id, remote, presets) {
    if (remote.has(id)) return t('modelListApi');
    if (presets.has(id)) return t('modelListPreset');
    return t('modelListCustom');
}

function emptyRow(noSelection, query) {
    const empty = document.createElement('div');
    empty.className = 'model-editor-empty';
    empty.setAttribute('role', 'status');
    if (noSelection) empty.textContent = t('modelListNoSelection');
    else empty.textContent = query ? t('modelListNoMatch') : t('modelListStart');
    return empty;
}

function moreButton(remaining, onMore) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn-secondary settings-small-button';
    more.textContent = formatT('modelListMore', { count: Math.min(MODEL_PAGE_SIZE, remaining) });
    more.addEventListener('click', onMore);
    return more;
}

export function renderModelOptions(
    { list, search },
    { provider, selected, selectedOnly, presets, remote, initial, limit, onMore }
) {
    const query = search.value.trim().toLowerCase();
    const ids = selectedOnly ? selected : new Set([...selected, ...remote, ...presets, ...initial]);
    const rows = document.createDocumentFragment();
    let matches = 0;
    // Match the entire catalog, but build DOM nodes for visible pages only.
    for (const id of ids) {
        if (
            query &&
            !id.toLowerCase().includes(query) &&
            !getApiModelLabel(provider, id).toLowerCase().includes(query)
        )
            continue;
        matches++;
        if (matches > limit) continue;
        rows.append(modelRow(provider, id, selected.has(id), sourceLabel(id, remote, presets)));
    }
    if (!matches) rows.append(emptyRow(selectedOnly && !ids.size, query));
    else if (matches > limit) rows.append(moreButton(matches - limit, onMore));
    list.replaceChildren(rows);
}
