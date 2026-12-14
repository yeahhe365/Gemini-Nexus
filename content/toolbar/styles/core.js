(function () {
    window.GeminiStyles = window.GeminiStyles || {};
    window.GeminiStyles.Core = `
        /* Shared Resets */
        button { font-family: inherit; }

        /*
         * Content-widget design tokens.
         * Scoped to the three widget roots so host pages are untouched.
         * Light values are the default; prefers-color-scheme: dark swaps
         * every surface without touching component rules.
         */
        .toolbar, .ask-window, .image-btn {
            --gnx-bg: #ffffff;
            --gnx-fg: #1d2030;
            --gnx-fg-muted: #454a60;
            --gnx-fg-subtle: #656a80;
            --gnx-border: #e1e3ec;
            --gnx-border-strong: #d4d6e3;
            --gnx-surface: #f6f7fa;
            --gnx-surface-hover: #edeff5;
            --gnx-hover: rgba(0, 0, 0, 0.06);
            --gnx-primary: #554bc9;
            --gnx-primary-ring: rgba(85, 75, 201, 0.14);
            --gnx-chip-bg: #edecff;
            --gnx-chip-bg-hover: #dfddff;
            --gnx-menu-bg: #ffffff;
            --gnx-toolbar-bg: #ffffff;
            --gnx-toolbar-border: rgba(0, 0, 0, 0.08);
            --gnx-toolbar-fg: #454a60;
            --gnx-toolbar-fg-hover: #1d2030;
            --gnx-code-bg: #f4f6f8;
            --gnx-code-header: #e1e3ec;
            --gnx-inline-code-bg: rgba(0, 0, 0, 0.05);
            --gnx-link: #554bc9;
            --gnx-error: #d93025;
            --gnx-shadow-panel: 0 4px 12px rgb(29 33 61 / 6%), 0 14px 42px rgb(29 33 61 / 10%);
            --gnx-shadow-toolbar: 0 2px 5px rgb(29 33 61 / 4%), 0 8px 28px rgb(29 33 61 / 9%);
        }

        @media (prefers-color-scheme: dark) {
            .toolbar, .ask-window, .image-btn {
                --gnx-bg: #1d1e27;
                --gnx-fg: #f2f3fa;
                --gnx-fg-muted: #c8cadb;
                --gnx-fg-subtle: #a3a6bc;
                --gnx-border: #343644;
                --gnx-border-strong: #343644;
                --gnx-surface: #242630;
                --gnx-surface-hover: #30323f;
                --gnx-hover: rgba(255, 255, 255, 0.1);
                --gnx-primary: #ada7ff;
                --gnx-primary-ring: rgba(173, 167, 255, 0.22);
                --gnx-chip-bg: color-mix(in srgb, #ada7ff 18%, #1d1e27);
                --gnx-chip-bg-hover: color-mix(in srgb, #ada7ff 28%, #1d1e27);
                --gnx-menu-bg: #242631;
                --gnx-toolbar-bg: #1d1e27;
                --gnx-toolbar-border: rgba(255, 255, 255, 0.08);
                --gnx-toolbar-fg: #c8cadb;
                --gnx-toolbar-fg-hover: #f2f3fa;
                --gnx-code-bg: #191a22;
                --gnx-code-header: #30323f;
                --gnx-inline-code-bg: rgba(255, 255, 255, 0.08);
                --gnx-link: #ada7ff;
                --gnx-error: #f2b8b5;
                --gnx-shadow-panel: 0 10px 30px rgba(0, 0, 0, 0.5);
                --gnx-shadow-toolbar: 0 8px 24px rgba(0, 0, 0, 0.45);
            }
        }
    `;
})();
