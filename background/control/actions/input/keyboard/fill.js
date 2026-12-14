// Runs on the resolved DOM element in the page. Keep checks and writes together:
// a detached node can still resolve successfully, and keyboard input sent to a
// tab after a failed focus() would otherwise land in the previous field.
function fillControl(value, verifyOnly) {
    const field = this;
    const detached = 'is detached from the DOM';
    if (!(field instanceof HTMLElement)) return 'is not an editable field';
    const unavailable = () => {
        if (!field.isConnected) return detached;
        if (field.matches(':disabled') || field.closest('[aria-disabled="true" i], [inert]')) {
            return 'is disabled';
        }
        if (field.readOnly || field.closest('[aria-readonly="true" i]')) return 'is read-only';
        return null;
    };
    const blocked = unavailable();
    if (blocked) return blocked;

    const isInput = field instanceof HTMLInputElement;
    const isTextarea = field instanceof HTMLTextAreaElement;
    const select = field instanceof HTMLSelectElement;
    const nativeToggle = isInput && ['checkbox', 'radio'].includes(field.type);
    const toggle =
        nativeToggle || field.matches('[role="switch"], [role="checkbox"], [role="radio"]');
    const editable = field.isContentEditable && !isInput && !isTextarea;
    const unsupported = ['button', 'file', 'hidden', 'image', 'reset', 'submit'];
    if (
        !toggle &&
        !select &&
        !editable &&
        !isTextarea &&
        !(isInput && !unsupported.includes(field.type))
    ) {
        return 'is not an editable field';
    }
    const requested = editable || isTextarea ? value.replace(/\r\n?/g, '\n') : value;
    const focused = () => field.getRootNode().activeElement === field;
    const emitChange = () => {
        if (field.isConnected) field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const emitSelection = () => {
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        emitChange();
    };

    if (!verifyOnly) {
        field.focus();
        const afterFocus = unavailable();
        if (afterFocus) return afterFocus;
        if (!focused()) return 'could not receive focus';
    }

    if (select) {
        const options = Array.from(field.options);
        const option =
            options.find((item) => item.value === requested) ||
            options.find((item) => item.label === requested || item.text === requested);
        if (!option) return 'has no matching option';
        if (
            option.matches(':disabled') ||
            option.parentElement?.disabled ||
            option.closest('[aria-disabled="true" i]')
        ) {
            return 'has a disabled matching option';
        }
        if (!verifyOnly && field.selectedIndex !== option.index) {
            field.selectedIndex = option.index;
            emitSelection();
        }
        if (!field.isConnected) return detached;
        return field.selectedOptions[0] === option
            ? true
            : 'did not retain the requested selection';
    }

    if (toggle) {
        const normalized = requested.trim().toLowerCase();
        if (!['true', 'false'].includes(normalized))
            return 'requires a toggle value of "true" or "false"';
        const checked = () =>
            nativeToggle
                ? String(field.checked)
                : (field.getAttribute('aria-checked') ?? field.getAttribute('aria-pressed'));
        if (!verifyOnly && checked() !== normalized) {
            if (nativeToggle && field.type === 'radio' && normalized === 'false') {
                field.checked = false;
                emitSelection();
            } else {
                field.click();
            }
        }
        if (!field.isConnected) return detached;
        return checked() === normalized ? true : 'did not retain the requested toggle state';
    }

    const currentText = () => (editable ? field.innerText : field.value);
    const checkText = () => {
        if (!field.isConnected) return detached;
        if (currentText() === requested) return true;
        if (
            isInput &&
            field.type === 'number' &&
            requested.trim() &&
            field.value &&
            field.valueAsNumber === Number(requested)
        )
            return true;
        return 'did not retain the requested value';
    };
    if (verifyOnly || currentText() === requested) return checkText();
    if (field.maxLength >= 0 && requested.length > field.maxLength) {
        return `would exceed maxlength (${field.maxLength})`;
    }
    if (isInput) {
        // Let Chrome validate types such as date and number before replacing a valid value.
        const probe = field.cloneNode();
        probe.value = requested;
        if (probe.value !== requested) return 'cannot accept the requested value in this format';
    }

    const eventOptions = {
        bubbles: true,
        composed: true,
        inputType: requested ? 'insertText' : 'deleteContentBackward',
        data: requested || null,
    };
    if (
        !field.dispatchEvent(new InputEvent('beforeinput', { ...eventOptions, cancelable: true }))
    ) {
        return 'rejected the requested edit';
    }
    const beforeWrite = unavailable();
    if (beforeWrite) return beforeWrite;
    if (!focused()) return 'lost focus before text entry';
    if (editable) {
        field.innerText = requested;
    } else {
        // The native setter lets controlled inputs (including React) detect the
        // subsequent input event, while addressing this exact field by identity.
        const prototype = isTextarea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, requested);
    }
    field.dispatchEvent(new InputEvent('input', eventOptions));
    emitChange();
    return checkText();
}

export async function handleFillElement(handler, { uid, value } = {}) {
    if (typeof uid !== 'string' || !uid.trim())
        throw new Error("'uid' must be a non-empty string.");
    if (typeof value !== 'string') throw new Error("'value' must be a string.");
    const assertActive = () => {
        if (handler.connection?.isActionCancelled?.()) throw new Error('Filling cancelled');
    };
    assertActive();
    const objectId = await handler.getObjectIdFromUid(uid);
    const backendNodeId = handler.snapshotManager?.getBackendNodeId?.(uid);
    assertActive();
    await handler.moveCursorToElement?.({ backendNodeId });

    const apply = async (verifyOnly) => {
        assertActive();
        const response = await handler.cmd('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: fillControl.toString(),
            arguments: [{ value }, { value: verifyOnly }],
            returnByValue: true,
            userGesture: !verifyOnly,
        });
        const result = response?.result?.value;
        if (response?.exceptionDetails || result !== true) {
            const reason = typeof result === 'string' ? result : 'could not be filled or verified';
            throw new Error(`Element ${uid} ${reason}`);
        }
    };
    await handler.waitHelper.execute(() => apply(false));
    // A controlled component may undo the edit during its next render.
    await apply(true);
    return `Filled element ${uid}`;
}

export async function handleFillForm(handler, { elements = [] } = {}) {
    if (!Array.isArray(elements) || elements.length === 0) {
        return "Error: 'elements' must be a non-empty array.";
    }
    for (const element of elements) {
        if (!element || typeof element.uid !== 'string' || !element.uid.trim()) {
            return "Error: Each form element requires a 'uid'.";
        }
        if (typeof element.value !== 'string') {
            return "Error: Each form element requires a string 'value'.";
        }
    }
    for (const [index, element] of elements.entries()) {
        try {
            await handleFillElement(handler, element);
        } catch (error) {
            return `Error filling form element ${index + 1}/${elements.length} (${element.uid}): ${error.message}. Fields up to this step may already be changed. Call take_snapshot before retrying.`;
        }
    }
    return `Filled form (${elements.length} elements)`;
}
