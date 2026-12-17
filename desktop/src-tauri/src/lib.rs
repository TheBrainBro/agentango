//! Agentango as a desktop app: a window and a menu bar icon on top of the local backend.
//!
//! Closing the window hides it and the agents keep working. Quit stops the backend that the app
//! started, as Ctrl+C does with `make start`. A backend that was already running, started in a
//! terminal, keeps running.

mod backend;

use std::path::PathBuf;
use std::process::Child;
use std::sync::Mutex;
use std::thread;

use backend::{Port, Start};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow, WindowEvent};

/// The backend this app started, if it started one.
#[derive(Default)]
struct Backend {
    child: Mutex<Option<Child>>,
    starting: Mutex<bool>,
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .manage(Backend::default())
        .invoke_handler(tauri::generate_handler![retry])
        .setup(|app| {
            menu_bar_icon(app.handle())?;
            start_in_background(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Agentango could not open its window");

    app.run(|app, event| match event {
        // The Dock icon, or opening the app again.
        RunEvent::Reopen { .. } => show(app),
        RunEvent::Exit => stop_backend(app),
        _ => {}
    });
}

fn menu_bar_icon(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Agentango", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Agentango", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id("agentango")
        // The monochrome head of the brand kit: macOS tints it for light and dark menu bars.
        .icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Agentango")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn show(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn retry(app: AppHandle) {
    start_in_background(app);
}

fn start_in_background(app: AppHandle) {
    {
        let state = app.state::<Backend>();
        let mut starting = state.starting.lock().unwrap();
        if *starting {
            return;
        }
        *starting = true;
    }
    thread::spawn(move || {
        start(&app);
        *app.state::<Backend>().starting.lock().unwrap() = false;
    });
}

fn start(app: &AppHandle) {
    match backend::probe(backend::PORT) {
        Port::Agentango => return open_interface(app),
        Port::Other => {
            return problem(
                app,
                &format!(
                    "Port {} is in use by another program. Close it and try again.",
                    backend::PORT
                ),
                "",
            )
        }
        Port::Free => {}
    }
    let log = log_path();
    let child = match backend::spawn(&backend::checkout(), &log) {
        Ok(child) => child,
        Err(error) => return problem(app, &error.to_string(), ""),
    };
    let state = app.state::<Backend>();
    *state.child.lock().unwrap() = Some(child);
    let exited = || {
        state
            .child
            .lock()
            .unwrap()
            .as_mut()
            .is_none_or(backend::has_exited)
    };
    match backend::wait_for_start(exited) {
        Start::Ready => open_interface(app),
        Start::Exited => {
            state.child.lock().unwrap().take();
            problem(
                app,
                &format!(
                    "The backend stopped while starting. The end of {}:",
                    log.display()
                ),
                &backend::tail(&log, 30),
            )
        }
        Start::TimedOut => {
            if let Some(mut child) = state.child.lock().unwrap().take() {
                backend::stop(&mut child);
            }
            problem(
                app,
                &format!(
                    "The backend did not answer in time. The end of {}:",
                    log.display()
                ),
                &backend::tail(&log, 30),
            )
        }
    }
}

fn open_interface(app: &AppHandle) {
    if let (Some(window), Ok(url)) = (main_window(app), backend::url().parse()) {
        let _ = window.navigate(url);
    }
}

fn problem(app: &AppHandle, message: &str, details: &str) {
    if let Some(window) = main_window(app) {
        let call = format!(
            "window.showProblem({}, {})",
            serde_json::Value::from(message),
            serde_json::Value::from(details)
        );
        let _ = window.eval(call);
        show(app);
    }
}

fn stop_backend(app: &AppHandle) {
    if let Some(mut child) = app.state::<Backend>().child.lock().unwrap().take() {
        backend::stop(&mut child);
    }
}

fn log_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".agentango").join("desktop.log")
}
