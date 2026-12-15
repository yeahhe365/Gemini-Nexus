import { t } from '../core/i18n.js';
import { TemplateIcons } from './templates/icons.js';
import { HistoryIllustration } from './templates/sidebar.js';
import { categorizeSessionsByDate } from './sidebar_grouping.js';
import { createMenuTrigger } from './sidebar_menus.js';

// Storage refreshes can replace objects while renames can mutate them in place.
// Keep only fields used to render the list, never message bodies or attachments.
export function historyView(controller, sessions) {
    const { allGroups, renderState } = controller;
    const view = [
        document.documentElement.lang,
        new Date().toDateString(),
        Boolean(controller.searchQuery),
        controller.currentSessionId,
        renderState.isGenerating && renderState.generatingSessionId,
        controller.editingSessionId,
        controller.editingGroupId,
        allGroups.length,
    ];
    for (const group of allGroups) view.push(group.id, group.title, group.isExpanded);
    for (const session of sessions) {
        view.push(session.id, session.title, session.groupId, session.isPinned, session.timestamp);
    }
    return view;
}

export function createHistoryEmptyState(isSearching) {
    const empty = document.createElement('div');
    empty.className = 'empty-list-state';
    empty.setAttribute('role', 'status');
    empty.innerHTML = isSearching ? TemplateIcons.SEARCH : HistoryIllustration;
    empty.querySelector('svg').setAttribute('aria-hidden', 'true');
    const title = document.createElement('strong');
    const hint = document.createElement('span');
    title.dataset.i18n = isSearching ? 'historyNoMatches' : 'noConversations';
    hint.dataset.i18n = isSearching ? 'historySearchHint' : 'historyEmptyHint';
    title.textContent = isSearching ? t('historyNoMatches') : t('noConversations');
    hint.textContent = isSearching ? t('historySearchHint') : t('historyEmptyHint');
    empty.append(title, hint);
    return empty;
}

export function createHistoryList(controller, sessions, isSearching) {
    const fragment = document.createDocumentFragment();
    const { groupedSessions, ungroupedSessions } = controller.partitionSessionsByGroup(sessions);
    for (const group of controller.allGroups) {
        const matches = groupedSessions.get(group.id) || [];
        if (isSearching && !matches.length) continue;
        fragment.appendChild(controller.createGroupElement(group, matches, isSearching));
    }
    fragment.appendChild(createUngroupedList(controller, ungroupedSessions));
    return fragment;
}

function createUngroupedList(controller, sessions) {
    const container = document.createElement('div');
    container.className = 'history-ungrouped-dropzone';
    controller.bindDropTarget(container, null);

    const pinned = [];
    const unpinned = [];
    for (const session of sessions) {
        if (session.isPinned === true) pinned.push(session);
        else unpinned.push(session);
    }
    if (pinned.length) {
        container.appendChild(controller.createSessionSection(t('pinnedChat'), pinned));
    }
    const { categories, categoryOrder } = categorizeSessionsByDate(unpinned);
    for (const name of categoryOrder) {
        container.appendChild(controller.createSessionSection(name, categories.get(name) || []));
    }
    return container;
}

export function createSessionSection(controller, title, sessions) {
    const section = document.createElement('section');
    section.className = 'history-session-section';

    const heading = document.createElement('div');
    heading.className = 'history-session-section-title';
    heading.textContent = title;
    section.appendChild(heading);

    sessions.forEach((session) => section.appendChild(controller.createSessionRow(session)));
    return section;
}

export function createGroupElement(controller, group, sessions, isSearching) {
    const isMenuOpen =
        controller.activeMenuType === 'group' && controller.activeMenuId === group.id;
    const groupElement = document.createElement('div');
    groupElement.className = isMenuOpen ? 'history-group menu-open' : 'history-group';
    controller.bindDropTarget(groupElement, group.id);

    const details = document.createElement('details');
    details.className = 'history-group-details';
    details.open = isSearching || group.isExpanded !== false;

    const summary = document.createElement('summary');
    summary.className = 'history-group-summary';
    summary.onclick = (clickEvent) => {
        // Let native details toggle search results without changing the saved group state.
        if (isSearching) return;
        clickEvent.preventDefault();
        if (controller.itemCallbacks?.onToggleGroupExpansion) {
            controller.itemCallbacks.onToggleGroupExpansion(group.id);
        }
    };

    summary.appendChild(createGroupTitle(controller, group));
    summary.appendChild(createMenuTrigger(controller, 'group', group, isMenuOpen));
    details.appendChild(summary);

    const groupSessions = document.createElement('div');
    groupSessions.className = 'history-group-sessions';
    if (details.open) {
        sessions.forEach((session) =>
            groupSessions.appendChild(controller.createSessionRow(session))
        );
    }
    details.appendChild(groupSessions);

    groupElement.appendChild(details);
    // Closed details hide all descendants except the summary, including an open menu.
    if (isMenuOpen) {
        groupElement.appendChild(controller.createGroupItemMenu(group));
    }
    return groupElement;
}

function createGroupTitle(controller, group) {
    const titleWrap = document.createElement('div');
    titleWrap.className = 'history-group-title-wrap';

    const chevron = document.createElement('span');
    chevron.className = 'history-group-chevron';
    chevron.innerHTML = TemplateIcons.CHEVRON_DOWN;
    titleWrap.appendChild(chevron);

    if (controller.editingGroupId === group.id) {
        titleWrap.appendChild(controller.createGroupTitleEditor(group));
    } else {
        const titleElement = document.createElement('span');
        titleElement.className = 'history-group-title';
        titleElement.textContent = group.title;
        titleElement.title = group.title;
        titleWrap.appendChild(titleElement);
    }

    return titleWrap;
}

export function createSessionRow(controller, session) {
    const { id } = session;
    const { renderState } = controller;
    const isActive = id === controller.currentSessionId;
    const isGeneratingSession = renderState.isGenerating && renderState.generatingSessionId === id;
    const isMenuOpen = controller.activeMenuType === 'session' && controller.activeMenuId === id;
    const sessionRow = document.createElement('div');
    sessionRow.className = [
        'history-item',
        isActive ? 'active' : '',
        isMenuOpen ? 'menu-open' : '',
        session.isPinned === true ? 'pinned' : '',
    ]
        .filter(Boolean)
        .join(' ');
    sessionRow.setAttribute('role', 'button');
    if (isActive) sessionRow.setAttribute('aria-current', 'true');
    sessionRow.draggable = true;
    sessionRow.tabIndex = 0;

    sessionRow.appendChild(createSessionTitle(controller, session));
    if (isGeneratingSession) {
        const spinner = document.createElement('span');
        spinner.className = 'history-generating-spinner';
        spinner.title = t('generating');
        spinner.setAttribute('aria-label', t('generating'));
        sessionRow.appendChild(spinner);
    }
    const menuButton = createMenuTrigger(controller, 'session', session, isMenuOpen);
    sessionRow.appendChild(menuButton);

    if (isMenuOpen) {
        sessionRow.appendChild(controller.createHistoryItemMenu(session));
    }

    bindSessionRowEvents(controller, sessionRow, id, menuButton);
    return sessionRow;
}

function createSessionTitle(controller, session) {
    const titleWrap = document.createElement('div');
    titleWrap.className = 'history-title-wrap';

    if (session.isPinned === true) {
        const pinBadge = document.createElement('span');
        pinBadge.className = 'history-pin-badge';
        pinBadge.title = t('pinnedChat');
        pinBadge.setAttribute('aria-label', t('pinnedChat'));
        pinBadge.innerHTML = TemplateIcons.PIN;
        titleWrap.appendChild(pinBadge);
    }

    if (controller.editingSessionId === session.id) {
        titleWrap.appendChild(controller.createSessionTitleEditor(session));
    } else {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'history-title';
        titleSpan.textContent = session.title;
        titleSpan.title = session.title;
        titleWrap.appendChild(titleSpan);
    }

    return titleWrap;
}

function bindSessionRowEvents(controller, sessionRow, id, menuButton) {
    const handleSelect = () => {
        if (controller.itemCallbacks?.onSwitch) {
            controller.itemCallbacks.onSwitch(id);
        }
        if (!controller._isWideLayout()) {
            controller.close();
        }
    };

    sessionRow.onclick = handleSelect;
    sessionRow.onkeydown = (keyboardEvent) => {
        if (keyboardEvent.target !== sessionRow) return;
        if (keyboardEvent.key !== 'Enter' && keyboardEvent.key !== ' ') return;

        keyboardEvent.preventDefault();
        handleSelect();
    };
    sessionRow.oncontextmenu = (mouseEvent) => {
        mouseEvent.preventDefault();
        if (!sessionRow.classList.contains('menu-open')) menuButton.click();
    };
    sessionRow.ondragstart = (dragEvent) => {
        dragEvent.stopPropagation();
        dragEvent.dataTransfer?.setData('sessionId', id);
        dragEvent.dataTransfer?.setData('text/plain', id);
        if (dragEvent.dataTransfer) {
            dragEvent.dataTransfer.effectAllowed = 'move';
        }
        sessionRow.classList.add('dragging');
    };
    sessionRow.ondragend = () => {
        sessionRow.classList.remove('dragging');
        controller.clearDragState();
    };
}

export function bindDropTarget(controller, element, groupId) {
    const dragClass = 'drag-over';
    const dragKey = groupId || '__ungrouped__';

    element.ondragover = (dragEvent) => {
        dragEvent.preventDefault();
        dragEvent.stopPropagation();
        if (dragEvent.dataTransfer) {
            dragEvent.dataTransfer.dropEffect = 'move';
        }
    };
    element.ondragenter = (dragEvent) => {
        dragEvent.preventDefault();
        dragEvent.stopPropagation();
        controller.dragOverGroupId = dragKey;
        element.classList.add(dragClass);
    };
    element.ondragleave = (dragEvent) => {
        if (element.contains(dragEvent.relatedTarget)) return;
        element.classList.remove(dragClass);
        if (controller.dragOverGroupId === dragKey) {
            controller.dragOverGroupId = null;
        }
    };
    element.ondrop = (dropEvent) => {
        dropEvent.preventDefault();
        dropEvent.stopPropagation();
        element.classList.remove(dragClass);
        controller.dragOverGroupId = null;

        const sessionId =
            dropEvent.dataTransfer?.getData('sessionId') ||
            dropEvent.dataTransfer?.getData('text/plain');
        if (sessionId && controller.itemCallbacks?.onMoveSessionToGroup) {
            controller.itemCallbacks.onMoveSessionToGroup(sessionId, groupId);
        }
    };
}

export function clearDragState(controller) {
    controller.dragOverGroupId = null;
    controller.listEl
        ?.querySelectorAll('.drag-over')
        .forEach((element) => element.classList.remove('drag-over'));
}
