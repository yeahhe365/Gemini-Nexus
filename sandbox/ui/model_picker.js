import { createWebModelLockUpdater } from '../../shared/models/web_models.js';
import { isImeEvent } from '../core/input_helpers.js';
import {
    buildOptionRow,
    getPickerElements,
    lockIcon,
    updatePickerScope,
} from './model_picker_view.js';
import { t } from '../core/i18n.js';
import { createModelSearch, modelProviderName } from './model_catalog.js';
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

function pickerCandidates(select, catalog) {
    const provider = select.dataset.provider;
    const native = Array.from(select.options, (option, nativeIndex) => ({
        provider,
        nativeIndex,
        label: option.text,
        value: option.value,
    }));
    if (!catalog) return native;
    const configured = new Set(native.map((option) => option.value));
    return native.concat(
        catalog.filter((entry) => entry.provider !== provider || !configured.has(entry.value))
    );
}

function activeResultIndex(rows, previous, query, selectedIndex) {
    if (!rows.length) return -1;
    if (previous) {
        // Providers can have identical model IDs. Never carry focus across them.
        const index = rows.findIndex(
            ({ provider, value }) => provider === previous.provider && value === previous.value
        );
        if (index !== -1) return index;
    }
    if (query.trim()) return 0;
    return rows.findIndex((entry) => entry.nativeIndex === selectedIndex);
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
        this.sync();
    }

    isLocked({ provider, value }) {
        return provider === 'web' && this.lockedWebModels.includes(value);
    }

    sync({ keepPosition = false, resetActive = false } = {}) {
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
        } else this.refresh({ preserveActive: !resetActive && this.isOpen });
    }

    refresh({ preserveActive = false } = {}) {
        const candidates = pickerCandidates(this.select, this.all ? this.catalog : null);
        this.searchRows = createModelSearch(candidates);
        updatePickerScope(this);
        this.filterRows(preserveActive ? this.rows?.[this.activeIndex] : null);
    }

    filterRows(previous = null) {
        const query = this.search?.value || '';
        this.rows = this.searchRows(query);
        this.activeIndex = activeResultIndex(this.rows, previous, query, this.select.selectedIndex);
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
            this.searchRows = null;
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
        if (event.defaultPrevented || isImeEvent(event) || target.closest?.('#web-thinking-toggle'))
            return;
        if (key === 'Escape' && this.isOpen) {
            event.preventDefault();
            event.stopPropagation();
            this.setOpen(false);
            this.trigger.focus();
            return;
        }
        if (
            [this.providerButton, this.scope, this.local, this.previous, this.next].includes(target)
        )
            return;
        if (key === 'Tab' && this.isOpen && !this.search) {
            if (!event.shiftKey && this.providerButton) {
                event.preventDefault();
                this.providerButton.focus();
            } else this.setOpen(false);
            return;
        }
        if (key === 'Enter' || (key === ' ' && target !== this.search)) {
            event.preventDefault();
            if (event.repeat) return;
            if (!this.isOpen) this.setOpen(true);
            else this.choose(this.activeIndex);
            return;
        }
        this.navigate(event);
    }

    navigate(event) {
        const { key } = event;
        if (key === 'ArrowDown' || key === 'ArrowUp') {
            event.preventDefault();
            if (!this.isOpen) this.setOpen(true);
            else this.setActive(this.activeIndex + (key === 'ArrowDown' ? 1 : -1));
            return;
        }
        if (!this.isOpen || (key !== 'Home' && key !== 'End')) return;
        // Leave native cursor movement available while editing a query.
        if (this.search?.value && !event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        this.setActive(key === 'Home' ? 0 : this.rows.length - 1);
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
            const all = this.scopeOverride ?? Boolean(this.search.value.trim());
            if (this.searchRows && this.all === all) {
                this.filterRows();
                return;
            }
            this.all = all;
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
        this.select.addEventListener('change', () => this.sync({ resetActive: true }));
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

export function initModelPicker(select, { catalog, onReview } = {}) {
    if (!select) return null;
    let controller = pickerControllers.get(select);
    if (!controller) {
        const elements = getPickerElements(select);
        if (!elements) return null;
        controller = new ModelPicker(select, elements);
        pickerControllers.set(select, controller);
    }
    if (catalog) controller.setCatalog(catalog, onReview);
    else controller.sync();
    return controller;
}

export function updateWebModelLocks(select, locks) {
    const controller = pickerControllers.get(select) || initModelPicker(select);
    controller?.updateWebModelLocks(locks);
}

export function syncModelPicker(select) {
    return Boolean(initModelPicker(select));
}
