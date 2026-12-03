use crate::{NativeWorkbench, RUN_MODIFIER, scroll};
use anyrender_tiny_skia::TinySkiaImageRenderer;
use blitz_dom::{BoundingRect, Document, NodeId};
use blitz_traits::events::{
    BlitzKeyEvent, BlitzPointerEvent, BlitzPointerId, KeyState, MouseEventButton,
    MouseEventButtons, PointerCoords, UiEvent,
};
use blitz_traits::shell::Viewport;
use keyboard_types::{Code, Key, Location, Modifiers, NamedKey};
use std::{error::Error, fs::File, io::BufWriter, path::Path};

type CheckResult<T> = Result<T, Box<dyn Error>>;

fn target(app: &NativeWorkbench, selector: &str) -> CheckResult<NodeId> {
    app.document
        .query_selector(selector)
        .map_err(|_| format!("invalid selector {selector}"))?
        .ok_or_else(|| format!("missing control {selector}").into())
}

fn click(app: &mut NativeWorkbench, selector: &str) -> CheckResult<()> {
    let id = target(app, selector)?;
    scroll::reveal(&mut app.document, id);
    app.resolve_and_settle(0.0, None);
    let rect = app
        .document
        .get_client_bounding_rect(id)
        .ok_or("control has no layout")?;
    let x = (rect.x + rect.width / 2.0) as f32;
    let y = (rect.y + rect.height / 2.0) as f32;
    let scroll = app.document.viewport_scroll();
    let mouse = BlitzPointerEvent {
        id: BlitzPointerId::MOUSE,
        is_primary: true,
        coords: PointerCoords {
            page_x: x + scroll.x as f32,
            page_y: y + scroll.y as f32,
            client_x: x,
            client_y: y,
            screen_x: x,
            screen_y: y,
        },
        button: MouseEventButton::Main,
        buttons: MouseEventButtons::Primary,
        mods: Modifiers::empty(),
        details: Default::default(),
        element: Default::default(),
        active_pointers: Default::default(),
    };
    app.handle_ui_event(UiEvent::PointerMove(mouse.clone()));
    app.handle_ui_event(UiEvent::PointerDown(mouse.clone()));
    app.handle_ui_event(UiEvent::PointerUp(BlitzPointerEvent {
        buttons: MouseEventButtons::empty(),
        ..mouse
    }));
    app.resolve_and_settle(0.0, None);
    Ok(())
}

fn key(app: &mut NativeWorkbench, key: Key, modifiers: Modifiers) {
    let event = BlitzKeyEvent {
        key,
        code: Code::Unidentified,
        modifiers,
        location: Location::Standard,
        is_auto_repeating: false,
        is_composing: false,
        state: KeyState::Pressed,
        text: None,
    };
    app.handle_ui_event(UiEvent::KeyDown(event.clone()));
    app.handle_ui_event(UiEvent::KeyUp(BlitzKeyEvent {
        state: KeyState::Released,
        ..event
    }));
    app.resolve_and_settle(0.0, None);
}

fn rect(app: &NativeWorkbench, selector: &str) -> CheckResult<BoundingRect> {
    scroll::frame(&app.document, target(app, selector)?)
        .ok_or_else(|| format!("missing geometry for {selector}").into())
}

fn rect_json(r: BoundingRect) -> String {
    format!(
        r#"{{"x":{},"y":{},"width":{},"height":{}}}"#,
        r.x, r.y, r.width, r.height
    )
}

fn check_scroll_and_wrap(app: &mut NativeWorkbench, width: u32) -> CheckResult<()> {
    let pane = target(app, "#tool-pane")?;
    let result = target(app, "#tool-output")?;
    let header = rect(app, ".topbar")?;
    let footer = rect(app, ".app-statusbar")?;
    let bounds = rect(app, "#tool-pane")?;
    let window_scroll = app.document.viewport_scroll();
    let before = *app
        .document
        .get_node(pane)
        .ok_or("pane removed")?
        .scroll_offset();
    // Verify a user scroll really moves the pane, not just the synthetic capture.
    app.document.scroll_node_by(pane, 0.0, -150.);
    let after = *app
        .document
        .get_node(pane)
        .ok_or("pane removed")?
        .scroll_offset();
    if after.y == before.y {
        // At the bottom already? Exercise the other direction.
        app.document.scroll_node_by(pane, 0.0, 150.);
        if app.document.get_node(pane).unwrap().scroll_offset().y == before.y {
            return Err("tool pane did not scroll".into());
        }
    }
    app.document
        .scroll_to(pane, before.x, before.y, blitz_dom::ScrollBehavior::Instant);
    scroll::reveal(&mut app.document, result);
    app.resolve_and_settle(0.0, None);
    let code = rect(app, "#tool-output")?;
    let pane_scroll = app.document.get_node(pane).unwrap().scroll_offset().y;
    let node = app.document.get_node(result).ok_or("result removed")?;
    let layout = node
        .element_data()
        .and_then(|e| e.inline_layout_data.as_ref())
        .ok_or("result has no line layout")?;
    let rows = layout.layout.lines().count();
    let last_line = layout
        .layout
        .lines()
        .last()
        .and_then(|l| layout.text.get(l.text_range()));
    println!(
        r#"geometry {{"rows":{rows},"result":{},"pane":{},"header":{},"footer":{},"paneScroll":{pane_scroll}}}"#,
        rect_json(code),
        rect_json(bounds),
        rect_json(header),
        rect_json(footer)
    );
    if rect(app, ".topbar")? != header
        || rect(app, ".app-statusbar")? != footer
        || app.document.viewport_scroll() != window_scroll
    {
        return Err("scrolling the tool moved the header, status bar or root viewport".into());
    }
    if bounds.y < header.y + header.height - 1.
        || bounds.y + bounds.height > footer.y + 1.
        || code.y < bounds.y - 1.
        || code.y + code.height > bounds.y + bounds.height + 1.
        || code.x < bounds.x - 1.
        || code.x + code.width > bounds.x + bounds.width + 1.
    {
        return Err(
            format!("result is clipped by the workbench shell: {code:?}, pane {bounds:?}").into(),
        );
    }
    // The immutable reference was recorded with Windows fonts. Other platforms
    // still check actual layout and visibility, not a Windows-specific font metric.
    if cfg!(target_os = "windows") && ((width == 390 && rows != 2) || (width == 1080 && rows != 1))
    {
        return Err(format!("unexpected number of result lines at width {width}: {rows}").into());
    }
    if cfg!(target_os = "windows") && width == 390 && last_line != Some("3") {
        return Err(format!("390px final digit wrapped differently: {last_line:?}").into());
    }
    Ok(())
}

fn check_navigation(app: &mut NativeWorkbench, width: u32) -> CheckResult<()> {
    let saved_scroll = app.pane_position().ok_or("missing radix pane")?.1;
    if width <= 760 {
        click(app, "#sidebar-toggle")?;
        target(app, "#sidebar[role=dialog][aria-modal=true]")?;
        key(app, Key::Named(NamedKey::Tab), Modifiers::SHIFT);
        let focused = app
            .document
            .get_focussed_node_id()
            .ok_or("drawer lost keyboard focus")?;
        if !app
            .document
            .node_element_ancestors(focused)
            .contains(&target(app, "#sidebar")?)
        {
            return Err("reverse tab escaped the modal drawer".into());
        }
        key(app, Key::Named(NamedKey::Escape), Modifiers::empty());
        if app.state.drawer_open()
            || app.document.get_focussed_node_id() != Some(target(app, "#sidebar-toggle")?)
        {
            return Err("Escape did not return focus to navigation trigger".into());
        }
    }
    click(app, "#open-tools")?;
    click(app, "#tool-unicode")?;
    click(app, "#tool-input")?;
    app.handle_ui_event(UiEvent::Paste("你好 · Rust".into()));
    click(app, "#tab-radix")?;
    if app.input() != Some("-0x20000000000001")
        || (app.pane_position().ok_or("missing restored pane")?.1 - saved_scroll).abs() > 1.
    {
        return Err("task switch lost radix draft or pane scroll".into());
    }
    click(app, "#run")?;
    click(app, "#result-destinations")?;
    click(app, "#result-to-unicode")?;
    if app.input() != Some("-9007199254740993")
        || app.document.get_focussed_node_id() != Some(target(app, "#tool-input")?)
    {
        return Err("sending the result did not open and focus the destination input".into());
    }
    click(app, "#undo")?;
    if app.input() != Some("你好 · Rust") {
        return Err("routing discarded destination draft".into());
    }
    Ok(())
}

pub fn run(viewport: Viewport, capture: Option<&Path>) -> CheckResult<()> {
    let (w, h) = viewport.window_size;
    let mut app = NativeWorkbench::new(viewport);
    app.resolve_and_settle(0.0, None);
    click(&mut app, "#from-10")?;
    for (direction, expected) in [
        (NamedKey::End, "#from-16"),
        (NamedKey::ArrowRight, "#from-2"),
        (NamedKey::Home, "#from-2"),
        (NamedKey::ArrowLeft, "#from-16"),
    ] {
        key(&mut app, Key::Named(direction), Modifiers::empty());
        if app.document.get_focussed_node_id() != Some(target(&app, expected)?)
            || target(&app, ".field-from [aria-pressed=true][tabindex='0']")?
                != target(&app, expected)?
        {
            return Err(format!(
                "segmented keyboard selection or focus did not move to {expected}"
            )
            .into());
        }
    }
    click(&mut app, "[data-action='to-10']")?;
    click(&mut app, "#tool-input")?;
    app.handle_ui_event(UiEvent::Paste("-0x20000000000001".into()));
    if app.input() != Some("-0x20000000000001") {
        return Err("native text input failed".into());
    }
    let expected = "-9007199254740993";
    let output = |app: &NativeWorkbench| -> CheckResult<String> {
        Ok(app
            .document
            .get_node(target(app, "#tool-output")?)
            .ok_or("result removed")?
            .text_content())
    };
    click(&mut app, "#run kbd")?;
    if output(&app)? != expected {
        return Err("nested button activation failed".into());
    }
    click(&mut app, "#tool-input")?;
    key(&mut app, Key::Character("a".into()), RUN_MODIFIER);
    app.handle_ui_event(UiEvent::Paste("FF".into()));
    key(&mut app, Key::Named(NamedKey::Enter), Modifiers::empty());
    if output(&app)? != "255" {
        return Err("keyboard conversion failed".into());
    }
    key(&mut app, Key::Character("a".into()), RUN_MODIFIER);
    app.handle_ui_event(UiEvent::Paste("invalid".into()));
    key(&mut app, Key::Named(NamedKey::Enter), Modifiers::empty());
    target(&app, ".task-error #tool-error")?;
    target(
        &app,
        "#output-card[data-result-state=error] #preview[disabled]",
    )?;
    if output(&app)? != "255" {
        return Err("failed run discarded the last result".into());
    }
    key(&mut app, Key::Character("a".into()), RUN_MODIFIER);
    app.handle_ui_event(UiEvent::Paste("-0x20000000000001".into()));
    key(&mut app, Key::Named(NamedKey::Enter), RUN_MODIFIER);
    if output(&app)? != expected {
        return Err("failed to restore the reference input".into());
    }
    click(&mut app, "#run")?;
    let geometry = check_scroll_and_wrap(&mut app, w);
    if let Some(path) = capture {
        let pixels = anyrender::render_to_buffer::<TinySkiaImageRenderer, _>(
            |scene| blitz_paint::paint_scene(scene, &mut app.document, 1.0, w, h, 0, 0),
            w,
            h,
        );
        let mut png = png::Encoder::new(BufWriter::new(File::create(path)?), w, h);
        png.set_color(png::ColorType::Rgba);
        png.set_depth(png::BitDepth::Eight);
        let mut writer = png.write_header()?;
        writer.write_image_data(&pixels)?;
        writer.finish()?;
    }
    geometry?;
    click(&mut app, "#clear")?;
    if app.input() != Some("") {
        return Err("native clear action failed".into());
    }
    click(&mut app, "#undo")?;
    if app.input() != Some("-0x20000000000001") {
        return Err("native undo failed".into());
    }
    for (area, other) in [("input", "output"), ("output", "input")] {
        let button = format!("#focus-{area}");
        click(&mut app, &button)?;
        let hidden = target(
            &app,
            &format!(".editors[data-focus={area}] > .{other}-card[inert]"),
        )?;
        if app
            .document
            .get_client_bounding_rect(hidden)
            .is_some_and(|r| r.height > 0.0)
        {
            return Err(format!("{other} panel still visible while {area} is maximized").into());
        }
        key(&mut app, Key::Named(NamedKey::Enter), Modifiers::empty());
        target(&app, ".editors:not([data-focus])")?;
        if app.document.get_focussed_node_id() != Some(target(&app, &button)?)
            || app.input() != Some("-0x20000000000001")
        {
            return Err(format!(
                "restoring {area}: focus {:?}, expected {:?}, input {:?}",
                app.document.get_focussed_node_id(),
                target(&app, &button)?,
                app.input()
            )
            .into());
        }
    }
    check_navigation(&mut app, w)?;
    println!("Native textbox, navigation, scroll, shortcut and undo passed: {expected}");
    Ok(())
}
