import { isImeEvent } from '../core/input_helpers.js';
import * as collapsedRecent from './sidebar_collapsed_recent.js';
import { partitionSessionsByGroup } from './sidebar_grouping.js';
import * as sidebarMenus from './sidebar_menus.js';
import * as sidebarRendering from './sidebar_rendering.js';
import * as titleEdit from './sidebar_title_edit.js';
import {
    requestSidebarExpandedFromStorage,
    saveSidebarExpandedToStorage,
} from '../../shared/messaging/index.js';

function readInitialSidebarExpandedFromUrl(locationLike = window.location) {
    try {
        const url = new URL(locationLike.href);
        const value = url.searchParams.get('sidebarExpanded');
        if (value === 'true') return true;
        if (value === 'false') return false;
    } catch {
        return null;
    }

    return null;
}

export class SidebarController {
    constructor(elements, callbacks) {
        this.sidebar = elements.sidebar;
        this.overlay = elements.sidebarOverlay;
        this.listEl = elements.historyListEl;
        this.toggleBtn = elements.historyToggleBtn;
        this.closeBtn = elements.closeSidebarBtn;
        this.brandToggleBtn = document.getElementById('sidebar-brand-toggle');

        this.searchContainer = document.querySelector('.search-container');
        this.searchInput = document.getElementById('history-search');
        this.searchToggleBtn = document.getElementById('sidebar-search-toggle');
        this.searchClearBtn = document.getElementById('history-search-clear');
        this.sidebarHistory = document.querySelector('.sidebar-history');
        this.collapsedRail = document.querySelector('.collapsed-sidebar-rail');
        this.collapsedToggleBtn = document.getElementById('collapsed-sidebar-toggle');
        this.collapsedSearchBtn = document.getElementById('collapsed-search-btn');
        this.collapsedRecentBtn = document.getElementById('collapsed-recent-chats-btn');
        this.collapsedRecentPopover = document.getElementById('collapsed-recent-popover');

        this.callbacks = callbacks || {};

        this.allSessions = [];
        this.allGroups = [];
        this.searchQuery = '';
        this.unfilteredScrollTop = 0;
        this.currentSessionId = null;
        this.itemCallbacks = null;
        this.renderState = { isGenerating: false, generatingSessionId: null };
        this.activeMenuId = null;
        this.activeMenuType = null;
        this.editingSessionId = null;
        this.editingSessionTitle = '';
        this.editingGroupId = null;
        this.editingGroupTitle = '';
        this.dragOverGroupId = null;
        this.isCollapsedRecentOpen = false;
        this.collapsedRecentPinned = false;
        this.collapsedRecentCloseTimer = null;
        this.restoredSidebarExpanded = readInitialSidebarExpandedFromUrl();

        this.portalCollapsedRecentPopover();
        this.initListeners();
        this.restorePersistedWideSidebarState();
        requestSidebarExpandedFromStorage();
    }

    portalCollapsedRecentPopover() {
        if (
            !this.collapsedRecentPopover ||
            this.collapsedRecentPopover.parentElement === document.body
        ) {
            return;
        }

        document.body.appendChild(this.collapsedRecentPopover);
    }

    initListeners() {
        this.sidebar?.querySelectorAll('.sidebar-github').forEach((button) => {
            button.addEventListener('click', () => {
                window.parent.postMessage(
                    {
                        action: 'OPEN_EXTERNAL_URL',
                        payload: { url: 'https://github.com/yeahhe365/Gemini-Nexus' },
                    },
                    '*'
                );
            });
        });
        for (const button of [this.toggleBtn, this.closeBtn, this.collapsedToggleBtn]) {
            button?.addEventListener('click', () => this.toggle());
        }
        this.brandToggleBtn?.addEventListener('click', () => this.close());
        this.overlay?.addEventListener('click', () => {
            this.close();
            this.callbacks.onOverlayClick?.();
        });
        this.sidebarHistory?.addEventListener('click', (event) =>
            this.handleExpandedEmptySpaceClick(event)
        );
        this.collapsedRail?.addEventListener('click', (event) =>
            this.handleCollapsedRailEmptySpaceClick(event)
        );

        this.bindSearchEvents();
        collapsedRecent.bindPopoverEvents(this);
        document.addEventListener('click', (event) => this.handleDocumentClick(event));
        document.addEventListener('keydown', (event) => this.handleDocumentKeydown(event));
    }

    bindSearchEvents() {
        this.searchToggleBtn?.addEventListener('click', () => this.openSearch());
        this.collapsedSearchBtn?.addEventListener('click', () => this.openSearch());
        this.searchClearBtn?.addEventListener('click', () => this.clearSearch());
        this.searchInput?.addEventListener('input', (event) =>
            this.handleSearch(event.target.value)
        );
        this.searchInput?.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (isImeEvent(event)) return;
            event.preventDefault();

            if (this.searchInput.value.trim()) {
                this.clearSearch();
            } else {
                this.closeSearch();
                this.searchToggleBtn?.focus({ preventScroll: true });
            }
        });
    }

    _isWideLayout() {
        return document.body.classList.contains('layout-wide');
    }

    handleExpandedEmptySpaceClick(clickEvent) {
        const target = clickEvent.target;
        const clickedHistoryShell = target === clickEvent.currentTarget;
        const clickedHistoryListBlank = target === this.listEl;

        if (!clickedHistoryShell && !clickedHistoryListBlank) return;

        this.toggle();
    }

    handleCollapsedRailEmptySpaceClick(clickEvent) {
        const target = clickEvent.target;
        const clickedRailShell = target === clickEvent.currentTarget;
        const clickedRailBlankChild =
            target instanceof Element &&
            Boolean(target.closest('.collapsed-sidebar-spacer, .collapsed-sidebar-separator'));

        if (!clickedRailShell && !clickedRailBlankChild) return;

        this.toggle();
    }

    handleDocumentClick(clickEvent) {
        const target = clickEvent.target;

        if (
            this.activeMenuId &&
            target instanceof Node &&
            !target.closest?.('.history-item-menu') &&
            !target.closest?.('.history-menu-trigger')
        ) {
            this.closeItemMenu();
        }

        if (
            this.isCollapsedRecentOpen &&
            target instanceof Node &&
            !this.collapsedRecentPopover?.contains(target) &&
            !this.collapsedRecentBtn?.contains(target)
        ) {
            this.closeCollapsedRecentPopover();
        }
    }

    handleDocumentKeydown(keyboardEvent) {
        if (keyboardEvent.key !== 'Escape') return;

        const hadMenu = Boolean(this.activeMenuId);
        const hadRecent = this.isCollapsedRecentOpen === true;
        this.closeItemMenu();
        this.closeCollapsedRecentPopover();
        if (hadMenu || hadRecent) {
            // Prefer dismissing chrome over canceling an in-flight generation.
            keyboardEvent.preventDefault();
            keyboardEvent.stopPropagation();
        }
    }

    _setMobileSidebarState(isOpen) {
        if (!this.sidebar) return;

        this.sidebar.classList.toggle('open', isOpen);
        document.body.classList.toggle('sidebar-open', isOpen);
        if (this.overlay) {
            this.overlay.classList.toggle('visible', isOpen);
        }

        if (!isOpen) {
            this.closeSearch();
            this.closeItemMenu();
            this.closeCollapsedRecentPopover();
        }
    }

    _setWideSidebarCollapsed(isCollapsed, { persist = true } = {}) {
        if (!this.sidebar) return;

        document.body.classList.toggle('sidebar-collapsed', isCollapsed);
        this.sidebar.classList.toggle('collapsed', isCollapsed);
        this.sidebar.classList.toggle('open', !isCollapsed);

        if (persist) {
            this.restoredSidebarExpanded = !isCollapsed;
            saveSidebarExpandedToStorage(!isCollapsed);
        }

        if (isCollapsed) {
            this.closeSearch();
        }

        this.closeItemMenu();
        this.closeCollapsedRecentPopover();
    }

    restoreSidebarExpanded(isExpanded) {
        if (typeof isExpanded !== 'boolean') return;

        this.restoredSidebarExpanded = isExpanded;

        if (!this.sidebar || !this._isWideLayout()) return;

        this._setWideSidebarCollapsed(!isExpanded, { persist: false });
    }

    restorePersistedWideSidebarState() {
        if (this.restoredSidebarExpanded === null) return;

        this.restoreSidebarExpanded(this.restoredSidebarExpanded);
    }

    handleLayoutModeChange(isWide) {
        if (!this.sidebar) return;

        if (isWide) {
            this.restorePersistedWideSidebarState();
            return;
        }

        document.body.classList.remove('sidebar-collapsed');
        this.sidebar.classList.remove('collapsed');
        this._setMobileSidebarState(false);
    }

    toggle() {
        if (!this.sidebar) return;

        if (this._isWideLayout()) {
            const willCollapse = !document.body.classList.contains('sidebar-collapsed');
            this._setWideSidebarCollapsed(willCollapse);
            return;
        }

        const willOpen = !this.sidebar.classList.contains('open');
        this._setMobileSidebarState(willOpen);
    }

    close() {
        if (!this.sidebar) return;

        if (this._isWideLayout()) {
            this._setWideSidebarCollapsed(true);
            return;
        }

        this._setMobileSidebarState(false);
    }

    openSearch() {
        if (!this.searchContainer || !this.searchInput || !this.searchToggleBtn) return;

        this.closeItemMenu();
        this.closeCollapsedRecentPopover();

        if (this._isWideLayout() && document.body.classList.contains('sidebar-collapsed')) {
            this._setWideSidebarCollapsed(false);
        }

        this.searchContainer.hidden = false;
        this.searchToggleBtn.hidden = true;
        document.body.classList.add('sidebar-search-open');
        this.searchInput.focus({ preventScroll: true });
        this.searchInput.select();
    }

    closeSearch({ clearQuery = true } = {}) {
        if (this.searchInput && clearQuery) {
            this.searchInput.value = '';
        }

        if (this.searchContainer) {
            this.searchContainer.hidden = true;
        }
        if (this.searchToggleBtn) {
            this.searchToggleBtn.hidden = false;
        }

        document.body.classList.remove('sidebar-search-open');

        this.closeItemMenu();
        if (clearQuery && this.searchQuery) this.handleSearch('');
    }

    clearSearch() {
        if (!this.searchInput) return;

        this.searchInput.value = '';
        this.handleSearch('');
        this.searchInput.focus({ preventScroll: true });
    }

    handleSearch(query) {
        const normalizedQuery = query.trim().toLowerCase();
        if (normalizedQuery === this.searchQuery) return;
        if (!this.searchQuery) this.unfilteredScrollTop = this.listEl.scrollTop;
        this.searchQuery = normalizedQuery;
        this.closeItemMenu();
        this._renderDOM(this._getDisplayedSessions());
        if (normalizedQuery) {
            // Different queries may match exactly the same manually collapsed results.
            this.listEl.querySelectorAll('details:not([open])').forEach((details) => {
                details.open = true;
            });
        }
        this.listEl.scrollTop = normalizedQuery ? 0 : this.unfilteredScrollTop;
    }

    _sessionMatchesQuery(session, normalizedQuery) {
        const matches = (text) =>
            typeof text === 'string' && text.toLowerCase().includes(normalizedQuery);
        return (
            matches(session.title) ||
            (Array.isArray(session.messages) &&
                session.messages.some((message) => matches(message?.text)))
        );
    }

    closeItemMenu() {
        sidebarMenus.closeItemMenu(this);
    }

    _getDisplayedSessions() {
        if (!this.searchQuery) return this.allSessions;

        return this.allSessions.filter((session) =>
            this._sessionMatchesQuery(session, this.searchQuery)
        );
    }

    getRecentSessions() {
        return collapsedRecent.getRecentSessions(this);
    }

    toggleCollapsedRecentPopover() {
        collapsedRecent.toggleCollapsedRecentPopover(this);
    }

    openCollapsedRecentPopover(options = {}) {
        collapsedRecent.openCollapsedRecentPopover(this, options);
    }

    positionCollapsedRecentPopover() {
        collapsedRecent.positionCollapsedRecentPopover(this);
    }

    closeCollapsedRecentPopover() {
        collapsedRecent.closeCollapsedRecentPopover(this);
    }

    clearCollapsedRecentCloseTimer() {
        collapsedRecent.clearCollapsedRecentCloseTimer(this);
    }

    scheduleCollapsedRecentClose() {
        collapsedRecent.scheduleCollapsedRecentClose(this);
    }

    renderCollapsedRecentPopover() {
        collapsedRecent.renderCollapsedRecentPopover(this);
    }

    renderList(
        sessions,
        groupsOrCurrentId,
        currentIdOrCallbacks,
        callbacksOrRenderState,
        renderState = {}
    ) {
        if (!this.listEl) return;

        // Older callers omit the groups array and reuse the current groups.
        const hasGroupsArgument = Array.isArray(groupsOrCurrentId);
        const groups = hasGroupsArgument ? groupsOrCurrentId : this.allGroups;
        const currentId = hasGroupsArgument ? currentIdOrCallbacks : groupsOrCurrentId;
        const itemCallbacks = hasGroupsArgument ? callbacksOrRenderState : currentIdOrCallbacks;
        const nextRenderState = hasGroupsArgument ? renderState : callbacksOrRenderState;

        this.allSessions = Array.isArray(sessions) ? sessions : [];
        this.allGroups = Array.isArray(groups) ? groups : [];
        this.currentSessionId = currentId;
        this.itemCallbacks = itemCallbacks || {};
        this.renderState = {
            isGenerating: nextRenderState?.isGenerating === true,
            generatingSessionId: nextRenderState?.generatingSessionId || null,
        };

        if (this.isCollapsedRecentOpen) {
            this.renderCollapsedRecentPopover();
        }

        this._renderDOM(this._getDisplayedSessions());
    }

    _renderDOM(sessions) {
        const isSearching = Boolean(this.searchQuery);
        const view = sidebarRendering.historyView(this, sessions);
        const unchanged =
            view.length === this.lastView?.length &&
            view.every((value, index) => value === this.lastView[index]);
        if (unchanged) return;
        this.lastView = view;

        const restoreFocus = sidebarMenus.captureListFocus(this.listEl);
        const editor = titleEdit.captureEditingTitleInput(this.listEl);
        const isEmpty = sessions.length === 0 && (this.allGroups.length === 0 || isSearching);
        if (isEmpty) {
            this.closeItemMenu();
            this.listEl.replaceChildren(sidebarRendering.createHistoryEmptyState(isSearching));
        } else {
            this.listEl.replaceChildren(
                sidebarRendering.createHistoryList(this, sessions, isSearching)
            );
            if (this.activeMenuId && !this.listEl.querySelector('.menu-open')) this.closeItemMenu();
            restoreFocus?.();
        }
        this.focusEditingTitleInput(editor);
    }

    partitionSessionsByGroup(sessions) {
        return partitionSessionsByGroup(sessions, this.allGroups);
    }

    createSessionSection(title, sessions) {
        return sidebarRendering.createSessionSection(this, title, sessions);
    }

    createGroupElement(group, sessions, isSearching) {
        return sidebarRendering.createGroupElement(this, group, sessions, isSearching);
    }

    createGroupTitleEditor(group) {
        return titleEdit.createGroupTitleEditor(this, group);
    }

    focusEditingTitleInput(editor) {
        titleEdit.focusEditingTitleInput(this, editor);
    }

    createSessionTitleEditor(session) {
        return titleEdit.createSessionTitleEditor(this, session);
    }

    startSessionTitleEdit(session) {
        titleEdit.startSessionTitleEdit(this, session);
    }

    confirmSessionTitleEdit() {
        titleEdit.confirmSessionTitleEdit(this);
    }

    cancelSessionTitleEdit() {
        titleEdit.cancelSessionTitleEdit(this);
    }

    startGroupTitleEdit(group) {
        titleEdit.startGroupTitleEdit(this, group);
    }

    confirmGroupTitleEdit() {
        titleEdit.confirmGroupTitleEdit(this);
    }

    cancelGroupTitleEdit() {
        titleEdit.cancelGroupTitleEdit(this);
    }

    createSessionRow(session) {
        return sidebarRendering.createSessionRow(this, session);
    }

    bindDropTarget(element, groupId) {
        sidebarRendering.bindDropTarget(this, element, groupId);
    }

    clearDragState() {
        sidebarRendering.clearDragState(this);
    }

    createGroupItemMenu(group) {
        return sidebarMenus.createGroupItemMenu(this, group);
    }

    createHistoryItemMenu(session) {
        return sidebarMenus.createHistoryItemMenu(this, session);
    }
}
