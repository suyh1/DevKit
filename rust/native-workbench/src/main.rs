#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod color_tools;
mod highlight;
mod file_dialogs;
mod files;
mod icons;
mod motion;
mod scroll;
mod self_check;
mod shared_views;
mod workbench;

use anyrender_vello_cpu::VelloCpuWindowRenderer;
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
    SearchChoose(bool),
    Click(String),
    Activate(String),
    Select(String), // Keyboard traversal also moves focus to the new selection.
    Focus(NodeId),
}

struct Actions<'a> {
    commands: &'a mut Vec<Command>,
    dialog: bool,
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
            DomEventData::KeyDown(key) if self.dialog && key.key == Key::Named(NamedKey::Escape) && !key.is_composing => Command::Activate("dialog-close".into()),
            DomEventData::KeyDown(key) if self.dialog && key.key == Key::Named(NamedKey::Tab) => {
                let Ok(items) = dom.query_selector_all("#native-overlay button:not([disabled]), #native-overlay input:not([disabled])") else { return };
                if items.is_empty() { return; }
                let index = items.iter().position(|id| *id == event.target);
                let next = if key.modifiers.contains(Modifiers::SHIFT) {
                    (index.unwrap_or(0) + items.len() - 1) % items.len()
                } else {
                    index.map_or(0, |i| (i + 1) % items.len())
                };
                Command::Focus(items[next])
            }
            DomEventData::KeyDown(key) if self.dialog && key.modifiers == RUN_MODIFIER => return,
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
                if self.search_open && !key.is_composing && key.key == Key::Named(NamedKey::Enter) && dom.get_element_by_id("command-search-input") == Some(event.target) =>
            {
                Command::SearchChoose(key.modifiers.contains(Modifiers::SHIFT))
            }
            DomEventData::KeyDown(key) if !key.is_composing && key.modifiers == RUN_MODIFIER
                && key.key == Key::Named(NamedKey::Enter)
                && dom.get_element_by_id("smart-open-input") == Some(event.target) => {
                Command::Activate("smart-first".into())
            }
            DomEventData::KeyDown(key) if !key.is_composing && key.key == Key::Named(NamedKey::Delete)
                && let Some(id) = dom.get_node(event.target).and_then(|n| n.attr(LocalName::from("id")))
                && let Some(key) = id.strip_prefix("tab-") => {
                Command::Activate(format!("dismiss-{key}"))
            }
            DomEventData::KeyDown(key) if self.search_open && key.key == Key::Named(NamedKey::Tab) => {
                let id = if dom.get_element_by_id("command-search-input") == Some(event.target) { "close-search" } else { "command-search-input" };
                let Some(node) = dom.get_element_by_id(id) else { return };
                Command::Focus(node)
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
                    if node.attr(LocalName::from("id")) == Some("search-backdrop") && *id != event.target {
                        return None;
                    }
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
    gestures: devkit_ui_home::gestures::DeckGestures,
    started: std::time::Instant,
    replace_from_clipboard: bool,
    live_preferences: bool,
    probe: Option<(&'static str, std::sync::mpsc::Receiver<String>)>,
    backup: Option<std::sync::mpsc::Receiver<std::io::Result<String>>>,
    state: Workbench,
    jobs: workbench::jobs::Jobs,
    // Key by tool, not the ephemeral Blitz node id recreated by set_inner_html.
    positions: HashMap<String, f64>,
    restore_scroll: bool,
    reveal_focus: bool,
    transition_spring: motion::Spring,
    last_frame_time: f64,
}

impl NativeWorkbench {
    fn new(viewport: Viewport) -> Self { Self::with_state(viewport, Workbench::default()) }

    fn with_state(viewport: Viewport, mut state: Workbench) -> Self {
        stylo_static_prefs::set_pref!("layout.css.has-selector.enabled", true);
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
            jobs: Default::default(),
            backup: None,
            probe: None,
            gestures: Default::default(),
            started: std::time::Instant::now(),
            replace_from_clipboard: false,
            live_preferences: false,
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
                    let before = workbench::status(&self.state);
                    if let Some(val) = self.text_value("tool-target").map(str::to_owned) {
                        self.state.set_target_input(val);
                        if workbench::status(&self.state) != before { self.update_task_result(false); }
                    }
                    continue;
                }
                Command::RegexFieldEdit(field) => {
                    let before = workbench::status(&self.state);
                    if let Some(val) = self.text_value(field).map(str::to_owned) {
                        match field {
                            "regex-pattern" => { self.state.set_regex_pattern(val); }
                            "regex-flags" => { self.state.set_regex_flags(val); }
                            "regex-replacement" => { self.state.set_regex_replacement(val); }
                            _ => {}
                        }
                        if workbench::status(&self.state) != before { self.update_task_result(false); }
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
                        self.replace_contents("command-body", &workbench::views::command_results(&self.state));
                        self.sync_search_selection();
                    }
                    continue;
                }
                Command::LibrarySearchInput => {
                    if let Some(q) = self.text_value("library-search").map(str::to_owned) {
                        self.state.set_library_query(q);
                        let (count, rows) = workbench::views::library_results(&self.state);
                        self.replace_contents("library-results", &rows);
                        self.replace_contents("library-count", &count.to_string());
                    }
                    continue;
                }
                Command::SmartInput => {
                    if let Some(val) = self.text_value("smart-open-input").map(str::to_owned) {
                        if self.state.set_smart_input(val) { self.update_smart_controls(); }
                    }
                    continue;
                }
                Command::SearchStep(delta) => {
                    let count = self.document.query_selector_all("#command-results [role=option]").map_or(0, |v| v.len());
                    if let Some((old, next)) = self.state.step_search_selection(delta, count) {
                        for (i, selected) in [(old, false), (next, true)] {
                            let id = format!("command-{i}");
                            self.element_attr(&id, "class", Some(if selected { "command-result selected" } else { "command-result" }));
                            self.element_attr(&id, "aria-selected", Some(if selected { "true" } else { "false" }));
                        }
                        self.sync_search_selection();
                        if let Some(id) = self.document.get_element_by_id(&format!("command-{next}")) {
                            scroll::reveal(&mut self.document, id);
                        }
                    }
                    continue;
                }
                Command::SearchChoose(fresh) => {
                    if let Some(act) = workbench::views::selected_action(&self.state, fresh) {
                        let input = self.state.saved_input().to_owned();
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
            if matches!(action, "overview-launch" | "overview-library") {
                self.gestures.switched(self.started.elapsed().as_secs_f64() * 1000.0);
            }
            if let Some(scope) = action.strip_prefix("scope-") {
                self.state.set_scope(scope);
                self.replace_contents("command-body", &workbench::views::command_results(&self.state));
                self.sync_search_selection();
                self.focus_element("command-search-input");
                continue;
            }
            if action == "open-sharing" {
                self.state.toasts.push("局域网共享由独立项目中心服务提供，请在共享主机上启动该服务。", motion::ToastKind::Info, None);
                self.update_notices();
                continue;
            }
            if action == "smart-paste" {
                self.focus_element("smart-open-input");
                continue;
            }
            if action == "paste-input" {
                self.focus_element("tool-input");
                self.replace_from_clipboard = self.document.shell_provider.request_clipboard_text().is_ok();
                self.state.notify_paste_hint();
                self.update_notices();
                continue;
            }
            if action == "smart-clear" {
                self.state.set_smart_input(String::new());
                self.repaint_shell(Some("smart-open-input".into()));
                continue;
            }
            if matches!(action, "smart-detect" | "smart-first") {
                self.state.apply("smart-detect", "");
                if action == "smart-first" && let Some(act) = self.state.first_smart_action() {
                    self.state.apply(&act, "");
                    self.repaint_shell(Some("tool-input".into()));
                } else {
                    self.update_smart_controls();
                }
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
            if action == "run" && self.jobs.schedule(&mut self.state, &input) {
                self.update_task_result(clicked);
                self.document.shell_provider.request_redraw();
                continue;
            }
            if action == "shared-probe" && let Some(module) = self.state.shared_page() {
                if self.probe.is_some() {
                    self.state.toasts.push("正在检查连通性，请稍候。", motion::ToastKind::Info, None);
                    self.update_notices();
                } else {
                    let target = self.state.shared.probe_target(module);
                    let shell = self.document.shell_provider.clone();
                    let (tx, rx) = std::sync::mpsc::channel();
                    let job = std::thread::Builder::new().name("endpoint-status".into()).spawn(move || {
                        let result = shared_views::SharedStore::probe_endpoint(&target);
                        let _ = tx.send(result);
                        shell.request_redraw();
                    });
                    let message = match job {
                        Ok(_) => {
                            self.probe = Some((module, rx));
                            "正在检查连通性…".to_owned()
                        }
                        Err(error) => format!("无法开始检查：{error}"),
                    };
                    self.state.shared.probe_status.insert(module.to_owned(), message);
                    self.repaint_shell(None);
                }
                continue;
            }
            if let Some(result) = self.file_action(action) {
                if let Err(e) = result {
                    self.state.toasts.push(e.to_string(), motion::ToastKind::Error, None);
                    self.update_notices();
                }
                continue;
            }
            let local_overlay = self.state.can_update_overlay() && matches!(action,
                "open-search" | "close-search" | "theme-library" | "config-storage" | "save-workspace" | "dialog-close" | "include-sensitive");
            let return_focus = self.state.dialog;
            let changed = self
                .state
                .result_action(action, &input, |text| {
                    self.document.shell_provider.set_clipboard_text(text)
                })
                .unwrap_or_else(|| self.state.apply(action, &input));
            if changed && local_overlay {
                self.replace_contents("native-overlay", &self.state.overlay());
                self.element_attr("native-main", "inert", (self.state.dialog.is_some() || self.state.search_open()).then_some(""));
                self.element_attr("sidebar", "inert", self.state.sidebar_inert().then_some(""));
                let focus = match action {
                    "dialog-close" => return_focus.map(str::to_owned),
                    "include-sensitive" => Some(action.into()),
                    _ => self.state.shell_focus(action),
                };
                if let Some(id) = focus { self.focus_element(&id); }
                continue;
            }
            if matches!(action, "copy-number" | "copy-result") { self.update_notices(); }
            if changed && (action.starts_with("set-") || action.starts_with("font-") || action.starts_with("library-view-")
                || action.starts_with("fav-") || action == "toggle-favorite") && self.live_preferences
                && let Err(e) = self.state.save_preferences() {
                self.state.toasts.push(format!("偏好设置保存失败：{e}"), motion::ToastKind::Error, None);
            }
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
            if (editing || action == "run" || action.starts_with("result-page-")) && self.state.is_task_page() {
                self.update_task_result(clicked && action == "run");
                if action.starts_with("result-page-") {
                    let id = self.document.get_element_by_id(action).filter(|id| {
                        self.document.get_node(*id).is_some_and(|n| n.attr(LocalName::from("disabled")).is_none())
                    });
                    if let Some(id) = id { self.document.set_focus_to(id); }
                    else { self.focus_element(if action == "result-page-prev" { "result-page-next" } else { "result-page-prev" }); }
                }
                continue;
            }
            let focused = if action == "dialog-close" {
                return_focus.map(str::to_owned)
            } else if action.starts_with("result-to-") || action.starts_with("smart-open-") {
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

    fn update_task_result(&mut self, focus_run: bool) {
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
            if focus_run {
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
    }

    fn replace_contents(&mut self, id: &str, html: &str) {
        if let Some(node) = self.document.get_element_by_id(id) {
            self.document.mutate().set_inner_html(node, html);
        }
    }

    fn element_attr(&mut self, id: &str, attr: &str, value: Option<&str>) {
        let Some(node) = self.document.get_element_by_id(id) else { return };
        let name = blitz_dom::QualName::new(None, blitz_dom::Namespace::from(""), LocalName::from(attr));
        let mut doc = self.document.mutate();
        if let Some(value) = value {
            doc.set_attribute(node, name, value);
        } else {
            doc.clear_attribute(node, name);
        }
    }

    fn focus_element(&mut self, id: &str) {
        if let Some(node) = self.document.get_element_by_id(id) { self.document.set_focus_to(node); }
    }

    fn sync_search_selection(&mut self) {
        let id = format!("command-{}", self.state.search_index());
        let exists = self.document.get_element_by_id(&id).is_some();
        self.element_attr("command-search-input", "aria-activedescendant", exists.then_some(id.as_str()));
    }

    fn update_smart_controls(&mut self) {
        let (buttons, rows) = workbench::views::smart_controls(&self.state);
        self.replace_contents("smart-actions", &buttons);
        self.replace_contents("smart-results", &rows);
    }

    fn update_notices(&mut self) {
        self.replace_contents("native-notices", &self.state.toasts.render());
    }

    fn repaint_shell(&mut self, focused: Option<String>) {
        self.replace_from_clipboard = false;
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
        let outer_h = ((client_h * client_h) / scroll_h).clamp(32.0_f64.min(client_h), client_h);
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
        if let Some(slot) = self.jobs.poll(&mut self.state, &self.document.shell_provider) {
            if self.state.is_active_slot(slot) {
                self.update_task_result(false);
            } else {
                self.replace_contents("native-task-tabs", &self.state.task_tabs());
            }
        }
        self.check_backup();
        if let Some((module, rx)) = &self.probe {
            let module = *module;
            let result = match rx.try_recv() {
                Ok(text) => Some(text),
                Err(std::sync::mpsc::TryRecvError::Disconnected) => Some("检查未完成。".into()),
                Err(std::sync::mpsc::TryRecvError::Empty) => None,
            };
            if let Some(text) = result {
                self.probe = None;
                self.state.shared.probe_status.insert(module.to_owned(), text.clone());
                if self.state.shared_page() == Some(module) {
                    self.replace_contents("shared-probe-status", &workbench::escape(&text));
                }
            }
        }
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
            self.update_notices();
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
        let mut home_changed = false;
        if let Some(id) = self.document.get_element_by_id("overview-title")
            && let Some(node) = self.document.get_element_by_id("overview-pane").and_then(|id| self.document.get_node(id))
        {
            let size = (f64::from(node.client_width()) * 0.031).clamp(25., 36.);
            let style = format!("--native-home-title:{size:.3}px");
            if self.document.get_node(id).and_then(|n| n.attr(LocalName::from("style"))) != Some(&style) {
                self.element_attr("overview-title", "style", Some(&style));
                home_changed = true;
            }
        }
        if self.sync_scrollbar() || home_changed {
            self.document.resolve_and_settle(time, waker);
        }
    }
    fn handle_ui_event(&mut self, event: UiEvent) {
        if self.replace_from_clipboard {
            if let UiEvent::Paste(text) = &event {
                self.replace_from_clipboard = false;
                if self.state.is_task_page() && self.document.get_focussed_node_id() == self.document.get_element_by_id("tool-input") {
                    if !text.is_empty() {
                        self.state.replace_input(text.to_string());
                        self.repaint_shell(Some("tool-input".into()));
                    }
                    self.document.shell_provider.request_redraw();
                    return;
                }
            } else if matches!(&event, UiEvent::KeyDown(_) | UiEvent::PointerDown(_)) {
                self.replace_from_clipboard = false;
            }
        }
        if let UiEvent::Paste(text) = &event
            && let Some(id) = self.document.get_focussed_node_id()
            && Some(id) == self.document.get_element_by_id("smart-open-input")
            && let Some(input) = self.document.get_node(id).and_then(|n| n.element_data()).and_then(|e| e.text_input_data())
        {
            let editor = &input.editor;
            let retained = editor.raw_text().encode_utf16().count()
                - editor.selected_text().unwrap_or("").encode_utf16().count();
            if retained + text.encode_utf16().count() > 200_000 {
                self.replace_contents("smart-results", r#"<p role="alert" class="smart-open-error">内容超过 200,000 字符，请直接在目标工具中导入。</p>"#);
                self.document.shell_provider.request_redraw();
                return;
            }
        }
        if let UiEvent::Wheel(wheel) = &event
            && wheel.mods.is_empty()
            && let Some(target) = self.document.get_hover_node_id()
            && self.document.get_element_by_id("overview-title").is_some()
            && let Some(pane) = self.document.get_element_by_id("overview-pane")
        {
            use devkit_ui_home::gestures::WheelAction;
            let ancestors = self.document.node_element_ancestors(target);
            let (dx, dy) = wheel.delta.to_pixels(16.0);
            if ancestors.contains(&pane) && dy.abs() > dx.abs() {
                let down = dy < 0.0;
                let can_scroll = ancestors.iter().filter_map(|id| self.document.get_node(*id)).any(|node| {
                    if !node.is_scroll_container() { return false; }
                    let offset = node.scroll_offset().y;
                    let max = f64::from(node.scroll_height()) - f64::from(node.client_height());
                    if down { offset + 1.0 < max } else { offset > 1.0 }
                });
                let library = self.document.get_element_by_id("overview-library-title").is_some();
                let now = self.started.elapsed().as_secs_f64() * 1000.0;
                match self.gestures.wheel(now, -dy, 0, library, can_scroll) {
                    WheelAction::Switch => {
                        let action = if library { "overview-launch" } else { "overview-library" };
                        self.refresh(vec![Command::Activate(action.to_owned())]);
                        self.document.shell_provider.request_redraw();
                        return;
                    }
                    WheelAction::Prevent => return,
                    WheelAction::Scroll => {}
                }
            }
        }
        self.reveal_focus |= matches!(&event, UiEvent::KeyDown(k) if matches!(k.key, Key::Named(NamedKey::Tab | NamedKey::ArrowLeft | NamedKey::ArrowRight | NamedKey::End | NamedKey::Home)));
        let smart_paste = matches!(&event, UiEvent::Paste(_))
            && self.document.get_element_by_id("smart-open-input").is_some_and(|id| Some(id) == self.document.get_focussed_node_id());
        let mut commands = Vec::new();
        EventDriver::new(
            &mut self.document,
            Actions {
                commands: &mut commands,
                dialog: self.state.dialog.is_some(),
                drawer_open: self.state.drawer_open(),
                search_open: self.state.search_open(),
            },
        )
        .handle_ui_event(event);
        self.refresh(commands);
        if smart_paste {
            self.state.apply("smart-detect", "");
            self.update_smart_controls();
        }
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
                dialog: self.state.dialog.is_some(),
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
        .with_title("DevKit · 本地开发工作台")
        .with_surface_size(LogicalSize::new(1360, 880))
        .with_min_surface_size(LogicalSize::new(800, 600));
    let mut state = Workbench::default();
    if let Err(e) = state.load_preferences() {
        state.toasts.push(format!("无法读取偏好设置：{e}"), motion::ToastKind::Error, None);
    }
    let mut workbench = NativeWorkbench::with_state(viewport, state);
    workbench.live_preferences = true;
    app.add_window(WindowConfig::with_attributes(
        Box::new(workbench),
        VelloCpuWindowRenderer::new(),
        attrs,
    ));
    event_loop.run_app(app)?;
    Ok(())
}
