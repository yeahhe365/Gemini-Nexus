import { t } from '../core/i18n.js';
import { TemplateIcons } from './templates/icons.js';

function triggerId(type, id) {
    return `history-${type}-options-${id}`;
}

export function closeItemMenu(controller) {
    if (!controller.activeMenuId) return;
    const button = document.getElementById(
        triggerId(controller.activeMenuType, controller.activeMenuId)
    );
    const owner = button?.closest('.menu-open');
    button?.setAttribute('aria-expanded', 'false');
    owner?.classList.remove('menu-open');
    owner?.querySelector('.history-item-menu')?.remove();
    controller.activeMenuId = null;
    controller.activeMenuType = null;
}

// Rows and group summaries each have a stable trigger, even when sorting changes.
export function captureListFocus(list) {
    const active = document.activeElement;
    if (!list.contains(active)) return;
    if (active.matches('.history-menu-item')) {
        const index = Array.from(active.parentElement.children).indexOf(active);
        return () => list.querySelector('.history-item-menu')?.children[index]?.focus();
    }
    const isTrigger = active.matches('.history-menu-trigger');
    const id = isTrigger ? active.id : active.querySelector('.history-menu-trigger')?.id;
    if (!id) return;
    return () => {
        const trigger = document.getElementById(id);
        const target = isTrigger ? trigger : trigger?.parentElement;
        target?.focus({ preventScroll: true });
    };
}

export function createMenuTrigger(controller, type, { id, title, isPinned }, isOpen) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = triggerId(type, id);
    button.className = 'history-menu-trigger';
    if (type === 'group') button.classList.add('history-group-menu-trigger');
    button.innerHTML = TemplateIcons.MORE_HORIZONTAL;
    button.title = t('moreOptions');
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', String(isOpen));
    button.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (button.getAttribute('aria-expanded') === 'true') {
            controller.closeItemMenu();
            return;
        }
        controller.closeItemMenu();
        controller.closeCollapsedRecentPopover();
        controller.activeMenuType = type;
        controller.activeMenuId = id;
        const owner = button.closest('.history-group, .history-item');
        const menu =
            type === 'group'
                ? controller.createGroupItemMenu({ id, title })
                : controller.createHistoryItemMenu({ id, title, isPinned });
        owner.classList.add('menu-open');
        button.setAttribute('aria-expanded', 'true');
        owner.appendChild(menu);
        menu.scrollIntoView?.({ block: 'nearest' });
        menu.firstElementChild?.focus();
    };
    return button;
}

function createMenu(controller, type, id) {
    const menu = document.createElement('div');
    menu.className = 'history-item-menu';
    if (type === 'group') menu.classList.add('history-group-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', triggerId(type, id));
    menu.onclick = (event) => event.stopPropagation();
    menu.onkeydown = (event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
            // Allow Tab to continue from the restored trigger.
            if (event.key === 'Escape') event.preventDefault();
            event.stopPropagation();
            controller.closeItemMenu();
            document.getElementById(triggerId(type, id))?.focus();
            return;
        }
        const items = Array.from(menu.children);
        const index = items.indexOf(event.target);
        const next = {
            ArrowDown: (index + 1) % items.length,
            ArrowUp: (index + items.length - 1) % items.length,
            Home: 0,
            End: items.length - 1,
        }[event.key];
        if (!Number.isInteger(next)) return;
        event.preventDefault();
        items[next].focus();
    };
    return menu;
}

function createMenuItem({ className = '', icon, label, onClick }) {
    const item = document.createElement('button');
    item.type = 'button';
    item.tabIndex = -1;
    item.className = ['history-menu-item', className].filter(Boolean).join(' ');
    item.setAttribute('role', 'menuitem');

    const iconTemplate = document.createElement('template');
    iconTemplate.innerHTML = icon;
    item.appendChild(iconTemplate.content.cloneNode(true));

    const labelText = document.createElement('span');
    labelText.textContent = label;
    item.appendChild(labelText);

    item.onclick = (clickEvent) => {
        clickEvent.stopPropagation();
        onClick();
    };
    return item;
}

export function createGroupItemMenu(controller, group) {
    const menu = createMenu(controller, 'group', group.id);

    const renameItem = createMenuItem({
        icon: TemplateIcons.EDIT,
        label: t('renameGroup'),
        onClick: () => controller.startGroupTitleEdit(group),
    });
    const deleteItem = createMenuItem({
        className: 'history-menu-delete',
        icon: TemplateIcons.TRASH,
        label: t('deleteGroup'),
        onClick: () => {
            if (confirm(t('deleteGroupConfirm')) && controller.itemCallbacks?.onDeleteGroup) {
                controller.itemCallbacks.onDeleteGroup(group.id);
            }
            controller.closeItemMenu();
        },
    });

    menu.appendChild(renameItem);
    menu.appendChild(deleteItem);
    return menu;
}

export function createHistoryItemMenu(controller, session) {
    const menu = createMenu(controller, 'session', session.id);

    const renameItem = createMenuItem({
        icon: TemplateIcons.EDIT,
        label: t('renameChat'),
        onClick: () => controller.startSessionTitleEdit(session),
    });
    menu.appendChild(renameItem);

    const addAction = (icon, label, run, className = '') => {
        const item = createMenuItem({
            className,
            icon,
            label,
            onClick: () => {
                run();
                controller.closeItemMenu();
            },
        });
        menu.appendChild(item);
    };
    const pinned = session.isPinned === true;
    addAction(
        pinned ? TemplateIcons.PIN_OFF : TemplateIcons.PIN,
        pinned ? t('unpinChat') : t('pinChat'),
        () => controller.itemCallbacks?.onTogglePin?.(session.id)
    );
    addAction(TemplateIcons.COPY, t('duplicateChat'), () =>
        controller.itemCallbacks?.onDuplicate?.(session.id)
    );
    addAction(TemplateIcons.SHARE, t('shareChat'), () =>
        controller.itemCallbacks?.onShare?.(session.id)
    );
    addAction(TemplateIcons.DOWNLOAD, t('exportChatTxt'), () =>
        controller.itemCallbacks?.onExport?.(session.id, 'txt')
    );
    addAction(TemplateIcons.DOWNLOAD, t('exportChatJson'), () =>
        controller.itemCallbacks?.onExport?.(session.id, 'json')
    );
    addAction(
        TemplateIcons.TRASH,
        t('delete'),
        () => {
            if (confirm(t('deleteChatConfirm'))) controller.itemCallbacks?.onDelete?.(session.id);
        },
        'history-menu-delete'
    );
    return menu;
}
