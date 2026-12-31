//! Asks about unsaved edits before the window closes.
//!
//! The webview says whether there are any, so a window with nothing to lose
//! closes at once. Pattern code can hang the webview, so if it never answered
//! the last request, closing again goes ahead without asking.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Emitter, Manager, State, Window, WindowEvent};

#[derive(Default)]
pub struct Closing {
    unsaved: AtomicBool,
    /// The webview was asked and has not answered yet
    waiting: AtomicBool,
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    let closing = window.state::<Closing>();
    if closing.unsaved.load(Ordering::Relaxed) && !closing.waiting.swap(true, Ordering::Relaxed) {
        api.prevent_close();
        let _ = window.emit("confirm-close", ());
    }
}

#[tauri::command]
pub fn set_unsaved(unsaved: bool, closing: State<'_, Closing>) {
    closing.unsaved.store(unsaved, Ordering::Relaxed);
}

#[tauri::command]
pub fn close_prompt_shown(closing: State<'_, Closing>) {
    closing.waiting.store(false, Ordering::Relaxed);
}

#[tauri::command]
pub fn close_window(window: Window) -> Result<(), String> {
    window.close().map_err(|e| format!("Could not close the window: {e}"))
}

#[tauri::command]
pub fn discard_and_close(window: Window) -> Result<(), String> {
    window.destroy().map_err(|e| format!("Could not close the window: {e}"))
}
