(function () {
    const FALLBACK_CHECK_ICON =
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4caf50" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    function getCheckIcon() {
        return globalThis.GeminiToolbarIcons?.CHECK || FALLBACK_CHECK_ICON;
    }

    const feedback = new WeakMap();

    function showFeedback(button, label, success, delay = 2000) {
        if (!button) return;

        const original = feedback.get(button) || {
            children: [...button.childNodes],
            title: button.getAttribute('title'),
            ariaLabel: button.getAttribute('aria-label'),
        };
        clearTimeout(original.timer);
        button.replaceChildren();
        button.title = label;
        button.setAttribute('aria-label', label);
        if (success) button.insertAdjacentHTML('afterbegin', getCheckIcon());
        else button.textContent = '⚠';

        const labelEl = document.createElement('span');
        if (button.classList.contains('copy-btn')) labelEl.className = 'visually-hidden';
        labelEl.textContent = label;
        button.appendChild(labelEl);

        original.timer = setTimeout(() => {
            button.replaceChildren(...original.children);
            if (original.title === null) button.removeAttribute('title');
            else button.title = original.title;
            if (original.ariaLabel === null) button.removeAttribute('aria-label');
            else button.setAttribute('aria-label', original.ariaLabel);
            feedback.delete(button);
        }, delay);
        feedback.set(button, original);
    }

    globalThis.GeminiCopyFeedback = {
        showCopied: (button, label, delay) => showFeedback(button, label, true, delay),
        showFailed: (button, label, delay) => showFeedback(button, label, false, delay),
    };
})();
