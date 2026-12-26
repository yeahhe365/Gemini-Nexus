// Injected into the extension's own new Gemini tab. Only interact with visible controls.
// Checking the selected radio again matters when Gemini opens an upgrade dialog instead.
export async function prepareWebComposer({
    model,
    thinkingLevel,
    temporaryChat,
    accountIndex,
    captureAvailability = false,
}) {
    delete globalThis.geminiNexusComposer;
    const fresh = () =>
        window === window.top &&
        location.origin === 'https://gemini.google.com' &&
        (location.pathname.replace(/\/$/, '') === `/u/${accountIndex}/app` ||
            (accountIndex === '0' && /^\/app\/?$/.test(location.pathname))) &&
        !document.querySelector(
            'user-query, model-response, [data-test-id="user-query"], [data-test-id="model-response"]'
        );
    // Gemini's menu keeps its opening style (opacity 0) until the next animation
    // frame. A hidden tab never runs one, so an open menu there is judged by
    // visibility alone instead of being filtered out as invisible.
    const shown = (selector, scope = document) =>
        Array.from(scope.querySelectorAll(selector)).filter(
            (el) =>
                !el.closest('[inert], [hidden], [aria-hidden="true"]') &&
                (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }))
        );
    const unique = (selector) => {
        const controls = shown(selector);
        return controls.length === 1 ? controls[0] : null;
    };
    const locked = (el) => el.querySelector('[fonticon="lock"], [data-mat-icon-name="lock"]');
    const disabled = (el) => el.matches(':disabled,[aria-disabled="true"]') || locked(el);
    const text = (el) =>
        `${el.innerText || el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.trim();
    const selected = (el) =>
        el?.matches('[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"]');
    const wait = async (condition, duration = 4500) => {
        const limit = Date.now() + duration;
        for (;;) {
            if (!fresh()) return null;
            const result = condition();
            // In a background tab the timer may wake up after the deadline.
            if (result || Date.now() >= limit) return result;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    };
    const picker = () =>
        unique('button[data-test-id="bard-mode-menu-button"], button.input-area-switch');
    const editor = () => {
        const field = unique('[contenteditable="true"][role="textbox"]');
        return field && !field.matches('[aria-disabled="true"],[aria-readonly="true"]')
            ? field
            : null;
    };
    const formFor = (field) =>
        field.closest('input-area-v2,input-area,.input-area-container,form') || field.parentElement;
    // Empty Quill paragraphs may contain whitespace. A blank class alone is
    // not enough: Gemini can restore a draft before it updates the class.
    const plain = (field) => !field.querySelector(':not(p,div,span,br),[contenteditable]');
    const blank = (field) => {
        if (!plain(field)) return false;
        const placeholder = field.matches('.ql-editor.ql-blank') ? /^[\s\u200b]*$/ : /^\s*$/;
        return placeholder.test(field.textContent);
    };
    const previews =
        'uploader-file-preview, [data-test-id="image-preview"], .attachment-preview-wrapper, .file-preview-container, .attachment-preview';
    const empty = (field) => blank(field) && !shown(previews, formFor(field)).length;
    const temporary = () =>
        shown(
            '[data-test-id="temporary-chat-header"],temporary-chat-header,button[aria-pressed="true"][aria-label*="temporary chat" i],button[aria-pressed="true"][aria-label*="临时对话"],button[aria-pressed="true"][aria-label*="临时聊天"]'
        )[0] ||
        shown('button[aria-label]').find((el) =>
            /^(exit temporary chat|turn off temporary chat|退出临时对话|关闭临时对话)/i.test(
                el.getAttribute('aria-label')
            )
        );
    const ready = () => {
        const button = picker();
        return button && !disabled(button) && editor();
    };
    const unavailable = () => (!fresh() ? 'page' : !editor() ? 'editor' : 'menu');
    if (!(await wait(ready, 20000))) return unavailable();
    // Give Gemini a moment to finish initialization on its own. Never clear
    // existing content, even when it resembles an earlier extension request.
    if (!(await wait(() => ready() && empty(editor()), 1000)))
        return fresh() && ready() ? 'existing' : unavailable();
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
    const modelNames = {
        auto: /\bauto\b|自动|自動/i,
        hydrogen: /\bhydrogen\b|\bhelium\b/i,
        neon: /\bneon\b/i,
        carbon: /\bcarbon\b/i,
    };
    const match = modelNames[model];
    if (!match) return 'model';
    const options = (scope) => shown('[role="menuitemradio"],[role="option"]', scope);
    // During a menu redraw the old and new rows can overlap. A mixed label
    // cannot confirm a model, even when the first match looks selected.
    const modelEntries = Object.entries(modelNames);
    const modelFor = (item) => {
        const label = text(item);
        const matches = modelEntries.filter(([, pattern]) => pattern.test(label));
        return matches.length === 1 ? matches[0][0] : null;
    };
    const current = () => {
        const rows = options().filter((item) => modelFor(item) === model);
        return rows.length === 1 ? rows[0] : null;
    };
    // Models this account cannot use are listed as locked upsell rows with
    // role="menuitem" and no aria-checked. They are reported, never clicked.
    const lockedOptions = (scope = document) => shown('[role="menuitem"]', scope);
    const lockedForModel = (scope = document) =>
        lockedOptions(scope).filter((item) => modelFor(item) === model);
    const availability = {};
    const finish = (status) =>
        Object.keys(availability).length ? { status, availability } : status;
    const readAvailability = (row) => {
        const scope = row?.closest('[role="menu"],[role="listbox"]') || document;
        const rows = new Map();
        for (const item of options(scope)) {
            const name = modelFor(item);
            if (!name) continue;
            rows.set(name, rows.has(name) ? null : item);
        }
        for (const [name, item] of rows) {
            if (!item) continue;
            // A disabled row can be temporary. Only the lock icon confirms a restriction.
            if (locked(item)) availability[name] = false;
            else if (!disabled(item)) availability[name] = true;
        }
        for (const item of lockedOptions(scope)) {
            const name = modelFor(item);
            if (name && !rows.has(name)) availability[name] = false;
        }
    };
    // During the exit animation the old rows can still look checked and clickable.
    const closing = () => picker()?.getAttribute('aria-expanded') === 'false' && current();
    async function openMenu() {
        // A picker can render before Gemini has attached its click handler, and a
        // hidden tab can paint the menu rows several seconds after the click.
        for (let attempt = 0; attempt < 3 && fresh(); attempt++) {
            // A closing menu can keep its rows while the exit animation is
            // stalled in a hidden tab. Give it a moment, then reopen anyway.
            if (closing()) await wait(() => !closing(), 600);
            const button = picker();
            if (button && button.getAttribute('aria-expanded') !== 'true') button.click();
            const row = await wait(() => !closing() && current());
            if (
                captureAvailability &&
                fresh() &&
                (row || picker()?.getAttribute('aria-expanded') === 'true')
            )
                readAvailability(row);
            if (row || options().length || lockedForModel().length) return row;
        }
        return null;
    }
    const row = await openMenu();
    if (!row) {
        if (lockedForModel().length === 1) return finish('locked');
        return finish(fresh() ? 'menu' : 'page');
    }
    if (disabled(row)) return finish('locked');
    const changingModel = !selected(row);
    if (changingModel) row.click();
    const levelPatterns = {
        low: /^(?:low|低|低级|低階)$/i,
        medium: /^(?:medium|中|中等|中级|中階)$/i,
        high: /^(?:high|高|高级|高階)$/i,
    };
    const level = levelPatterns[thinkingLevel];
    const knownLevels = Object.values(levelPatterns);
    const matchesLevel = (labels) => {
        const matches = knownLevels.filter((pattern) =>
            labels.some((label) => pattern.test(label))
        );
        return matches.length === 1 && matches[0] === level;
    };
    const levelRow = () => {
        if (closing()) return;
        const rows = shown(
            '[role="menuitemradio"],[role="radio"],[role="option"],button[aria-pressed]'
        ).filter((el) =>
            matchesLevel(
                [
                    el.querySelector('.label')?.textContent,
                    el.innerText || el.textContent,
                    el.getAttribute('aria-label'),
                ]
                    .filter(Boolean)
                    .map((label) => label.trim().split('\n')[0].trim())
            )
        );
        return rows.length === 1 ? rows[0] : null;
    };
    // The trigger is the source of truth: a base-ui popup can keep its rows
    // mounted while the exit animation is stalled in a hidden tab.
    const closed = () => picker()?.getAttribute('aria-expanded') !== 'true';
    const closeMenu = async () => {
        if (!current() && closed()) return true;
        const target = current() || picker();
        target?.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                code: 'Escape',
                bubbles: true,
                cancelable: true,
            })
        );
        if (await wait(closed, 360)) return true;
        picker()?.click();
        return wait(closed);
    };
    if (model !== 'auto') {
        if (!level) return finish('thinking');
        if (changingModel) await wait(() => levelRow() || !current(), 1200);
        if (!levelRow()) {
            const chosen = await openMenu();
            if (!chosen || disabled(chosen)) return finish('model');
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
        if (!desired || disabled(desired)) return finish('thinking');
        if (!selected(desired)) {
            desired.click();
            if (!(await wait(() => selected(levelRow()) || !levelRow()))) return finish('thinking');
        }
    }
    // Re-open after a change. A closed menu alone does not prove that Gemini accepted it.
    if (!(await wait(() => selected(current()) || !current()))) return finish('model');
    const confirmed = await openMenu();
    if (!confirmed || disabled(confirmed) || !selected(confirmed)) return finish('model');
    if (model !== 'auto') {
        const button = picker();
        if (!button) return finish('menu');
        const labels = [text(confirmed), text(button)]
            .join('\n')
            .split(/[\n·,，:：]/)
            .map((item) => item.trim());
        if (!selected(levelRow()) && !matchesLevel(labels)) {
            const toggle = shown('button[aria-label],[role="menuitem"]').find((el) =>
                /^(?:thinking level|思考级别|思考深度)/i.test(text(el))
            );
            if (toggle && !disabled(toggle)) toggle.click();
            else if (['menu', 'true'].includes(confirmed.getAttribute('aria-haspopup')))
                confirmed.click();
            if (!(await wait(() => selected(levelRow())))) return finish('thinking');
        }
    }
    if (!(await closeMenu())) return finish(fresh() ? 'menu' : 'page');
    // The menu can close before the new picker label has been painted.
    const confirmedPicker = () => {
        if (!ready()) return false;
        const label = text(picker());
        return (
            label &&
            (modelFor(picker()) === model ||
                !Object.values(modelNames).some((name) => name.test(label)))
        );
    };
    if (!(await wait(confirmedPicker))) return finish(fresh() && ready() ? 'model' : unavailable());
    if (temporaryChat && !temporary()) return finish('temporary');

    // These closures live only in our isolated world in the pinned document. Gemini
    // may replace either control between injections, even for an unchanged draft.
    const root = formFor(editor());
    const label = text(picker());
    const pickerInRoot = root.contains(picker());
    const inspect = () => {
        if (!fresh()) return { error: 'page' };
        if (temporaryChat && !temporary()) return { error: 'temporary' };
        const field = editor();
        const button = picker();
        if (!field) return { error: 'editor' };
        if (!button) return { error: 'menu' };
        if (!root.contains(field)) return { error: 'changed' };
        if (
            (pickerInRoot && !root.contains(button)) ||
            disabled(button) ||
            button.getAttribute('aria-expanded') === 'true' ||
            text(button) !== label
        )
            return { error: 'model' };
        return { field };
    };
    const attachments = () => shown(previews, root).filter((item) => !shown(previews, item).length);
    globalThis.geminiNexusComposer = { inspect, root, plain, blank, empty, attachments };
    if (captureAvailability && temporary())
        return { status: 'ready', availability, temporary: true };
    return finish('ready');
}

export async function stageWebPrompt(prompt) {
    const state = globalThis.geminiNexusComposer;
    if (!state) return 'changed';
    const { field, error } = state.inspect();
    if (error) return error;
    if (!state.empty(field)) return 'existing';
    const normalize = (value) => value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    const expected = normalize(prompt);
    if (expected) {
        field.focus({ preventScroll: true });
        const focused = state.inspect();
        if (focused.error) return focused.error;
        if (focused.field !== field || document.activeElement !== field) return 'editor';
        if (!state.empty(field)) return 'existing';
        const selection = window.getSelection();
        if (!selection) return 'editor';
        // Replace only verified empty markup, including multiple blank paragraphs.
        selection.selectAllChildren(field);
        if (!field.contains(selection.anchorNode) || !field.contains(selection.focusNode))
            return 'editor';
        if (expected.includes('\n')) {
            // Lexical stops insertText at the first line break and drops the
            // rest. A plain text paste is split into paragraphs, the same way
            // a manual paste is, so blank lines and trailing breaks survive.
            const data = new DataTransfer();
            data.setData('text/plain', expected);
            field.dispatchEvent(
                new ClipboardEvent('paste', {
                    clipboardData: data,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (!document.execCommand('insertText', false, expected)) return 'write';
    }

    // Quill stores each line in a paragraph, with a single <br> for an empty
    // paragraph. textContent alone drops all paragraph boundaries.
    function read(node) {
        if (node.nodeType === Node.TEXT_NODE) return node.data;
        if (node.localName === 'br') return '\n';
        if (node.childNodes.length === 1 && node.firstChild.localName === 'br') return '';
        let result = '';
        let previousBlock = false;
        for (const child of node.childNodes) {
            const block = child.localName === 'p' || child.localName === 'div';
            if (child.previousSibling && (block || previousBlock)) result += '\n';
            result += read(child);
            previousBlock = block;
        }
        return result;
    }
    const matches = (editor) =>
        expected
            ? state.plain(editor) && normalize(read(editor)) === expected
            : state.blank(editor);
    // Lexical, the editor Gemini now uses, prevents beforeinput and reconciles
    // its DOM on its own update cycle. Right after execCommand returns the
    // field can still look empty, so wait for the draft to settle before
    // judging it. A genuine mismatch still fails closed.
    const deadline = Date.now() + 2000;
    for (;;) {
        const current = state.inspect();
        if (current.error) return current.error;
        if (current.field !== field) return 'changed';
        if (matches(current.field)) break;
        if (Date.now() >= deadline) return 'draft';
        await new Promise((resolve) => setTimeout(resolve, 40));
    }
    state.matches = matches;
    return 'staged';
}

export function submitWebPrompt() {
    const state = globalThis.geminiNexusComposer;
    if (!state?.matches) return 'changed';
    const { field, error } = state.inspect();
    if (error) return error;
    if (!state.matches(field)) return 'draft';
    const attachments = state.attachments();
    const uploaded = state.uploaded || [];
    if (
        attachments.length !== uploaded.length ||
        attachments.some((item) => !uploaded.includes(item))
    )
        return 'attachment';
    const buttons = Array.from(
        state.root.querySelectorAll(
            'button[aria-label="Send message" i],button[aria-label="Send" i],button[aria-label="发送"],button[aria-label="发送消息"],button[data-test-id="send-button"],button.send-button,gem-icon-button.send-button > button'
        )
    ).filter(
        (el) =>
            !/^(?:stop|停止)/i.test(el.getAttribute('aria-label') || '') &&
            !el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
            el.checkVisibility?.({ visibilityProperty: true }) !== false
    );
    if (buttons.length !== 1 || buttons[0].matches(':disabled')) return 'send';
    delete globalThis.geminiNexusComposer;
    buttons[0].click();
    return 'sent';
}
