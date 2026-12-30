//! The AppKit side of Agentango Island: where the notch is, moving and rounding the panel, and
//! knowing when the cursor enters or leaves it, also while the user works in another app.

use std::cell::RefCell;
use std::sync::OnceLock;

use tauri::AppHandle;
use tauri_nspanel::objc2::rc::Retained;
use tauri_nspanel::objc2::runtime::AnyObject;
use tauri_nspanel::objc2::{
    define_class, msg_send, AllocAnyThread, MainThreadMarker, MainThreadOnly,
};
use tauri_nspanel::objc2_app_kit::{
    NSEvent, NSPanel, NSScreen, NSTrackingArea, NSTrackingAreaOptions,
};
use tauri_nspanel::objc2_foundation::{NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize};

use crate::island::{Frame, Layout};

/// The menu bar of a screen whose menu bar is hidden until the cursor reaches it.
const FALLBACK_BAR: f64 = 24.0;

/// The screen with a notch, or the one with the menu bar when none has one.
pub fn layout(mtm: MainThreadMarker) -> Option<Layout> {
    let screens = NSScreen::screens(mtm);
    let notched = screens
        .iter()
        .find(|screen| screen.safeAreaInsets().top > 0.0);
    let screen = notched.or_else(|| screens.firstObject())?;
    let frame = screen.frame();
    let inset = screen.safeAreaInsets().top;
    let notch = if inset > 0.0 {
        let left = screen.auxiliaryTopLeftArea().size.width;
        let right = screen.auxiliaryTopRightArea().size.width;
        Some(frame.size.width - left - right).filter(|width| *width > 0.0)
    } else {
        None
    };
    let menu_bar = frame.origin.y + frame.size.height - visible_top(&screen);
    Some(Layout {
        left: frame.origin.x,
        width: frame.size.width,
        top: frame.origin.y + frame.size.height,
        notch,
        bar: if inset > 0.0 {
            inset
        } else if menu_bar > 0.0 {
            menu_bar
        } else {
            FALLBACK_BAR
        },
    })
}

fn visible_top(screen: &NSScreen) -> f64 {
    let visible = screen.visibleFrame();
    visible.origin.y + visible.size.height
}

/// Moves the panel, which grows and shrinks from the top, and rounds its lower corners.
pub fn apply(panel: &NSPanel, frame: Frame, animate: bool) {
    let rect = NSRect::new(
        NSPoint::new(frame.x, frame.y),
        NSSize::new(frame.width, frame.height),
    );
    panel.setFrame_display_animate(rect, true, animate);
    round(panel, frame.radius);
}

/// Only the lower corners: the upper edge touches the top of the screen.
fn round(panel: &NSPanel, radius: f64) {
    let Some(view) = panel.contentView() else {
        return;
    };
    view.setWantsLayer(true);
    // CALayer corners: 1 and 2 are the lower ones in AppKit's coordinates, 4 and 8 in a flipped
    // view.
    let lower: usize = if view.isFlipped() { 4 | 8 } else { 1 | 2 };
    unsafe {
        let layer: Option<Retained<AnyObject>> = msg_send![&*view, layer];
        if let Some(layer) = layer {
            let _: () = msg_send![&*layer, setCornerRadius: radius];
            let _: () = msg_send![&*layer, setMasksToBounds: true];
            let _: () = msg_send![&*layer, setMaskedCorners: lower];
        }
    }
}

static APP: OnceLock<AppHandle> = OnceLock::new();

thread_local! {
    /// A tracking area does not keep its owner alive.
    static OWNER: RefCell<Option<Retained<HoverOwner>>> = const { RefCell::new(None) };
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "AgentangoIslandHover"]
    struct HoverOwner;

    unsafe impl NSObjectProtocol for HoverOwner {}

    impl HoverOwner {
        #[unsafe(method(mouseEntered:))]
        fn mouse_entered(&self, _event: &NSEvent) {
            if let Some(app) = APP.get() {
                crate::island::hover(app, true);
            }
        }

        #[unsafe(method(mouseExited:))]
        fn mouse_exited(&self, _event: &NSEvent) {
            if let Some(app) = APP.get() {
                crate::island::hover(app, false);
            }
        }
    }
);

/// Tells the island when the cursor enters or leaves the panel, whichever app is in front. The area
/// follows the size of the panel.
pub fn track(app: &AppHandle, panel: &NSPanel, mtm: MainThreadMarker) {
    let _ = APP.set(app.clone());
    let Some(view) = panel.contentView() else {
        return;
    };
    let owner: Retained<HoverOwner> = unsafe { msg_send![HoverOwner::alloc(mtm), init] };
    let options = NSTrackingAreaOptions::MouseEnteredAndExited
        | NSTrackingAreaOptions::ActiveAlways
        | NSTrackingAreaOptions::InVisibleRect;
    let area = unsafe {
        NSTrackingArea::initWithRect_options_owner_userInfo(
            NSTrackingArea::alloc(),
            view.bounds(),
            options,
            Some(&owner),
            None,
        )
    };
    view.addTrackingArea(&area);
    OWNER.with(|cell| *cell.borrow_mut() = Some(owner));
}
