use super::AppState;
use std::sync::atomic::Ordering;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};

pub const ID: &str = "monitoring";
pub const ENABLED: &str = "monitor.tray";
pub const PAUSED: &str = "monitor.paused";

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn install(app: &AppHandle, enabled: bool, paused: bool) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Soryphase", true, None::<&str>)?;
    let pause = CheckMenuItem::with_id(app, "pause", "Pause folder monitoring", true, paused, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Soryphase", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &pause, &quit])?;
    app.manage(pause.clone());
    let mut builder = TrayIconBuilder::with_id(ID).menu(&menu).show_menu_on_left_click(false)
        .tooltip("Soryphase")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show(app),
            "pause" => {
                let state = app.state::<AppState>();
                let paused = !state.monitor_paused.load(Ordering::Relaxed);
                if super::set_monitor_paused(app, &state, paused).is_err() {
                    let _ = pause.set_checked(!paused);
                    return;
                }
                let _ = app.emit("monitor-paused", paused);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|icon, event| {
            if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                show(icon.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?.set_visible(enabled)?;
    sync_pause(app, paused);
    Ok(())
}

pub fn sync_pause(app: &AppHandle, paused: bool) {
    if let Some(item) = app.try_state::<CheckMenuItem<tauri::Wry>>() {
        let _ = item.set_checked(paused);
    }
    if let Some(icon) = app.tray_by_id(ID) {
        let _ = icon.set_tooltip(Some(if paused { "Soryphase · monitoring paused" } else { "Soryphase" }));
    }
}
