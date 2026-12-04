import { t } from '../core/i18n.js';
import { TemplateIcons } from '../ui/templates/icons.js';

const DELETE_CONFIRM_TIMEOUT_MS = 3000;

function createActionButton(className, label, iconHtml) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = iconHtml;
    return button;
}

async function runAction(button, action) {
    if (button.disabled) return;
    button.disabled = true;
    try {
        await action();
    } catch (error) {
        console.error('Message action failed:', error);
    } finally {
        button.disabled = false;
    }
}

/**
 * Re-sends this user message, discarding every later message in the session.
 * @param {() => unknown} onRetry
 */
export function createRetryButton(onRetry) {
    const button = createActionButton('retry-btn', t('retryMessage'), TemplateIcons.RETRY);
    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        runAction(button, onRetry);
    });
    return button;
}

/**
 * Deletes this user message and every later message. The first click arms the
 * button; a second click within a short window confirms the deletion.
 * @param {() => unknown} onDelete
 */
export function createDeleteFromHereButton(onDelete) {
    const label = t('deleteFromHere');
    const confirmLabel = t('confirmDeleteFromHere');
    const button = createActionButton('delete-from-here-btn', label, TemplateIcons.TRASH);
    let resetTimer = null;

    const disarm = () => {
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = null;
        button.classList.remove('confirming');
        button.title = label;
        button.setAttribute('aria-label', label);
    };

    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (!button.classList.contains('confirming')) {
            button.classList.add('confirming');
            button.title = confirmLabel;
            button.setAttribute('aria-label', confirmLabel);
            resetTimer = setTimeout(disarm, DELETE_CONFIRM_TIMEOUT_MS);
            return;
        }

        disarm();
        runAction(button, onDelete);
    });

    button.addEventListener('blur', disarm);
    return button;
}
