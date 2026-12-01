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
        "核对部署清单与本地版本。\n".repeat(80_000)
    } else {
        "你好，开发者！Hello, DevKit.".to_owned()
    };
    draft.run(tool);
    launch([width, 720.0], tool, drafts)
}
