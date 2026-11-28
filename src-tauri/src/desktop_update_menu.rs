use tauri::{AppHandle, Runtime, Webview};

#[cfg(target_os = "macos")]
use tauri::{Emitter, Manager};

#[cfg(target_os = "macos")]
const CHECK_ID: &str = "hara-check-for-updates";
#[cfg(target_os = "macos")]
const CHECK_EVENT: &str = "hara-check-for-updates";

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Default, serde::Serialize)]
struct MenuGate {
    generation: u32,
    sequence: u32,
    #[serde(skip)]
    enabled: bool,
}

#[cfg(any(target_os = "macos", test))]
impl MenuGate {
    fn reset(&mut self) {
        self.generation += 1;
        self.sequence = 0;
        self.enabled = false;
    }

    fn accept(&mut self, generation: u32, sequence: u32) -> bool {
        if generation != self.generation || sequence <= self.sequence {
            return false;
        }
        self.sequence = sequence;
        self.enabled = false;
        true
    }
}

#[cfg(target_os = "macos")]
struct UpdateMenu<R: Runtime> {
    item: tauri::menu::MenuItem<R>,
    gate: std::sync::Mutex<MenuGate>,
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    {
        let result = (|| -> tauri::Result<()> {
            let Some(menu) = app.menu() else { return Ok(()) };
            let items = menu.items()?;
            // Tauri's macOS default begins with the application submenu and its About item.
            let Some(app_menu) = items.first().and_then(|item| item.as_submenu()) else { return Ok(()) };
            let item = tauri::menu::MenuItem::with_id(app, CHECK_ID, "Check for Updates…", false, None::<&str>)?;
            app_menu.insert(&item, 1)?;
            app.manage(UpdateMenu { item, gate: std::sync::Mutex::new(MenuGate::default()) });
            Ok(())
        })();
        if let Err(error) = result {
            eprintln!("Hara update menu unavailable: {error}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

pub fn generation<R: Runtime>(app: &AppHandle<R>) -> Option<u32> {
    #[cfg(target_os = "macos")]
    {
        let state = app.try_state::<UpdateMenu<R>>()?;
        return state.gate.lock().ok().map(|gate| gate.generation);
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = app; None }
}

#[cfg(target_os = "macos")]
pub fn reset<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(state) = handle.try_state::<UpdateMenu<R>>() {
            if let Ok(mut gate) = state.gate.lock() {
                gate.reset();
                let _ = state.item.set_enabled(false);
            }
        }
    });
}

pub fn page_load<R: Runtime>(webview: &Webview<R>, payload: &tauri::webview::PageLoadPayload<'_>) {
    #[cfg(target_os = "macos")]
    if webview.label() == "main" && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
        reset(webview.app_handle());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (webview, payload);
}

#[tauri::command]
pub fn desktop_update_menu_ready<R: Runtime>(
    webview: Webview<R>,
    generation: u32,
    sequence: u32,
    enabled: bool,
    locale: &str,
) -> Result<(), String> {
    let title = match locale {
        "en" => "Check for Updates…",
        "zh-Hans" => "检查更新…",
        "zh-Hant" => "檢查更新…",
        _ => return Err("Unsupported menu language".into()),
    };
    if webview.label() != "main" {
        return Err("Only the main window may register the update menu".into());
    }
    #[cfg(target_os = "macos")]
    {
        let app = webview.app_handle();
        let handle = app.clone();
        let enabled = enabled && super::desktop_update_entry(&webview.config().identifier).is_some();
        app.run_on_main_thread(move || {
            if let Some(state) = handle.try_state::<UpdateMenu<R>>() {
                if let Ok(mut gate) = state.gate.lock() {
                    if gate.accept(generation, sequence) {
                        let _ = state.item.set_enabled(false);
                        gate.enabled = state.item.set_text(title).is_ok()
                            && state.item.set_enabled(enabled).is_ok() && enabled;
                    }
                }
            }
        }).map_err(|_| "Hara update menu unavailable".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (generation, sequence, enabled, title);
        Ok(())
    }
}

pub fn event<R: Runtime>(app: &AppHandle<R>, event: tauri::menu::MenuEvent) {
    #[cfg(target_os = "macos")]
    if event.id() == CHECK_ID && super::desktop_update_entry(&app.config().identifier).is_some()
        && app.get_webview_window("main").is_some() {
        let gate = app.try_state::<UpdateMenu<R>>().and_then(|state| state.gate.lock().ok().map(|gate| *gate));
        if let Some(gate) = gate.filter(|gate| gate.enabled) {
            let _ = app.emit_to(tauri::EventTarget::webview_window("main"), CHECK_EVENT, gate);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, event);
}

#[cfg(test)]
mod tests {
    use super::MenuGate;
    use crate::desktop_public_update_entry;

    #[test]
    fn only_the_installed_native_entry_can_offer_public_updates() {
        assert_eq!(desktop_public_update_entry("com.nanhara.hara", None), Some("workspace"));
        assert_eq!(desktop_public_update_entry("com.nanhara.hara", Some("1")), Some("legacy"));
        assert_eq!(desktop_public_update_entry("com.nanhara.hara", Some("bad")), None);
        for identifier in ["com.nanhara.hara.dev", "com.nanhara.hara.workspace-lab",
            "com.nanhara.hara.workspace-v1-candidate", "com.nanhara.hara.redesign-candidate",
            "com.nanhara.hara.dev-like"] {
            assert_eq!(desktop_public_update_entry(identifier, None), None);
        }
    }

    #[test]
    fn an_older_renderer_or_registration_cannot_enable_the_menu() {
        let mut gate = MenuGate::default();
        assert!(gate.accept(0, 1));
        gate.enabled = true;
        assert!(gate.accept(0, 2));
        assert!(!gate.enabled);
        assert!(!gate.accept(0, 1));
        gate.reset();
        assert!(!gate.accept(0, 3));
        assert!(gate.accept(1, 1));
    }
}
