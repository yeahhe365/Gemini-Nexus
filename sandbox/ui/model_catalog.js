import { DEDICATED_API_PROVIDER_IDS, DEFAULT_OPENAI_MODEL } from '../../shared/config/constants.js';
import { createModelOptions } from './model_options.js';
import { t } from '../core/i18n.js';

const providerKeys = {
    official: 'providerOfficial',
    web: 'providerWeb',
    openai: 'providerOpenAI',
    openai_official: 'providerOpenAIOfficial',
    openrouter: 'providerOpenRouter',
    anthropic: 'providerAnthropic',
    deepseek: 'providerDeepSeek',
    dashscope: 'providerDashScope',
    zhipu: 'providerZhipu',
};
const aliases = {
    web: 'gemini web 网页版 谷歌',
    official: 'gemini google 谷歌',
    openai_official: 'openai 官方',
    anthropic: 'claude anthropic',
    openrouter: 'openrouter',
    deepseek: 'deepseek 深度求索',
    dashscope: 'qwen dashscope 通义 千问 阿里',
    zhipu: 'zhipu glm 智谱',
    openai: 'openai compatible 兼容',
};

export function webModelHint(value) {
    if (value === 'auto') return t('webAutoHint');
    if (value === 'hydrogen') return t('webHydrogenHint');
    if (value === 'neon') return t('webNeonHint');
    if (value === 'carbon') return t('webCarbonHint');
    return '';
}

export function modelProviderName(provider) {
    return t(providerKeys[provider] || 'connectionProvider');
}

// Only retain model identifiers and labels. The picker never needs connection credentials.
export function modelCatalog(settings = {}) {
    const rows = [];
    for (const provider of ['web', 'official', ...DEDICATED_API_PROVIDER_IDS, 'openai']) {
        const seen = new Set();
        const configured = createModelOptions({ ...settings, provider });
        const presets = provider === 'openai' ? [] : createModelOptions({ provider });
        for (const { value, label } of [...configured, ...presets]) {
            if (seen.has(value) || value === DEFAULT_OPENAI_MODEL) continue;
            seen.add(value);
            rows.push({ provider, value, label });
        }
    }
    return rows;
}

function normalize(text) {
    return text
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s_\-./]+/g, '');
}

export function filterModelCatalog(rows, query) {
    const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
    if (!terms.length) return rows;
    return rows.filter(({ provider, value, label }) => {
        const details =
            provider === 'web'
                ? `${webModelHint(value)} ${value === 'auto' ? '自动选择' : ''}`
                : value;
        const text = normalize(
            `${aliases[provider] || ''} ${modelProviderName(provider)} ${label} ${details}`
        );
        return terms.every((term) => text.includes(term));
    });
}
