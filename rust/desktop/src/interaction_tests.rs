use super::*;
use egui::{Event, Id, ImeEvent, Key, Modifiers, RawInput};

fn key(key: Key, modifiers: Modifiers) -> Event {
    Event::Key {
        key,
        physical_key: None,
        pressed: true,
        repeat: false,
        modifiers,
    }
}

#[test]
fn tab_ime_run_and_read_only_copy_work_at_both_widths() {
    for width in [390.0, 1080.0] {
        let ctx = egui::Context::default();
        let mut app = Workbench {
            tool: Tool::Base64,
            drafts: Default::default(),
        };
        let frame = |app: &mut Workbench, events: Vec<Event>| {
            ctx.run_ui(
                RawInput {
                    screen_rect: Some(egui::Rect::from_min_size(
                        egui::Pos2::ZERO,
                        vec2(width, 720.0),
                    )),
                    events,
                    ..Default::default()
                },
                |ui| app.draw(ui),
            )
        };
        let input = Id::unique(("editor", "base64", false, 0usize));
        let output = Id::unique(("editor", "base64", true, 0usize));
        frame(&mut app, vec![]).drop_without_applying_deltas();
        for _ in 0..24 {
            frame(&mut app, vec![key(Key::Tab, Modifiers::NONE)]).drop_without_applying_deltas();
            if ctx.memory(|mem| mem.has_focus(input)) {
                break;
            }
        }
        assert!(
            ctx.memory(|mem| mem.has_focus(input)),
            "keyboard could not reach input at {width}"
        );
        frame(
            &mut app,
            vec![
                Event::Ime(ImeEvent::Preedit {
                    text: "ni".into(),
                    active_range_chars: None,
                }),
                Event::Ime(ImeEvent::Commit("你好".into())),
            ],
        )
        .drop_without_applying_deltas();
        assert_eq!(app.drafts[0].input, "你好");
        frame(&mut app, vec![key(Key::Enter, Modifiers::COMMAND)]).drop_without_applying_deltas();
        assert_eq!(app.drafts[0].output.as_deref(), Some("5L2g5aW9"));
        for _ in 0..24 {
            frame(&mut app, vec![key(Key::Tab, Modifiers::NONE)]).drop_without_applying_deltas();
            if ctx.memory(|mem| mem.has_focus(output)) {
                break;
            }
        }
        assert!(
            ctx.memory(|mem| mem.has_focus(output)),
            "keyboard could not reach output at {width}"
        );
        let copied = frame(&mut app, vec![key(Key::A, Modifiers::COMMAND), Event::Copy]);
        assert!(
            copied
                .platform_output
                .commands
                .iter()
                .any(|cmd| matches!(cmd, egui::OutputCommand::CopyText(v) if v=="5L2g5aW9"))
        );
        copied.drop_without_applying_deltas();
        frame(&mut app, vec![Event::Text("x".into())]).drop_without_applying_deltas();
        assert_eq!(app.drafts[0].output.as_deref(), Some("5L2g5aW9"));
    }
}
