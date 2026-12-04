//! Rocket: lanzador minimalista con temática del universo.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri_runtime::ResizeDirection;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Size, State, WebviewWindow,
    WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_updater::UpdaterExt;

#[cfg(windows)]
mod native;
#[cfg_attr(not(windows), allow(dead_code))]
mod png_util;

const MAIN: &str = "main";
/// Tamaño mínimo de la ventana mediana (px lógicos).
const MIN_W: f64 = 460.0;
const MIN_H: f64 = 320.0;

struct AppState {
    keep_in_tray: AtomicBool,
    started_hidden: bool,
}

fn err<E: ToString>(e: E) -> String {
    e.to_string()
}

// ------------------------------------------------------------------ ventana

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.emit("rocket-show", ());
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let visible = w.is_visible().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = w.hide();
        } else {
            show_main_window(app);
        }
    }
}

#[derive(Clone, Copy)]
struct Rect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

/// (área de trabajo, pantalla completa) del monitor donde está el cursor.
fn monitor_rects(window: &WebviewWindow) -> Result<(Rect, Rect), String> {
    #[cfg(windows)]
    {
        if let Some((work, full)) = native::monitor_at_cursor() {
            return Ok((
                Rect { x: work.x, y: work.y, w: work.w, h: work.h },
                Rect { x: full.x, y: full.y, w: full.w, h: full.h },
            ));
        }
    }
    let m = window
        .current_monitor()
        .map_err(err)?
        .or(window.primary_monitor().map_err(err)?)
        .ok_or("no se encontró ningún monitor")?;
    let r = Rect {
        x: m.position().x,
        y: m.position().y,
        w: m.size().width as i32,
        h: m.size().height as i32,
    };
    Ok((r, r))
}

/// `lead`: espacio extra (px lógicos) para el selector de grupo al inicio de la barra.
fn bar_rect(work: Rect, edge: &str, count: u32, lead: f64, px: &dyn Fn(f64) -> i32) -> Rect {
    let thick = px(84.0);
    let gap = px(10.0);
    let len = px(count.max(1) as f64 * 62.0 + 132.0 + lead);
    match edge {
        "arriba" => {
            let l = len.min(work.w - px(40.0));
            Rect { x: work.x + (work.w - l) / 2, y: work.y + gap, w: l, h: thick }
        }
        "izquierda" => {
            let l = len.min(work.h - px(40.0));
            Rect { x: work.x + gap, y: work.y + (work.h - l) / 2, w: thick, h: l }
        }
        "derecha" => {
            let l = len.min(work.h - px(40.0));
            Rect { x: work.x + work.w - thick - gap, y: work.y + (work.h - l) / 2, w: thick, h: l }
        }
        _ => {
            let l = len.min(work.w - px(40.0));
            Rect { x: work.x + (work.w - l) / 2, y: work.y + work.h - thick - gap, w: l, h: thick }
        }
    }
}

fn on_some_monitor(window: &WebviewWindow, x: i32, y: i32) -> bool {
    window
        .available_monitors()
        .map(|ms| {
            ms.iter().any(|m| {
                let (p, s) = (m.position(), m.size());
                x >= p.x && y >= p.y && x < p.x + s.width as i32 && y < p.y + s.height as i32
            })
        })
        .unwrap_or(false)
}

/// Nivel de la ventana: "frente", "normal", "detras" o "auto" (al frente solo en barra y pantalla completa).
fn apply_level(window: &WebviewWindow, level: &str, auto_top: bool) -> Result<(), String> {
    let (top, bottom) = match level {
        "frente" => (true, false),
        "detras" => (false, true),
        "normal" => (false, false),
        _ => (auto_top, false),
    };
    window.set_always_on_bottom(false).map_err(err)?;
    window.set_always_on_top(top).map_err(err)?;
    if bottom {
        window.set_always_on_bottom(true).map_err(err)?;
    }
    Ok(())
}

#[tauri::command]
fn set_level(window: WebviewWindow, level: String, mode: String) -> Result<(), String> {
    apply_level(&window, &level, mode == "barra" || mode == "completa")
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn set_mode(
    window: WebviewWindow,
    mode: String,
    edge: String,
    count: u32,
    level: Option<String>,
    pos: Option<(i32, i32)>,
    lead: Option<f64>,
    grow: Option<f64>,
    size: Option<(i32, i32)>,
) -> Result<(), String> {
    let lead = lead.unwrap_or(0.0).max(0.0);
    let grow = grow.unwrap_or(0.0).max(0.0);
    let scale = window.scale_factor().map_err(err)?;
    let (work, full) = monitor_rects(&window)?;
    let px = |v: f64| (v * scale).round() as i32;
    let clamp = |v: i32, lo: i32, hi: i32| v.max(lo).min(hi.max(lo));

    let (r, auto_top) = match mode.as_str() {
        "completa" => (full, true),
        // `grow`: la ventana crece hacia el interior de la pantalla (para mostrar un menú)
        // sin que la barra cambie de lugar; esa zona extra es transparente.
        "barra" => {
            let mut r = bar_rect(work, &edge, count, lead, &px);
            let g = px(grow);
            match edge.as_str() {
                "arriba" => r.h += g,
                "izquierda" => r.w += g,
                "derecha" => {
                    r.x -= g;
                    r.w += g;
                }
                _ => {
                    r.y -= g;
                    r.h += g;
                }
            }
            (r, true)
        }
        // La barra crece desde su borde para mostrar la configuración sin moverse de lugar.
        "barra-expandida" => {
            let bar = bar_rect(work, &edge, count, lead, &px);
            let w = px(840.0).min(work.w - px(20.0));
            let h = px(560.0).min(work.h - px(20.0));
            let (cx, cy) = (bar.x + bar.w / 2, bar.y + bar.h / 2);
            let (x, y) = match edge.as_str() {
                "arriba" => (cx - w / 2, bar.y),
                "izquierda" => (bar.x, cy - h / 2),
                "derecha" => (bar.x + bar.w - w, cy - h / 2),
                _ => (cx - w / 2, bar.y + bar.h - h),
            };
            let r = Rect {
                x: clamp(x, work.x, work.x + work.w - w),
                y: clamp(y, work.y, work.y + work.h - h),
                w,
                h,
            };
            (r, true)
        }
        _ => {
            let (mut w, mut h) = (px(840.0), px(540.0));
            if let Some((sw, sh)) = size {
                w = sw.max(px(MIN_W));
                h = sh.max(px(MIN_H));
            }
            let (w, h) = (w.min(work.w), h.min(work.h));
            let mut r = Rect { x: work.x + (work.w - w) / 2, y: work.y + (work.h - h) / 2, w, h };
            if let Some((x, y)) = pos {
                if on_some_monitor(&window, x + w / 2, y + px(20.0)) {
                    r.x = x;
                    r.y = y;
                }
            }
            (r, false)
        }
    };

    let resizable = mode == "ventana";
    apply_level(&window, level.as_deref().unwrap_or("auto"), auto_top)?;
    window.set_skip_taskbar(mode.starts_with("barra")).map_err(err)?;
    window.set_min_size(None::<Size>).map_err(err)?;
    window.set_resizable(resizable).map_err(err)?;
    window.set_size(PhysicalSize::new(r.w.max(1) as u32, r.h.max(1) as u32)).map_err(err)?;
    window.set_position(PhysicalPosition::new(r.x, r.y)).map_err(err)?;
    if resizable {
        window.set_min_size(Some(LogicalSize::new(MIN_W, MIN_H))).map_err(err)?;
    }
    Ok(())
}

/// Redimensionar la ventana mediana desde un borde (la ventana no tiene marco propio).
#[tauri::command]
fn start_resize(window: tauri::Window, dir: String) -> Result<(), String> {
    let d = match dir.as_str() {
        "n" => ResizeDirection::North,
        "s" => ResizeDirection::South,
        "e" => ResizeDirection::East,
        "w" => ResizeDirection::West,
        "ne" => ResizeDirection::NorthEast,
        "nw" => ResizeDirection::NorthWest,
        "se" => ResizeDirection::SouthEast,
        "sw" => ResizeDirection::SouthWest,
        _ => return Ok(()),
    };
    window.start_resize_dragging(d).map_err(err)
}

#[tauri::command]
fn show_main(app: AppHandle) {
    show_main_window(&app);
}

#[tauri::command]
fn hide_main(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(err)
}

#[tauri::command]
fn start_drag(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(err)
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

// ------------------------------------------------------------------ configuración

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(err)?;
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir.join("config.json"))
}

#[tauri::command]
fn load_config(app: AppHandle) -> Result<Option<String>, String> {
    let p = config_path(&app)?;
    if !p.exists() {
        return Ok(None);
    }
    fs::read_to_string(p).map(Some).map_err(err)
}

#[tauri::command]
fn save_config(app: AppHandle, data: String) -> Result<(), String> {
    let p = config_path(&app)?;
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, data).map_err(err)?;
    fs::rename(&tmp, &p).map_err(err)
}

#[tauri::command]
async fn export_config(app: AppHandle, data: String) -> Result<bool, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Exportar configuración de Rocket")
        .set_file_name("rocket-config.json")
        .add_filter("Configuración de Rocket", &["json"])
        .blocking_save_file();
    let Some(fp) = picked else { return Ok(false) };
    let path = fp.into_path().map_err(err)?;
    fs::write(path, data).map_err(err)?;
    Ok(true)
}

#[tauri::command]
async fn import_config(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Importar configuración de Rocket")
        .add_filter("Configuración de Rocket", &["json"])
        .blocking_pick_file();
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(err)?;
    fs::read_to_string(path).map(Some).map_err(err)
}

#[tauri::command]
async fn pick_file(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Elegir programa o archivo").blocking_pick_file();
    match picked {
        Some(fp) => Ok(Some(fp.into_path().map_err(err)?.to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

// ------------------------------------------------------------------ programas

#[tauri::command]
fn launch(target: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        native::launch(&target)
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new("xdg-open").arg(&target).spawn().map(|_| ()).map_err(err)
    }
}

#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        native::reveal(&path)
    }
    #[cfg(not(windows))]
    {
        let dir = std::path::Path::new(&path).parent().map(|p| p.to_path_buf()).unwrap_or_default();
        std::process::Command::new("xdg-open").arg(dir).spawn().map(|_| ()).map_err(err)
    }
}

#[tauri::command]
async fn get_icon(path: String, size: Option<u32>) -> Option<String> {
    let size = size.unwrap_or(64).clamp(16, 256) as i32;
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Option<Vec<u8>> {
        #[cfg(windows)]
        {
            native::icon_png(&path, size)
        }
        #[cfg(not(windows))]
        {
            let _ = (path, size);
            None
        }
    })
    .await
    .ok()??;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

// ------------------------------------------------------------------ sistema

#[tauri::command]
fn set_hotkey(app: AppHandle, accel: String) -> Result<(), String> {
    let gs = app.global_shortcut();
    gs.unregister_all().map_err(err)?;
    let accel = accel.trim();
    if accel.is_empty() {
        return Ok(());
    }
    gs.on_shortcut(accel, |app, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            toggle_main_window(app);
        }
    })
    .map_err(|e| format!("No se pudo usar el atajo «{accel}»: {e}"))
}

#[tauri::command]
fn set_keep_in_tray(state: State<'_, AppState>, enabled: bool) {
    state.keep_in_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let al = app.autolaunch();
    if enabled {
        al.enable().map_err(err)
    } else if al.is_enabled().unwrap_or(false) {
        al.disable().map_err(err)
    } else {
        Ok(())
    }
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[derive(Serialize)]
struct AppInfo {
    version: String,
    started_hidden: bool,
}

#[tauri::command]
fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        started_hidden: state.started_hidden,
    }
}

// ------------------------------------------------------------------ actualizaciones

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let update = app.updater().map_err(err)?.check().await.map_err(err)?;
    Ok(update.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let Some(update) = app.updater().map_err(err)?.check().await.map_err(err)? else {
        return Ok(());
    };
    update.download_and_install(|_, _| {}, || {}).await.map_err(err)?;
    app.restart();
}

// ------------------------------------------------------------------ inicio

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let started_hidden = std::env::args().any(|a| a == "--hidden");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { keep_in_tray: AtomicBool::new(true), started_hidden })
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Mostrar Rocket", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Configuración", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &settings, &sep, &quit])?;

            let mut tray = TrayIconBuilder::with_id("rocket")
                .tooltip("Rocket")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "settings" => {
                        show_main_window(app);
                        if let Some(w) = main_window(app) {
                            let _ = w.emit("rocket-settings", ());
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let keep = window.state::<AppState>().keep_in_tray.load(Ordering::Relaxed);
                if keep {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_mode,
            set_level,
            start_resize,
            show_main,
            hide_main,
            start_drag,
            quit,
            load_config,
            save_config,
            export_config,
            import_config,
            pick_file,
            launch,
            reveal,
            get_icon,
            set_hotkey,
            set_keep_in_tray,
            set_autostart,
            get_autostart,
            app_info,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Rocket");
}
