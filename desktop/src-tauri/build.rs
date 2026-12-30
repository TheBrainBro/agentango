fn main() {
    // With a manifest, every page needs a capability to call these commands: without one, Tauri lets
    // any local page call them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "retry",
            "page_shown",
            "set_attention",
            "set_island",
            "island_ready",
            "island_resize",
            "island_open",
        ]),
    ))
    .expect("the desktop app could not be built");
}
