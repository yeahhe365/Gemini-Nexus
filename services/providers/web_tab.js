import {
    createWebModelOptions,
    normalizeWebModel,
    getSupportedWebModelValues,
} from '../../shared/models/web_models.js';
import { normalizeWebThinkingLevelForModel } from '../../shared/models/web_thinking.js';
import {
    prepareWebComposer,
    stageWebPrompt,
    submitWebPrompt,
} from './shared/web_visible_composer.js';
import { readVisibleGeminiReply } from './shared/web_visible_reply.js';
import { attachVisibleGeminiImages } from './shared/web_visible_media.js';
import { createWebTabScope } from './shared/web_tab_scope.js';
import { getUiLanguage } from '../../shared/i18n/ui_language.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function problem(reason, label, chatUrl, uiLanguage = 'en') {
    const messages = {
        locked: [
            `当前账号无法使用 ${label}，请在 Gemini 官网确认套餐和额度，或选择 Auto。`,
            `Your account cannot use ${label}. Check your plan and usage on Gemini or choose Auto.`,
        ],
        model: [
            `无法确认已选中 ${label}，消息未发送。请检查 Gemini 官网的模型菜单。`,
            `Could not confirm ${label} in the Gemini model menu. Message not sent.`,
        ],
        loading: [
            'Gemini 网页加载超时，消息未发送。请确认浏览器能正常打开 gemini.google.com。',
            'Gemini took too long to load. Check that you can open gemini.google.com. Message not sent.',
        ],
        unresponsive: [
            'Gemini 网页未响应，消息未发送。请检查官网能否正常使用。',
            'The Gemini page is not responding. Message not sent. Check that Gemini is working.',
        ],
        editor: [
            'Gemini 输入框未就绪，消息未发送。请在官网检查是否有弹窗遮挡输入框。',
            'The Gemini text box is not ready. Check for a dialog on Gemini. Message not sent.',
        ],
        menu: [
            'Gemini 模型菜单未就绪，消息未发送。请在官网检查能否打开和关闭模型菜单。',
            'The Gemini model menu is not ready. Check that it opens and closes on Gemini. Message not sent.',
        ],
        existing: [
            `Gemini 新对话中有未发送的内容，本次请求已停止。请<a href="${chatUrl}">打开 Gemini 新对话</a>，另存草稿并移走输入框里的文字和附件，再回来重试。`,
            `There is already a draft in the new Gemini chat. Nothing was sent. <a href="${chatUrl}">Open Gemini</a>, save the draft elsewhere, then remove the text and attachments from the input box and retry.`,
        ],
        write: [
            '未能将内容写入 Gemini 输入框，消息未发送。',
            'Could not enter the text in the Gemini text box. Message not sent.',
        ],
        send: [
            'Gemini 发送按钮未就绪，消息未发送。请在官网检查输入框下方的提示。',
            'The Gemini Send button is not ready. Check for notices below the text box. Message not sent.',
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
            'Gemini 未进入所选账号的新对话，消息未发送。请确认官网当前账号。',
            'Could not open a new chat for the selected account on Gemini. Message not sent.',
        ],
        attachment: [
            '未能确认全部图片上传完成，消息未发送。请检查图片或使用 Gemini API。',
            'Could not confirm all image uploads. Check the files or use Gemini API. Message not sent.',
        ],
        timeout: [
            '等待 Gemini 回答超时，请在官网检查对话后再决定是否重试。',
            'Gemini timed out. Check the conversation on Gemini before retrying.',
        ],
        translationChanged: [
            '已点击发送，但无法确认当前对话仍是本次翻译。请到 Gemini 查看结果，避免重复发送。',
            'Send was clicked, but the current chat could not be matched to this translation. Check Gemini before sending again.',
        ],
        changed: [
            'Gemini 请求窗口已关闭或更改。请先检查官网对话，避免重复发送。',
            'The Gemini request window changed or closed. Check Gemini before sending again.',
        ],
    };
    return new Error((messages[reason] || messages.changed)[uiLanguage === 'zh' ? 0 : 1]);
}

const ORIGIN = 'https://gemini.google.com';
const STALL_MS = 12000;
const RECOVERY_MS = 20000;
const POLL_MS = 420;
// A reply that is still streaming must not be cut off by the initial wait
// window: each new chunk buys another window, up to a hard cap.
const REPLY_WAIT_MS = 240000;
const MAX_REPLY_WAIT_MS = 15 * 60 * 1000;

// The in-page timers also pause if Chrome freezes the document. Never reissue
// a composer operation when its result is unknown, especially a Send click.
async function waitForComposer(action, signal, timeoutMs) {
    let timer, onAbort;
    const interrupted = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal?.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(
            () => reject(new DOMException('Gemini page stalled', 'TimeoutError')),
            timeoutMs
        );
    });
    try {
        return await Promise.race([action, interrupted]);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

// A frozen renderer may never settle executeScript. Keep one outstanding read per
// tab and let the caller check cancellation, deadlines and the other tab meanwhile.
function createReplyPoll(read) {
    let pending,
        waiting = false;
    return async (...args) => {
        if (waiting) return {};
        if (!pending) {
            waiting = true;
            pending = read(...args).finally(() => {
                waiting = false;
            });
            let timer;
            const tick = new Promise((resolve) => {
                timer = setTimeout(resolve, POLL_MS);
            });
            try {
                await Promise.race([pending, tick]);
            } finally {
                clearTimeout(timer);
            }
            if (waiting) return {};
        }
        const result = pending;
        pending = null;
        return result;
    };
}

function isSavedChat(path, accountIndex) {
    const route = typeof path === 'string' && path.match(/^\/(?:u\/(\d+)\/)?app\/[\w-]+$/);
    return Boolean(route && (route[1] || '0') === accountIndex);
}

// The renderer may freeze before its first reply. The committed tab URL is
// only a candidate until the saved page also confirms the exact question.
async function savedTabPath(page, accountIndex) {
    const tab = await page.inspect();
    if (!tab || page.viewed || tab.pendingUrl || !URL.canParse(tab.url)) return null;
    const url = new URL(tab.url);
    const path = url.pathname.replace(/\/$/, '');
    if (
        url.origin !== ORIGIN ||
        url.searchParams.has('authuser') ||
        !isSavedChat(path, accountIndex)
    )
        return null;
    return path;
}

async function rememberModels(accountIndex, availability) {
    if (!availability) return;
    const models = {};
    for (const name of getSupportedWebModelValues()) {
        if (typeof availability[name] === 'boolean') models[name] = availability[name];
    }
    if (!Object.keys(models).length) return;
    try {
        await chrome.storage.local.set({
            geminiWebModelAvailability: { accountIndex, checkedAt: Date.now(), models },
        });
    } catch {
        // A picker hint must never prevent the live menu check or the request.
    }
}

// No composer operations are allowed here. Failed navigation or a slow second
// document leaves the original request running. A mismatched turn fails closed.
async function readSavedChat(page, expected) {
    const tab = await page.inspect();
    if (!tab || page.viewed) return { stop: true };
    if (tab.pendingUrl || !tab.url || tab.url === 'about:blank') return {};
    const current = new URL(tab.url);
    if (current.origin !== ORIGIN || current.pathname.replace(/\/$/, '') !== expected.path)
        return { stop: true };
    const reply = await page.run(readVisibleGeminiReply, expected);
    if (page.viewed) return { stop: true };
    if (reply === null || (reply?.path && reply.path !== expected.path)) return { mismatch: true };
    if (reply?.error || reply?.temporary || reply?.hasImage) return { stop: true };
    if (reply?.path === expected.path && reply.done && reply.text) return { text: reply.text };
    return {};
}

function answer(text, images = []) {
    return { text, thoughts: null, images, hasGeneratedImagePlaceholder: Boolean(images.length) };
}

// An unavailable choice never triggers a retry with another model, account or API.
export async function sendWebTabMessage(
    prompt,
    {
        model,
        accountIndex = '0',
        temporaryChat = false,
        selectionTranslation = false,
        thinkingLevel,
        files = [],
        signal,
        onUpdate,
        onProgress,
    }
) {
    const uiLanguage = await getUiLanguage();
    const value = normalizeWebModel(model);
    const entry = createWebModelOptions().find((item) => item.value === value);
    if (!entry) throw problem('model', value, '', uiLanguage);
    if (!/^\d+$/.test(String(accountIndex))) throw problem('page', '', '', uiLanguage);
    const index = String(accountIndex);
    const language = uiLanguage === 'zh' ? 'zh-CN' : 'en';
    const url = `${ORIGIN}/u/${index}/app?hl=${language}`;
    const fail = (reason) => problem(reason, entry.label, url, uiLanguage);
    const textOnly = !files.length && Boolean(prompt?.trim());
    const translation = selectionTranslation && textOnly;
    let page;
    let path = null;
    let sendState = 'pending';
    const chatUrl = (route = path) => `${ORIGIN}${route}?hl=${language}`;
    const changed = () =>
        fail(sendState === 'sent' && translation ? 'translationChanged' : 'changed');
    // The user may restore the minimized window to watch the request. Every write
    // is still verified against the draft and model before it happens, and a
    // restored window is left open instead of being closed afterwards.
    const check = () => {
        signal?.throwIfAborted();
    };
    let heartbeat, currentStage;
    const progress = (stage) => {
        if (!onProgress || currentStage === stage) return;
        currentStage = stage;
        clearInterval(heartbeat);
        const report = () => {
            if (!signal?.aborted) onProgress(stage);
        };
        report();
        heartbeat = setInterval(report, 45000);
    };
    const run = async (func, ...args) => {
        check(func);
        // If the document disappears during a click, acceptance is unknown. Only
        // an explicit pre-click status from submitWebPrompt makes a retry safe.
        if (func === submitWebPrompt) sendState = 'uncertain';
        let result;
        try {
            const action = page.run(func, ...args);
            if (func === readVisibleGeminiReply) return await action;
            const timeout =
                func === prepareWebComposer
                    ? 90000
                    : func === attachVisibleGeminiImages
                      ? 40000
                      : 12000;
            result = await waitForComposer(action, signal, timeout);
        } catch (error) {
            check(func);
            if (error?.name === 'TimeoutError' && sendState === 'pending')
                throw fail('unresponsive');
            throw changed();
        }
        if (func === submitWebPrompt && typeof result === 'string' && result !== 'sent')
            sendState = 'pending';
        check(func);
        return result;
    };
    const runWhenReady = async (func, expected, ...args) => {
        const deadline = Date.now() + 12000;
        for (;;) {
            const status = await run(func, ...args);
            if (status === expected) return;
            if (!['editor', 'menu', 'send'].includes(status) || Date.now() >= deadline)
                throw fail(status);
            await delay(200);
        }
    };
    check();
    const scope = createWebTabScope(signal);
    try {
        progress('loading');
        page = await scope.open(url);
        const deadline = Date.now() + 30000;
        for (;;) {
            check();
            const tab = await page.inspect();
            if (!tab) throw fail('changed');
            if (!tab.pendingUrl && tab.url && tab.url !== 'about:blank') {
                const current = new URL(tab.url);
                const route = current.pathname.replace(/\/$/, '');
                if (
                    current.origin === ORIGIN &&
                    (route === `/u/${index}/app` || (index === '0' && route === '/app'))
                ) {
                    page.path = route;
                    break;
                }
                if (tab.status === 'complete') throw fail('page');
            }
            if (Date.now() >= deadline) throw fail('loading');
            await delay(180);
        }
        progress('preparing');
        const prepared = await run(prepareWebComposer, {
            model: value,
            accountIndex: index,
            temporaryChat,
            captureAvailability: true,
            thinkingLevel:
                value === 'auto' ? null : normalizeWebThinkingLevelForModel(value, thinkingLevel),
        });
        if (prepared?.temporary) temporaryChat = true;
        await rememberModels(index, prepared?.availability);
        const status = prepared?.status ?? prepared;
        if (status !== 'ready') throw fail(status);
        progress('sending');
        await runWhenReady(stageWebPrompt, 'staged', prompt);
        if (files.length && !(await run(attachVisibleGeminiImages, files)))
            throw fail('attachment');
        await runWhenReady(submitWebPrompt, 'sent');
        sendState = 'sent';
        progress('generating');
        let lastText = '';
        let advancedAt = Date.now();
        let end = advancedAt + REPLY_WAIT_MS;
        const hardEnd = advancedAt + MAX_REPLY_WAIT_MS;
        let canRecover = textOnly && !temporaryChat;
        let copy, copyDeadline, nextRead;
        const readOriginal = createReplyPoll(async () => {
            const verifyPrompt = translation && page.viewed;
            const expected = { accountIndex: index, path };
            if (verifyPrompt) expected.prompt = prompt;
            const reply = await run(readVisibleGeminiReply, expected);
            if (!reply) throw changed();
            return { reply, verifyPrompt };
        });
        const readCopy = createReplyPoll(readSavedChat);
        while (Date.now() < end) {
            await delay(POLL_MS);
            const { reply = {}, verifyPrompt } = await readOriginal();
            check(readVisibleGeminiReply);
            if (reply.path) {
                if (!isSavedChat(reply.path, index) || (path && path !== reply.path))
                    throw changed();
                path = page.path = reply.path;
            }
            // Activation can race the read. Verify the query on the next sample.
            if (translation && page.viewed && !verifyPrompt) continue;
            if (reply.temporary) temporaryChat = true;
            if (reply.error) throw new Error(reply.error);
            if (temporaryChat || reply.hasImage) canRecover = false;
            const advanced = reply.text && lastText !== reply.text;
            if (
                copy &&
                ((path && copy.path !== path) ||
                    advanced ||
                    reply.done ||
                    temporaryChat ||
                    reply.hasImage ||
                    page.viewed ||
                    copy.viewed ||
                    Date.now() >= copyDeadline)
            ) {
                await copy.close();
                copy = null;
                check(readVisibleGeminiReply);
                if (translation && page.viewed && !verifyPrompt) continue;
                progress(lastText || advanced ? 'reading' : 'generating');
            } else if (!lastText && (advanced || reply.done)) progress('reading');
            if (advanced) {
                advancedAt = Date.now();
                end = Math.min(hardEnd, Math.max(end, advancedAt + REPLY_WAIT_MS));
                lastText = reply.text;
                onUpdate?.(lastText, null);
            }
            if (reply.done) {
                const images = translation ? [] : reply.images || [];
                if (reply.text || images.length) return answer(reply.text || '', images);
                continue;
            }
            if (canRecover && !page.viewed && Date.now() - advancedAt >= STALL_MS) {
                const candidate = path || (await savedTabPath(page, index));
                check(readVisibleGeminiReply);
                if (!candidate || page.viewed) continue;
                canRecover = false;
                progress('recovering');
                copy = await scope.open(chatUrl(candidate)).catch(() => null);
                check(readVisibleGeminiReply);
                if (!copy) progress(lastText ? 'reading' : 'generating');
                nextRead = Date.now();
                copyDeadline = nextRead + RECOVERY_MS;
            }
            if (copy && !page.viewed && Date.now() >= nextRead) {
                nextRead = Date.now() + 1000;
                const saved = await readCopy(copy, {
                    accountIndex: index,
                    path: copy.path,
                    prompt,
                }).catch(() => ({ stop: true }));
                check(readVisibleGeminiReply);
                if (page.viewed || copy.viewed) continue;
                if (saved.mismatch) throw changed();
                if (saved.text && saved.text.startsWith(lastText)) {
                    if (!path) {
                        const current = await savedTabPath(page, index);
                        check(readVisibleGeminiReply);
                        if (page.viewed || copy.viewed) continue;
                        if (current !== copy.path) throw changed();
                        path = page.path = current;
                    }
                    progress('reading');
                    if (saved.text !== lastText) onUpdate?.(saved.text, null);
                    return answer(saved.text);
                }
                if (saved.stop || saved.text) {
                    await copy.close();
                    copy = null;
                    progress(lastText ? 'reading' : 'generating');
                }
            }
        }
        throw fail('timeout');
    } catch (error) {
        signal?.throwIfAborted();
        if (sendState !== 'pending') {
            error.webSent = true;
            const saved = path && !temporaryChat;
            const label =
                language === 'zh-CN'
                    ? saved
                        ? '查看 Gemini 原对话'
                        : '打开 Gemini'
                    : saved
                      ? 'View Gemini conversation'
                      : 'Open Gemini';
            error.message += ` <a href="${saved ? chatUrl() : url}">${label}</a>`;
        }
        throw error;
    } finally {
        clearInterval(heartbeat);
        await scope.dispose();
    }
}
