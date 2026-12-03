#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod scroll;
mod self_check;
mod workbench;

use anyrender_tiny_skia::TinySkiaWindowRenderer;
use blitz_dom::{
    DocGuard, DocGuardMut, Document, DocumentConfig, EventDriver, EventHandler, LocalName, NodeId,
};
use blitz_html::{HtmlDocument, HtmlProvider};
use blitz_shell::{
    BlitzApplication, BlitzShellProxy, DataUriNetProvider, WindowConfig, create_default_event_loop,
};
use blitz_traits::{
    events::{DomEvent, DomEventData, EventState, UiEvent},
    shell::{ColorScheme, Viewport},
};
use keyboard_types::{Key, Modifiers, NamedKey};
use std::{
    collections::HashMap,
    error::Error,
    sync::Arc,
    task::{Context, Waker},
};
use winit::{dpi::LogicalSize, window::WindowAttributes};
use workbench::Workbench;

#[cfg(target_os = "macos")]
const RUN_MODIFIER: Modifiers = Modifiers::META;
#[cfg(not(target_os = "macos"))]
const RUN_MODIFIER: Modifiers = Modifiers::CONTROL;

enum Command {
    Edit,
    Activate(String),
    Select(String), // Keyboard traversal also moves focus to the new selection.
    Focus(NodeId),
}

struct Actions<'a>(&'a mut Vec<Command>, bool);

impl EventHandler for Actions<'_> {
    fn handle_event(
        &mut self,
        chain: &[NodeId],
        event: &mut DomEvent,
        doc: &mut dyn Document,
        state: &mut EventState,
    ) {
        let dom = doc.inner();
        let command = match &event.data {
            DomEventData::KeyDown(key)
                if self.1 && !key.is_composing && key.key == Key::Named(NamedKey::Escape) =>
            {
                Command::Activate("sidebar-close".into())
            }
            DomEventData::KeyDown(key) if self.1 && key.key == Key::Named(NamedKey::Tab) => {
                let Ok(items) = dom.query_selector_all("#sidebar button:not([disabled])") else {
                    return;
                };
                if items.is_empty() {
                    return;
                }
                let backwards = key.modifiers.contains(Modifiers::SHIFT);
                let index = dom
                    .get_focussed_node_id()
                    .and_then(|v| items.iter().position(|id| *id == v));
                let next = match (index, backwards) {
                    (Some(i), true) => (i + items.len() - 1) % items.len(),
                    (Some(i), false) => (i + 1) % items.len(),
                    (None, true) => items.len() - 1,
                    (None, false) => 0,
                };
                Command::Focus(items[next])
            }
            DomEventData::Input(_) if dom.get_element_by_id("tool-input") == Some(event.target) => {
                Command::Edit
            }
            DomEventData::KeyDown(key)
                if !key.is_composing
                    && !key.is_auto_repeating
                    && key.key == Key::Named(NamedKey::Enter)
                    && !self.1
                    && (key.modifiers == RUN_MODIFIER
                        || (key.modifiers.is_empty()
                            && dom.get_element_by_id("tool-input") == Some(event.target)
                            && dom
                                .get_node(event.target)
                                .and_then(|n| n.attr(LocalName::from("type")))
                                == Some("text"))) =>
            {
                Command::Activate("run".into())
            }
            DomEventData::KeyDown(key)
                if !key.is_composing
                    && matches!(
                        key.key,
                        Key::Named(
                            NamedKey::Home
                                | NamedKey::End
                                | NamedKey::ArrowLeft
                                | NamedKey::ArrowRight
                        )
                    ) =>
            {
                if dom
                    .get_node(event.target)
                    .and_then(|n| n.attr(LocalName::from("role")))
                    == Some("tab")
                {
                    let Ok(tabs) = dom.query_selector_all(".task-tabs [role=tab]") else {
                        return;
                    };
                    let Some(i) = tabs.iter().position(|id| *id == event.target) else {
                        return;
                    };
                    let next = match key.key {
                        Key::Named(NamedKey::Home) => 0,
                        Key::Named(NamedKey::End) => tabs.len() - 1,
                        Key::Named(NamedKey::ArrowLeft) => (i + tabs.len() - 1) % tabs.len(),
                        _ => (i + 1) % tabs.len(),
                    };
                    let Some(action) = dom
                        .get_node(tabs[next])
                        .and_then(|n| n.attr(LocalName::from("data-action")))
                    else {
                        return;
                    };
                    Command::Select(action.to_owned())
                } else {
                    let Some(group) = chain
                        .iter()
                        .filter_map(|id| dom.get_node(*id))
                        .find(|n| n.attr(LocalName::from("role")) == Some("group"))
                    else {
                        return;
                    };
                    let buttons: Vec<_> = group
                        .children
                        .iter()
                        .filter_map(|id| {
                            let n = dom.get_node(*id)?;
                            if n.attr(LocalName::from("disabled")).is_some() {
                                return None;
                            }
                            Some((*id, n.attr(LocalName::from("data-action"))?))
                        })
                        .collect();
                    let Some(index) = buttons.iter().position(|(id, _)| *id == event.target) else {
                        return;
                    };
                    let next = match key.key {
                        Key::Named(NamedKey::Home) => 0,
                        Key::Named(NamedKey::End) => buttons.len() - 1,
                        Key::Named(NamedKey::ArrowLeft) => {
                            (index + buttons.len() - 1) % buttons.len()
                        }
                        _ => (index + 1) % buttons.len(),
                    };
                    Command::Select(buttons[next].1.to_owned())
                }
            }
            data => {
                let activate = match data {
                    DomEventData::Click(_) => true,
                    DomEventData::KeyDown(key) => {
                        !key.is_auto_repeating
                            && !key.is_composing
                            && key.modifiers.is_empty()
                            && key.key == Key::Named(NamedKey::Enter)
                    }
                    DomEventData::KeyUp(key) => {
                        !key.is_composing
                            && key.modifiers.is_empty()
                            && matches!(&key.key, Key::Character(c) if c == " ")
                    }
                    _ => false,
                };
                if !activate {
                    return;
                }
                let Some(action) = chain.iter().find_map(|id| {
                    let node = dom.get_node(*id)?;
                    let action = node.attr(LocalName::from("data-action"))?;
                    node.attr(LocalName::from("disabled"))
                        .is_none()
                        .then_some(action)
                }) else {
                    return;
                };
                Command::Activate(action.to_owned())
            }
        };
        if !matches!(command, Command::Edit) {
            state.prevent_default();
        }
        self.0.push(command);
        state.request_redraw();
    }
}

struct NativeWorkbench {
    document: HtmlDocument,
    state: Workbench,
    // Key by tool, not the ephemeral Blitz node id recreated by set_inner_html.
    positions: HashMap<String, f64>,
    restore_scroll: bool,
    reveal_focus: bool,
}

impl NativeWorkbench {
    fn new(viewport: Viewport) -> Self {
        stylo_static_prefs::set_pref!("layout.css.has-selector.enabled", true);
        let mut state = Workbench::default();
        state.set_narrow(viewport.logical_size().0 <= 760.);
        let document = HtmlDocument::from_html(
            &workbench::page(&state),
            DocumentConfig {
                viewport: Some(viewport),
                html_parser_provider: Some(Arc::new(HtmlProvider)),
                net_provider: Some(DataUriNetProvider::shared(None)),
                ..Default::default()
            },
        );
        Self {
            state,
            document,
            positions: HashMap::new(),
            restore_scroll: false,
            reveal_focus: false,
        }
    }

    fn input(&self) -> Option<&str> {
        let field = self.document.get_element_by_id("tool-input")?;
        let editor = self
            .document
            .get_node(field)?
            .element_data()?
            .text_input_data()?;
        Some(editor.editor.raw_text())
    }

    fn refresh(&mut self, commands: Vec<Command>) {
        for command in commands {
            let editing = matches!(command, Command::Edit);
            let action = match &command {
                Command::Focus(id) => {
                    self.document.set_focus_to(*id);
                    self.reveal_focus = true;
                    continue;
                }
                Command::Edit => "edit",
                Command::Activate(action) | Command::Select(action) => action.as_str(),
            };
            // Blitz does not lay out/initialize the editor under display:none.
            // Its empty text buffer is not an edit to the stored draft.
            let input = if self.state.input_hidden() {
                self.state.saved_input()
            } else {
                self.input().unwrap_or_else(|| self.state.saved_input())
            }
            .to_owned();
            let changed = self
                .state
                .result_action(action, &input, |text| {
                    self.document.shell_provider.set_clipboard_text(text)
                })
                .unwrap_or_else(|| self.state.apply(action, &input));
            if editing
                && let Some(text) = self
                    .document
                    .get_element_by_id("input-count")
                    .and_then(|id| self.document.get_node(id)?.children.first().copied())
            {
                self.document
                    .mutate()
                    .set_node_text(text, &workbench::input_count(&self.state));
            }
            if !changed {
                continue;
            }
            if editing || action == "run" {
                if let Some(id) = self.document.get_element_by_id("active-task-tab") {
                    self.document.mutate().set_attribute(
                        id,
                        blitz_dom::QualName::new(
                            None,
                            blitz_dom::Namespace::from(""),
                            LocalName::from("data-status"),
                        ),
                        workbench::status(&self.state),
                    );
                }
                if let Some(id) = self.document.get_element_by_id("tool-feedback") {
                    self.document
                        .mutate()
                        .set_inner_html(id, &workbench::feedback(&self.state));
                }
                if let Some(id) = self.document.get_element_by_id("output-card") {
                    let attr = blitz_dom::QualName::new(
                        None,
                        blitz_dom::Namespace::from(""),
                        LocalName::from("data-result-state"),
                    );
                    let mut dom = self.document.mutate();
                    dom.set_attribute(id, attr, workbench::status(&self.state));
                    dom.set_inner_html(id, &workbench::output(&self.state));
                }
                continue;
            }
            let focused = if action.starts_with("result-to-") {
                Some("tool-input".into())
            } else if let Some(id) = self.state.shell_focus(action) {
                Some(id)
            } else if matches!(command, Command::Select(_))
                || self.document.get_element_by_id(action).is_some()
            {
                Some(action.to_owned())
            } else {
                self.document
                    .get_focussed_node_id()
                    .and_then(|id| self.document.get_node(id)?.attr(LocalName::from("id")))
                    .map(str::to_owned)
            };
            self.repaint_shell(focused);
        }
    }

    fn repaint_shell(&mut self, focused: Option<String>) {
        if let Some((tool, y)) = self.pane_position() {
            self.positions.insert(tool, y);
        }
        if let Some(root) = self.document.get_element_by_id("native-workbench") {
            self.document
                .mutate()
                .set_inner_html(root, &workbench::content(&self.state));
            self.restore_scroll = true;
        }
        if let Some(id) = focused.and_then(|id| self.document.get_element_by_id(&id)) {
            self.document.set_focus_to(id);
            self.reveal_focus = true;
        }
    }

    fn pane_position(&self) -> Option<(String, f64)> {
        let pane = self
            .document
            .get_node(self.document.get_element_by_id("tool-pane")?)?;
        Some((
            pane.attr(LocalName::from("aria-labelledby"))?.to_owned(),
            pane.scroll_offset().y,
        ))
    }
}

impl Document for NativeWorkbench {
    fn inner(&self) -> DocGuard<'_> {
        self.document.inner()
    }
    fn inner_mut(&mut self) -> DocGuardMut<'_> {
        self.document.inner_mut()
    }
    fn resolve_and_settle(&mut self, time: f64, waker: Option<&Waker>) {
        if self
            .state
            .set_narrow(self.document.viewport().logical_size().0 <= 760.)
        {
            let focused = self.document.get_focussed_node_id().and_then(|id| {
                if self
                    .document
                    .get_element_by_id("sidebar")
                    .is_some_and(|sidebar| {
                        self.document.node_element_ancestors(id).contains(&sidebar)
                    })
                {
                    Some("sidebar-toggle".to_owned())
                } else {
                    self.document
                        .get_node(id)?
                        .attr(LocalName::from("id"))
                        .map(str::to_owned)
                }
            });
            self.repaint_shell(focused);
        }
        let scheme = match self.document.viewport().color_scheme {
            ColorScheme::Light => "light",
            ColorScheme::Dark => "dark",
        };
        let name = LocalName::from("data-theme");
        if let Some(root) = self
            .document
            .try_root_element()
            .filter(|root| root.attr(name.clone()) != Some(scheme))
            .map(|root| root.id)
        {
            let attribute = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), name);
            self.document
                .mutate()
                .set_attribute(root, attribute, scheme);
        }
        self.poll(None);
        self.document.resolve_and_settle(time, waker);
        if std::mem::take(&mut self.restore_scroll)
            && let Some((tool, _)) = self.pane_position()
            && let Some(pane) = self.document.get_element_by_id("tool-pane")
        {
            self.document.scroll_to(
                pane,
                0.0,
                *self.positions.get(&tool).unwrap_or(&0.0),
                blitz_dom::ScrollBehavior::Instant,
            );
        }
        if std::mem::take(&mut self.reveal_focus)
            && let Some(id) = self.document.get_focussed_node_id()
        {
            scroll::reveal(&mut self.document, id);
        }
    }
    fn handle_ui_event(&mut self, event: UiEvent) {
        self.reveal_focus |= matches!(&event, UiEvent::KeyDown(k) if matches!(k.key, Key::Named(NamedKey::Tab | NamedKey::ArrowLeft | NamedKey::ArrowRight | NamedKey::End | NamedKey::Home)));
        let mut commands = Vec::new();
        EventDriver::new(
            &mut self.document,
            Actions(&mut commands, self.state.drawer_open()),
        )
        .handle_ui_event(event);
        self.refresh(commands);
    }
    fn poll(&mut self, _: Option<Context<'_>>) -> bool {
        if !self.document.has_pending_events() {
            return false;
        }
        let mut commands = Vec::new();
        EventDriver::new(
            &mut self.document,
            Actions(&mut commands, self.state.drawer_open()),
        )
        .flush_pending_events();
        self.refresh(commands);
        true
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let viewport = Viewport::new(1080, 720, 1.0, ColorScheme::Light);
    if args.len() == 1 && args[0] == "--self-check" {
        return self_check::run(viewport, None);
    }
    if let [flag, path, w, h, theme] = args.as_slice()
        && flag == "--capture"
    {
        let w: u32 = w.to_str().ok_or("invalid width")?.parse()?;
        let h: u32 = h.to_str().ok_or("invalid height")?.parse()?;
        if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 16_777_216 {
            return Err("Viewport requires between 1 and 16777216 pixels".into());
        }
        let scheme = match theme.to_str() {
            Some("light") => ColorScheme::Light,
            Some("dark") => ColorScheme::Dark,
            _ => return Err("unknown theme".into()),
        };
        return self_check::run(
            Viewport::new(w, h, 1.0, scheme),
            Some(std::path::Path::new(path)),
        );
    }
    if !args.is_empty() {
        return Err("Usage: devkit-native-workbench [--self-check | --capture FILE WIDTH HEIGHT light|dark]".into());
    }
    let event_loop = create_default_event_loop();
    let (proxy, receiver) = BlitzShellProxy::new(event_loop.create_proxy());
    let mut app = BlitzApplication::new(proxy, receiver);
    let attrs = WindowAttributes::default()
        .with_title("DevKit")
        .with_surface_size(LogicalSize::new(1080, 720));
    app.add_window(WindowConfig::with_attributes(
        Box::new(NativeWorkbench::new(viewport)),
        TinySkiaWindowRenderer::new(),
        attrs,
    ));
    event_loop.run_app(app)?;
    Ok(())
}
