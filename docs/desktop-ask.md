# Desktop Ask

Desktop Ask uses the existing Gemini Nexus chat interface in a compact native Chrome window. The selected provider, model, thinking level, rendering and conversation history remain shared with Nexus. The initial desktop window opens a fresh draft; reactivating it retains its current conversation and input.

## Open the window

- Browser sidebar: More → Desktop Ask.
- Global shortcut: open `chrome://extensions/shortcuts`, find **Open Gemini Nexus Desktop Ask**, assign a shortcut such as Ctrl+Shift+8, and set its scope to Global.

Chrome supports at most four suggested shortcuts per extension. Desktop Ask is deliberately unbound by default, preserving the existing four shortcuts.

## Windows selection workflow

The companion [AutoHotkey v2 script](../scripts/windows/desktop-ask.ahk) uses Win+Ctrl+G to copy a selection, activate Desktop Ask and paste it into the existing composer. It restores the clipboard and leaves the message as a draft for review. Ctrl+Enter sends; Enter inserts a newline. Adjust the two hotkeys if necessary.

Chrome must be running with the extension enabled. AHK is optional: the global Chrome shortcut also opens the desktop window by itself. The script uses keyboard input and the native window title; it requires no local web server, API key or Native Messaging host.

## Scope

Desktop Ask is intended for quick questions from any Windows application. It opens without webpage context or browser control. Requests have a tab-scoped cancellation key and replies are routed to the owning desktop window. Use separate conversations for simultaneous questions in the sidebar and desktop window. Closing the desktop window cancels only its own active request.

NotebookLM can be opened separately through More → Open NotebookLM.

## References

- [Chrome extension commands](https://developer.chrome.com/docs/extensions/reference/api/commands)
- [Chrome windows API](https://developer.chrome.com/docs/extensions/reference/api/windows)
- [AutoHotkey v2 ClipboardAll](https://doggy8088.github.io/AutoHotkeyDocs/docs/lib/ClipboardAll.htm)
- [AutoHotkey v2 ClipWait](https://doggy8088.github.io/AutoHotkeyDocs/docs/lib/ClipWait.htm)
