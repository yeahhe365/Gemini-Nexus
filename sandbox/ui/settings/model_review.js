import { formatT, t } from '../../core/i18n.js';
import { modelIcon } from '../model_icon.js';

// A cross-provider choice is a form draft. Never change the running chat or
// the stored connection until the user approves the provider in Settings.
export class ModelReview {
    constructor(connection) {
        this.connection = connection;
        this.notice = document.getElementById('model-review');
        this.target = null;
        connection.elements.providerSelect?.addEventListener('change', () => this.render());
        const panel = this.notice?.closest('.settings-section');
        panel?.addEventListener('input', () => this.render());
        panel?.addEventListener('change', () => this.render());
        panel?.addEventListener('click', () => this.render());
        document.addEventListener('gemini-language-changed', () => this.render());
    }

    reset() {
        this.target = null;
        this.render();
    }

    start(target) {
        const { provider, model } = target;
        const { providerSelect } = this.connection.elements;
        providerSelect.value = provider;
        if (providerSelect.value !== provider) return;
        providerSelect.dispatchEvent(new Event('change', { bubbles: true }));
        this.target = target;
        const form = this.connection.modelEditor.form;
        if (form) {
            const ids = form.input.value
                .split(',')
                .map((id) => id.trim())
                .filter(Boolean);
            if (!ids.includes(model)) this.connection.modelEditor.edit([...ids, model].join(', '));
        }
        this.render();
        const field = form?.apiKey && !form.apiKey.value ? form.apiKey : providerSelect;
        field.focus({ preventScroll: true });
    }

    render() {
        if (!this.notice) return;
        const { target, connection, notice } = this;
        const visible =
            target &&
            connection.activeProvider === target.provider &&
            (target.provider === 'web' ||
                connection.modelEditor.form?.input.value
                    .split(',')
                    .some((id) => id.trim() === target.model));
        notice.hidden = !visible;
        if (!visible) return;
        const title = formatT('pendingModelTitle', { name: target.label });
        const note = target.provider === 'web' ? t('pendingWebNote') : t('pendingApiNote');
        if (
            notice.querySelector('strong').textContent === title &&
            notice.querySelector('small').textContent === note
        )
            return;
        notice.querySelector('strong').textContent = title;
        notice.querySelector('small').textContent = note;
        notice
            .querySelector('.model-review-icon')
            .replaceChildren(modelIcon(target.provider, target.model));
    }
}
