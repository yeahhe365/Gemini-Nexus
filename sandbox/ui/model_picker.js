import { createWebModelLockUpdater } from '../../shared/models/web_models.js';
import { TemplateIcons } from './templates/icons.js';
import { t } from '../core/i18n.js';
import { filterModelCatalog, modelProviderName, webModelHint } from './model_catalog.js';
import { modelIcon } from './model_icon.js';

const pickerControllers = new WeakMap();
const PAGE_SIZE = 60;

export function abbreviateModelName(modelName) {
    return String(modelName || '')
        .replace(/^Gemini\s+/i, '')
        .replace(/\s+Preview\b/i, '')
        .replace(/\s+Latest\b/i, '')
        .trim();
}

function getPickerElements(select) {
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

function lockIcon() {
    const lock = document.createElement('span');
    lock.className = 'model-picker-lock';
    lock.setAttribute('aria-hidden', 'true');
    lock.innerHTML = TemplateIcons.LOCK_CLOSED;
    return lock;
}

function buildOptionRow(controller, entry, index) {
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

class ModelPicker {
    constructor(select, elements) {
        Object.assign(this, elements);
        this.select = select;
        this.isOpen = false;
        this.activeIndex = -1;
        this.catalog = [];
        this.lockedWebModels = [];
        this.updateWebModelLocks = createWebModelLockUpdater((values) => {
            this.lockedWebModels = values;
            this.sync({ keepPosition: true });
        });
        this.all = false;
        this.bindEvents();
    }

    setCatalog(catalog, onReview) {
        this.catalog = catalog;
        this.onReview = onReview;
        if (this.isOpen) this.refresh();
    }

    isLocked({ provider, value }) {
        return provider === 'web' && this.lockedWebModels.includes(value);
    }

    sync({ keepPosition = false } = {}) {
        const { select } = this;
        if (select.selectedIndex < 0 && select.options.length) select.selectedIndex = 0;
        const current = select.options[select.selectedIndex];
        const provider = select.dataset.provider;
        if (provider === 'web') {
            for (const option of select.options) {
                option.disabled = this.lockedWebModels.includes(option.value);
            }
        }
        const locked = provider === 'web' && current?.disabled;
        const tooltip = locked ? t('webModelUnavailable') : t('modelSelectTooltip');
        this.trigger.title = tooltip;
        if (this.family)
            this.family.hidden = provider !== 'web' && !/^Gemini\s+/i.test(current?.text || '');
        this.current.textContent = abbreviateModelName(current?.text);
        if (locked) this.current.prepend(lockIcon());
        this.trigger.disabled = select.disabled || !current;
        if (this.brand) {
            this.brand.replaceChildren(modelIcon(provider, current?.value));
            this.trigger.setAttribute(
                'aria-label',
                `${modelProviderName(provider)} · ${current?.text || ''} · ${tooltip}`
            );
        }
        // Avoid rendering large API catalogs on each resize or restore while closed.
        if (!this.isOpen && this.search) return;
        if (keepPosition && this.rows) {
            const { scrollTop } = this.listbox;
            this.renderPage();
            this.listbox.scrollTop = scrollTop;
        } else this.refresh();
    }

    refresh() {
        const { select, search } = this;
        const provider = select.dataset.provider;
        const native = Array.from(select.options, (option, nativeIndex) => ({
            provider,
            nativeIndex,
            label: option.text,
            value: option.value,
        }));
        let candidates = native;
        if (this.all) {
            const configured = new Set(native.map((option) => option.value));
            candidates = native.concat(
                this.catalog.filter(
                    (entry) => entry.provider !== provider || !configured.has(entry.value)
                )
            );
        }
        const query = search?.value || '';
        this.rows = filterModelCatalog(candidates, query);
        this.activeIndex = query.trim()
            ? 0
            : this.rows.findIndex((entry) => entry.nativeIndex === select.selectedIndex);
        if (!this.rows.length) this.activeIndex = -1;
        if (this.scope) {
            this.scope.setAttribute('aria-pressed', String(this.all));
            if (this.local) {
                this.local.setAttribute('aria-pressed', String(!this.all));
                this.local.title = modelProviderName(provider);
                if (search) {
                    const hint =
                        this.scopeOverride === false ? t('modelListSearch') : t('pickerSearch');
                    search.placeholder = search.title = hint;
                    search.setAttribute('aria-label', hint);
                }
                this.local.setAttribute(
                    'aria-label',
                    `${modelProviderName(provider)} · ${t('pickerBrowseCurrent')}`
                );
            }
            this.scope.textContent = t('pickerBrowseAll');
        }
        this.renderPage();
    }

    renderPage() {
        const total = this.rows.length;
        this.offset = Math.floor(Math.max(this.activeIndex, 0) / PAGE_SIZE) * PAGE_SIZE;
        const end = Math.min(this.offset + PAGE_SIZE, total);
        const fragment = document.createDocumentFragment();
        for (let i = this.offset; i < end; i++)
            fragment.append(buildOptionRow(this, this.rows[i], i));
        this.listbox.replaceChildren(fragment);
        this.listbox.scrollTop = 0;
        if (this.count)
            this.count.textContent =
                total > PAGE_SIZE ? `${this.offset + 1}–${end}/${total}` : String(total);
        if (this.empty) this.empty.hidden = Boolean(total);
        if (this.previous) this.previous.hidden = !this.offset;
        if (this.next) this.next.hidden = end >= total;
        this.updateAria();
    }

    updateAria() {
        const { trigger, search, isOpen, activeIndex } = this;
        for (const element of [trigger, search]) {
            if (!element) continue;
            element.setAttribute('aria-expanded', String(isOpen));
            if (isOpen && activeIndex >= 0)
                element.setAttribute('aria-activedescendant', `model-picker-option-${activeIndex}`);
            else element.removeAttribute('aria-activedescendant');
        }
        this.menu.hidden = !isOpen;
        if (isOpen)
            this.listbox.children[activeIndex - this.offset]?.scrollIntoView?.({
                block: 'nearest',
            });
    }

    setOpen(open) {
        this.isOpen = open;
        this.scopeOverride = null;
        this.all = false;
        if (this.search) this.search.value = '';
        if (open) {
            this.refresh();
            this.search?.focus({ preventScroll: true });
        } else {
            this.updateAria();
        }
    }

    setActive(index) {
        if (!this.rows.length) return;
        this.listbox.children[this.activeIndex - this.offset]?.classList.remove('is-active');
        this.activeIndex = (index + this.rows.length) % this.rows.length;
        const next = this.listbox.children[this.activeIndex - this.offset];
        if (!next) this.renderPage();
        else {
            next.classList.add('is-active');
            this.updateAria();
        }
    }

    choose(index) {
        const entry = this.rows[index];
        if (!entry || this.isLocked(entry)) return;
        this.setOpen(false);
        this.trigger.focus({ preventScroll: true });
        if (entry.nativeIndex == null) {
            this.onReview?.({ provider: entry.provider, model: entry.value, label: entry.label });
            return;
        }
        this.select.selectedIndex = entry.nativeIndex;
        this.select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    handleKeyDown(event) {
        const { key, target } = event;
        if (
            event.defaultPrevented ||
            event.isComposing ||
            event.keyCode === 229 ||
            target.closest?.('#web-thinking-toggle')
        )
            return;
        if (key === 'Escape' && this.isOpen) {
            event.preventDefault();
            event.stopPropagation();
            this.setOpen(false);
            this.trigger.focus();
            return;
        }
        if (
            target === this.providerButton ||
            target === this.scope ||
            target === this.local ||
            target === this.previous ||
            target === this.next
        )
            return;
        if (key === 'Tab' && this.isOpen && !this.search) {
            if (!event.shiftKey && this.providerButton) {
                event.preventDefault();
                this.providerButton.focus();
            } else this.setOpen(false);
            return;
        }
        if (key === 'ArrowDown' || key === 'ArrowUp') {
            event.preventDefault();
            if (!this.isOpen) this.setOpen(true);
            else this.setActive(this.activeIndex + (key === 'ArrowDown' ? 1 : -1));
        } else if (
            (key === 'Home' || key === 'End') &&
            this.isOpen &&
            (!this.search?.value || event.ctrlKey || event.metaKey)
        ) {
            event.preventDefault();
            this.setActive(key === 'Home' ? 0 : this.rows.length - 1);
        } else if (key === 'Enter' || (key === ' ' && target !== this.search)) {
            event.preventDefault();
            if (!this.isOpen) this.setOpen(true);
            else this.choose(this.activeIndex);
        }
    }

    bindEvents() {
        this.providerButton?.addEventListener('click', () => this.setOpen(false));
        this.trigger.addEventListener('click', () => this.setOpen(!this.isOpen));
        this.wrapper.addEventListener('keydown', (event) => this.handleKeyDown(event));
        this.wrapper.addEventListener('focusout', (event) => {
            if (this.isOpen && event.relatedTarget && !this.wrapper.contains(event.relatedTarget))
                this.setOpen(false);
        });
        const setScope = (all) => {
            this.all = this.scopeOverride = all;
            this.refresh();
            this.search.focus();
        };
        this.local?.addEventListener('click', () => setScope(false));
        this.scope?.addEventListener('click', () => setScope(true));
        this.search?.addEventListener('input', () => {
            this.all = this.scopeOverride ?? Boolean(this.search.value.trim());
            this.refresh();
        });
        this.listbox.addEventListener('click', (event) => {
            const row = event.target.closest('[data-model-index]');
            if (row) this.choose(Number(row.dataset.modelIndex));
        });
        for (const button of [this.previous, this.next]) {
            button?.addEventListener('click', () => {
                this.setActive(this.offset + (button === this.next ? PAGE_SIZE : -PAGE_SIZE));
                this.search.focus();
            });
        }
        this.select.addEventListener('change', () => this.sync());
        document.addEventListener('click', (event) => {
            if (
                this.isOpen &&
                !this.trigger.contains(event.target) &&
                !this.menu.contains(event.target)
            )
                this.setOpen(false);
        });
        document.addEventListener('gemini-language-changed', () => {
            if (this.wrapper.isConnected) this.sync();
        });
    }
}

export function initModelPicker(select) {
    if (!select) return null;
    let controller = pickerControllers.get(select);
    if (!controller) {
        const elements = getPickerElements(select);
        if (!elements) return null;
        controller = new ModelPicker(select, elements);
        pickerControllers.set(select, controller);
    }
    controller.sync();
    return controller;
}

export function updateWebModelLocks(select, locks) {
    const controller = pickerControllers.get(select) || initModelPicker(select);
    controller?.updateWebModelLocks(locks);
}

export function syncModelPicker(select) {
    return Boolean(initModelPicker(select));
}
