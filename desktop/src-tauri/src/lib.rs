//! Agentango as a desktop app: a window and a menu bar icon on top of the local backend.
//!
//! Closing the window hides it and the agents keep working. Quit stops the backend that the app
//! started, as Ctrl+C does with `make start`. A backend that was already running, started in a
//! terminal, keeps running.
//!
//! While the interface is open, the app watches the backend. If it stops, the window goes back to
//! its own page, which says what happened and offers to start it again.
//!
//! Links that ask for a new window, such as `target="_blank"`, open in the default browser: the
//! webview would otherwise ignore them.
//!
//! The menu bar icon shows how many agents need the user, and its menu lists them. The interface
//! sends that list when it changes (`set_attention`). While the user has it on, Agentango Island
//! shows the agents at the top of the screen (`island`).

mod attention;
mod backend;
mod island;

use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;

use attention::{Attention, Choice, Entry};
use backend::{Port, Start};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, Url, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// The backend this app started, if it started one.
#[derive(Default)]
struct Backend {
    child: Mutex<Option<Child>>,
    starting: Mutex<bool>,
    /// Set when the app quits, so stopping the backend is not reported as a problem.
    quitting: AtomicBool,
    /// The page of the app, shown while the backend starts and when it has a problem.
    home: Mutex<Option<Url>>,
}

/// What each agent of the menu bar menu opens, by the position in its id.
#[derive(Default)]
struct MenuBar {
    choices: Mutex<Vec<Choice>>,
}

/// What the page of the app shows when the backend cannot start or stops.
struct Problem<'a> {
    title: &'a str,
    message: &'a str,
    details: &'a str,
    /// The button that starts the backend again.
    action: &'a str,
}

impl<'a> Problem<'a> {
    fn new(message: &'a str, details: &'a str) -> Self {
        Problem {
            title: "Agentango could not start",
            message,
            details,
            action: "Try again",
        }
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_nspanel::init())
        .manage(Backend::default())
        .manage(MenuBar::default())
        .manage(island::Island::default())
        .invoke_handler(tauri::generate_handler![
            retry,
            page_shown,
            set_attention,
            set_island,
            island_ready,
            island_resize,
            island_open
        ])
        .setup(|app| {
            let window = create_main_window(app.handle())?;
            *app.state::<Backend>().home.lock().unwrap() = window.url().ok();
            menu_bar_icon(app.handle())?;
            start_in_background(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(false) if window.label() == island::LABEL => {
                island::lost_focus(window.app_handle());
            }
            _ => {}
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

const MENU_BAR_ICON: &str = "agentango";

fn menu_bar_icon(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(MENU_BAR_ICON)
        // The monochrome head of the brand kit: macOS tints it for light and dark menu bars.
        .icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Agentango")
        .menu(&menu_bar_menu(app, &[])?)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            id => {
                let state = app.state::<MenuBar>();
                let choice = attention::position(id)
                    .and_then(|position| state.choices.lock().unwrap().get(position).cloned());
                if let Some(choice) = choice {
                    show(app);
                    let _ = app.emit_to("main", "open-agent", choice);
                }
            }
        })
        .build(app)?;
    Ok(())
}

/// The agents that need the user, by project, then the items that are always there.
fn menu_bar_menu(app: &AppHandle, entries: &[Entry]) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    for entry in entries {
        match entry {
            Entry::Project(name) => menu.append(&MenuItem::new(app, name, false, None::<&str>)?)?,
            Entry::Agent { id, label } => {
                menu.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?
            }
        }
    }
    if !entries.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&MenuItem::with_id(
        app,
        "open",
        "Open Agentango",
        true,
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        "quit",
        "Quit Agentango",
        true,
        None::<&str>,
    )?)?;
    Ok(menu)
}

/// The main window turns Agentango Island on with its state, keeps it up to date, and turns it off
/// with nothing.
#[tauri::command]
fn set_island(app: AppHandle, state: Option<serde_json::Value>) {
    island::set(&app, state);
}

/// The page of the island loads and asks for the state.
#[tauri::command]
fn island_ready(app: AppHandle) -> Option<serde_json::Value> {
    island::ready(&app)
}

#[tauri::command]
fn island_resize(app: AppHandle, expanded: bool, height: f64) {
    island::resize(&app, expanded, height);
}

#[tauri::command]
fn island_open(app: AppHandle, choice: Option<Choice>) {
    island::open(&app, choice);
}

/// The interface sends who needs the user each time it changes.
#[tauri::command]
fn set_attention(app: AppHandle, projects: Attention) {
    show_attention(&app, &projects);
}

fn show_attention(app: &AppHandle, projects: &Attention) {
    let Some(icon) = app.tray_by_id(MENU_BAR_ICON) else {
        return;
    };
    let (entries, choices) = attention::entries(projects);
    let Ok(menu) = menu_bar_menu(app, &entries) else {
        return;
    };
    *app.state::<MenuBar>().choices.lock().unwrap() = choices;
    let _ = icon.set_menu(Some(menu));
    let _ = icon.set_title(attention::title(projects));
}

/// The window of `tauri.conf.json`, created here to hand links that ask for a new window to the
/// default browser.
fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .expect("tauri.conf.json has no main window")
        .clone();
    let opener = app.clone();
    WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, _| {
            if opens_in_browser(&url) {
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .build()
}

/// Only web and email links leave the app; anything else, such as `file:` or `javascript:`, is
/// ignored.
fn opens_in_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

pub(crate) fn show(app: &AppHandle) {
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

/// The page of the app shows while the backend starts, or with a problem. When it shows at any
/// other time, for example after going back in history, the backend is already answering: the
/// interface opens again, instead of the page waiting for a start that never comes.
#[tauri::command]
fn page_shown(app: AppHandle) {
    thread::spawn(move || {
        if *app.state::<Backend>().starting.lock().unwrap() {
            return;
        }
        if backend::probe(backend::PORT) == Port::Agentango {
            open_interface(&app);
        }
    });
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
        Port::Agentango => {
            open_interface(app);
            return watch_in_background(app.clone(), false);
        }
        Port::Other => {
            return problem(
                app,
                &Problem::new(
                    &format!(
                        "Port {} is in use by another program. Close it and try again.",
                        backend::PORT
                    ),
                    "",
                ),
            )
        }
        Port::Free => {}
    }
    let log = log_path();
    let child = match backend::spawn(&backend::checkout(), &log) {
        Ok(child) => child,
        Err(error) => return problem(app, &Problem::new(&error.to_string(), "")),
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
        Start::Ready => {
            open_interface(app);
            watch_in_background(app.clone(), true);
        }
        Start::Exited => {
            state.child.lock().unwrap().take();
            problem(
                app,
                &Problem::new(
                    &format!(
                        "The backend stopped while starting. The end of {}:",
                        log.display()
                    ),
                    &backend::tail(&log, 30),
                ),
            )
        }
        Start::TimedOut => {
            if let Some(mut child) = state.child.lock().unwrap().take() {
                backend::stop(&mut child);
            }
            problem(
                app,
                &Problem::new(
                    &format!(
                        "The backend did not answer in time. The end of {}:",
                        log.display()
                    ),
                    &backend::tail(&log, 30),
                ),
            )
        }
    }
}

fn open_interface(app: &AppHandle) {
    if let (Some(window), Ok(url)) = (main_window(app), backend::url().parse()) {
        let _ = window.navigate(url);
    }
}

/// Watches the backend while the interface is open: the process of the one the app started, or the
/// answers of one started in a terminal. When it stops, the window says so.
fn watch_in_background(app: AppHandle, started_by_app: bool) {
    thread::spawn(move || {
        let state = app.state::<Backend>();
        let quitting = || state.quitting.load(Ordering::SeqCst);
        if started_by_app {
            backend::wait_until_exited(
                || {
                    quitting()
                        || state
                            .child
                            .lock()
                            .unwrap()
                            .as_mut()
                            .is_none_or(backend::has_exited)
                },
                backend::WATCH_INTERVAL,
            );
        } else {
            backend::wait_until_silent(
                || !quitting() && backend::probe(backend::PORT) == Port::Agentango,
                backend::WATCH_INTERVAL,
            );
        }
        if quitting() {
            return;
        }
        if started_by_app {
            state.child.lock().unwrap().take();
            let log = log_path();
            stopped(
                &app,
                &Problem {
                    title: "Agentango stopped",
                    ..Problem::new(
                        &format!("The backend stopped. The end of {}:", log.display()),
                        &backend::tail(&log, 30),
                    )
                },
                "The backend stopped, and the agents with it.",
            );
        } else {
            stopped(
                &app,
                &Problem {
                    title: "Agentango stopped",
                    message: "Agentango, started in a terminal, stopped answering. Start it again \
                        in the terminal, or start it here.",
                    details: "",
                    action: "Start Agentango",
                },
                "Agentango, started in a terminal, stopped answering.",
            );
        }
    });
}

/// Shows the problem without bringing the window to the front: if it is not in front, a
/// notification says what happened.
fn stopped(app: &AppHandle, problem: &Problem, notification: &str) {
    let Some(window) = main_window(app) else {
        return;
    };
    show_problem(app, &window, problem);
    if !window.is_focused().unwrap_or(false) {
        let _ = app
            .notification()
            .builder()
            .title("Agentango stopped")
            .body(notification)
            .show();
    }
}

fn problem(app: &AppHandle, problem: &Problem) {
    if let Some(window) = main_window(app) {
        show_problem(app, &window, problem);
        show(app);
    }
}

/// Opens the page of the app with the problem in its fragment, which the page reads when it loads.
fn show_problem(app: &AppHandle, window: &WebviewWindow, problem: &Problem) {
    // Without the interface, nothing keeps the list or the island up to date.
    show_attention(app, &Attention::default());
    island::set(app, None);
    let Some(home) = app.state::<Backend>().home.lock().unwrap().clone() else {
        return;
    };
    let _ = window.navigate(problem_url(&home, problem));
}

fn problem_url(home: &Url, problem: &Problem) -> Url {
    let mut url = home.clone();
    url.query_pairs_mut()
        .clear()
        .append_pair("title", problem.title)
        .append_pair("message", problem.message)
        .append_pair("details", problem.details)
        .append_pair("action", problem.action);
    let fragment = url.query().unwrap_or_default().to_owned();
    url.set_query(None);
    url.set_fragment(Some(&fragment));
    url
}

fn stop_backend(app: &AppHandle) {
    let state = app.state::<Backend>();
    state.quitting.store(true, Ordering::SeqCst);
    let child = state.child.lock().unwrap().take();
    if let Some(mut child) = child {
        backend::stop(&mut child);
    }
}

fn log_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".agentango").join("desktop.log")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tauri handles file drops itself by default, and on macOS the page never gets them: the
    /// composer could not take dropped images.
    #[test]
    fn the_page_receives_dropped_files() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "main")
            .unwrap();
        assert_eq!(main["dragDropEnabled"], false);
    }

    /// macOS pauses the page of a hidden window after a few minutes, and the notifications for what
    /// the agents need come from that page.
    #[test]
    fn a_hidden_window_keeps_running() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "main")
            .unwrap();
        assert_eq!(main["backgroundThrottling"], "disabled");
    }

    /// The app creates the main window itself, to send new windows to the browser: Tauri must not
    /// create a second one from the config.
    #[test]
    fn the_app_creates_the_main_window() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "main")
            .unwrap();
        assert_eq!(main["create"], false);
    }

    /// Links with `target="_blank"` did nothing in the desktop app.
    #[test]
    fn web_and_email_links_open_in_the_browser() {
        for url in [
            "https://github.com/TheBrainBro/agentango/pull/1",
            "http://127.0.0.1:8080/",
            "mailto:someone@example.com",
        ] {
            assert!(opens_in_browser(&url.parse().unwrap()), "{url}");
        }
        for url in [
            "file:///etc/hosts",
            "javascript:alert(1)",
            "tauri://localhost/index.html",
        ] {
            assert!(!opens_in_browser(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn the_problem_goes_in_the_fragment() {
        let home: Url = "tauri://localhost/index.html".parse().unwrap();
        let url = problem_url(
            &home,
            &Problem {
                title: "Agentango stopped",
                message: "It stopped & more",
                details: "line one\nline #2",
                action: "Start Agentango",
            },
        );
        assert_eq!(url.query(), None);
        assert_eq!(url.path(), "/index.html");
        let read: Vec<(String, String)> = Url::parse(&format!("x:?{}", url.fragment().unwrap()))
            .unwrap()
            .query_pairs()
            .into_owned()
            .collect();
        assert_eq!(
            read,
            [
                ("title".into(), "Agentango stopped".into()),
                ("message".into(), "It stopped & more".into()),
                ("details".into(), "line one\nline #2".into()),
                ("action".into(), "Start Agentango".into()),
            ]
        );
    }
}
