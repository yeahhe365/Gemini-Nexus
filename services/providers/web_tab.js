import { createWebModelOptions, normalizeWebModel } from '../../shared/models/web_models.js';
import { normalizeWebThinkingLevelForModel } from '../../shared/models/web_thinking.js';
import {
    prepareWebComposer,
    stageWebPrompt,
    submitWebPrompt,
} from './shared/web_visible_composer.js';
import { readVisibleGeminiReply } from './shared/web_visible_reply.js';
import { attachVisibleGeminiImages, readVisibleGeminiImages } from './shared/web_visible_media.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function problem(reason, label) {
    const messages = {
        locked: [
            `当前账号无法使用 ${label}，请在 Gemini 官网确认套餐和额度，或选择 Auto。`,
            `Your account cannot use ${label}. Check your plan and usage on Gemini or choose Auto.`,
        ],
        model: [
            `无法确认已选中 ${label}，消息未发送。请检查 Gemini 官网的模型菜单。`,
            `Could not confirm ${label} in the Gemini model menu. Message not sent.`,
        ],
        draft: [
            '网页草稿与待发送内容不符，已取消发送。',
            'The Gemini draft changed. Message not sent.',
        ],
        temporary: [
            '无法确认官网已开启临时对话，消息未发送。',
            'Could not confirm temporary chat on Gemini. Message not sent.',
        ],
        thinking: [
            '无法确认所选思考档位，消息未发送。请检查官网选项或选择 Auto。',
            'Could not confirm the thinking level. Check Gemini or choose Auto. Message not sent.',
        ],
        page: [
            '无法打开 Gemini 新对话，请检查官网访问权限和账号。',
            'Could not open a new chat. Check your account and access to gemini.google.com.',
        ],
        attachment: [
            '未能确认全部图片上传完成，消息未发送。请检查图片或使用 Gemini API。',
            'Could not confirm all image uploads. Check the files or use Gemini API. Message not sent.',
        ],
        timeout: [
            '等待 Gemini 回答超时，请在官网检查对话后再决定是否重试。',
            'Gemini timed out. Check the conversation on Gemini before retrying.',
        ],
        changed: [
            'Gemini 标签页已关闭或更改。请先检查官网对话，避免重复发送。',
            'The Gemini tab changed or closed. Check Gemini before sending again.',
        ],
    };
    return new Error(
        (messages[reason] || messages.page)[chrome.i18n?.getUILanguage?.().startsWith('zh') ? 0 : 1]
    );
}

// Use only a new tab and pin each operation to its original top-level document.
// An unavailable choice never triggers a retry with another model, account or API.
export async function sendWebTabMessage(
    prompt,
    {
        model,
        accountIndex = '0',
        temporaryChat = false,
        thinkingLevel,
        files = [],
        signal,
        onUpdate,
    }
) {
    const value = normalizeWebModel(model);
    const entry = createWebModelOptions().find((item) => item.value === value);
    if (!entry || !/^\d+$/.test(String(accountIndex))) throw problem('page');
    const fail = (reason) => problem(reason, entry.label);
    const index = String(accountIndex);
    const language = chrome.i18n?.getUILanguage?.().startsWith('zh') ? 'zh-CN' : 'en';
    const url = `https://gemini.google.com/u/${index}/app?hl=${language}`;
    let seenByUser = false;
    const check = () => {
        signal?.throwIfAborted();
        if (seenByUser) throw fail('changed');
    };
    check();
    const { id: tabId } = await chrome.tabs.create({ url, active: false });
    let documentId;
    const watch = (event) => {
        if (event.tabId === tabId) seenByUser = true;
    };
    chrome.tabs.onActivated.addListener(watch);
    const closeOwnedTab = async () => {
        if (seenByUser) return;
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab || tab.active || seenByUser || (tab.pendingUrl && tab.pendingUrl !== url)) return;
        if (
            tab.url &&
            tab.url !== 'about:blank' &&
            !/^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app(?:[/?#]|$)/.test(tab.url)
        )
            return;
        await chrome.tabs.remove(tabId).catch(() => {});
    };
    let closing;
    const close = () => (closing ??= closeOwnedTab());
    const cancel = () => void close();
    signal?.addEventListener('abort', cancel, { once: true });
    const run = async (func, ...args) => {
        check();
        const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] };
        let result;
        try {
            [result] = await chrome.scripting.executeScript({ target, func, args });
        } catch {
            check();
            throw fail('changed');
        }
        check();
        if (!result?.documentId || result.error || (documentId && result.documentId !== documentId))
            throw fail('changed');
        documentId = result.documentId;
        return result.result;
    };
    try {
        const deadline = Date.now() + 30000;
        for (;;) {
            check();
            const tab = await chrome.tabs.get(tabId).catch(() => null);
            if (!tab || tab.active) throw fail('changed');
            if (
                tab.status === 'complete' &&
                !tab.pendingUrl &&
                tab.url &&
                tab.url !== 'about:blank'
            ) {
                const page = new URL(tab.url);
                if (
                    page.origin !== 'https://gemini.google.com' ||
                    ![`/u/${index}/app`, ...(index === '0' ? ['/app'] : [])].includes(
                        page.pathname.replace(/\/$/, '')
                    )
                )
                    throw fail('page');
                break;
            }
            if (Date.now() > deadline) throw fail('page');
            await delay(180);
        }
        const status = await run(prepareWebComposer, {
            model: value,
            accountIndex: index,
            temporaryChat,
            thinkingLevel:
                value === 'auto' ? null : normalizeWebThinkingLevelForModel(value, thinkingLevel),
        });
        if (status !== 'ready') throw fail(status);
        if (!(await run(stageWebPrompt, prompt))) throw fail('draft');
        if (files.length && !(await run(attachVisibleGeminiImages, files)))
            throw fail('attachment');
        const readyUntil = Date.now() + 5000;
        for (;;) {
            const result = await run(submitWebPrompt);
            if (result === 'sent') break;
            if (result !== 'wait' || Date.now() > readyUntil) throw fail(result);
            await delay(150);
        }
        let lastText = '';
        const end = Date.now() + 240000;
        while (Date.now() < end) {
            await delay(420);
            const reply = await run(readVisibleGeminiReply);
            if (!reply) throw fail('changed');
            if (reply.error) throw new Error(reply.error);
            if (reply.text && lastText !== reply.text) {
                lastText = reply.text;
                onUpdate?.(lastText, null);
            }
            if (reply.done) {
                const images = await run(readVisibleGeminiImages);
                if (reply.text || images?.length)
                    return {
                        text: reply.text || '',
                        thoughts: null,
                        images: images || [],
                        hasGeneratedImagePlaceholder: Boolean(images?.length),
                    };
            }
        }
        throw fail('timeout');
    } finally {
        signal?.removeEventListener('abort', cancel);
        await close();
        chrome.tabs.onActivated.removeListener(watch);
    }
}
