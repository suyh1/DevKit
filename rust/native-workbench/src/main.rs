#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod color_tools;
mod highlight;
mod icons;
mod motion;
mod scroll;
mod self_check;
mod shared_views;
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
    TargetEdit,
    RegexFieldEdit(&'static str),
    SharedFieldEdit(&'static str),
    SearchInput,
    LibrarySearchInput,
    SmartInput,
    SearchStep(isize),
    SearchChoose,
    Click(String),
    Activate(String),
    Select(String), // Keyboard traversal also moves focus to the new selection.
    Focus(NodeId),
}

struct Actions<'a> {
    commands: &'a mut Vec<Command>,
    drawer_open: bool,
    search_open: bool,
}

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
                if !key.is_composing
                    && !key.is_auto_repeating
                    && key.modifiers == RUN_MODIFIER
                    && matches!(&key.key, Key::Character(c) if c.eq_ignore_ascii_case("k")) =>
            {
                Command::Activate("open-search".into())
            }
            DomEventData::KeyDown(key)
                if self.search_open && !key.is_composing && key.key == Key::Named(NamedKey::Escape) =>
            {
                Command::Activate("close-search".into())
            }
            DomEventData::KeyDown(key)
                if self.search_open && !key.is_composing && key.key == Key::Named(NamedKey::ArrowDown) =>
            {
                Command::SearchStep(1)
            }
            DomEventData::KeyDown(key)
                if self.search_open && !key.is_composing && key.key == Key::Named(NamedKey::ArrowUp) =>
            {
                Command::SearchStep(-1)
            }
            DomEventData::KeyDown(key)
                if self.search_open && !key.is_composing && key.key == Key::Named(NamedKey::Enter) =>
            {
                Command::SearchChoose
            }
            DomEventData::Input(_)
                if dom.get_element_by_id("command-search-input") == Some(event.target) =>
            {
                Command::SearchInput
            }
            DomEventData::Input(_)
                if dom.get_element_by_id("library-search") == Some(event.target) =>
            {
                Command::LibrarySearchInput
            }
            DomEventData::Input(_)
                if dom.get_element_by_id("smart-open-input") == Some(event.target) =>
            {
                Command::SmartInput
            }
            DomEventData::KeyDown(key)
                if self.drawer_open && !key.is_composing && key.key == Key::Named(NamedKey::Escape) =>
            {
                Command::Activate("sidebar-close".into())
            }
            DomEventData::KeyDown(key) if self.drawer_open && key.key == Key::Named(NamedKey::Tab) => {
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
            DomEventData::Input(_) if dom.get_element_by_id("tool-target") == Some(event.target) => {
                Command::TargetEdit
            }
            DomEventData::Input(_) if dom.get_element_by_id("regex-pattern") == Some(event.target) => {
                Command::RegexFieldEdit("regex-pattern")
            }
            DomEventData::Input(_) if dom.get_element_by_id("regex-flags") == Some(event.target) => {
                Command::RegexFieldEdit("regex-flags")
            }
            DomEventData::Input(_) if dom.get_element_by_id("regex-replacement") == Some(event.target) => {
                Command::RegexFieldEdit("regex-replacement")
            }
            DomEventData::Input(_) if dom.get_element_by_id("shared-new-title") == Some(event.target) => {
                Command::SharedFieldEdit("shared-new-title")
            }
            DomEventData::Input(_) if dom.get_element_by_id("shared-new-endpoint") == Some(event.target) => {
                Command::SharedFieldEdit("shared-new-endpoint")
            }
            DomEventData::Input(_) if dom.get_element_by_id("shared-new-summary") == Some(event.target) => {
                Command::SharedFieldEdit("shared-new-summary")
            }
            DomEventData::KeyDown(key)
                if !key.is_composing
                    && !key.is_auto_repeating
                    && key.key == Key::Named(NamedKey::Enter)
                    && !self.drawer_open
                    && !self.search_open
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
                if matches!(data, DomEventData::Click(_)) {
                    Command::Click(action.to_owned())
                } else {
                    Command::Activate(action.to_owned())
                }
            }
        };
        if !matches!(
            command,
            Command::Edit
                | Command::TargetEdit
                | Command::RegexFieldEdit(_)
                | Command::SharedFieldEdit(_)
                | Command::SearchInput
                | Command::LibrarySearchInput
                | Command::SmartInput
        ) {
            state.prevent_default();
        }
        self.commands.push(command);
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
    transition_spring: motion::Spring,
    last_frame_time: f64,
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
            transition_spring: motion::Spring::new(1.0),
            last_frame_time: 0.0,
        }
    }

    fn text_value(&self, id: &str) -> Option<&str> {
        let field = self.document.get_element_by_id(id)?;
        let editor = self
            .document
            .get_node(field)?
            .element_data()?
            .text_input_data()?;
        Some(editor.editor.raw_text())
    }

    fn input(&self) -> Option<&str> {
        self.text_value("tool-input")
    }

    fn refresh(&mut self, commands: Vec<Command>) {
        for command in commands {
            match command {
                Command::Focus(id) => {
                    self.document.set_focus_to(id);
                    self.reveal_focus = true;
                    continue;
                }
                Command::TargetEdit => {
                    if let Some(val) = self.text_value("tool-target").map(str::to_owned) {
                        self.state.set_target_input(val);
                    }
                    continue;
                }
                Command::RegexFieldEdit(field) => {
                    if let Some(val) = self.text_value(field).map(str::to_owned) {
                        match field {
                            "regex-pattern" => { self.state.set_regex_pattern(val); }
                            "regex-flags" => { self.state.set_regex_flags(val); }
                            "regex-replacement" => { self.state.set_regex_replacement(val); }
                            _ => {}
                        }
                    }
                    continue;
                }
                Command::SharedFieldEdit(field) => {
                    if let Some(val) = self.text_value(field).map(str::to_owned) {
                        self.state.set_shared_draft_field(field, val);
                    }
                    continue;
                }
                Command::SearchInput => {
                    if let Some(q) = self.text_value("command-search-input").map(str::to_owned) {
                        self.state.set_search_query(q);
                        self.repaint_shell(Some("command-search-input".into()));
                    }
                    continue;
                }
                Command::LibrarySearchInput => {
                    if let Some(q) = self.text_value("library-search").map(str::to_owned) {
                        self.state.set_library_query(q);
                        self.repaint_shell(Some("library-search".into()));
                    }
                    continue;
                }
                Command::SmartInput => {
                    if let Some(val) = self.text_value("smart-open-input").map(str::to_owned) {
                        self.state.set_smart_input(val);
                        self.repaint_shell(Some("smart-open-input".into()));
                    }
                    continue;
                }
                Command::SearchStep(delta) => {
                    if self.state.step_search_selection(delta).is_some() {
                        self.repaint_shell(Some("command-search-input".into()));
                    }
                    continue;
                }
                Command::SearchChoose => {
                    if let Some(tool_id) = self.state.selected_search_tool() {
                        let input = self.state.saved_input().to_owned();
                        let act = format!("tool-{tool_id}");
                        if self.state.apply(&act, &input) {
                            let focus = self.state.shell_focus(&act);
                            self.repaint_shell(focus);
                        }
                    }
                    continue;
                }
                _ => {}
            }
            let editing = matches!(command, Command::Edit);
            let clicked = matches!(command, Command::Click(_));
            let action = match &command {
                Command::Edit => "edit",
                Command::Click(action) | Command::Activate(action) | Command::Select(action) => {
                    action.as_str()
                }
                _ => unreachable!(),
            };
            if action == "paste-input" {
                self.state.notify_paste_hint();
                self.repaint_shell(Some("tool-input".into()));
                continue;
            }
            if action == "smart-paste" {
                self.state.notify_paste_hint();
                self.repaint_shell(Some("smart-open-input".into()));
                continue;
            }
            // Sync secondary inputs (diff target / regex fields) if present in the DOM.
            if let Some(val) = self.text_value("tool-target").map(str::to_owned) {
                self.state.set_target_input(val);
            }
            if let Some(val) = self.text_value("regex-pattern").map(str::to_owned) {
                self.state.set_regex_pattern(val);
            }
            if let Some(val) = self.text_value("regex-flags").map(str::to_owned) {
                self.state.set_regex_flags(val);
            }
            if let Some(val) = self.text_value("regex-replacement").map(str::to_owned) {
                self.state.set_regex_replacement(val);
            }
            for field in ["shared-new-title", "shared-new-endpoint", "shared-new-summary"] {
                if let Some(val) = self.text_value(field).map(str::to_owned) {
                    self.state.set_shared_draft_field(field, val);
                }
            }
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
            if (editing || action == "run") && self.state.is_task_page() {
                let status_val = workbench::status(&self.state);
                if let Some(id) = self.document.get_element_by_id("active-task-tab") {
                    self.document.mutate().set_attribute(
                        id,
                        blitz_dom::QualName::new(
                            None,
                            blitz_dom::Namespace::from(""),
                            LocalName::from("data-status"),
                        ),
                        status_val,
                    );
                }
                if let Some(dot_id) = self
                    .document
                    .query_selector("#active-task-tab i")
                    .ok()
                    .flatten()
                {
                    let dot_class = match status_val {
                        "success" => "tab-state-success",
                        "error" => "tab-state-error",
                        "stale" => "tab-state-stale",
                        _ => "",
                    };
                    self.document.mutate().set_attribute(
                        dot_id,
                        blitz_dom::QualName::new(
                            None,
                            blitz_dom::Namespace::from(""),
                            LocalName::from("class"),
                        ),
                        dot_class,
                    );
                }
                if let Some(run_id) = self.document.get_element_by_id("run") {
                    self.document.mutate().set_attribute(
                        run_id,
                        blitz_dom::QualName::new(
                            None,
                            blitz_dom::Namespace::from(""),
                            LocalName::from("data-motion-feedback"),
                        ),
                        workbench::motion_feedback(&self.state),
                    );
                    if clicked && action == "run" {
                        self.document.set_focus_to(run_id);
                    }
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
                    dom.set_attribute(id, attr, status_val);
                    dom.set_inner_html(id, &workbench::output(&self.state));
                }
                continue;
            }
            let focused = if action.starts_with("result-to-") || action.starts_with("smart-open-") {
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
            let instant = self.state.display_mode() == "performance";
            self.transition_spring.value = if instant { 1.0 } else { 0.0 };
            self.transition_spring.set_target(1.0, instant);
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

    fn sync_root_attr(&mut self, attr: &str, value: &str) {
        let name = LocalName::from(attr);
        if let Some(root) = self
            .document
            .try_root_element()
            .filter(|root| root.attr(name.clone()) != Some(value))
            .map(|root| root.id)
        {
            let attribute = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), name);
            self.document
                .mutate()
                .set_attribute(root, attribute, value);
        }
    }

    fn sync_scrollbar_for(
        &mut self,
        pane_id: Option<NodeId>,
        track_id: &str,
        thumb_id: &str,
        top_offset: f64,
    ) -> bool {
        let Some(track_id) = self.document.get_element_by_id(track_id) else {
            return false;
        };
        let Some(thumb_id) = self.document.get_element_by_id(thumb_id) else {
            return false;
        };
        let Some(pane) = pane_id.and_then(|id| self.document.get_node(id)) else {
            let was_hidden = self.document.get_node(track_id).is_some_and(|n| n.attr(LocalName::from("hidden")).is_some());
            if was_hidden { return false; }
            let attr = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), LocalName::from("hidden"));
            self.document.mutate().set_attribute(track_id, attr, "");
            return true;
        };
        let client_h = f64::from(pane.client_height());
        let scroll_h = f64::from(pane.scroll_height());
        let scroll_y = pane.scroll_offset().y;
        if scroll_h <= client_h + 1.0 || client_h <= 0.0 {
            let was_hidden = self.document.get_node(track_id).is_some_and(|n| n.attr(LocalName::from("hidden")).is_some());
            if was_hidden { return false; }
            let attr = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), LocalName::from("hidden"));
            self.document.mutate().set_attribute(track_id, attr, "");
            return true;
        }
        // Match shared/scrollbars.css: 12px track, min-height 32px, 4px transparent border inset.
        let outer_h = ((client_h * client_h) / scroll_h).clamp(32.0, client_h);
        let inner_h = (outer_h - 8.0).max(16.0);
        let max_scroll = (scroll_h - client_h).max(1.0);
        let top = (top_offset + (scroll_y / max_scroll).clamp(0.0, 1.0) * (client_h - outer_h) + 4.0).round();
        let style = format!("top:{top}px;height:{}px;", inner_h.round());
        let already = self
            .document
            .get_node(track_id)
            .is_some_and(|n| n.attr(LocalName::from("hidden")).is_none())
            && self
                .document
                .get_node(thumb_id)
                .is_some_and(|n| n.attr(LocalName::from("style")) == Some(style.as_str()));
        if already {
            return false;
        }
        let style_attr = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), LocalName::from("style"));
        let hidden_attr = blitz_dom::QualName::new(
            None,
            blitz_dom::Namespace::from(""),
            LocalName::from("hidden"),
        );
        let mut dom = self.document.mutate();
        dom.clear_attribute(track_id, hidden_attr);
        dom.set_attribute(thumb_id, style_attr, &style);
        true
    }

    fn sync_scrollbar(&mut self) -> bool {
        let main_pane = self
            .document
            .get_element_by_id("tool-pane")
            .or_else(|| self.document.get_element_by_id("settings-pane"))
            .or_else(|| self.document.get_element_by_id("overview-pane"));
        let mut changed = self.sync_scrollbar_for(main_pane, "pane-scrollbar", "pane-scrollbar-thumb", 0.0);
        let cat_id = self.document.get_element_by_id("category-list");
        let cat_top = match (
            cat_id.and_then(|id| self.document.get_client_bounding_rect(id)),
            self.document
                .query_selector(".category-navigation")
                .ok()
                .flatten()
                .and_then(|id| self.document.get_client_bounding_rect(id)),
        ) {
            (Some(c), Some(parent)) => (c.y - parent.y).max(0.0),
            _ => 0.0,
        };
        changed |= self.sync_scrollbar_for(cat_id, "sidebar-scrollbar", "sidebar-scrollbar-thumb", cat_top);
        changed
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
        if self.transition_spring.active {
            let dt = if self.last_frame_time > 0.0 && time > self.last_frame_time {
                time - self.last_frame_time
            } else {
                0.016
            };
            if self.state.display_mode() == "performance" || time == 0.0 {
                self.transition_spring.set_target(1.0, true);
            } else {
                self.transition_spring.step(dt);
            }
        }
        self.last_frame_time = time;
        if self.state.has_toasts() && self.state.prune_toasts() {
            self.repaint_shell(None);
        }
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
        let scheme = self.state.theme_override().unwrap_or_else(|| {
            match self.document.viewport().color_scheme {
                ColorScheme::Light => "light",
                ColorScheme::Dark => "dark",
            }
        });
        self.sync_root_attr("data-theme", scheme);
        self.sync_root_attr("data-theme-style", self.state.theme_style());
        self.sync_root_attr("data-display-mode", self.state.display_mode());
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
        if self.sync_scrollbar() {
            self.document.resolve_and_settle(time, waker);
        }
    }
    fn handle_ui_event(&mut self, event: UiEvent) {
        self.reveal_focus |= matches!(&event, UiEvent::KeyDown(k) if matches!(k.key, Key::Named(NamedKey::Tab | NamedKey::ArrowLeft | NamedKey::ArrowRight | NamedKey::End | NamedKey::Home)));
        let mut commands = Vec::new();
        EventDriver::new(
            &mut self.document,
            Actions {
                commands: &mut commands,
                drawer_open: self.state.drawer_open(),
                search_open: self.state.search_open(),
            },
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
            Actions {
                commands: &mut commands,
                drawer_open: self.state.drawer_open(),
                search_open: self.state.search_open(),
            },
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
    if let [flag, view, path, w, h, theme] = args.as_slice()
        && flag == "--capture-view"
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
        let view_name = view.to_str().ok_or("invalid view")?;
        return self_check::capture_view(
            view_name,
            Viewport::new(w, h, 1.0, scheme),
            std::path::Path::new(path),
        );
    }
    if !args.is_empty() {
        return Err("Usage: devkit-native-workbench [--self-check | --capture FILE WIDTH HEIGHT light|dark | --capture-view VIEW FILE WIDTH HEIGHT light|dark]".into());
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
