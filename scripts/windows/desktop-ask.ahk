#Requires AutoHotkey v2.0
#SingleInstance Force

; In chrome://extensions/shortcuts assign Ctrl+Shift+8 to
; "Open Gemini Nexus Desktop Ask" and choose Global.
; Win+Ctrl+G captures the current selection and opens/focuses the window.
; Change these hotkeys here if they conflict with your existing AHK scripts.

#^g::{
    KeyWait "g"
    KeyWait "LWin"
    KeyWait "RWin"
    KeyWait "LCtrl"
    KeyWait "RCtrl"

    selected := ""
    previous := ClipboardAll()
    try {
        A_Clipboard := ""
        SendEvent "^c"
        if ClipWait(0.8)
            selected := A_Clipboard
    } finally {
        A_Clipboard := previous
    }

    SendEvent "^+8"
    target := WinWaitActive("Gemini Nexus - Desktop Ask ahk_class Chrome_WidgetWin_1", , 8)
    if !target {
        MsgBox "Gemini Nexus Desktop Ask did not open. Check the global shortcut in Chrome.", "Gemini Nexus"
        return
    }

    ; The extension changes the window title only after its input is ready.
    ; Give an already-open window time to restore focus after reactivation.
    Sleep 180
    if !WinActive("ahk_id " target) || selected = ""
        return

    previous := ClipboardAll()
    try {
        A_Clipboard := selected
        if WinActive("ahk_id " target) {
            SendEvent "^v"
            Sleep 250
        }
    } finally {
        A_Clipboard := previous
    }

    ; Deliberately leave the message as a draft. Ctrl+Enter sends it.
}
