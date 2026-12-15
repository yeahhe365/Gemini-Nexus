import { t } from '../core/i18n.js';
import { isImeEvent } from '../core/input_helpers.js';

function createTitleEditor(kind, value, onInput, confirm, cancel) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'history-' + kind + '-edit-input';
    input.value = value;
    input.setAttribute('aria-label', t(kind === 'group' ? 'renameGroup' : 'renameChat'));
    input.onclick = (event) => event.stopPropagation();
    input.oninput = () => onInput(input.value);
    input.onblur = confirm;
    input.onkeydown = (event) => {
        event.stopPropagation();
        if (isImeEvent(event)) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            if (event.key === 'Enter') confirm();
            else cancel();
        }
    };
    return input;
}

export function createGroupTitleEditor(controller, group) {
    return createTitleEditor(
        'group',
        controller.editingGroupTitle ?? group.title,
        (value) => {
            controller.editingGroupTitle = value;
        },
        () => controller.confirmGroupTitleEdit(),
        () => controller.cancelGroupTitleEdit()
    );
}

export function createSessionTitleEditor(controller, session) {
    return createTitleEditor(
        'session',
        controller.editingSessionTitle ?? session.title,
        (value) => {
            controller.editingSessionTitle = value;
        },
        () => controller.confirmSessionTitleEdit(),
        () => controller.cancelSessionTitleEdit()
    );
}

export function captureEditingTitleInput(list) {
    const active = document.activeElement;
    if (!list.contains(active) || !active.matches('input')) return null;
    // Chromium can fire blur during replaceChildren. A refresh must not submit a partial title.
    active.onblur = null;
    return active;
}

export function focusEditingTitleInput(controller, previous) {
    if (!controller.editingGroupId && !controller.editingSessionId) return;

    const input = controller.listEl.querySelector(
        '.history-group-edit-input, .history-session-edit-input'
    );
    if (!input) {
        // The row disappeared during a refresh. Do not reopen its editor later.
        controller.editingGroupId = null;
        controller.editingSessionId = null;
        controller.editingGroupTitle = '';
        controller.editingSessionTitle = '';
        return;
    }

    input.focus({ preventScroll: true });
    if (previous) {
        input.setSelectionRange(
            previous.selectionStart,
            previous.selectionEnd,
            previous.selectionDirection
        );
    } else {
        input.select();
    }
}

export function startSessionTitleEdit(controller, session) {
    controller.editingSessionId = session.id;
    controller.editingSessionTitle = session.title;
    controller.activeMenuId = null;
    controller.activeMenuType = null;
    controller._renderDOM(controller._getDisplayedSessions());
}

export function confirmSessionTitleEdit(controller) {
    if (!controller.editingSessionId) return;

    const sessionId = controller.editingSessionId;
    const title = controller.editingSessionTitle.trim();
    controller.editingSessionId = null;
    controller.editingSessionTitle = '';

    if (title && controller.itemCallbacks?.onRename) {
        controller.itemCallbacks.onRename(sessionId, title);
        return;
    }

    controller._renderDOM(controller._getDisplayedSessions());
}

export function cancelSessionTitleEdit(controller) {
    if (!controller.editingSessionId) return;

    controller.editingSessionId = null;
    controller.editingSessionTitle = '';
    controller._renderDOM(controller._getDisplayedSessions());
}

export function startGroupTitleEdit(controller, group) {
    controller.editingGroupId = group.id;
    controller.editingGroupTitle = group.title;
    controller.activeMenuId = null;
    controller.activeMenuType = null;
    controller._renderDOM(controller._getDisplayedSessions());
}

export function confirmGroupTitleEdit(controller) {
    if (!controller.editingGroupId) return;

    const groupId = controller.editingGroupId;
    const title = controller.editingGroupTitle.trim();
    controller.editingGroupId = null;
    controller.editingGroupTitle = '';

    if (title && controller.itemCallbacks?.onRenameGroup) {
        controller.itemCallbacks.onRenameGroup(groupId, title);
        return;
    }

    controller._renderDOM(controller._getDisplayedSessions());
}

export function cancelGroupTitleEdit(controller) {
    if (!controller.editingGroupId) return;

    controller.editingGroupId = null;
    controller.editingGroupTitle = '';
    controller._renderDOM(controller._getDisplayedSessions());
}
