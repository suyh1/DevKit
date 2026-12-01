#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() -> eframe::Result {
    devkit_desktop::launch(
        [1080.0, 720.0],
        Default::default(),
        devkit_desktop::Tool::Base64,
        Default::default(),
    )
}
