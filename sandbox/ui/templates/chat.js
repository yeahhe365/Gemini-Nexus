import { t } from '../../core/i18n.js';
import { TemplateIcons } from './icons.js';
import { Observatory } from './observatory.js';

function quickAction(action, icon, titleKey, title, hintKey, hint) {
    return `
        <li>
            <button type="button" class="chat-empty-tip" data-empty-action="${action}">
                <span class="chat-empty-tip-icon" aria-hidden="true">${icon}</span>
                <span class="chat-empty-tip-text">
                    <span class="chat-empty-tip-title" data-i18n="${titleKey}">${title}</span>
                    <span class="chat-empty-tip-detail" data-i18n="${hintKey}">${hint}</span>
                </span>
                <span class="chat-empty-arrow" aria-hidden="true">${TemplateIcons.CHEVRON_DOWN}</span>
            </button>
        </li>`;
}

export const ChatTemplate = `
    <div id="chat-history"></div>
    <section id="chat-empty" class="chat-empty" aria-labelledby="chat-empty-title">
        <div class="chat-empty-intro">
            ${Observatory}
            <h1 id="chat-empty-title" class="chat-empty-title" data-i18n="chatEmptyTitle">What shall we explore?</h1>
        </div>
        <ul class="chat-empty-tips">
            ${quickAction('page-context', TemplateIcons.ACTIVE_TAB, 'chatEmptyPage', t('chatEmptyPage'), 'chatEmptyTip1', t('chatEmptyTip1'))}
            ${quickAction('upload', TemplateIcons.PAPERCLIP, 'chatEmptyImage', t('chatEmptyImage'), 'chatEmptyImageHint', t('chatEmptyImageHint'))}
            ${quickAction('capture', TemplateIcons.CAPTURE_IMAGE, 'chatEmptyCapture', t('chatEmptyCapture'), 'chatEmptyTip2', t('chatEmptyTip2'))}
            ${quickAction('browser-control', TemplateIcons.BROWSER_CONTROL, 'chatEmptyControl', t('chatEmptyControl'), 'chatEmptyTip3', t('chatEmptyTip3'))}
        </ul>
    </section>
`;
