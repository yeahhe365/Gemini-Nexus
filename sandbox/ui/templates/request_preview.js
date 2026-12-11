import { TemplateIcons } from './icons.js';

export const RequestPreviewTemplate = `
    <div id="request-preview-modal" class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="request-preview-title">
        <div class="settings-content">
            <div class="settings-header">
                <h3 id="request-preview-title" data-i18n="requestPreviewTitle">Request preview</h3>
                <div class="settings-header-actions">
                    <button id="request-preview-copy" class="btn-secondary" type="button" data-i18n="copy" disabled>Copy</button>
                    <button id="request-preview-close" class="icon-btn small" type="button" data-i18n-title="close" title="Close">${TemplateIcons.CLOSE}</button>
                </div>
            </div>
            <div class="settings-body">
                <p data-i18n="requestPreviewNote">Snapshot of the current request. Sending later rebuilds it.</p>
                <div id="request-preview-status" role="status" aria-live="polite"></div>
                <label class="setting-label" for="request-preview-content" data-i18n="requestPreviewContent">Request content</label>
                <textarea id="request-preview-content" class="settings-input settings-full-input" rows="16" readonly spellcheck="false"></textarea>
            </div>
        </div>
    </div>
`;
