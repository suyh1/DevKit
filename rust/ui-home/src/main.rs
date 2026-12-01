use devkit_ui_home::{home_launch_html, shared_home_html_with};
use std::io::{self, Write};
use std::path::PathBuf;

// The shared profile is accepted by the development oracle for DOM comparisons.
fn list(value: &str) -> Vec<&str> {
    value.split(',').filter(|id| !id.is_empty()).collect()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--shared") {
        let fields: Vec<_> = args[1..]
            .iter()
            .map(|s| s.to_str().ok_or("invalid argument"))
            .collect::<Result<_, _>>()?;
        let [order, pins, apple, workspace, search] = fields.as_slice() else {
            return Err("expected order, pins, apple, workspace, search".into());
        };
        let html = shared_home_html_with(
            &list(order),
            &list(pins),
            apple.parse()?,
            workspace.parse()?,
            search.parse()?,
        );
        io::stdout().lock().write_all(html.as_bytes())?;
        return Ok(());
    }
    let mut path = None;
    let mut apple = cfg!(target_os = "macos");
    let mut flags = args.into_iter();
    while let Some(flag) = flags.next() {
        if flag == "--export" {
            path = Some(PathBuf::from(flags.next().ok_or("missing output path")?));
        } else if flag == "--apple" {
            apple = true;
        } else if flag == "--ctrl" {
            apple = false;
        } else {
            return Err("usage: devkit-ui-home [--apple | --ctrl] [--export FILE]".into());
        }
    }
    let html = home_launch_html(apple);
    if let Some(file) = path {
        std::fs::write(file, html)?;
    } else {
        io::stdout().lock().write_all(html.as_bytes())?;
    }
    Ok(())
}
