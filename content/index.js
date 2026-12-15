(function () {
    if (window.GeminiNexusPageGuard?.isDisabled) return;
    const shortcuts = window.GeminiShortcuts;
    const router = window.GeminiMessageRouter;
    const Overlay = window.GeminiNexusOverlay;
    const Controller = window.GeminiToolbarController;
    const settingsSync = window.GeminiContentSettingsSync;

    if (window.GeminiNexusContentReady === true) {
        const floatingToolbar = window.GeminiNexusToolbarControllerInstance;
        let selectionOverlay = window.GeminiNexusSelectionOverlayInstance;
        // Some pages replace the document contents while preserving the content script.
        const host = floatingToolbar?.ui?.host;
        if (host && !host.isConnected) document.documentElement.append(host);

        if (!selectionOverlay && Overlay) {
            selectionOverlay = new Overlay();
            window.GeminiNexusSelectionOverlayInstance = selectionOverlay;
        }

        if (router && floatingToolbar && selectionOverlay && router.isInitialized !== true) {
            router.init(floatingToolbar, selectionOverlay);
        }

        shortcuts?.setController?.(floatingToolbar);
        return;
    }

    const selectionOverlay = new Overlay();
    // Only a new controller should replace hosts left by a previous extension context.
    document
        .querySelectorAll('#gemini-nexus-toolbar-host[data-gemini-nexus-ui="toolbar"]')
        .forEach((host) => host.remove());
    const floatingToolbar = new Controller();
    window.GeminiNexusSelectionOverlayInstance = selectionOverlay;
    window.GeminiNexusToolbarControllerInstance = floatingToolbar;

    router.init(floatingToolbar, selectionOverlay);

    shortcuts?.setController?.(floatingToolbar);

    settingsSync?.init?.(floatingToolbar);

    window.GeminiNexusContentReady = true;
})();
