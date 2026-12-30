//! Agentango Island: a small panel at the top center of the main display, over other apps, with how
//! many agents work and need the user. It opens into the list of those agents.
//!
//! It is a macOS panel that does not activate the app: clicking it leaves the user in the app they
//! were in. Its page (`island.html`) comes from the backend, like the interface, and never talks to
//! the backend: the main window sends its state here (`set_island`), and this forwards it. Without
//! that state, which the main window sends only while the island is on, the panel does not exist.

use std::sync::Mutex;

use serde_json::Value;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, WebviewUrl,
};
use tauri_nspanel::{
    tauri_panel, CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask,
};

use crate::attention::Choice;

pub const LABEL: &str = "island";

const COLLAPSED: (f64, f64) = (280.0, 40.0);
const EXPANDED_WIDTH: f64 = 360.0;
const MAX_HEIGHT: f64 = 480.0;
/// Below the menu bar.
const MARGIN: f64 = 8.0;
const COLLAPSED_RADIUS: f64 = 20.0;
const EXPANDED_RADIUS: f64 = 18.0;
/// The color of the page, so the panel never flashes white while it loads.
const BACKGROUND: (u8, u8, u8) = (0x0d, 0x0a, 0x12);

tauri_panel! {
    panel!(IslandPanel {
        config: {
            // It takes clicks without activating the app, and knows when the user clicks elsewhere.
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

/// The last state that the main window sent, for the page when it loads.
#[derive(Default)]
pub struct Island {
    state: Mutex<Option<Value>>,
    /// It could not open: it does not try again until the user turns it off and on.
    failed: Mutex<bool>,
}

/// The work area of a display, in logical points: the screen without the menu bar and the Dock.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

/// Where the island goes: centered, just below the menu bar. Open, it is as tall as its list, up to
/// a limit after which the list scrolls.
pub fn frame(area: Area, expanded: bool, content_height: f64) -> Frame {
    let (width, height, radius) = if expanded {
        let height = content_height.clamp(COLLAPSED.1, MAX_HEIGHT);
        (EXPANDED_WIDTH, height, EXPANDED_RADIUS)
    } else {
        (COLLAPSED.0, COLLAPSED.1, COLLAPSED_RADIUS)
    };
    Frame {
        x: (area.x + (area.width - width) / 2.0).round(),
        y: area.y + MARGIN,
        width,
        height,
        radius,
    }
}

fn main_display(app: &AppHandle) -> Option<Area> {
    let monitor = app.primary_monitor().ok()??;
    let scale = monitor.scale_factor();
    let work = monitor.work_area();
    Some(Area {
        x: f64::from(work.position.x) / scale,
        y: f64::from(work.position.y) / scale,
        width: f64::from(work.size.width) / scale,
    })
}

/// The main window turns the island on with its state, updates it, or turns it off with nothing.
pub fn set(app: &AppHandle, state: Option<Value>) {
    *app.state::<Island>().state.lock().unwrap() = state.clone();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || match state {
        Some(state) => {
            if handle.get_webview_window(LABEL).is_none() {
                let island = handle.state::<Island>();
                if *island.failed.lock().unwrap() {
                    return;
                }
                if let Err(error) = create(&handle) {
                    eprintln!("Agentango Island could not open: {error}");
                    *island.failed.lock().unwrap() = true;
                    close(&handle);
                }
                // The page asks for the state when it loads.
                return;
            }
            let _ = handle.emit_to(LABEL, "island-state", state);
        }
        None => {
            *handle.state::<Island>().failed.lock().unwrap() = false;
            close(&handle)
        }
    });
}

pub fn ready(app: &AppHandle) -> Option<Value> {
    app.state::<Island>().state.lock().unwrap().clone()
}

pub fn resize(app: &AppHandle, expanded: bool, content_height: f64) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let (Some(area), Some(window)) = (main_display(&handle), handle.get_webview_window(LABEL))
        else {
            return;
        };
        let frame = frame(area, expanded, content_height);
        let _ = window.set_size(Size::Logical(LogicalSize::new(frame.width, frame.height)));
        let _ = window.set_position(Position::Logical(LogicalPosition::new(frame.x, frame.y)));
        if let Ok(panel) = handle.get_webview_panel(LABEL) {
            panel.set_corner_radius(frame.radius);
        }
    });
}

/// Shows the main window and, when the user chose an agent, opens it there.
pub fn open(app: &AppHandle, choice: Option<Choice>) {
    crate::show(app);
    if let Some(choice) = choice {
        let _ = app.emit_to("main", "open-agent", choice);
    }
}

/// The user clicked outside the island: it closes its list.
pub fn lost_focus(app: &AppHandle) {
    let _ = app.emit_to(LABEL, "island-collapse", ());
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let area = main_display(app).unwrap_or(Area {
        x: 0.0,
        y: 25.0,
        width: 1440.0,
    });
    let frame = frame(area, false, 0.0);
    let url = format!("{}/island.html", crate::backend::url())
        .parse()
        .map_err(|_| tauri::Error::InvalidWebviewUrl("island.html"))?;
    let (red, green, blue) = BACKGROUND;
    let panel = PanelBuilder::<_, IslandPanel>::new(app, LABEL)
        .url(WebviewUrl::External(url))
        .title("Agentango Island")
        .size(Size::Logical(LogicalSize::new(frame.width, frame.height)))
        .position(Position::Logical(LogicalPosition::new(frame.x, frame.y)))
        .level(PanelLevel::Floating)
        // The window is created without its frame: AppKit refuses to remove the title bar of a live
        // window, and the plugin then closes it. Clicks on the panel never activate the app.
        .add_style_mask(StyleMask::empty().nonactivating_panel())
        // On every desktop, without moving with them, and out of the window cycle.
        .collection_behavior(
            CollectionBehavior::new()
                .can_join_all_spaces()
                .stationary()
                .ignores_cycle(),
        )
        .hides_on_deactivate(false)
        .has_shadow(true)
        .corner_radius(frame.radius)
        .with_window(move |window| {
            window
                .decorations(false)
                .focused(false)
                .background_color(tauri::window::Color(red, green, blue, 255))
                .resizable(false)
        })
        .build()?;
    // Hiding the app, with Command-H, leaves the island on screen.
    panel.as_panel().setCanHide(false);
    panel.show();
    Ok(())
}

fn close(app: &AppHandle) {
    // The plugin keeps its panels until told: otherwise turning the island on again would find the
    // old one, without a window.
    app.remove_webview_panel(LABEL);
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Area = Area {
        x: 0.0,
        y: 33.0,
        width: 1512.0,
    };

    #[test]
    fn the_island_is_centered_below_the_menu_bar() {
        assert_eq!(
            frame(AREA, false, 0.0),
            Frame {
                x: 616.0,
                y: 41.0,
                width: 280.0,
                height: 40.0,
                radius: 20.0
            }
        );
    }

    #[test]
    fn open_it_is_as_tall_as_its_list_up_to_a_limit() {
        let open = frame(AREA, true, 212.4);
        assert_eq!((open.x, open.width, open.height), (576.0, 360.0, 212.4));
        assert_eq!(frame(AREA, true, 2000.0).height, 480.0);
        assert_eq!(frame(AREA, true, 0.0).height, 40.0);
    }

    /// `no_activate` makes the app prohibited while the panel is created, and macOS then hides the
    /// app: the main window went away, and the island with it. Removing the title bar of the live
    /// window made AppKit refuse it, and the plugin closed the island each time it opened.
    #[test]
    fn creating_the_island_does_not_hide_the_app_or_fail() {
        let code = include_str!("island.rs");
        let builder = &code[code.find("PanelBuilder::<").unwrap()..code.find(".build()?").unwrap()];
        assert!(!builder.contains(".no_activate("));
        // Replacing the style mask of the live window fails and closes it.
        assert!(!builder.contains(".style_mask("));
        assert!(builder.contains(".decorations(false)"));
    }

    #[test]
    fn it_follows_a_display_that_does_not_start_at_zero() {
        let area = Area {
            x: 1512.0,
            y: 25.0,
            width: 1920.0,
        };
        assert_eq!(frame(area, false, 0.0).x, 2332.0);
    }
}
