import { t } from '../core/i18n.js';
import { TemplateIcons } from './templates/icons.js';

function triggerId(type, id) {
    return `history-${type}-options-${id}`;
}

export function createMenuTrigger(controller, type, id, isOpen) {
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
        if (isOpen) {
            controller.closeItemMenu();
            return;
        }
        if (type === 'group') controller.openGroupMenu(id);
        else controller.openItemMenu(id);

        // The controller rebuilds the list, so focus an item in the new DOM.
        const menu = controller.listEl.querySelector('.history-item-menu');
        if (!menu) return;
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
    const pinItem = createMenuItem({
        icon: session.isPinned === true ? TemplateIcons.PIN_OFF : TemplateIcons.PIN,
        label: session.isPinned === true ? t('unpinChat') : t('pinChat'),
        onClick: () => {
            if (controller.itemCallbacks?.onTogglePin) {
                controller.itemCallbacks.onTogglePin(session.id);
            }
            controller.closeItemMenu();
        },
    });
    const duplicateItem = createMenuItem({
        icon: TemplateIcons.COPY,
        label: t('duplicateChat'),
        onClick: () => {
            if (controller.itemCallbacks?.onDuplicate) {
                controller.itemCallbacks.onDuplicate(session.id);
            }
            controller.closeItemMenu();
        },
    });
    const shareItem = createMenuItem({
        icon: TemplateIcons.SHARE,
        label: t('shareChat'),
        onClick: () => {
            if (controller.itemCallbacks?.onShare) {
                controller.itemCallbacks.onShare(session.id);
            }
            controller.closeItemMenu();
        },
    });
    const exportTxtItem = createMenuItem({
        icon: TemplateIcons.DOWNLOAD,
        label: t('exportChatTxt'),
        onClick: () => {
            if (controller.itemCallbacks?.onExport) {
                controller.itemCallbacks.onExport(session.id, 'txt');
            }
            controller.closeItemMenu();
        },
    });
    const exportJsonItem = createMenuItem({
        icon: TemplateIcons.DOWNLOAD,
        label: t('exportChatJson'),
        onClick: () => {
            if (controller.itemCallbacks?.onExport) {
                controller.itemCallbacks.onExport(session.id, 'json');
            }
            controller.closeItemMenu();
        },
    });
    const deleteItem = createMenuItem({
        className: 'history-menu-delete',
        icon: TemplateIcons.TRASH,
        label: t('delete'),
        onClick: () => {
            if (confirm(t('deleteChatConfirm')) && controller.itemCallbacks?.onDelete) {
                controller.itemCallbacks.onDelete(session.id);
            }
            controller.closeItemMenu();
        },
    });

    menu.appendChild(renameItem);
    menu.appendChild(pinItem);
    menu.appendChild(duplicateItem);
    menu.appendChild(shareItem);
    menu.appendChild(exportTxtItem);
    menu.appendChild(exportJsonItem);
    menu.appendChild(deleteItem);
    return menu;
}
