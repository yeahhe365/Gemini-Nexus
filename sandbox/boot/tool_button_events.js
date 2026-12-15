import { sendToBackground } from '../../shared/messaging/index.js';
import { t } from '../core/i18n.js';

function positionFixedMenu(menu, trigger) {
    if (!menu || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 200;
    const above = rect.top - 14;
    const below = window.innerHeight - rect.bottom - 14;
    const openBelow = above < menu.scrollHeight + 2 && below > above;
    menu.style.maxHeight = `${Math.max(0, openBelow ? below : above)}px`;
    const top = openBelow ? rect.bottom + 6 : rect.top - menu.offsetHeight - 6;
    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 8) {
        left = window.innerWidth - menuWidth - 8;
    }
    if (left < 8) left = 8;
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
}

function closeMenu(menuId, triggerId) {
    const menu = document.getElementById(menuId);
    const trigger = document.getElementById(triggerId);
    if (!menu || !trigger) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
}

function menuItems(menu) {
    return [...menu.querySelectorAll('[role="menuitem"]')].filter(
        (item) => !item.hidden && !item.disabled && getComputedStyle(item).display !== 'none'
    );
}

function bindMenu(menuId, triggerId) {
    const menu = document.getElementById(menuId);
    const trigger = document.getElementById(triggerId);
    if (!menu || !trigger) return;
    menu.querySelectorAll('[role="menuitem"]').forEach((item) => (item.tabIndex = -1));

    const open = (index) => {
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        positionFixedMenu(menu, trigger);
        const first = menuItems(menu).at(index);
        first?.focus({ preventScroll: true });
        first?.scrollIntoView?.({ block: 'nearest' });
    };

    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        if (menu.hidden) open(0);
        else closeMenu(menuId, triggerId);
    });
    trigger.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        open(event.key === 'ArrowDown' ? 0 : -1);
    });
    menu.addEventListener('keydown', (event) => {
        if (event.key === 'Tab') {
            closeMenu(menuId, triggerId);
            trigger.focus({ preventScroll: true });
            return;
        }
        const items = menuItems(menu);
        const current = items.indexOf(document.activeElement);
        if (!items.length) return;
        const next = {
            ArrowDown: (current + 1) % items.length,
            ArrowUp: (current - 1 + items.length) % items.length,
            Home: 0,
            End: items.length - 1,
        }[event.key];
        if (typeof next !== 'number') return;
        event.preventDefault();
        items[next].focus();
    });
}

function bindCaptureButton(buttonId, app, ui, mode, getStatusText) {
    const button = document.getElementById(buttonId);
    if (!button) return;
    button.addEventListener('click', () => {
        const requestId = app.setCaptureMode(mode);
        sendToBackground({ action: 'INITIATE_CAPTURE', mode, source: 'sidepanel', requestId });
        ui.updateStatus(getStatusText());
        closeMenu('capture-menu', 'capture-menu-btn');
    });
}

function bindCaptureMenu() {
    const menu = document.getElementById('capture-menu');
    const trigger = document.getElementById('capture-menu-btn');
    if (!menu || !trigger) return;
    bindMenu(menu.id, trigger.id);
    const dismiss = () => closeMenu(menu.id, trigger.id);
    document.addEventListener('click', (event) => {
        if (!event.target.closest?.('#capture-dropdown')) dismiss();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || menu.hidden) return;
        // Keep Escape from also cancelling an ongoing response.
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        trigger.focus();
    });
    const reposition = () => {
        if (!menu.hidden) positionFixedMenu(menu, trigger);
    };
    window.addEventListener('resize', reposition);
    document.querySelector('.chat-workspace')?.addEventListener('scroll', reposition);
}

export function bindToolButtonEvents(app, ui) {
    bindCaptureMenu();

    const browserControlBtn = document.getElementById('browser-control-btn');
    if (browserControlBtn) {
        browserControlBtn.addEventListener('click', () => {
            app.toggleBrowserControl();
            if (ui.inputFn) ui.inputFn.focus();
        });
    }

    const liveArtifactsBtn = document.getElementById('live-artifacts-btn');
    if (liveArtifactsBtn) {
        liveArtifactsBtn.addEventListener('click', () => {
            app.toggleLiveArtifacts();
            if (ui.inputFn) ui.inputFn.focus();
        });
    }

    const quoteBtn = document.getElementById('quote-btn');
    if (quoteBtn) {
        quoteBtn.addEventListener('click', () => {
            app.requestSelection();
            if (ui.inputFn) ui.inputFn.focus();
        });
    }

    bindCaptureButton('ocr-btn', app, ui, 'ocr', () => t('selectOcr'));
    bindCaptureButton('screenshot-translate-btn', app, ui, 'screenshot_translate', () =>
        t('selectTranslate')
    );

    const screenCaptureBtn = document.getElementById('screen-capture-btn');
    if (screenCaptureBtn) {
        screenCaptureBtn.addEventListener('click', () => {
            const requestId = app.setCaptureMode('screen_capture');
            // Chrome extension sandbox: postMessage target must be '*'
            window.parent.postMessage(
                { action: 'REQUEST_SCREEN_CAPTURE', payload: { requestId } },
                '*'
            );
            ui.updateStatus(t('selectScreenCapture'));
            closeMenu('capture-menu', 'capture-menu-btn');
        });
    }

    bindCaptureButton('snip-btn', app, ui, 'snip', () => t('selectSnip'));

    const contextBtn = document.getElementById('page-context-btn');
    if (contextBtn) {
        contextBtn.addEventListener('click', () => {
            app.togglePageContext();
            if (ui.inputFn) ui.inputFn.focus();
        });
    }
}
