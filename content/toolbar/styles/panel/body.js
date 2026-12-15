(function () {
    window.GeminiStyles = window.GeminiStyles || {};
    window.GeminiStyles.PanelBody = `
        .window-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            padding: 4px 16px 16px 16px;
            overflow: hidden; /* Crucial for internal scroll */
            background: var(--gnx-bg);
            position: relative;
            min-height: 0;
        }

        /* Input Styles */
        .input-container {
            margin-bottom: 12px;
            flex-shrink: 0;
        }

        input[type="text"]#ask-input {
            width: 100%;
            padding: 10px 12px;
            font-size: 14px;
            border: 1px solid var(--gnx-border);
            border-radius: 8px;
            outline: none;
            color: var(--gnx-fg);
            background: var(--gnx-bg);
            box-sizing: border-box;
            transition: border-color 0.2s;
            font-family: inherit;
        }
        input[type="text"]#ask-input:focus {
            border-color: var(--gnx-primary);
            box-shadow: 0 0 0 2px var(--gnx-primary-ring);
        }

        .context-preview {
            font-size: 12px;
            color: var(--gnx-fg-muted);
            background: var(--gnx-surface);
            padding: 8px 12px;
            border-radius: 8px;
            margin-bottom: 12px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            flex-shrink: 0;
            display: flex;
            align-items: center;
        }
        .context-preview.hidden { display: none; }
        .context-preview::before {
            content: "Context:";
            font-weight: 600;
            margin-right: 6px;
            color: var(--gnx-primary);
        }

        .gemini-error-card {
            padding: 12px 0;
            color: var(--gnx-error);
        }
        .gemini-error-title {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 8px;
            font-weight: 600;
        }
        .gemini-error-version {
            margin-left: auto;
            color: var(--gnx-fg-muted);
            font-size: 12px;
            font-weight: 400;
        }
        .gemini-error-text {
            font-size: 14px;
            line-height: 1.5;
            color: var(--gnx-fg);
            white-space: pre-line;
            overflow-wrap: anywhere;
        }
        .gemini-error-text .gemini-error-link {
            color: var(--gnx-link);
            text-decoration: underline;
            text-underline-offset: 2px;
        }
        #btn-retry:disabled,
        .footer-right .footer-btn:disabled,
        .footer-right .footer-btn.hidden {
            display: none;
        }

        .gemini-loading-message {
            margin-top: 10px;
            display: flex;
            gap: 10px;
            color: var(--gnx-fg-muted);
            font-size: 14px;
            line-height: 1.6;
        }
        .gemini-loading-message:empty { display: none; }
        .gemini-loading-message::before {
            content: '';
            flex: 0 0 8px;
            height: 8px;
            margin-top: calc(0.8em - 4px);
            border-radius: 50%;
            background: var(--gnx-primary);
            box-shadow: 0 0 0 4px var(--gnx-primary-ring);
        }

        .gemini-image-preview {
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            justify-content: center;
            background: rgba(15, 15, 15, 0.86);
            cursor: grab;
            overflow: hidden;
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transition: opacity 0.25s ease, visibility 0.25s;
        }
        .gemini-image-preview.visible {
            opacity: 1;
            visibility: visible;
            pointer-events: auto;
        }
        .gemini-image-preview.is-panning {
            cursor: grabbing;
        }
        .gemini-image-preview-img {
            max-width: 92vw;
            max-height: 88vh;
            object-fit: contain;
            border-radius: 8px;
            box-shadow: 0 18px 60px rgba(0, 0, 0, 0.45);
            transform-origin: center center;
            user-select: none;
            will-change: transform;
        }
        .gemini-image-preview-close {
            position: fixed;
            top: 16px;
            right: 18px;
            z-index: 1;
            width: 36px;
            height: 36px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border: 1px solid var(--gnx-border);
            border-radius: 999px;
            background: var(--gnx-bg);
            color: var(--gnx-fg);
            cursor: pointer;
            pointer-events: auto;
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
            transition: background 0.2s, color 0.2s, transform 0.15s;
        }
        .gemini-image-preview-close:hover {
            background: var(--gnx-surface-hover);
            transform: scale(1.05);
        }
    `;
})();
