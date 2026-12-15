(function () {
    class InputManager {
        constructor() {
            this.reset();
        }

        capture() {
            let activeElement = document.activeElement;
            while (activeElement?.shadowRoot?.activeElement) {
                activeElement = activeElement.shadowRoot.activeElement;
            }
            if (
                activeElement &&
                (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')
            ) {
                const start = activeElement.selectionStart;
                const end = activeElement.selectionEnd;
                if (
                    !activeElement.readOnly &&
                    !activeElement.matches(':disabled') &&
                    start !== null &&
                    end !== null &&
                    start !== end
                ) {
                    this.source = {
                        element: activeElement,
                        start,
                        end,
                        value: activeElement.value,
                    };
                } else this.reset();
                return;
            }

            const selection = window.getSelection();
            if (!selection.rangeCount) {
                this.reset();
                return;
            }

            const range = selection.getRangeAt(0);
            const container = range.commonAncestorContainer;

            let editableElement = null;
            let node = container.nodeType === Node.TEXT_NODE ? container.parentElement : container;

            while (node && node !== document.body) {
                if (node.isContentEditable) {
                    editableElement = node;
                    break;
                }
                node = node.parentElement;
            }

            if (editableElement && !range.collapsed) {
                this.source = {
                    element: editableElement,
                    range: range.cloneRange(),
                    value: range.toString(),
                };
            } else {
                this.reset();
            }
        }

        insert(text, replace = false, source = this.source) {
            if (!source || !text) return false;
            const { element, range, start, end, value } = source;
            if (!element.isConnected) return false;

            try {
                // Focus handlers can replace the field or modify its value.
                element.focus();
                if (!element.isConnected) return false;
                if (!range) {
                    if (element.matches(':disabled') || element.readOnly || element.value !== value)
                        return false;
                    const insertionPoint = replace ? start : end;
                    element.setRangeText(text, insertionPoint, end, 'end');
                    // insertText fires a native input event, setRangeText needs one.
                    element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                } else {
                    if (
                        !element.isContentEditable ||
                        !element.contains(range.commonAncestorContainer) ||
                        range.collapsed ||
                        range.toString() !== value
                    )
                        return false;
                    const selection = window.getSelection();
                    selection.removeAllRanges();
                    const target = range.cloneRange();
                    if (!replace) target.collapse(false);
                    selection.addRange(target);
                    if (document.execCommand('insertText', false, text) === false) return false;
                }
                return true;
            } catch (error) {
                console.error('Failed to insert text:', error);
                return false;
            }
        }

        hasSource() {
            return !!this.source;
        }

        reset() {
            this.source = null;
        }
    }

    window.GeminiInputManager = InputManager;
})();
