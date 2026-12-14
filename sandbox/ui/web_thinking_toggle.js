import { getModelProvider } from './model_options.js';
import {
    getWebThinkingFastLevel,
    normalizeWebThinkingLevelForModel,
    supportsWebThinking,
} from '../../shared/models/web_thinking.js';
import { t } from '../core/i18n.js';

function levelLabels(level) {
    if (level === 'medium') return [t('balancedThinking'), t('headerThinkingMediumTitle')];
    if (level === 'high') return [t('deepThinking'), t('headerThinkingHighTitle')];
    return [t('fastThinking'), t('headerThinkingLowFastTitle')];
}

function updateButtonTitle(button, level) {
    const [mode, title] = levelLabels(level);
    const label = button.querySelector('.thinking-label');
    if (label) label.textContent = mode;
    button.title = title;
    button.setAttribute('aria-label', `${mode} · ${t('headerThinkingToggleAria')}`);
    button.removeAttribute('aria-pressed');
}

export function syncWebThinkingToggle(button, settings = {}, model) {
    if (!button) return false;

    const shouldShow = getModelProvider(settings) === 'web' && supportsWebThinking(model);
    button.hidden = !shouldShow;
    if (!shouldShow) {
        button.classList.remove('is-fast');
        button.removeAttribute('data-thinking-level');
        button.removeAttribute('data-fast-thinking-level');
        button.setAttribute('aria-pressed', 'false');
        return false;
    }

    const level = normalizeWebThinkingLevelForModel(model, settings.webThinkingLevel);
    const fastLevel = getWebThinkingFastLevel(model);
    const isFast = level === fastLevel;

    button.classList.toggle('is-fast', isFast);
    button.dataset.thinkingLevel = level;
    button.dataset.fastThinkingLevel = fastLevel;
    updateButtonTitle(button, level);
    return true;
}
