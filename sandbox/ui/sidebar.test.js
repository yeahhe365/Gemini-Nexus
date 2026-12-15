// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarController } from './sidebar.js';
import { SidebarTemplate } from './templates/sidebar.js';

const messagingMocks = vi.hoisted(() => ({
    requestSidebarExpandedFromStorage: vi.fn(),
    saveSidebarExpandedToStorage: vi.fn(),
}));

vi.mock('../../shared/messaging/index.js', () => messagingMocks);

vi.mock('../core/i18n.js', () => ({
    t: (key) =>
        ({
            noConversations: 'No chats yet',
            historyEmptyHint: 'Send a message to start a chat.',
            historyNoMatches: 'No matching chats',
            historySearchHint: 'Try another word or phrase.',
            delete: 'Delete',
            deleteChatConfirm: 'Delete this chat?',
            generating: 'Generating',
            moreOptions: 'More options',
            renameChat: 'Rename',
            pinChat: 'Pin',
            unpinChat: 'Unpin',
            pinnedChat: 'Pinned',
            historyToday: 'Today',
            historyYesterday: 'Yesterday',
            historyPrevious7Days: 'Previous 7 Days',
            historyPrevious30Days: 'Previous 30 Days',
            duplicateChat: 'Duplicate',
            shareChat: 'Copy share text',
            exportChatTxt: 'Export TXT',
            exportChatJson: 'Export JSON',
            recentChats: 'Recent chats',
            newGroup: 'New Group',
            renameGroup: 'Rename',
            deleteGroup: 'Delete group',
            deleteGroupConfirm: 'Delete this group?',
        })[key] || key,
}));

describe('SidebarController', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.history.replaceState(null, '', '/sandbox/index.html');
        document.body.className = '';
        localStorage.clear();
        document.body.innerHTML = `
            <button id="sidebar-search-toggle"></button>
            <button id="sidebar-brand-toggle"></button>
            <button id="new-group-sidebar-btn"></button>
            <div class="search-container" hidden>
                <input id="history-search">
                <button id="history-search-clear"></button>
            </div>
            <div class="collapsed-sidebar-rail">
                <button id="collapsed-sidebar-toggle"></button>
                <button id="collapsed-search-btn"></button>
                <button id="collapsed-recent-chats-btn"></button>
                <div class="collapsed-sidebar-spacer"></div>
            </div>
            <div id="collapsed-recent-popover" hidden></div>
            <div class="sidebar-history">
                <div id="history-list"></div>
            </div>
        `;
    });

    it('uses the shared empty state class without inline styles', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList([], null, {}, {});

        const empty = listEl.querySelector('.empty-list-state');
        expect(empty).toBeTruthy();
        expect(empty.querySelector('strong').textContent).toBe('No chats yet');
        expect(empty.querySelector('span').textContent).toBe('Send a message to start a chat.');
        expect(empty.querySelector('.history-illustration').getAttribute('aria-hidden')).toBe(
            'true'
        );
        expect(empty.hasAttribute('style')).toBe(false);
    });

    it('distinguishes a search without matches from a new account, including grouped chats', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        controller.renderList(
            [{ id: 'a', title: 'Alpha', groupId: 'projects' }],
            [{ id: 'projects', title: 'Projects' }],
            null,
            {}
        );
        controller.openSearch();
        const search = document.getElementById('history-search');
        search.value = 'other';
        search.dispatchEvent(new Event('input'));
        expect(listEl.querySelector('[role="status"] strong').textContent).toBe(
            'No matching chats'
        );
        expect(listEl.querySelector('.history-illustration')).toBeNull();
        expect(listEl.querySelector('.history-group')).toBeNull();
        controller.clearSearch();
        expect(listEl.querySelector('.history-group .history-title').textContent).toBe('Alpha');
        controller.renderList([], [], null, {});
        expect(listEl.querySelector('.history-illustration')).not.toBeNull();
    });

    it('keeps Escape local to search and leaves IME cancellation to the browser', () => {
        const controller = new SidebarController({
            historyListEl: document.getElementById('history-list'),
        });
        const search = controller.searchInput;
        controller.openSearch();
        search.value = '输入';
        const bubbled = vi.fn();
        search.parentElement.addEventListener('keydown', bubbled);
        const escape = (extra = {}) =>
            search.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                    ...extra,
                })
            );
        expect(escape({ isComposing: true })).toBe(true);
        expect(search.value).toBe('输入');
        expect(escape()).toBe(false);
        expect(search.value).toBe('');
        expect(document.activeElement).toBe(search);
        expect(escape()).toBe(false);
        expect(controller.searchContainer.hidden).toBe(true);
        expect(document.activeElement).toBe(controller.searchToggleBtn);
        expect(bubbled).not.toHaveBeenCalled();
    });

    it('reveals grouped matches only while searching and restores the saved collapse state', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const onToggleGroupExpansion = vi.fn();
        const groups = [
            { id: 'a', title: 'Work', isExpanded: false },
            { id: 'b', title: 'Other' },
        ];
        controller.renderList(
            [{ id: 'one', title: 'Chat', groupId: 'a', messages: [{ text: 'needle' }] }],
            groups,
            null,
            { onToggleGroupExpansion }
        );
        controller.openSearch();
        controller.searchInput.value = 'NEEDLE';
        controller.searchInput.dispatchEvent(new Event('input'));
        expect(listEl.querySelector('details').open).toBe(true);
        expect(listEl.querySelectorAll('.history-group')).toHaveLength(1);
        expect(listEl.querySelector('.history-title').textContent).toBe('Chat');
        listEl.querySelector('summary').click();
        expect(listEl.querySelector('details').open).toBe(false);
        expect(onToggleGroupExpansion).not.toHaveBeenCalled();
        controller.searchInput.value = 'need';
        controller.searchInput.dispatchEvent(new Event('input'));
        expect(listEl.querySelector('details').open).toBe(true);
        controller.clearSearch();
        expect(listEl.querySelector('details').open).toBe(false);
        expect(listEl.querySelectorAll('.history-group')).toHaveLength(2);
    });

    it('skips hidden rows and stops searching a long conversation at the first match', () => {
        const controller = new SidebarController({
            historyListEl: document.getElementById('history-list'),
        });
        const readTail = vi.fn(() => 'end');
        const messages = [
            { text: 'match' },
            {
                get text() {
                    return readTail();
                },
            },
        ];
        const renderRow = vi.spyOn(controller, 'createSessionRow');
        controller.renderList(
            [{ id: 'one', title: 'Long conversation', groupId: 'a', messages }],
            [{ id: 'a', title: 'Work', isExpanded: false }],
            null,
            {}
        );
        expect(renderRow).not.toHaveBeenCalled();
        controller.handleSearch('match');
        expect(renderRow).toHaveBeenCalledOnce();
        expect(readTail).not.toHaveBeenCalled();
    });

    it('closes the narrow layout overlay on switch without rebuilding the unfiltered list', () => {
        const listEl = document.getElementById('history-list');
        const sidebar = document.createElement('div');
        const controller = new SidebarController({ historyListEl: listEl, sidebar });
        const onSwitch = vi.fn();
        controller.renderList([{ id: 'one', title: 'Chat' }], null, { onSwitch });
        controller.toggle();
        const item = listEl.querySelector('.history-item');
        item.click();
        expect(onSwitch).toHaveBeenCalledWith('one');
        expect(sidebar.classList.contains('open')).toBe(false);
        expect(listEl.querySelector('.history-item')).toBe(item);
    });

    it.each(['session', 'group'])(
        'preserves %s title editing during IME and list refresh',
        (kind) => {
            const listEl = document.getElementById('history-list');
            const controller = new SidebarController({ historyListEl: listEl });
            const onRename = vi.fn();
            const render = () =>
                controller.renderList(
                    [{ id: 'chat', title: 'Chat' }],
                    [{ id: 'group', title: 'Group' }],
                    null,
                    { onRename, onRenameGroup: onRename }
                );
            render();
            listEl
                .querySelector(
                    kind === 'session'
                        ? '.history-item .history-menu-trigger'
                        : '.history-group-menu-trigger'
                )
                .click();
            listEl.querySelector('.history-menu-item').click();
            const input = listEl.querySelector('input');
            input.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
            );
            input.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })
            );
            expect(input.isConnected).toBe(true);
            expect(onRename).not.toHaveBeenCalled();
            input.value = '';
            input.dispatchEvent(new Event('input'));
            render();
            expect(listEl.querySelector('input').value).toBe('');
            const refreshed = listEl.querySelector('input');
            refreshed.value = '草稿';
            refreshed.dispatchEvent(new Event('input'));
            refreshed.setSelectionRange(1, 1);
            render();
            expect(document.activeElement.selectionStart).toBe(1);
            expect(document.activeElement.selectionEnd).toBe(1);
            document.activeElement.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
            );
            expect(onRename).toHaveBeenCalledOnce();
            expect(onRename).toHaveBeenCalledWith(kind === 'group' ? 'group' : 'chat', '草稿');
        }
    );

    it('does not reopen a stale editor after another window removes its row', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const session = { id: 'one', title: 'Chat' };
        const onRename = vi.fn();
        controller.renderList([session], null, { onRename });
        controller.startSessionTitleEdit(session);
        controller.renderList([], null, { onRename });
        controller.openSearch();
        controller.renderList([session], null, { onRename });
        expect(document.activeElement).toBe(controller.searchInput);
        expect(listEl.querySelector('input')).toBeNull();
        expect(onRename).not.toHaveBeenCalled();
    });

    it('opens the project on GitHub from both navigation layouts through the parent frame', () => {
        document.body.innerHTML = SidebarTemplate;
        const sidebar = document.getElementById('history-sidebar');
        new SidebarController({ sidebar, historyListEl: document.getElementById('history-list') });
        const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
        try {
            for (const area of ['.sidebar-footer', '.collapsed-sidebar-rail']) {
                const button = sidebar.querySelector(`${area} .sidebar-github`);
                expect(button.getAttribute('data-i18n-title')).toBe('chatEmptyTipStar');
                button.click();
                expect(post).toHaveBeenLastCalledWith(
                    {
                        action: 'OPEN_EXTERNAL_URL',
                        payload: { url: 'https://github.com/yeahhe365/Gemini-Nexus' },
                    },
                    '*'
                );
            }
            expect(post).toHaveBeenCalledTimes(2);
        } finally {
            post.mockRestore();
        }
    });

    it('opens the AMC-style search panel from the sidebar search action', () => {
        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('sidebar-search-toggle').click();

        expect(document.querySelector('.search-container').hidden).toBe(false);
        expect(document.body.classList.contains('sidebar-search-open')).toBe(true);
        expect(document.activeElement).toBe(document.getElementById('history-search'));
        controller.closeSearch();
    });

    it('expands the wide collapsed rail before opening search', () => {
        document.body.classList.add('layout-wide', 'sidebar-collapsed');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar collapsed';

        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('sidebar-search-toggle').click();

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
        expect(sidebar.classList.contains('collapsed')).toBe(false);
        expect(document.querySelector('.search-container').hidden).toBe(false);
    });

    it('clears search and restores the full conversation list from the clear button', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [
                { id: 'alpha', title: 'Alpha chat', messages: [] },
                { id: 'beta', title: 'Beta chat', messages: [] },
            ],
            null,
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );

        const searchInput = document.getElementById('history-search');
        searchInput.value = 'Alpha';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        expect(listEl.querySelectorAll('.history-item')).toHaveLength(1);

        document.getElementById('history-search-clear').click();

        expect(searchInput.value).toBe('');
        expect(listEl.querySelectorAll('.history-item')).toHaveLength(2);
    });

    it('collapses the wide sidebar when the expanded history empty space is clicked', () => {
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';
        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('history-list').click();

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        controller.close();
    });

    it('collapses the wide sidebar when the brand area is clicked', () => {
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';
        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('sidebar-brand-toggle').click();

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        expect(sidebar.classList.contains('open')).toBe(false);
        expect(messagingMocks.saveSidebarExpandedToStorage).toHaveBeenLastCalledWith(false);
        controller.close();
    });

    it('keeps the wide sidebar collapsed if the brand collapse action fires while collapsed', () => {
        document.body.classList.add('layout-wide', 'sidebar-collapsed');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar collapsed';
        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('sidebar-brand-toggle').click();

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        expect(sidebar.classList.contains('open')).toBe(false);
    });

    it('does not toggle the sidebar when a history item is clicked', () => {
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';
        const onSwitch = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            { onSwitch, onDelete: vi.fn() },
            {}
        );

        document.querySelector('.history-item').click();

        expect(onSwitch).toHaveBeenCalledWith('active');
        expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
    });

    it('expands the wide sidebar when collapsed rail blank space is clicked', () => {
        document.body.classList.add('layout-wide', 'sidebar-collapsed');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar collapsed';

        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.querySelector('.collapsed-sidebar-spacer').click();

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
        expect(sidebar.classList.contains('collapsed')).toBe(false);
        expect(sidebar.classList.contains('open')).toBe(true);
    });

    it('requests the persisted sidebar expanded state on startup', () => {
        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar: document.createElement('div'),
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        expect(messagingMocks.requestSidebarExpandedFromStorage).toHaveBeenCalledTimes(1);
    });

    it('restores the wide sidebar collapsed state from parent storage', () => {
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';

        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.restoreSidebarExpanded(false);

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        expect(sidebar.classList.contains('open')).toBe(false);
        expect(messagingMocks.saveSidebarExpandedToStorage).not.toHaveBeenCalled();
    });

    it('uses the sidebar expanded URL hint before parent storage responds', () => {
        window.history.replaceState(null, '', '/sandbox/index.html?sidebarExpanded=false');
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';

        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
        expect(sidebar.classList.contains('collapsed')).toBe(true);
        expect(messagingMocks.requestSidebarExpandedFromStorage).toHaveBeenCalledTimes(1);
        expect(messagingMocks.saveSidebarExpandedToStorage).not.toHaveBeenCalled();
    });

    it('persists wide sidebar expansion changes when toggled', () => {
        document.body.classList.add('layout-wide');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar open';

        new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        document.getElementById('history-list').click();
        expect(messagingMocks.saveSidebarExpandedToStorage).toHaveBeenLastCalledWith(false);

        document.querySelector('.collapsed-sidebar-spacer').click();
        expect(messagingMocks.saveSidebarExpandedToStorage).toHaveBeenLastCalledWith(true);
    });

    it('renders compact AMC-style history rows with a hover menu trigger', () => {
        const listEl = document.getElementById('history-list');
        const onSwitch = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            { onSwitch, onDelete: vi.fn() },
            {}
        );

        const row = listEl.querySelector('.history-item');
        expect(row.classList.contains('active')).toBe(true);
        expect(row.getAttribute('role')).toBe('button');
        expect(row.getAttribute('aria-current')).toBe('true');
        expect(row.querySelector('.history-title').textContent).toBe('A compact history row');

        expect(row.querySelector('button.history-delete')).toBeNull();
        const menuTrigger = row.querySelector('button.history-menu-trigger');
        expect(menuTrigger).not.toBeNull();
        expect(menuTrigger.getAttribute('aria-label')).toBe('More options');
        expect(menuTrigger.getAttribute('aria-haspopup')).toBe('menu');
    });

    it('opens, switches and closes menus without rebuilding or re-searching the list', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        controller.renderList(
            [
                { id: 'first', title: 'Chat', groupId: 'g' },
                { id: 'second', title: 'Chat 2' },
            ],
            [{ id: 'g', title: 'Group' }],
            null,
            {}
        );
        controller.searchInput.value = 'Chat';
        controller.searchInput.dispatchEvent(new Event('input'));
        const redraw = vi.spyOn(controller, 'createSessionRow');
        const scan = vi.spyOn(controller, '_sessionMatchesQuery');
        const [group, first, second] = listEl.querySelectorAll('.history-menu-trigger');
        first.click();
        expect(redraw).not.toHaveBeenCalled();
        expect(first.getAttribute('aria-expanded')).toBe('true');
        first.closest('.history-item').dispatchEvent(new MouseEvent('contextmenu'));
        expect(first.getAttribute('aria-expanded')).toBe('true');
        group.click();
        expect(first.getAttribute('aria-expanded')).toBe('false');
        expect(listEl.querySelectorAll('[role="menu"]')).toHaveLength(1);
        expect(listEl.querySelector('[role="menu"]').getAttribute('aria-labelledby')).toBe(
            group.id
        );
        second.click();
        second.click();
        expect(listEl.querySelector('[role="menu"]')).toBeNull();
        expect(redraw).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
    });

    it('starts new searches at the top and restores the unfiltered scroll position on clear', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const sessions = [
            { id: 'first', title: 'Chat' },
            { id: 'second', title: 'Chat 2' },
        ];
        controller.renderList(sessions, null, {});
        controller.openSearch();
        const search = (value) => {
            controller.searchInput.value = value;
            controller.searchInput.dispatchEvent(new Event('input'));
        };
        listEl.scrollTop = 1260;
        search('ch');
        expect(listEl.scrollTop).toBe(0);
        const row = listEl.querySelector('.history-item');
        listEl.scrollTop = 500;
        controller.renderList(sessions, null, {});
        expect(listEl.scrollTop).toBe(500);
        expect(listEl.querySelector('.history-item')).toBe(row);
        search('Chat');
        expect(listEl.scrollTop).toBe(0);
        expect(listEl.querySelector('.history-item')).toBe(row);
        search('none');
        controller.clearSearch();
        expect(listEl.scrollTop).toBe(1260);
        expect(listEl.querySelectorAll('.history-item')).toHaveLength(2);
    });

    it('refreshes callbacks and searchable text while retaining an unchanged row', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const session = { id: 'a', title: 'Review' };
        const onSwitch = vi.fn();
        controller.renderList([session], null, {});
        const row = listEl.querySelector('.history-item');
        controller.renderList([{ ...session, messages: [{ text: 'updated answer' }] }], null, {
            onSwitch,
        });
        expect(row.isConnected).toBe(true);
        row.click();
        expect(onSwitch).toHaveBeenCalledWith('a');
        controller.handleSearch('updated');
        expect(listEl.querySelector('.history-title').textContent).toBe('Review');
        controller.renderList([session], null, {});
        expect(listEl.querySelector('.history-title')).toBeNull();
    });

    it('retains menu keyboard focus on refresh and dismisses the menu if its row disappears', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const sessions = [{ id: 'first', title: 'Review' }];
        controller.renderList(sessions, null, {});
        listEl.querySelector('.history-menu-trigger').click();
        listEl.querySelectorAll('[role="menuitem"]')[1].focus();
        sessions[0].isPinned = true;
        controller.renderList(sessions, null, {});
        expect(document.activeElement).toBe(listEl.querySelectorAll('[role="menuitem"]')[1]);
        expect(document.activeElement.textContent.trim()).toBe('Unpin');
        controller.renderList([], null, {});
        controller.renderList(sessions, null, {});
        expect(listEl.querySelector('[role="menu"]')).toBeNull();
    });

    it('restores keyboard focus by row identity when a group or sibling changes', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const groups = [{ id: 'g', title: 'Group', isExpanded: true }];
        const sessions = [
            { id: 'a', title: 'A', groupId: 'g' },
            { id: 'b', title: 'B' },
        ];
        const render = () => controller.renderList(sessions, groups, null, {});
        render();
        listEl.querySelector('summary').focus();
        groups[0].isExpanded = false;
        render();
        expect(document.activeElement).toBe(listEl.querySelector('summary'));
        listEl.querySelector('.history-item').focus();
        groups[0].isExpanded = true;
        render();
        expect(document.activeElement.querySelector('.history-title').textContent).toBe('B');
        listEl.querySelector('.history-item .history-menu-trigger').focus();
        sessions[0].title = 'Updated';
        render();
        expect(listEl.querySelector('.history-title').textContent).toBe('Updated');
        expect(document.activeElement).toBe(
            listEl.querySelector('.history-item .history-menu-trigger')
        );
    });

    it('navigates a session menu without switching chats and returns focus on Escape', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        const onSwitch = vi.fn();
        controller.renderList([{ id: 'first', title: 'Review' }], null, { onSwitch });
        listEl.querySelector('.history-menu-trigger').click();
        const items = listEl.querySelectorAll('[role="menuitem"]');
        const press = (key) =>
            document.activeElement.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
            );
        expect(document.activeElement).toBe(items[0]);
        press('ArrowUp');
        expect(document.activeElement).toBe(items[items.length - 1]);
        press('Home');
        press('ArrowDown');
        expect(document.activeElement).toBe(items[1]);
        // jsdom does not synthesize click events from keydown. Native activation
        // must remain available on menu buttons without activating the row too.
        expect(press('Enter')).toBe(true);
        expect(press(' ')).toBe(true);
        expect(onSwitch).not.toHaveBeenCalled();
        expect(press('Escape')).toBe(false);
        expect(listEl.querySelector('[role="menu"]')).toBeNull();
        expect(document.activeElement).toBe(listEl.querySelector('.history-menu-trigger'));
    });

    it('keeps the group menu accessible when its sessions are collapsed', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController({ historyListEl: listEl });
        controller.renderList([], [{ id: 'work', title: 'Work', isExpanded: false }], null, {});
        listEl.querySelector('.history-group-menu-trigger').click();
        const menu = listEl.querySelector('.history-group-menu');
        expect(listEl.querySelector('details').open).toBe(false);
        expect(menu.closest('details')).toBeNull();
        expect(menu.getAttribute('aria-labelledby')).toBe(
            listEl.querySelector('.history-group-menu-trigger').id
        );
        expect(document.activeElement).toBe(menu.firstElementChild);
        document.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
        );
        expect(listEl.querySelector('.history-group-menu')).toBeNull();
    });

    it('opens a history item menu and deletes from the menu action', () => {
        const listEl = document.getElementById('history-list');
        const onDelete = vi.fn();
        window.confirm = vi.fn(() => true);
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            { onSwitch: vi.fn(), onDelete },
            {}
        );

        listEl.querySelector('.history-menu-trigger').click();

        const menu = listEl.querySelector('.history-item-menu');
        expect(menu).not.toBeNull();
        expect(menu.getAttribute('role')).toBe('menu');

        menu.querySelector('.history-menu-delete').click();

        expect(window.confirm).toHaveBeenCalledWith('Delete this chat?');
        expect(onDelete).toHaveBeenCalledWith('active');
        expect(listEl.querySelector('.history-item-menu')).toBeNull();
    });

    it('renames, pins, duplicates, and exports sessions from the history item menu', () => {
        const listEl = document.getElementById('history-list');
        const onRename = vi.fn();
        const onTogglePin = vi.fn();
        const onDuplicate = vi.fn();
        const onShare = vi.fn();
        const onExport = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );
        const callbacks = {
            onSwitch: vi.fn(),
            onDelete: vi.fn(),
            onRename,
            onTogglePin,
            onDuplicate,
            onShare,
            onExport,
        };

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            callbacks,
            {}
        );

        listEl.querySelector('.history-menu-trigger').click();
        expect(
            [...listEl.querySelectorAll('.history-menu-item span')].map((item) => item.textContent)
        ).toEqual([
            'Rename',
            'Pin',
            'Duplicate',
            'Copy share text',
            'Export TXT',
            'Export JSON',
            'Delete',
        ]);

        listEl.querySelector('.history-menu-item').click();
        const input = listEl.querySelector('.history-session-edit-input');
        input.value = 'Research';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(onRename).toHaveBeenCalledWith('active', 'Research');

        controller.renderList(
            [{ id: 'active', title: 'Research', isPinned: true, messages: [] }],
            'active',
            callbacks,
            {}
        );
        expect(listEl.querySelector('.history-pin-badge')).not.toBeNull();
        listEl.querySelector('.history-menu-trigger').click();
        expect(listEl.querySelectorAll('.history-menu-item span')[1].textContent).toBe('Unpin');
        listEl.querySelectorAll('.history-menu-item')[1].click();
        expect(onTogglePin).toHaveBeenCalledWith('active');

        controller.renderList(
            [{ id: 'active', title: 'Research', messages: [] }],
            'active',
            callbacks,
            {}
        );
        listEl.querySelector('.history-menu-trigger').click();
        listEl.querySelectorAll('.history-menu-item')[2].click();
        expect(onDuplicate).toHaveBeenCalledWith('active');

        controller.renderList(
            [{ id: 'active', title: 'Research', messages: [] }],
            'active',
            callbacks,
            {}
        );
        listEl.querySelector('.history-menu-trigger').click();
        listEl.querySelectorAll('.history-menu-item')[3].click();
        expect(onShare).toHaveBeenCalledWith('active');

        controller.renderList(
            [{ id: 'active', title: 'Research', messages: [] }],
            'active',
            callbacks,
            {}
        );
        listEl.querySelector('.history-menu-trigger').click();
        listEl.querySelectorAll('.history-menu-item')[4].click();
        expect(onExport).toHaveBeenCalledWith('active', 'txt');

        controller.renderList(
            [{ id: 'active', title: 'Research', messages: [] }],
            'active',
            callbacks,
            {}
        );
        listEl.querySelector('.history-menu-trigger').click();
        listEl.querySelectorAll('.history-menu-item')[5].click();
        expect(onExport).toHaveBeenCalledWith('active', 'json');
    });

    it('opens a history item menu from the row context menu', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );

        const row = listEl.querySelector('.history-item');
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

        const renderedRow = listEl.querySelector('.history-item');
        expect(renderedRow.querySelector('.history-item-menu')).not.toBeNull();
        expect(
            renderedRow.querySelector('.history-menu-trigger').getAttribute('aria-expanded')
        ).toBe('true');
    });

    it('renders groups above ungrouped conversations', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [
                { id: 'ungrouped', title: 'Loose chat', timestamp: 20, messages: [] },
                {
                    id: 'grouped',
                    title: 'Work chat',
                    timestamp: 10,
                    groupId: 'group-1',
                    messages: [],
                },
            ],
            [{ id: 'group-1', title: 'Work', timestamp: 30, isExpanded: true }],
            null,
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );

        const group = listEl.querySelector('.history-group');
        expect(group.querySelector('.history-group-title').textContent).toBe('Work');
        expect(group.querySelector('.history-item .history-title').textContent).toBe('Work chat');
        expect(
            listEl.querySelector('.history-ungrouped-dropzone .history-item .history-title')
                .textContent
        ).toBe('Loose chat');
    });

    it('renders ungrouped conversations in AMC-style pinned and time sections', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );
        const timestampDaysAgo = (daysAgo) => {
            const date = new Date();
            date.setHours(12, 0, 0, 0);
            date.setDate(date.getDate() - daysAgo);
            return date.getTime();
        };
        const olderTimestamp = timestampDaysAgo(80);
        const olderMonthLabel = new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'long',
        }).format(new Date(olderTimestamp));

        controller.renderList(
            [
                {
                    id: 'pinned',
                    title: 'Pinned chat',
                    timestamp: timestampDaysAgo(3),
                    isPinned: true,
                    messages: [],
                },
                { id: 'today', title: 'Today chat', timestamp: timestampDaysAgo(0), messages: [] },
                {
                    id: 'yesterday',
                    title: 'Yesterday chat',
                    timestamp: timestampDaysAgo(1),
                    messages: [],
                },
                {
                    id: 'week',
                    title: 'Week chat',
                    timestamp: timestampDaysAgo(2),
                    messages: [],
                },
                {
                    id: 'month',
                    title: 'Month chat',
                    timestamp: timestampDaysAgo(20),
                    messages: [],
                },
                {
                    id: 'older',
                    title: 'Older chat',
                    timestamp: olderTimestamp,
                    messages: [],
                },
            ],
            null,
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );

        const sections = [...listEl.querySelectorAll('.history-session-section')];
        expect(
            sections.map(
                (section) => section.querySelector('.history-session-section-title').textContent
            )
        ).toEqual([
            'Pinned',
            'Today',
            'Yesterday',
            'Previous 7 Days',
            'Previous 30 Days',
            olderMonthLabel,
        ]);
        expect(
            sections.map((section) => section.querySelector('.history-title').textContent)
        ).toEqual([
            'Pinned chat',
            'Today chat',
            'Yesterday chat',
            'Week chat',
            'Month chat',
            'Older chat',
        ]);
    });

    it('toggles a group from its summary row', () => {
        const listEl = document.getElementById('history-list');
        const onToggleGroupExpansion = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [],
            [{ id: 'group-1', title: 'Work', timestamp: 30, isExpanded: true }],
            null,
            { onToggleGroupExpansion },
            {}
        );

        listEl.querySelector('.history-group-summary').click();

        expect(onToggleGroupExpansion).toHaveBeenCalledWith('group-1');
    });

    it('renames and deletes groups from the group menu', () => {
        const listEl = document.getElementById('history-list');
        const onRenameGroup = vi.fn();
        const onDeleteGroup = vi.fn();
        window.confirm = vi.fn(() => true);
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [],
            [{ id: 'group-1', title: 'Work', timestamp: 30, isExpanded: true }],
            null,
            { onRenameGroup, onDeleteGroup },
            {}
        );

        listEl.querySelector('.history-group-menu-trigger').click();
        listEl.querySelector('.history-group-menu .history-menu-item').click();

        const input = listEl.querySelector('.history-group-edit-input');
        input.value = 'Research';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

        expect(onRenameGroup).toHaveBeenCalledWith('group-1', 'Research');

        controller.renderList(
            [],
            [{ id: 'group-1', title: 'Research', timestamp: 30, isExpanded: true }],
            null,
            { onRenameGroup, onDeleteGroup },
            {}
        );
        listEl.querySelector('.history-group-menu-trigger').click();
        listEl.querySelector('.history-group-menu .history-menu-delete').click();

        expect(window.confirm).toHaveBeenCalledWith('Delete this group?');
        expect(onDeleteGroup).toHaveBeenCalledWith('group-1');
    });

    it('moves sessions into a group through drag and drop', () => {
        const listEl = document.getElementById('history-list');
        const onMoveSessionToGroup = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'session-1', title: 'Loose chat', timestamp: 20, messages: [] }],
            [{ id: 'group-1', title: 'Work', timestamp: 30, isExpanded: true }],
            null,
            { onMoveSessionToGroup },
            {}
        );

        const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(dropEvent, 'dataTransfer', {
            value: {
                getData: (key) => (key === 'sessionId' ? 'session-1' : ''),
            },
        });

        listEl.querySelector('.history-group').dispatchEvent(dropEvent);

        expect(onMoveSessionToGroup).toHaveBeenCalledWith('session-1', 'group-1');
    });

    it('opens a collapsed recent chats popover and switches sessions from it', () => {
        document.body.classList.add('layout-wide', 'sidebar-collapsed');
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar collapsed';
        const listEl = document.getElementById('history-list');
        const onSwitch = vi.fn();
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [
                { id: 'active', title: 'Active chat', timestamp: 10, messages: [] },
                { id: 'older', title: 'Older chat', timestamp: 20, messages: [] },
                { id: 'newer', title: 'Newer chat', timestamp: 30, messages: [] },
            ],
            'active',
            { onSwitch, onDelete: vi.fn() },
            {}
        );

        const recentButton = document.getElementById('collapsed-recent-chats-btn');
        recentButton.getBoundingClientRect = () => ({
            left: 6,
            right: 46,
            top: 134,
            bottom: 174,
            width: 40,
            height: 40,
            x: 6,
            y: 134,
            toJSON: () => {},
        });
        recentButton.click();

        const popover = document.getElementById('collapsed-recent-popover');
        expect(popover.hidden).toBe(false);
        expect(popover.parentElement).toBe(document.body);
        expect(popover.style.position).toBe('fixed');
        expect(popover.style.left).toBe('46px');
        const items = [...popover.querySelectorAll('.collapsed-recent-item')];
        expect(items.map((item) => item.textContent.trim())).toEqual(['Newer chat', 'Older chat']);

        items[0].click();

        expect(onSwitch).toHaveBeenCalledWith('newer');
        expect(popover.hidden).toBe(true);
    });

    it('opens the collapsed recent chats popover on focus', () => {
        const controller = new SidebarController(
            {
                historyListEl: document.getElementById('history-list'),
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [
                { id: 'active', title: 'Active chat', timestamp: 10, messages: [] },
                { id: 'recent', title: 'Recent chat', timestamp: 20, messages: [] },
            ],
            'active',
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );

        document
            .getElementById('collapsed-recent-chats-btn')
            .dispatchEvent(new FocusEvent('focus'));

        const popover = document.getElementById('collapsed-recent-popover');
        expect(popover.hidden).toBe(false);
        expect(popover.querySelector('.collapsed-recent-item').textContent).toBe('Recent chat');
    });

    it('closes history menus and collapsed popovers with Escape', () => {
        const listEl = document.getElementById('history-list');
        const controller = new SidebarController(
            {
                historyListEl: listEl,
                sidebar: null,
                sidebarOverlay: null,
                historyToggleBtn: null,
                closeSidebarBtn: null,
            },
            {}
        );

        controller.renderList(
            [{ id: 'active', title: 'A compact history row', messages: [] }],
            'active',
            { onSwitch: vi.fn(), onDelete: vi.fn() },
            {}
        );
        listEl.querySelector('.history-menu-trigger').click();
        document.getElementById('collapsed-recent-chats-btn').click();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

        expect(listEl.querySelector('.history-item-menu')).toBeNull();
        expect(document.getElementById('collapsed-recent-popover').hidden).toBe(true);
    });
});
