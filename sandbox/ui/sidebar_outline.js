import { t } from '../core/i18n.js';
import {
    buildConversationOutlineTurns,
    findActiveConversationTurn,
} from './conversation_outline.js';

function setActiveOutlineTurn(controller, messageIndex) {
    controller.listEl?.querySelectorAll('[data-message-index]').forEach((row) => {
        const active = Number(row.dataset.messageIndex) === messageIndex;
        row.classList.toggle('active', active);
        if (active) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
    });
}

export function syncOutlineActive(controller) {
    if (!controller.outlineMode) return;
    const active = findActiveConversationTurn(controller.outlineTurns, controller.chatHistory);
    setActiveOutlineTurn(controller, active?.messageIndex ?? null);
}

export function renderOutlineList(controller) {
    const session = controller.allSessions.find((item) => item.id === controller.currentSessionId);
    controller.outlineTurns = buildConversationOutlineTurns(session, {
        ...controller.renderState,
        fallbackLabel: t('conversationOutlineUntitled'),
    });

    const section = document.createElement('section');
    section.className = 'history-session-section';
    const heading = document.createElement('div');
    heading.className = 'history-session-section-title';
    heading.textContent = t('conversationOutline');
    section.appendChild(heading);

    if (!controller.outlineTurns.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-list-state';
        empty.textContent = t('conversationOutlineEmpty');
        section.appendChild(empty);
    }

    for (const turn of controller.outlineTurns) {
        const row = document.createElement('div');
        row.className = 'history-item';
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.dataset.messageIndex = String(turn.messageIndex);
        row.title = turn.title;

        const wrap = document.createElement('div');
        wrap.className = 'history-title-wrap';
        const title = document.createElement('span');
        title.className = 'history-title';
        title.textContent = `${turn.number}. ${turn.title}`;
        wrap.appendChild(title);
        row.appendChild(wrap);

        if (turn.isGenerating) {
            const spinner = document.createElement('span');
            spinner.className = 'history-generating-spinner';
            spinner.title = t('generating');
            spinner.setAttribute('aria-label', t('generating'));
            row.appendChild(spinner);
        }

        const navigate = () => {
            if (!controller.callbacks.onNavigateTurn?.(turn.messageIndex)) return;
            if (!controller._isWideLayout()) controller.close();
            setActiveOutlineTurn(controller, turn.messageIndex);
        };
        row.onclick = navigate;
        row.onkeydown = (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            navigate();
        };
        section.appendChild(row);
    }

    controller.listEl.replaceChildren(section);
    syncOutlineActive(controller);
}
