import { t } from '../core/i18n.js';
import { TemplateIcons } from '../ui/templates/icons.js';

const ASSISTANT_AVATAR_SRC = new URL('../../assets/icons/nexus.svg', import.meta.url).href;
const USER_AVATAR = `
    <svg viewBox="0 0 24 24" width="29" height="29" fill="none"
        stroke="currentColor" stroke-width="2" stroke-linecap="round"
        stroke-linejoin="round">
        <path d="M20 21a8 8 0 0 0-16 0"></path>
        <circle cx="12" cy="7" r="4"></circle>
    </svg>
`;

function createAvatar(role, actions, onEdit) {
    if (role === 'user' && typeof onEdit === 'function') {
        const avatar = document.createElement('button');
        avatar.type = 'button';
        avatar.className = 'message-avatar message-avatar-user message-avatar-btn';
        avatar.title = t('editMessage');
        avatar.setAttribute('aria-label', avatar.title);
        avatar.innerHTML = `${USER_AVATAR}<span class="avatar-edit-overlay" aria-hidden="true">${TemplateIcons.EDIT}</span>`;
        avatar.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            actions.querySelector('.edit-btn')?.click();
        });
        return avatar;
    }

    const avatar = document.createElement('div');
    avatar.setAttribute('aria-hidden', 'true');
    if (role === 'ai') {
        avatar.className = 'message-avatar message-avatar-ai';
        const image = document.createElement('img');
        image.src = ASSISTANT_AVATAR_SRC;
        image.alt = '';
        image.width = 29;
        image.height = 29;
        avatar.appendChild(image);
    } else {
        avatar.className = 'message-avatar message-avatar-user';
        avatar.innerHTML = USER_AVATAR;
    }
    return avatar;
}

export function createMessageRow(role, options, isToolMessage) {
    const messageElement = document.createElement('div');
    messageElement.className = 'msg ' + role;
    messageElement.dataset.messageRole = role === 'ai' ? 'model' : role;
    if (options.kind) messageElement.classList.add('msg-' + options.kind);
    if (options.toolOutputKey) messageElement.dataset.toolOutputKey = options.toolOutputKey;
    if (options.toolStatusKey) messageElement.dataset.toolStatusKey = options.toolStatusKey;

    const row = document.createElement('div');
    row.className = 'msg-row';
    const contentHost = document.createElement('div');
    contentHost.className = 'message-content-container';
    const rail = document.createElement('div');
    rail.className = 'message-action-rail';
    let actions = null;
    if (isToolMessage) {
        // Tool cards align with the assistant even when stored as user messages.
        row.classList.add('tool-message-row');
        contentHost.classList.add('tool-message-content-container');
        rail.classList.add('tool-message-rail');
        rail.setAttribute('aria-hidden', 'true');
    } else {
        actions = document.createElement('div');
        actions.className = 'message-actions';
        rail.append(createAvatar(role, actions, options.onEdit), actions);
    }
    if (role === 'user' && !isToolMessage) row.append(contentHost, rail);
    else row.append(rail, contentHost);
    messageElement.appendChild(row);
    return { messageElement, contentHost, actions };
}

export function createActionButton(className, label, icon, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.title = label;
    button.setAttribute('aria-label', button.title);
    button.innerHTML = icon;
    button.addEventListener('click', onClick);
    return button;
}
