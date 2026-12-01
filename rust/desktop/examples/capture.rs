//! Capture the actual native framebuffer via EFRAME_SCREENSHOT_TO.
use devkit_desktop::{Draft, Tool, launch};

fn main() -> eframe::Result {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let width = if args.iter().any(|arg| arg == "narrow") {
        390.0
    } else {
        1080.0
    };
    let mut drafts: [Draft; 3] = Default::default();
    let tool = Tool::Hash;
    let draft = &mut drafts[tool as usize];
    draft.input = if args.iter().any(|arg| arg == "large") {
        let row = "核对部署清单与本地版本。\n";
        row.repeat(1_990_000 / row.encode_utf16().count())
    } else {
        tool.sample(0).to_owned()
    };
    draft.run(tool);
    let theme = if args.iter().any(|arg| arg == "light") {
        eframe::egui::ThemePreference::Light
    } else {
        eframe::egui::ThemePreference::Dark
    };
    launch([width, 720.0], theme, tool, drafts)
}
