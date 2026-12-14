// Injected into the extension's own new Gemini tab. Only interact with visible controls.
// Checking the selected radio again matters when Gemini opens an upgrade dialog instead.
export async function prepareWebComposer({ model, thinkingLevel, temporaryChat, accountIndex }) {
    const fresh = () =>
        window === window.top &&
        location.origin === 'https://gemini.google.com' &&
        (location.pathname.replace(/\/$/, '') === `/u/${accountIndex}/app` ||
            (accountIndex === '0' && /^\/app\/?$/.test(location.pathname))) &&
        !document.querySelector('user-query, model-response');
    const shown = (selector, root = document) =>
        Array.from(root.querySelectorAll(selector)).filter(
            (el) =>
                !el.closest('[inert], [hidden], [aria-hidden="true"]') &&
                (!el.checkVisibility ||
                    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
        );
    const first = (selector) => shown(selector)[0];
    const disabled = (el) =>
        el.matches(':disabled,[aria-disabled="true"]') ||
        el.querySelector('[fonticon="lock"], [data-mat-icon-name="lock"]');
    const text = (el) =>
        `${el.innerText || el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.trim();
    const selected = (el) =>
        el?.matches('[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"]');
    const wait = async (condition, duration = 2200) => {
        const limit = Date.now() + duration;
        do {
            if (!fresh()) return null;
            const result = condition();
            if (result) return result;
            await new Promise((resolve) => setTimeout(resolve, 100));
        } while (Date.now() < limit);
        return null;
    };
    const picker = () =>
        first('button[data-test-id="bard-mode-menu-button"], button.input-area-switch');
    const editor = () => first('[contenteditable="true"][role="textbox"]');
    const temporary = () =>
        first(
            '[data-test-id="temporary-chat-header"],temporary-chat-header,button[aria-pressed="true"][aria-label*="temporary chat" i],button[aria-pressed="true"][aria-label*="临时对话"],button[aria-pressed="true"][aria-label*="临时聊天"]'
        ) ||
        shown('button[aria-label]').find((el) =>
            /^(exit temporary chat|turn off temporary chat|退出临时对话|关闭临时对话)/i.test(
                el.getAttribute('aria-label')
            )
        );
    if (!(await wait(() => editor() && picker(), 15000))) return 'page';
    if (editor().textContent.trim()) return 'draft';
    if (temporaryChat && !temporary()) {
        const toggle = shown('button[aria-label], button[title]').find((el) =>
            /^(?:(?:start|open|turn on) (?:a )?)?temporary chat$|^(?:开启|打开|发起|开始)?临时(?:对话|聊天)$/i.test(
                (el.getAttribute('aria-label') || el.title).trim()
            )
        );
        if (!toggle || disabled(toggle)) return 'temporary';
        toggle.click();
        if (!(await wait(() => temporary() && picker() && editor(), 5000))) return 'temporary';
    }
    const match = {
        auto: /\bauto\b|自动|自動/i,
        hydrogen: /\bhydrogen\b/i,
        neon: /\bneon\b/i,
        carbon: /\bcarbon\b/i,
    }[model];
    if (!match) return 'model';
    const options = () => shown('[role="menuitemradio"],[role="option"]');
    const current = () => options().find((el) => match.test(text(el)));
    async function openMenu() {
        if (!current() && picker()?.getAttribute('aria-expanded') !== 'true') picker()?.click();
        return await wait(current);
    }
    const row = await openMenu();
    if (!row) return 'model';
    if (disabled(row)) return 'locked';
    if (!selected(row)) row.click();
    const levelPatterns = {
        low: /^(?:low|低|低级|低階)$/i,
        medium: /^(?:medium|中|中等|中级|中階)$/i,
        high: /^(?:high|高|高级|高階)$/i,
    };
    const level = levelPatterns[thinkingLevel];
    const levelRow = () =>
        shown('[role="menuitemradio"],[role="radio"],[role="option"],button[aria-pressed]').find(
            (el) => {
                const label = (
                    el.querySelector('.label')?.textContent ||
                    el.innerText ||
                    el.textContent ||
                    el.getAttribute('aria-label') ||
                    ''
                )
                    .trim()
                    .split('\n')[0]
                    .trim();
                return level?.test(label);
            }
        );
    const closeMenu = async () => {
        if (!current() && picker()?.getAttribute('aria-expanded') !== 'true') return true;
        const target = current() || picker();
        target?.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        if (await wait(() => !current() && picker()?.getAttribute('aria-expanded') !== 'true', 360))
            return true;
        if (picker()?.getAttribute('aria-expanded') === 'true') picker().click();
        return wait(() => !current() && picker()?.getAttribute('aria-expanded') !== 'true');
    };
    if (model !== 'auto') {
        if (!level) return 'thinking';
        await wait(() => levelRow() || !current() || selected(current()), 1200);
        if (!levelRow()) {
            const chosen = await openMenu();
            if (!chosen || disabled(chosen)) return 'model';
            if (!levelRow()) {
                const thinkingButton = shown('button[aria-label],[role="menuitem"]').find((el) =>
                    /^(?:thinking level|思考级别|思考深度)/i.test(text(el))
                );
                if (thinkingButton && !disabled(thinkingButton)) thinkingButton.click();
                else if (
                    chosen.getAttribute('aria-haspopup') === 'menu' ||
                    chosen.getAttribute('aria-haspopup') === 'true'
                )
                    chosen.click();
            }
        }
        const desired = await wait(levelRow);
        if (!desired || disabled(desired)) return 'thinking';
        if (!selected(desired)) {
            desired.click();
            if (!(await wait(() => selected(levelRow()) || !levelRow()))) return 'thinking';
        }
    }
    // Re-open after a change. A closed menu alone does not prove that Gemini accepted it.
    if (!(await wait(() => selected(current()) || !current()))) return 'model';
    const confirmed = await openMenu();
    if (!confirmed || disabled(confirmed) || !selected(confirmed)) return 'model';
    if (model !== 'auto') {
        const labels = [text(confirmed), text(picker())]
            .join('\n')
            .split(/[\n·,，:：]/)
            .map((item) => item.trim());
        if (!selected(levelRow()) && !labels.some((label) => level.test(label))) {
            const toggle = shown('button[aria-label],[role="menuitem"]').find((el) =>
                /^(?:thinking level|思考级别|思考深度)/i.test(text(el))
            );
            if (toggle && !disabled(toggle)) toggle.click();
            else if (['menu', 'true'].includes(confirmed.getAttribute('aria-haspopup')))
                confirmed.click();
            if (!(await wait(() => selected(levelRow())))) return 'thinking';
        }
    }
    if (!(await closeMenu()) || !fresh() || !editor()) return 'page';
    if (temporaryChat && !temporary()) return 'temporary';
    // Keep references in the isolated world only, for a final, synchronous check at send time.
    globalThis.geminiNexusComposer = {
        editor: editor(),
        picker: picker(),
        label: text(picker()),
        temporary: temporaryChat ? temporary() : null,
    };
    return 'ready';
}

export function stageWebPrompt(prompt) {
    const state = globalThis.geminiNexusComposer;
    if (!state?.editor?.isConnected || state.editor.textContent.trim()) return false;
    const editor = state.editor;
    editor.focus({ preventScroll: true });
    if (prompt && !document.execCommand('insertText', false, prompt)) return false;
    const normalize = (value) =>
        value
            .replace(/[\r\n]/g, '')
            .replace(/\u00a0/g, ' ')
            .trim();
    if (normalize(editor.textContent) !== normalize(prompt)) return false;
    state.draft = editor.textContent;
    return true;
}

export function submitWebPrompt() {
    const state = globalThis.geminiNexusComposer;
    if (
        !state ||
        !state.editor.isConnected ||
        !state.picker.isConnected ||
        document.querySelector('user-query,model-response') ||
        state.draft !== state.editor.textContent
    )
        return 'draft';
    const picker = state.picker;
    if (
        `${picker.innerText || picker.textContent || ''} ${picker.getAttribute('aria-label') || ''}`.trim() !==
        state.label
    )
        return 'model';
    if (
        state.temporary &&
        (!state.temporary.isConnected ||
            state.temporary.matches('[aria-pressed="false"], [hidden]') ||
            state.temporary.checkVisibility?.() === false)
    )
        return 'temporary';
    const root =
        state.editor.closest('input-area-v2,input-area,.input-area-container,form') || document;
    const send = Array.from(
        root.querySelectorAll(
            'button[aria-label="Send message" i],button[aria-label="发送"],button[data-test-id="send-button"],button.send-button'
        )
    ).find(
        (el) =>
            !el.matches(':disabled,[aria-disabled="true"],[hidden]') &&
            el.checkVisibility?.() !== false
    );
    if (!send) return 'wait';
    delete globalThis.geminiNexusComposer;
    send.click();
    return 'sent';
}
