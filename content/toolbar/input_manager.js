(function () {
    class InputManager {
        constructor() {
            this.reset();
        }

        capture() {
            const activeElement = document.activeElement;
            if (
                activeElement &&
                (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')
            ) {
                const start = activeElement.selectionStart;
                const end = activeElement.selectionEnd;
                if (start !== null && end !== null && start !== end) {
                    this.sourceInputElement = activeElement;
                    this.sourceSelectionRange = null;
                    this.sourceSelectionStart = start;
                    this.sourceSelectionEnd = end;
                    return;
                }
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

            if (editableElement) {
                this.sourceInputElement = editableElement;
                this.sourceSelectionRange = range.cloneRange();
                this.sourceSelectionStart = null;
                this.sourceSelectionEnd = null;
            } else {
                this.reset();
            }
        }

        insert(text, replace = false) {
            const element = this.sourceInputElement;
            const range = this.sourceSelectionRange;

            if (!element) return false;
            if (!text) return false;

            try {
                if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') {
                    const start =
                        this.sourceSelectionStart !== null ? this.sourceSelectionStart : 0;
                    const end = this.sourceSelectionEnd !== null ? this.sourceSelectionEnd : start;
                    const value = element.value;

                    element.focus();

                    const insertionPoint = replace ? start : end;
                    element.value =
                        value.substring(0, insertionPoint) + text + value.substring(end);
                    element.selectionStart = element.selectionEnd = insertionPoint + text.length;

                    element.dispatchEvent(new Event('input', { bubbles: true }));
                } else if (element.isContentEditable) {
                    element.focus();

                    if (range) {
                        const selection = window.getSelection();
                        selection.removeAllRanges();
                        const target = replace ? range : range.cloneRange();
                        if (!replace) target.collapse(false);
                        selection.addRange(target);
                    }
                    document.execCommand('insertText', false, text);
                    element.dispatchEvent(new Event('input', { bubbles: true }));
                }
                return true;
            } catch (error) {
                console.error('Failed to insert text:', error);
                return false;
            }
        }

        hasSource() {
            return !!this.sourceInputElement;
        }

        reset() {
            this.sourceInputElement = null;
            this.sourceSelectionRange = null;
            this.sourceSelectionStart = null;
            this.sourceSelectionEnd = null;
        }
    }

    window.GeminiInputManager = InputManager;
})();
