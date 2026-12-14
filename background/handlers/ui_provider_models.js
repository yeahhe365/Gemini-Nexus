import { respondWithUiTask } from './ui_async.js';
import { DEFAULT_OFFICIAL_BASE_URL, supportsModelList } from '../../shared/config/constants.js';
import {
    getDedicatedApiHeaders,
    getDedicatedApiProviderConfig,
} from '../../shared/settings/dedicated_providers.js';

const REQUEST_TIMEOUT_MS = 15000;
const MAX_PAGES = 20;
const MAX_MODELS = 5000;
const ERRORS = {
    unsupported: 'Provider model list is not available.',
    missingKey: 'API Key is missing.',
    invalidUrl: 'Check the provider Base URL.',
    timeout: 'Model list request timed out.',
    network: 'Unable to reach the model provider.',
    invalidResponse: 'Invalid or incomplete model list.',
    empty: 'No chat models returned.',
};

class ModelListError extends Error {
    constructor(code, status) {
        super(code === 'http' ? `HTTP ${status}` : ERRORS[code]);
        this.code = code;
    }
}

function getModelListUrl(provider, baseUrl) {
    const config = getDedicatedApiProviderConfig(provider);
    const custom = String(baseUrl || '').trim();
    const endpoint = custom || (provider === 'official' ? DEFAULT_OFFICIAL_BASE_URL : '');
    const raw = endpoint ? `${endpoint.replace(/\/+$/, '')}/models` : config?.modelListUrl;
    let url;
    try {
        url = new URL(raw);
    } catch {
        throw new ModelListError('invalidUrl');
    }
    if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new ModelListError('invalidUrl');
    }
    if (provider === 'official') url.searchParams.set('pageSize', '500');
    if (provider === 'anthropic') url.searchParams.set('limit', '500');
    return url;
}

function getHeaders(provider, apiKey, baseUrl) {
    const headers = { Accept: 'application/json', ...getDedicatedApiHeaders(provider) };
    let key = String(apiKey || '').trim();
    if (provider === 'official')
        key = key
            .split(/[,\r\n]/)
            .map((value) => value.trim())
            .find(Boolean);
    if (!key && !['openai', 'openrouter'].includes(provider))
        throw new ModelListError('missingKey');
    if (provider === 'official') {
        headers['x-goog-api-key'] = key;
    } else if (provider === 'anthropic') {
        headers['x-api-key'] = key;
        headers['anthropic-version'] =
            baseUrl.origin === 'https://api.anthropic.com' ? '2026-10-21' : '2023-06-01';
    } else if (key) {
        headers.Authorization = `Bearer ${key}`;
    }
    return headers;
}

// Some /models responses include only IDs. Exclude known non-chat families while
// keeping user-defined deployment IDs and models with explicit text capabilities.
const NON_CHAT =
    /(?:^|[-_/:.])(?:embeddings?|embed|rerank(?:er)?|moderation|whisper|realtime|audio|transcribe|tts|dall-e|sora|imagen|lyria|veo|nano-banana|babbage|davinci)(?:$|[-_/:.])/i;
function chatModelId(provider, item) {
    const raw = typeof item === 'string' ? item : provider === 'official' ? item?.name : item?.id;
    if (typeof raw !== 'string') return '';
    const id = provider === 'official' ? raw.trim().replace(/^models\//, '') : raw.trim();
    if (!id || id.length > 512 || /[,<>?#\u0000-\u001f\u007f]/.test(id)) return '';
    if (item?.lifecycle === 'retired') return '';
    if (provider === 'official') {
        const methods = item?.supportedGenerationMethods;
        if (!Array.isArray(methods) || !methods.includes('generateContent')) return '';
        if (/(?:^|-)(?:image|live)(?:-|$)/i.test(id)) return '';
    }
    const capabilities = item?.architecture || item;
    const inputs = capabilities?.input_modalities;
    const outputs = capabilities?.output_modalities;
    if (Array.isArray(inputs) && !inputs.includes('text')) return '';
    if (Array.isArray(outputs)) return outputs.includes('text') ? id : '';
    if (NON_CHAT.test(id) || /(?:^|\/)gpt-image(?:-|$)/i.test(id)) return '';
    return id;
}

function nextCursor(provider, page) {
    if (provider === 'official') return page?.nextPageToken || '';
    if (provider === 'anthropic' && page?.has_more) {
        if (!page.last_id) throw new ModelListError('invalidResponse');
        return page.last_id;
    }
    return '';
}

async function listModels(provider, request) {
    if (!supportsModelList(provider)) throw new ModelListError('unsupported');
    const url = getModelListUrl(provider, request.baseUrl);
    const headers = getHeaders(provider, request.apiKey, url);
    const models = new Set();
    const cursors = new Set();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        while (true) {
            const response = await fetch(url.href, {
                method: 'GET',
                headers,
                signal: controller.signal,
                redirect: 'error',
                credentials: 'omit',
                cache: 'no-store',
            });
            if (!response.ok) throw new ModelListError('http', response.status);
            const page = await response.json();
            const items = provider === 'official' ? page?.models : (page?.data ?? page);
            if (!Array.isArray(items)) throw new ModelListError('invalidResponse');
            for (const item of items) {
                const model = chatModelId(provider, item);
                if (model) models.add(model);
                if (models.size > MAX_MODELS) throw new ModelListError('invalidResponse');
            }
            const cursor = nextCursor(provider, page);
            if (!cursor) break;
            if (
                typeof cursor !== 'string' ||
                cursors.has(cursor) ||
                cursors.size >= MAX_PAGES - 1
            ) {
                throw new ModelListError('invalidResponse');
            }
            cursors.add(cursor);
            url.searchParams.set(provider === 'official' ? 'pageToken' : 'after_id', cursor);
        }
    } catch (error) {
        if (controller.signal.aborted) throw new ModelListError('timeout');
        if (error instanceof SyntaxError) throw new ModelListError('invalidResponse');
        throw error;
    } finally {
        clearTimeout(timer);
    }
    if (!models.size) throw new ModelListError('empty');
    return [...models];
}

export function handleProviderModelList(request, sendResponse) {
    const provider = String(request.provider || '').trim();
    const result = { action: 'PROVIDER_MODELS_RESULT', provider, requestId: request.requestId };
    respondWithUiTask(
        sendResponse,
        async () => {
            const models = await listModels(provider, request);
            return { ...result, ok: true, models, modelText: models.join(', ') };
        },
        {
            // Never pass through fetch exceptions, raw provider errors, or request URLs.
            errorResponse: (error) => ({
                ...result,
                ok: false,
                models: [],
                modelText: '',
                errorCode: error instanceof ModelListError ? error.code : 'network',
                error: error instanceof ModelListError ? error.message : ERRORS.network,
            }),
        }
    );
}
