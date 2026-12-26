import { TemplateIcons } from './templates/icons.js';
import { t } from '../core/i18n.js';
import { modelProviderName, webModelHint } from './model_catalog.js';
import { modelIcon } from './model_icon.js';

export function getPickerElements(select) {
    const wrapper = select?.closest?.('.model-select-wrapper');
    if (!wrapper) return null;
    const trigger = wrapper.querySelector('#model-picker-trigger');
    const current = wrapper.querySelector('.model-picker-current');
    const menu = wrapper.querySelector('#model-picker-menu');
    const listbox = wrapper.querySelector('#model-picker-listbox');
    if (!trigger || !current || !menu || !listbox) return null;
    return {
        wrapper,
        trigger,
        current: trigger.querySelector('.model-picker-name') || current,
        family: trigger.querySelector('.model-picker-family'),
        menu,
        listbox,
        brand: trigger.querySelector('.model-picker-brand'),
        providerButton: menu.querySelector('#model-provider-settings'),
        search: menu.querySelector('#model-picker-search'),
        scope: menu.querySelector('#model-picker-scope'),
        local: menu.querySelector('#model-picker-local'),
        empty: menu.querySelector('#model-picker-empty'),
        count: menu.querySelector('#model-picker-count'),
        previous: menu.querySelector('#model-picker-prev'),
        next: menu.querySelector('#model-picker-next'),
    };
}

function textSpan(className, text) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    el.title = text;
    return el;
}

export function lockIcon() {
    const lock = document.createElement('span');
    lock.className = 'model-picker-lock';
    lock.setAttribute('aria-hidden', 'true');
    lock.innerHTML = TemplateIcons.LOCK_CLOSED;
    return lock;
}

function optionCopy(row, { provider, value, label }, locked) {
    const copy = document.createElement('span');
    copy.className = 'model-picker-option-copy';
    copy.append(textSpan('model-picker-option-name', label));
    const web = provider === 'web';
    const hint = locked ? t('webModelUnavailable') : web && webModelHint(value);
    if (hint) {
        copy.append(textSpan('model-picker-web-hint', hint));
    } else if (!web && value !== label) {
        copy.append(textSpan('model-picker-option-id', value));
    } else {
        row.classList.add('is-compact');
    }
    return copy;
}

export function buildOptionRow(controller, entry, index) {
    const { select, activeIndex } = controller;
    const { provider, value, label, nativeIndex } = entry;
    const selected = nativeIndex === select.selectedIndex;
    const locked = controller.isLocked(entry);
    const review = nativeIndex == null && !locked;
    const row = document.createElement('button');
    row.type = 'button';
    row.tabIndex = -1;
    row.id = `model-picker-option-${index}`;
    row.className = 'model-picker-option';
    row.classList.toggle('is-selected', selected);
    row.classList.toggle('is-active', activeIndex === index);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(selected));
    row.setAttribute('aria-posinset', String(index + 1));
    row.setAttribute('aria-setsize', String(controller.rows.length));
    row.dataset.modelIndex = String(index);
    row.dataset.provider = provider;
    if (locked) {
        row.disabled = true;
        row.setAttribute('aria-disabled', 'true');
        row.title = t('webModelUnavailable');
    }

    const copy = optionCopy(row, entry, locked);
    row.append(modelIcon(provider, value), copy);
    if (controller.all && provider) {
        const source = textSpan('model-picker-source', modelProviderName(provider));
        row.append(source);
    }
    if (locked) row.append(lockIcon());
    else if (selected || review) {
        const glyph = document.createElement('span');
        glyph.className = selected ? 'model-picker-check' : 'model-picker-review';
        glyph.innerHTML = selected ? TemplateIcons.CHECK : TemplateIcons.CHEVRON_DOWN;
        glyph.setAttribute('aria-hidden', 'true');
        row.append(glyph);
    }
    if (review) {
        row.title = `${modelProviderName(provider)} · ${t('pickerReview')}`;
        row.append(textSpan('visually-hidden', t('pickerReview')));
    }
    return row;
}

export function updatePickerScope({ scope, local, search, all, scopeOverride, select }) {
    if (!scope) return;
    scope.setAttribute('aria-pressed', String(all));
    scope.textContent = t('pickerBrowseAll');
    if (!local) return;
    const name = modelProviderName(select.dataset.provider);
    local.setAttribute('aria-pressed', String(!all));
    local.title = name;
    local.setAttribute('aria-label', name + ' · ' + t('pickerBrowseCurrent'));
    if (!search) return;
    const hint = scopeOverride === false ? t('modelListSearch') : t('pickerSearch');
    search.placeholder = search.title = hint;
    search.setAttribute('aria-label', hint);
}
