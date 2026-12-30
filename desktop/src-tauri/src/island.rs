//! Agentango Island lives in the notch. At rest it has the size of the notch, black on black, and
//! shows nothing. When an agent needs the user, it grows two small wings at the sides of the notch.
//! When the cursor reaches it, it opens downwards into the list of the agents that work or need the
//! user, and it closes when the cursor leaves. On a screen without a notch, the same happens with a
//! small tab at the top center of the screen with the menu bar.
//!
//! The page draws the island and animates it evenly from the center: the panel grows at once to
//! hold it before and after a change, and shrinks to it when the animation ends.
//!
//! It is a macOS panel that does not activate the app: clicking it leaves the user in the app they
//! were in. Its page (`island.html`) comes from the backend, like the interface, and never talks to
//! the backend: the main window sends its state here (`set_island`), and this forwards it. Without
//! that state, which the main window sends only while the island is on, the panel does not exist.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl};
use tauri_nspanel::{
    tauri_panel, CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask,
};

use crate::attention::Choice;
use crate::notch;

pub const LABEL: &str = "island";

/// The tab that stands for the notch on a screen without one.
const TAB_WIDTH: f64 = 190.0;
/// Each wing, at the sides of the notch, while an agent needs the user.
const WING: f64 = 52.0;
const OPEN_WIDTH: f64 = 380.0;
const MAX_HEIGHT: f64 = 520.0;
const RADIUS: f64 = 10.0;
const WINGS_RADIUS: f64 = 14.0;
const OPEN_RADIUS: f64 = 22.0;
/// The cursor may leave for a moment, for example along the edge, without closing it.
const CLOSE_AFTER: Duration = Duration::from_millis(250);
/// How long the page takes to grow or shrink the island: the panel shrinks after it.
const ANIMATION: Duration = Duration::from_millis(280);

tauri_panel! {
    panel!(IslandPanel {
        config: {
            // It takes clicks without activating the app.
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

#[derive(Default)]
pub struct Island {
    /// The last state that the main window sent, for the page when it loads.
    state: Mutex<Option<Value>>,
    /// It could not open: it does not try again until the user turns it off and on.
    failed: Mutex<bool>,
    view: Mutex<View>,
}

#[derive(Default)]
struct View {
    open: bool,
    /// The height of everything the page shows when open.
    content: f64,
    /// Each entry and exit of the cursor, so a late close does not undo a new entry.
    hovers: u64,
    /// The frame of the panel, which can be larger than the island while it shrinks.
    window: Option<Frame>,
    /// Each new frame, so a late shrink does not undo a newer one.
    places: u64,
}

/// Where the island goes, in AppKit coordinates: points, from the bottom left of the main screen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Layout {
    pub left: f64,
    pub width: f64,
    /// The top edge of the screen.
    pub top: f64,
    /// The width of the notch, if the screen has one.
    pub notch: Option<f64>,
    /// The height of the notch, or of the menu bar.
    pub bar: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Rest,
    Wings,
    Open,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

impl Layout {
    /// The notch, or the tab in its place.
    fn gap(&self) -> f64 {
        self.notch.unwrap_or(TAB_WIDTH)
    }
}

/// The panel hangs from the top edge, centered on the notch.
pub fn frame(layout: Layout, mode: Mode, content: f64) -> Frame {
    let gap = layout.gap();
    let (width, height, radius) = match mode {
        Mode::Rest => (gap, layout.bar, RADIUS),
        Mode::Wings => (gap + 2.0 * WING, layout.bar, WINGS_RADIUS),
        Mode::Open => (
            OPEN_WIDTH.max(gap + 2.0 * WING),
            content.clamp(layout.bar, MAX_HEIGHT),
            OPEN_RADIUS,
        ),
    };
    Frame {
        x: (layout.left + (layout.width - width) / 2.0).round(),
        y: layout.top - height,
        width,
        height,
        radius,
    }
}

/// Open while the cursor is on it; at rest, with wings while an agent needs the user.
fn mode(open: bool, state: Option<&Value>) -> Mode {
    let waiting = state
        .and_then(|state| state.get("needYou"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if open {
        Mode::Open
    } else if waiting > 0 {
        Mode::Wings
    } else {
        Mode::Rest
    }
}

/// What the page needs to draw the island around the notch: its size and corners, inside a panel
/// that can be larger while it shrinks.
fn shape(layout: Layout, mode: Mode, island: Frame) -> Value {
    json!({
        "mode": mode,
        "bar": layout.bar,
        "gap": layout.gap(),
        "width": island.width,
        "height": island.height,
        "radius": island.radius,
        "openWidth": frame(layout, Mode::Open, 0.0).width,
    })
}

/// The panel holds the island before and after a change, so the page can animate between them: both
/// hang from the top, centered.
pub fn cover(before: Frame, after: Frame) -> Frame {
    let wider = if before.width > after.width {
        before
    } else {
        after
    };
    let height = before.height.max(after.height);
    Frame {
        x: wider.x,
        y: after.y + after.height - height,
        width: wider.width,
        height,
        radius: after.radius,
    }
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
            // Wings come and go with the agents that need the user.
            place(&handle);
        }
        None => {
            *handle.state::<Island>().failed.lock().unwrap() = false;
            close(&handle)
        }
    });
}

/// The page loads and asks for the state and its shape.
pub fn ready(app: &AppHandle) -> Value {
    let island = app.state::<Island>();
    let state = island.state.lock().unwrap().clone();
    let (open, content) = {
        let view = island.view.lock().unwrap();
        (view.open, view.content)
    };
    let mode = mode(open, state.as_ref());
    let shape = MainThreadMarker::new()
        .and_then(notch::layout)
        .map(|layout| shape(layout, mode, frame(layout, mode, content)));
    json!({ "state": state, "shape": shape })
}

/// The page says how tall it is when open.
pub fn content(app: &AppHandle, height: f64) {
    let island = app.state::<Island>();
    let mut view = island.view.lock().unwrap();
    if (view.content - height).abs() < 0.5 {
        return;
    }
    view.content = height;
    let open = view.open;
    drop(view);
    if open {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || place(&handle));
    }
}

/// The cursor enters or leaves the panel. Leaving closes it after a moment, unless it came back.
pub fn hover(app: &AppHandle, inside: bool) {
    let island = app.state::<Island>();
    let hovers = {
        let mut view = island.view.lock().unwrap();
        view.hovers += 1;
        view.hovers
    };
    if inside {
        show_open(app, true);
        return;
    }
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(CLOSE_AFTER);
        if handle.state::<Island>().view.lock().unwrap().hovers == hovers {
            show_open(&handle, false);
        }
    });
}

fn show_open(app: &AppHandle, open: bool) {
    {
        let island = app.state::<Island>();
        let mut view = island.view.lock().unwrap();
        if view.open == open {
            return;
        }
        view.open = open;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || place(&handle));
}

/// Gives the island the frame of its mode. The panel grows at once to hold the island before and
/// after, the page animates the island, evenly from the center, and then the panel shrinks to it.
fn place(app: &AppHandle) {
    let (Some(mtm), Ok(panel)) = (MainThreadMarker::new(), app.get_webview_panel(LABEL)) else {
        return;
    };
    let Some(layout) = notch::layout(mtm) else {
        return;
    };
    let island = app.state::<Island>();
    let mode = {
        let view = island.view.lock().unwrap();
        mode(view.open, island.state.lock().unwrap().as_ref())
    };
    let (target, window, places) = {
        let mut view = island.view.lock().unwrap();
        let target = frame(layout, mode, view.content);
        let window = view.window.map_or(target, |before| cover(before, target));
        view.window = Some(window);
        view.places += 1;
        (target, window, view.places)
    };
    notch::apply(panel.as_panel(), window);
    let _ = app.emit_to(LABEL, "island-shape", shape(layout, mode, target));
    if window == target {
        return;
    }
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(ANIMATION);
        let main = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let island = main.state::<Island>();
            let mut view = island.view.lock().unwrap();
            if view.places != places {
                return;
            }
            view.window = Some(target);
            drop(view);
            if let Ok(panel) = main.get_webview_panel(LABEL) {
                notch::apply(panel.as_panel(), target);
            }
        });
    });
}

/// Shows the main window and, when the user chose an agent, opens it there.
pub fn open(app: &AppHandle, choice: Option<Choice>) {
    show_open(app, false);
    crate::show(app);
    if let Some(choice) = choice {
        let _ = app.emit_to("main", "open-agent", choice);
    }
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let mtm = MainThreadMarker::new().ok_or(tauri::Error::FailedToReceiveMessage)?;
    let url = format!("{}/island.html", crate::backend::url())
        .parse()
        .map_err(|_| tauri::Error::InvalidWebviewUrl("island.html"))?;
    let panel = PanelBuilder::<_, IslandPanel>::new(app, LABEL)
        .url(WebviewUrl::External(url))
        .title("Agentango Island")
        // Over the menu bar, where the notch is.
        .level(PanelLevel::Status)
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
        .has_shadow(false)
        // Clear around the island, which the page draws and animates.
        .transparent(true)
        .with_window(|window| {
            window
                .decorations(false)
                .focused(false)
                .transparent(true)
                .resizable(false)
        })
        .build()?;
    let native = panel.as_panel();
    // Hiding the app, with Command-H, leaves the island on screen.
    native.setCanHide(false);
    if let Some(layout) = notch::layout(mtm) {
        let island = app.state::<Island>();
        let rest = frame(
            layout,
            mode(false, island.state.lock().unwrap().as_ref()),
            0.0,
        );
        island.view.lock().unwrap().window = Some(rest);
        notch::apply(native, rest);
    }
    notch::track(app, native, mtm);
    panel.show();
    Ok(())
}

fn close(app: &AppHandle) {
    *app.state::<Island>().view.lock().unwrap() = View::default();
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

    /// A MacBook Pro 14": a notch 185 points wide and 32 tall.
    const NOTCHED: Layout = Layout {
        left: 0.0,
        width: 1512.0,
        top: 982.0,
        notch: Some(185.0),
        bar: 32.0,
    };

    #[test]
    fn at_rest_it_covers_the_notch_exactly() {
        assert_eq!(
            frame(NOTCHED, Mode::Rest, 0.0),
            Frame {
                x: 664.0,
                y: 950.0,
                width: 185.0,
                height: 32.0,
                radius: 10.0
            }
        );
    }

    #[test]
    fn wings_grow_at_both_sides_of_the_notch() {
        let wings = frame(NOTCHED, Mode::Wings, 0.0);
        assert_eq!((wings.x, wings.width, wings.height), (612.0, 289.0, 32.0));
    }

    #[test]
    fn open_it_hangs_from_the_top_as_tall_as_its_list_up_to_a_limit() {
        let open = frame(NOTCHED, Mode::Open, 212.0);
        assert_eq!((open.x, open.width, open.height), (566.0, 380.0, 212.0));
        assert_eq!(open.y + open.height, NOTCHED.top);
        assert_eq!(frame(NOTCHED, Mode::Open, 2000.0).height, 520.0);
        assert_eq!(frame(NOTCHED, Mode::Open, 0.0).height, 32.0);
    }

    #[test]
    fn without_a_notch_a_tab_takes_its_place() {
        let screen = Layout {
            left: -1920.0,
            width: 1920.0,
            top: 1080.0,
            notch: None,
            bar: 24.0,
        };
        let rest = frame(screen, Mode::Rest, 0.0);
        assert_eq!(
            (rest.x, rest.y, rest.width, rest.height),
            (-1055.0, 1056.0, 190.0, 24.0)
        );
    }

    #[test]
    fn while_it_changes_the_panel_holds_the_island_before_and_after() {
        let rest = frame(NOTCHED, Mode::Rest, 0.0);
        let open = frame(NOTCHED, Mode::Open, 212.0);
        assert_eq!(cover(rest, open), open);
        assert_eq!(
            cover(open, rest),
            Frame {
                radius: rest.radius,
                ..open
            }
        );
        let wings = frame(NOTCHED, Mode::Wings, 0.0);
        let both = cover(wings, rest);
        assert_eq!(
            (both.x, both.width, both.height),
            (wings.x, wings.width, wings.height)
        );
        assert_eq!(both.y + both.height, NOTCHED.top);
    }

    #[test]
    fn it_opens_with_the_cursor_and_shows_wings_while_an_agent_needs_the_user() {
        let waiting = json!({ "needYou": 2 });
        let quiet = json!({ "needYou": 0, "working": 3 });
        assert_eq!(mode(true, Some(&quiet)), Mode::Open);
        assert_eq!(mode(false, Some(&waiting)), Mode::Wings);
        assert_eq!(mode(false, Some(&quiet)), Mode::Rest);
        assert_eq!(mode(false, None), Mode::Rest);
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
}
