//! Native developer workbench shared by the interactive host and offline renderer.
use crate::icons;
use crate::motion::{ToastKind, ToastStack};
use std::fmt::Write;
use std::sync::OnceLock;
use std::time::Instant;

#[path = "tool_catalog.rs"]
mod catalog;
#[path = "jobs.rs"]
pub(crate) mod jobs;
#[path = "result_actions.rs"]
mod result_actions;
#[path = "shell.rs"]
mod shell;
#[path = "workspace_files.rs"]
mod workspace_files;
#[path = "preferences.rs"]
mod preferences;
#[path = "views.rs"]
pub(crate) mod views;

use catalog::{TOOLS, Tool};
use shell::Page;

const BASES: [(u8, &str); 4] = [
    (2, "二进制"),
    (8, "八进制"),
    (10, "十进制"),
    (16, "十六进制"),
];
const RAW_THEME: &str = concat!(
    include_str!("../../../src/theme-tokens.css"),
    include_str!("../../../shared/scrollbars.css"),
    include_str!("../../../src/styles.css"),
    include_str!("../../../src/colors.css"),
    include_str!("../../../src/workbench.css"),
    include_str!("../../../src/tool-experience.css"),
    include_str!("../../../src/projects.css"),
    include_str!("../../../src/segmented-control.css"),
    include_str!("../../../src/design.css"),
    include_str!("../../../src/geography.css"),
    include_str!("../../../src/category-navigation.css"),
    include_str!("../../../src/workspace-surfaces.css"),
    include_str!("../../../src/motion.css"),
    include_str!("../../../src/overview.css"),
    include_str!("../../../src/theme-styles.css"),
    include_str!("../../../src/display-mode.css"),
    include_str!("../../../src/adaptations.css"),
    include_str!("../../../src/workbench-forms.css"),
    include_str!("../../../shared/text-controls.css"),
    include_str!("../../../src/local-file-picker.css"),
    include_str!("../../../src/select.css"),
    include_str!("../../../shared/focus.css"),
    include_str!("../../../src/focus-controls.css"),
    include_str!("../../../src/sharing.css"),
    include_str!("../../../src/shared-navigation.css"),
    include_str!("../../../src/workbench-extensions.css"),
    include_str!("workbench.css"),
    include_str!("shell.css"),
    include_str!("result_actions.css")
);

const AURORA_WEBP: &[u8] = include_bytes!("../../../src/assets/workbench-aurora.webp");

fn theme_css() -> &'static str {
    static THEME: OnceLock<String> = OnceLock::new();
    THEME.get_or_init(|| {
        let aurora = format!(
            "url('data:image/webp;base64,{}')",
            devkit_text_tools::encode_base64_bytes(AURORA_WEBP)
        );
        let dark = format!("url('data:image/webp;base64,{}')",
            devkit_text_tools::encode_base64_bytes(include_bytes!("aurora-dark.webp")));
        RAW_THEME.replace("url('./assets/workbench-aurora.webp')", &aurora)
            .replace("url(native-dark-aurora)", &dark)
    })
}

#[derive(Clone, Copy)]
struct Bases {
    from: u8,
    to: u8,
}

impl Default for Bases {
    fn default() -> Self {
        Self { from: 10, to: 16 }
    }
}

#[derive(Default)]
enum Status {
    #[default]
    Idle,
    Success,
    Running(u64),
    Stale,
    Error(String),
}

#[derive(Default)]
struct Draft {
    input: String,
    target: String,
    regex_pattern: String,
    regex_flags: String,
    regex_replacement: String,
    bases: Bases,
    output: String,
    result_page: usize,
    status: Status,
    elapsed: Option<u128>,
    undo: Option<(String, Bases, Option<&'static str>)>,
    source_view: bool,
    mode: Option<&'static str>,
    expanded: Option<Panel>,
    result_ui: result_actions::ResultUi,
}

#[derive(Clone, Copy, PartialEq)]
enum Panel {
    Input,
    Output,
}

impl Panel {
    fn id(self) -> &'static str {
        match self {
            Self::Input => "input",
            Self::Output => "output",
        }
    }
    fn button(self, expanded: Option<Self>) -> String {
        let id = self.id();
        let restore = expanded == Some(self);
        let label = format!(
            "{}{}区",
            if restore { "还原" } else { "最大化" },
            if self == Self::Input { "输入" } else { "结果" }
        );
        let icon = catalog::icon(if restore { "minimize" } else { "maximize" }, 14);
        format!(
            r#"<button class="icon-button" id="focus-{id}" data-action="focus-{id}" aria-label="{label}" title="{label}">{icon}</button>"#
        )
    }
}

pub struct Workbench {
    pub(crate) dialog: Option<&'static str>,
    pub(crate) include_sensitive: bool,
    pub(crate) backing_up: bool,
    active: usize,
    drafts: Vec<Draft>,
    nav: shell::Navigation,
    pub(super) shared: crate::shared_views::SharedStore,
    pub(super) toasts: ToastStack,
}

impl Default for Workbench {
    fn default() -> Self {
        let mut drafts = Vec::with_capacity(shell::MAX_TASKS);
        for _ in 0..shell::MAX_TASKS {
            drafts.push(Draft::default());
        }
        Self {
            dialog: None,
            include_sensitive: false,
            backing_up: false,
            active: 0,
            drafts,
            nav: shell::Navigation::default(),
            shared: crate::shared_views::SharedStore::default(),
            toasts: ToastStack::default(),
        }
    }
}

impl Workbench {
    fn active_tab(&self) -> &shell::TaskTab {
        self.nav.tasks.iter().find(|tab| tab.slot == self.active).expect("task page has an active tab")
    }

    fn active_tool(&self) -> &'static Tool {
        &TOOLS[self.active_tab().tool]
    }

    fn open_task(&mut self, tool: usize, fresh: bool) -> bool {
        let existing = self.nav.tasks.iter().find(|tab| tab.tool == tool);
        let slot = if let Some(tab) = existing.filter(|_| !fresh) {
            tab.slot
        } else {
            let Some(slot) = (0..shell::MAX_TASKS).find(|slot| self.nav.tasks.iter().all(|tab| tab.slot != *slot)) else {
                self.toasts.push("最多打开 12 个任务，请先关闭不需要的任务。", ToastKind::Info, None);
                return false;
            };
            let base = TOOLS[tool].id;
            let id = if self.nav.tasks.iter().any(|t| t.id == base) { format!("{base}-{slot}") } else { base.to_owned() };
            self.drafts[slot] = Draft::default();
            self.nav.tasks.push(shell::TaskTab { slot, tool, id });
            slot
        };
        self.active = slot;
        self.nav.page = Page::Task;
        self.nav.drawer = false;
        self.nav.library = None;
        self.nav.search_open = false;
        self.nav.record_recent(TOOLS[tool].id);
        true
    }

    #[cfg(test)]
    fn radix_task() -> Self {
        let mut state = Self::default();
        state.open_task(0, false);
        state
    }

    pub fn current_result(&self) -> Option<(&'static str, &str)> {
        let draft = &self.drafts[self.active];
        (self.is_task_page() && matches!(draft.status, Status::Success)).then(|| (self.active_tool().id, draft.output.as_str()))
    }

    pub fn replace_input(&mut self, text: String) {
        let d = &mut self.drafts[self.active];
        d.undo = Some((std::mem::replace(&mut d.input, text), d.bases, d.mode));
        d.invalidate();
    }

    pub fn saved_input(&self) -> &str {
        &self.drafts[self.active].input
    }
    pub fn set_target_input(&mut self, value: String) -> bool {
        let draft = &mut self.drafts[self.active];
        if draft.target == value {
            return false;
        }
        draft.target = value;
        draft.invalidate();
        true
    }
    pub fn set_regex_pattern(&mut self, value: String) -> bool {
        let draft = &mut self.drafts[self.active];
        if draft.regex_pattern == value {
            return false;
        }
        draft.regex_pattern = value;
        draft.invalidate();
        true
    }
    pub fn set_regex_flags(&mut self, value: String) -> bool {
        let draft = &mut self.drafts[self.active];
        if draft.regex_flags == value {
            return false;
        }
        draft.regex_flags = value;
        draft.invalidate();
        true
    }
    pub fn set_regex_replacement(&mut self, value: String) -> bool {
        let draft = &mut self.drafts[self.active];
        if draft.regex_replacement == value {
            return false;
        }
        draft.regex_replacement = value;
        draft.invalidate();
        true
    }
    pub fn set_shared_draft_field(&mut self, field: &str, value: String) {
        match field {
            "shared-new-title" => self.shared.draft_title = value,
            "shared-new-endpoint" => self.shared.draft_endpoint = value,
            "shared-new-summary" => self.shared.draft_summary = value,
            _ => {}
        }
    }
    pub fn first_smart_action(&self) -> Option<String> {
        if let Some((action, _, _)) = views::named_suggestion(&self.nav.smart_input) { return Some(action); }
        views::detect_content(&self.nav.smart_input).first().map(|m| format!("smart-open-{}", m.tool_id))
    }

    pub fn is_active_slot(&self, slot: usize) -> bool { self.is_task_page() && self.active == slot }

    pub fn task_tabs(&self) -> String { shell::tabs(self) }

    pub fn shared_page(&self) -> Option<&'static str> {
        if let Page::Shared(id) = self.nav.page { Some(id) } else { None }
    }

    pub fn search_index(&self) -> usize { self.nav.search_index }

    pub fn input_hidden(&self) -> bool {
        self.nav.page != Page::Task || self.drafts[self.active].expanded == Some(Panel::Output)
    }
    pub fn prune_toasts(&mut self) -> bool {
        self.toasts.prune(Instant::now())
    }
    pub fn has_toasts(&self) -> bool {
        !self.toasts.is_empty()
    }
    pub fn is_task_page(&self) -> bool {
        self.nav.page == Page::Task
    }
    pub fn notify_paste_hint(&mut self) {
        let shortcut = if cfg!(target_os = "macos") { "⌘ V" } else { "Ctrl V" };
        self.toasts.push(
            format!("请在输入框内使用 {shortcut} 粘贴内容。"),
            ToastKind::Info,
            None,
        );
    }

    pub fn apply(&mut self, action: &str, input: &str) -> bool {
        if let Some(id_str) = action.strip_prefix("toast-dismiss-") {
            if let Ok(id) = id_str.parse::<u64>() {
                return self.toasts.dismiss(id);
            }
            return false;
        }
        if action == "smart-detect" {
            self.nav.smart_inspected = true;
            return true;
        }
        if let Some(tool_id) = action.strip_prefix("smart-open-") {
            if let Some(index) = TOOLS.iter().position(|t| t.id == tool_id) {
                let smart_text = self.nav.smart_input.clone();
                let matched = views::detect_content(&smart_text)
                    .into_iter()
                    .find(|m| m.tool_id == tool_id);
                if !self.open_task(index, true) {
                    return true;
                }
                let draft = &mut self.drafts[self.active];
                draft.undo = Some((std::mem::take(&mut draft.input), draft.bases, draft.mode));
                draft.input = smart_text;
                if let Some(m) = matched {
                    if let Some(from) = m.from_base {
                        draft.bases.from = from;
                        draft.bases.to = 10;
                    }
                    if m.decode {
                        draft.mode = Some("decode");
                    }
                }
                draft.expanded = None;
                draft.invalidate();
                return true;
            }
            return false;
        }
        if let Some(id) = action.strip_prefix("undo-tab-") {
            let Some(tab) = self.nav.tasks.iter().find(|tab| tab.id == id) else { return false };
            let draft = &mut self.drafts[tab.slot];
            let input = draft.input.clone();
            self.toasts.dismiss_undo(action);
            return draft.apply(&TOOLS[tab.tool], "undo", &input);
        }
        let is_task = self.nav.page == Page::Task;
        let prev_active = self.active;
        let dismissed = if is_task {
            let draft = &mut self.drafts[prev_active];
            (action != "edit" || input != draft.input) && draft.result_ui.reset()
        } else {
            false
        };
        if is_task && action != "edit" {
            self.drafts[prev_active].sync_input(input);
        }
        match action {
            "config-storage" | "save-workspace" | "theme-library" => {
                self.dialog = Some(match action { "config-storage" => "config-storage", "theme-library" => "theme-library", _ => "save-workspace" });
                self.include_sensitive = false;
                self.nav.search_open = false;
                return true;
            }
            "dialog-close" => { self.dialog = None; return true; }
            "include-sensitive" => { self.include_sensitive = !self.include_sensitive; return true; }
            _ => {}
        }
        if action == "task-menu" {
            self.nav.task_menu = !self.nav.task_menu;
            return true;
        }
        self.nav.task_menu = false;
        if action == "new-task" && is_task {
            self.open_task(self.active_tab().tool, true);
            return true;
        }
        if let Some(name) = action.strip_prefix("tool-").or_else(|| action.strip_prefix("fresh-"))
            && let Some(tool) = TOOLS.iter().position(|t| t.id == name)
        {
            let fresh = action.starts_with("fresh-") || (self.nav.search_open && self.nav.fresh_search);
            self.open_task(tool, fresh);
            return true;
        }
        if let Some(id) = action.strip_prefix("tab-") {
            let Some(tab) = self.nav.tasks.iter().find(|tab| tab.id == id) else { return false };
            self.active = tab.slot;
            self.nav.page = Page::Task;
            self.nav.library = None;
            self.nav.drawer = false;
            return true;
        }
        if let Some(id) = action.strip_prefix("dismiss-") {
            let Some(index) = self.nav.tasks.iter().position(|tab| tab.id == id) else { return false };
            let tab = self.nav.tasks.remove(index);
            self.toasts.dismiss_undo(&format!("undo-tab-{}", tab.id));
            self.drafts[tab.slot] = Draft::default();
            if tab.slot == self.active {
                if let Some(next) = self.nav.tasks.get(index).or(self.nav.tasks.last()) {
                    self.active = next.slot;
                } else {
                    self.nav.page = Page::Home;
                    self.nav.overview_library = false;
                }
            }
            return true;
        }
        if action == "toggle-favorite" && is_task {
            self.nav.toggle_favorite(self.active_tool().id);
            return true;
        }
        if let Some(changed) = self.nav.apply(action) {
            return changed || dismissed;
        }
        if let Page::Shared(mod_id) = self.nav.page {
            let (result, message) = if action == "shared-add" {
                (self.shared.add_record(mod_id), "已保存共享栏目记录")
            } else if let Some(id) = action.strip_prefix("shared-del-") {
                (self.shared.remove_record(mod_id, id), "已删除记录")
            } else {
                return false;
            };
            return match result {
                Ok(true) => { self.toasts.push(message, ToastKind::Success, None); true }
                Ok(false) => false,
                Err(error) => { self.toasts.push(format!("保存失败：{error}"), ToastKind::Error, None); true }
            };
        }
        if !is_task {
            return false;
        }
        if action == "sample" {
            self.toasts.push("已填入示例", ToastKind::Info, None);
        } else if action == "clear" && !input.is_empty() {
            self.toasts.push(
                "已清空输入内容",
                ToastKind::Info,
                Some(format!("undo-tab-{}", self.active_tab().id)),
            );
        } else if action == "undo" {
            self.toasts.dismiss_undo(&format!("undo-tab-{}", self.active_tab().id));
        }
        let tool = self.active_tool();
        self.drafts[self.active].apply(tool, action, input) || dismissed
    }
}

impl Draft {
    fn active_mode(&self, tool: &Tool) -> &'static str {
        if let Some(m) = self.mode {
            return m;
        }
        tool.modes.first().map(|(k, _)| *k).unwrap_or("")
    }

    fn invalidate(&mut self) {
        self.status = if self.elapsed.is_none() && self.output.is_empty() {
            Status::Idle
        } else {
            Status::Stale
        };
    }

    fn sync_input(&mut self, input: &str) -> bool {
        if input == self.input {
            return false;
        }
        let feedback_changed = matches!(self.status, Status::Success | Status::Running(_) | Status::Error(_))
            || self.input.is_empty() != input.is_empty();
        self.input.clear();
        self.input.push_str(input);
        self.invalidate();
        feedback_changed
    }

    /// For live edits the host can update just the feedback, preserving text selection and IME.
    fn apply(&mut self, tool: &Tool, action: &str, input: &str) -> bool {
        let changed = self.sync_input(input);
        match action {
            "edit" => return changed,
            "result-page-next" | "result-page-prev" => {
                let last = self.output.len().saturating_sub(1) / RESULT_PAGE_BYTES;
                self.result_page = if action == "result-page-next" {
                    (self.result_page + 1).min(last)
                } else { self.result_page.saturating_sub(1) };
            }
            "focus-input" | "focus-output" => {
                let target = if action == "focus-input" {
                    Panel::Input
                } else {
                    Panel::Output
                };
                self.expanded = (self.expanded != Some(target)).then_some(target);
            }
            "run" => {
                let start = Instant::now();
                let result = self.transform(tool);
                self.finish(result, start.elapsed().as_millis());
            }
            "sample" | "clear" => {
                self.undo = Some((std::mem::take(&mut self.input), self.bases, self.mode));
                if action == "sample" {
                    let decode = self.active_mode(tool) == "decode";
                    self.input.push_str(if tool.id == "unicode" && decode {
                        r"\u4f60\u597d DevKit \ud83d\ude04"
                    } else {
                        tool.sample
                    });
                    if tool.id == "diff" {
                        self.target = "{\n  \"name\": \"DevKit\",\n  \"version\": \"3.1.3-rust.2\",\n  \"runtime\": \"rust-blitz\",\n  \"offline\": true\n}".into();
                    } else if tool.id == "regex" {
                        self.regex_pattern = r"([\w.+-]+)@([\w.-]+\.[a-zA-Z]{2,})".into();
                        self.regex_flags = "g".into();
                        self.regex_replacement = "[$1 at $2]".into();
                    }
                } else if tool.id == "diff" {
                    self.target.clear();
                }
                self.invalidate();
            }
            "swap-texts" if tool.id == "diff" => {
                std::mem::swap(&mut self.input, &mut self.target);
                self.invalidate();
            }
            "undo" => {
                let Some((input, bases, mode)) = self.undo.take() else {
                    return changed;
                };
                self.input = input;
                self.bases = bases;
                self.mode = mode;
                self.invalidate();
            }
            "source" | "preview" if matches!(self.status, Status::Success) => {
                self.source_view = action == "source";
            }
            other if other.starts_with("mode-") && !tool.modes.is_empty() => {
                let key = &other["mode-".len()..];
                let Some((matched, _)) = tool.modes.iter().find(|(k, _)| *k == key) else {
                    return changed;
                };
                self.mode = Some(*matched);
                self.invalidate();
            }
            _ => {
                let Some((field, value)) = action.split_once('-') else {
                    return changed;
                };
                let Some(base) = value
                    .parse::<u8>()
                    .ok()
                    .filter(|n| BASES.iter().any(|(b, _)| b == n))
                else {
                    return changed;
                };
                let slot = match field {
                    "from" => &mut self.bases.from,
                    "to" => &mut self.bases.to,
                    _ => return changed,
                };
                *slot = base;
                self.invalidate();
            }
        }
        true
    }

    fn finish(&mut self, result: Result<String, String>, elapsed: u128) {
        match result {
            Ok(text) => {
                self.output = text;
                self.result_page = 0;
                self.elapsed = Some(elapsed);
                self.status = Status::Success;
            }
            Err(message) => self.status = Status::Error(message),
        }
    }

    fn transform(&self, tool: &Tool) -> Result<String, String> {
        let mode = self.active_mode(tool);
        match tool.id {
            "radix" => devkit_text_tools::convert_radix(
                &self.input,
                self.bases.from.into(),
                self.bases.to.into(),
            ),
            "unicode" => {
                let input: Vec<_> = self.input.encode_utf16().collect();
                let units = devkit_text_tools::transform_unicode(&input, mode, true)?;
                Ok(String::from_utf16_lossy(&units))
            }
            "hmac" => {
                let (key, msg) = if let Some(rest) = self.input.strip_prefix("key=") {
                    rest.split_once('\n').unwrap_or((rest, ""))
                } else {
                    ("secret", self.input.as_str())
                };
                devkit_text_tools::transform_for_workbench("hmac", msg, &format!("{mode}:{key}"))
            }
            "diff" => devkit_text_tools::unified_diff(&self.input, &self.target, mode == "json"),
            "regex" => {
                let flags = if self.regex_flags.is_empty() { "g" } else { self.regex_flags.as_str() };
                if mode == "replace" {
                    let (replaced, count) = devkit_text_tools::replace_regex(
                        &self.regex_pattern,
                        flags,
                        &self.input,
                        &self.regex_replacement,
                    )?;
                    Ok(format!("共替换 {count} 处：\n\n{replaced}"))
                } else {
                    let matches = devkit_text_tools::run_regex(&self.regex_pattern, flags, &self.input)?;
                    if matches.is_empty() {
                        return Ok("未找到匹配项（0 处命中）。".into());
                    }
                    let mut out = format!("共命中 {} 处：\n", matches.len());
                    for (i, m) in matches.iter().enumerate() {
                        let _ = write!(out, "\n#{}: [{}..{}] {:?}", i + 1, m.start, m.end, m.text);
                        if !m.groups.is_empty() {
                            let gs: Vec<String> = m
                                .groups
                                .iter()
                                .enumerate()
                                .map(|(gi, g)| format!("${}={}", gi + 1, g.as_deref().unwrap_or("∅")))
                                .collect();
                            let _ = write!(out, "  ({})", gs.join(", "));
                        }
                    }
                    Ok(out)
                }
            }
            "color-picker" | "color-convert" | "color-palette" | "color-gradient"
            | "color-contrast" | "color-mix" => {
                crate::color_tools::transform_color(tool.id, &self.input, mode)
            }
            _ => devkit_text_tools::transform_for_workbench(tool.id, &self.input, mode),
        }
    }
}

pub(crate) fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn grouped(value: usize) -> String {
    let digits = value.to_string();
    let mut result = String::new();
    for (i, c) in digits.char_indices() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            result.push(',');
        }
        result.push(c);
    }
    result
}

pub fn input_count(state: &Workbench) -> String {
    let state = &state.drafts[state.active];
    format!(
        "{} 行 · {} 字符",
        state.input.split('\n').count(),
        grouped(state.input.encode_utf16().count())
    )
}

fn segment(field: &str, label: &str, current: u8) -> String {
    let mut html = format!(
        r#"<div class="option field-{field}"><span>{label}</span><div class="segmented-control" role="group" aria-label="{label}">"#
    );
    for (base, text) in BASES {
        let _ = write!(
            html,
            r#"<button type="button" id="{field}-{base}" data-action="{field}-{base}" tabindex="{}" aria-label="{text}" aria-pressed="{}" value="{base}">{text}</button>"#,
            if base == current { 0 } else { -1 },
            base == current
        );
    }
    html.push_str("</div></div>");
    html
}

pub fn status(state: &Workbench) -> &'static str {
    match state.drafts[state.active].status {
        Status::Running(_) => "running",
        Status::Idle => "idle",
        Status::Stale => "stale",
        Status::Error(_) => "error",
        Status::Success => "success",
    }
}

pub fn motion_feedback(state: &Workbench) -> &'static str {
    match state.drafts[state.active].status {
        Status::Success => "success",
        Status::Error(_) => "error",
        _ => "idle",
    }
}

pub fn feedback(state: &Workbench) -> String {
    let class = status(state);
    let state = &state.drafts[state.active];
    let label = match state.status {
        Status::Running(_) => "正在处理…",
        Status::Idle => "等待处理",
        Status::Stale => "结果待更新",
        Status::Error(_) => "处理失败",
        Status::Success => "已完成",
    };
    let duration = match state.elapsed {
        None => String::new(),
        Some(0) => " · &lt;1 ms".into(),
        Some(ms) => format!(" · {ms} ms"),
    };
    let mut html = format!(
        r#"<div class="workbench-controls"><span class="task-status status-{class}" role="status"><span></span>{label}{duration}</span></div>"#
    );
    if let Status::Error(error) = &state.status {
        let _ = write!(
            html,
            r#"<div class="task-error" role="alert"><div><strong>本次处理失败</strong><p id="tool-error">{}</p></div><button id="retry" data-action="run" class="text-button">重试</button></div>"#,
            escape(error)
        );
    } else if matches!(state.status, Status::Stale) && !state.output.is_empty() {
        html.push_str(r#"<div class="stale-banner"><span>输入或配置已变化。此处保留上次结果，重新处理后更新。</span><button id="rerun" data-action="run" class="secondary-button">重新处理</button></div>"#);
    }
    html
}

fn render_diff_preview(left: &str, right: &str, json_mode: bool) -> String {
    let (a, b) = if json_mode {
        (
            devkit_text_tools::transform_json(left, "format").unwrap_or_else(|_| left.to_owned()),
            devkit_text_tools::transform_json(right, "format").unwrap_or_else(|_| right.to_owned()),
        )
    } else {
        (left.to_owned(), right.to_owned())
    };
    let ops = devkit_text_tools::diff_lines(&a, &b);
    let mut html = String::from(r#"<div class="result-preview" style="padding:0;overflow:auto;"><table class="native-diff-table" id="tool-output"><tbody>"#);
    let (mut ln_a, mut ln_b) = (1usize, 1usize);
    for op in ops {
        match op {
            devkit_text_tools::DiffOp::Equal(line) => {
                let _ = write!(
                    html,
                    r#"<tr><td class="diff-ln">{ln_a}</td><td class="diff-ln">{ln_b}</td><td class="diff-sign"> </td><td>{}</td></tr>"#,
                    escape(line)
                );
                ln_a += 1;
                ln_b += 1;
            }
            devkit_text_tools::DiffOp::Delete(line) => {
                let _ = write!(
                    html,
                    r#"<tr class="diff-del"><td class="diff-ln">{ln_a}</td><td class="diff-ln"></td><td class="diff-sign">−</td><td>{}</td></tr>"#,
                    escape(line)
                );
                ln_a += 1;
            }
            devkit_text_tools::DiffOp::Insert(line) => {
                let _ = write!(
                    html,
                    r#"<tr class="diff-add"><td class="diff-ln"></td><td class="diff-ln">{ln_b}</td><td class="diff-sign">+</td><td>{}</td></tr>"#,
                    escape(line)
                );
                ln_b += 1;
            }
        }
    }
    html.push_str("</tbody></table></div>");
    html
}

fn render_regex_preview(draft: &Draft, mode: &str) -> String {
    let flags = if draft.regex_flags.is_empty() { "g" } else { draft.regex_flags.as_str() };
    if mode == "replace" {
        return format!(
            r#"<pre class="raw-result" id="tool-output">{}</pre>"#,
            escape(&draft.output)
        );
    }
    let Ok(matches) = devkit_text_tools::run_regex(&draft.regex_pattern, flags, &draft.input) else {
        return format!(
            r#"<pre class="raw-result" id="tool-output">{}</pre>"#,
            escape(&draft.output)
        );
    };
    let chars: Vec<char> = draft.input.chars().collect();
    let mut highlighted = String::new();
    let mut last = 0usize;
    for m in &matches {
        if m.start >= last && m.end <= chars.len() {
            let before: String = chars[last..m.start].iter().collect();
            let hit: String = chars[m.start..m.end].iter().collect();
            highlighted.push_str(&escape(&before));
            let _ = write!(highlighted, "<mark>{}</mark>", escape(&hit));
            last = m.end;
        }
    }
    let tail: String = chars[last..].iter().collect();
    highlighted.push_str(&escape(&tail));
    let mut chips = String::new();
    for (i, m) in matches.iter().take(24).enumerate() {
        let _ = write!(
            chips,
            r#"<span class="native-match-chip">#{}: {}</span>"#,
            i + 1,
            escape(&m.text)
        );
    }
    format!(
        r#"<div class="result-preview" style="padding:0;"><pre class="native-match-source" id="tool-output">{highlighted}</pre><div class="native-match-list">{chips}</div></div>"#
    )
}

fn render_css_flex_preview(input: &str, mode: &str) -> String {
    let gap = input.trim().parse::<u32>().unwrap_or(12).min(64);
    let (dir, justify, align) = match mode {
        "column" => ("column", "flex-start", "stretch"),
        "between" => ("row", "space-between", "center"),
        "center" => ("row", "center", "center"),
        _ => ("row", "flex-start", "center"),
    };
    format!(
        r#"<div class="result-preview" style="padding:18px;display:grid;gap:12px;"><div id="tool-output" style="min-height:132px;padding:14px;border-radius:12px;border:1px dashed var(--line-strong);background:var(--surface-2);display:flex;flex-direction:{dir};flex-wrap:wrap;justify-content:{justify};align-items:{align};gap:{gap}px;"><span style="padding:10px 16px;border-radius:8px;background:#365fae;color:#fff;font:600 12px var(--font-mono);">Item 01</span><span style="padding:10px 22px;border-radius:8px;background:#147d64;color:#fff;font:600 12px var(--font-mono);">Item 02</span><span style="padding:10px 14px;border-radius:8px;background:#7c3aed;color:#fff;font:600 12px var(--font-mono);">Item 03</span><span style="padding:10px 18px;border-radius:8px;background:#d97706;color:#fff;font:600 12px var(--font-mono);">Item 04</span></div><div style="font:12px var(--font-mono);color:var(--muted);">flex-direction: {dir} · justify-content: {justify} · align-items: {align} · gap: {gap}px</div></div>"#
    )
}

fn render_motion_shadow_preview(input: &str, mode: &str) -> String {
    let trimmed = input.trim();
    if mode == "shadow" {
        let shadow = if trimmed.is_empty() {
            "0 2px 10px rgba(23, 32, 51, 0.08), 0 10px 28px rgba(23, 32, 51, 0.14)"
        } else {
            trimmed
        };
        return format!(
            r#"<div class="result-preview" style="padding:28px;display:grid;place-items:center;"><div id="tool-output" style="width:240px;padding:20px;border-radius:14px;background:var(--surface);border:1px solid var(--line);box-shadow:{};text-align:center;"><strong style="display:block;font-size:14px;color:var(--text);">Elevated Surface</strong><small style="color:var(--muted);font:12px var(--font-mono);">box-shadow 实时预览</small></div></div>"#,
            escape(shadow)
        );
    }
    let nums: Vec<f64> = trimmed
        .split(',')
        .filter_map(|p| p.trim().parse::<f64>().ok())
        .collect();
    let (x1, y1, x2, y2) = if nums.len() >= 4 {
        (nums[0].clamp(0.0, 1.0), nums[1].clamp(-0.5, 1.5), nums[2].clamp(0.0, 1.0), nums[3].clamp(-0.5, 1.5))
    } else {
        (0.22, 1.0, 0.36, 1.0)
    };
    let (px1, py1) = (20.0 + x1 * 180.0, 130.0 - y1 * 100.0);
    let (px2, py2) = (20.0 + x2 * 180.0, 130.0 - y2 * 100.0);
    format!(
        r##"<div class="result-preview" style="padding:18px;display:grid;place-items:center;gap:10px;"><svg id="tool-output" width="220" height="150" viewBox="0 0 220 150" fill="none" style="background:var(--surface-2);border-radius:12px;border:1px solid var(--line);"><rect x="20" y="30" width="180" height="100" stroke="var(--line)" stroke-dasharray="4 4" fill="none"/><line x1="20" y1="130" x2="{px1:.1}" y2="{py1:.1}" stroke="var(--subtle)" stroke-width="1.5"/><line x1="200" y1="30" x2="{px2:.1}" y2="{py2:.1}" stroke="var(--subtle)" stroke-width="1.5"/><path d="M 20 130 C {px1:.1} {py1:.1}, {px2:.1} {py2:.1}, 200 30" stroke="var(--accent)" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="{px1:.1}" cy="{py1:.1}" r="4.5" fill="var(--accent)"/><circle cx="{px2:.1}" cy="{py2:.1}" r="4.5" fill="#147d64"/></svg><div style="font:12px var(--font-mono);color:var(--muted);">cubic-bezier({x1:.2}, {y1:.2}, {x2:.2}, {y2:.2})</div></div>"##
    )
}

fn syntax_lang(tool_id: &str, mode: &str) -> (&'static str, &'static str) {
    match tool_id {
        "json" | "json-lines" | "csv-json" | "jwt" | "query-string" => ("json", "JSON"),
        "env" | "properties" if mode == "json" => ("json", "JSON"),
        "env" | "properties" if mode == "yaml" => ("yaml", "YAML"),
        "env" | "properties" => ("env", "ENV"),
        "diff" => ("diff", "DIFF"),
        "sql" => ("sql", "SQL"),
        "xml" => ("xml", "XML"),
        "html" => ("html", "HTML"),
        _ => ("", "TEXT"),
    }
}

const RESULT_PAGE_BYTES: usize = 16_384;

fn paged_output(html: &mut String, draft: &Draft) {
    let pages = draft.output.len().div_ceil(RESULT_PAGE_BYTES);
    let page = draft.result_page.min(pages - 1);
    let start = draft.output.floor_char_boundary(page * RESULT_PAGE_BYTES);
    let end = draft.output.floor_char_boundary(((page + 1) * RESULT_PAGE_BYTES).min(draft.output.len()));
    let prev = if page == 0 { " disabled" } else { "" };
    let next = if page + 1 == pages { " disabled" } else { "" };
    let _ = write!(html, r#"<div class="native-paged-result"><nav class="editor-actions" aria-label="结果分页"><button id="result-page-prev" class="secondary-button" data-action="result-page-prev"{prev}>上一页</button><span role="status">第 {} / {pages} 页</span><button id="result-page-next" class="secondary-button" data-action="result-page-next"{next}>下一页</button></nav><pre class="raw-result" id="tool-output">{}</pre></div>"#, page + 1, escape(&draft.output[start..end]));
}

pub fn output(state: &Workbench) -> String {
    let tool = state.active_tool();
    let state = &state.drafts[state.active];
    let mode = state.active_mode(tool);
    let current = matches!(state.status, Status::Success);
    let has_visual_preview = matches!(
        tool.id,
        "radix"
            | "diff"
            | "regex"
            | "color-picker"
            | "color-convert"
            | "color-palette"
            | "color-gradient"
            | "color-contrast"
            | "color-mix"
            | "css-flex"
            | "css-motion-shadow"
    );
    let previewable = has_visual_preview && !state.output.is_empty();
    let mut html = format!(
        r#"<div class="editor-title{}"><div class="editor-label"><span class="panel-dot"></span><strong>{}</strong>"#,
        if previewable {
            " native-preview-toolbar"
        } else {
            ""
        },
        tool.result
    );
    if matches!(state.status, Status::Stale) && !state.output.is_empty() {
        html.push_str(r#"<small class="previous-result">待更新</small>"#);
    }
    if previewable {
        let source = !current || state.source_view;
        let _ = write!(
            html,
            r#"<div class="segmented-control result-view-choice" role="group" aria-label="结果视图"><button id="source" data-action="source" aria-pressed="{source}" tabindex="{}">源码</button><button id="preview" data-action="preview" aria-pressed="{}" tabindex="{}"{}>预览</button></div>"#,
            if source { 0 } else { -1 },
            !source,
            if source { -1 } else { 0 },
            if current { "" } else { " disabled" }
        );
    }
    html.push_str("</div>");
    result_actions::toolbar(&mut html, state);
    html.push_str("</div>");
    result_actions::action_details(&mut html, state, tool);
    html.push_str(r#"<div class="editor-body output-body">"#);
    let (hl_lang, out_lang) = syntax_lang(tool.id, mode);
    if state.output.is_empty() {
        let hint = if current {
            "<strong>处理完成，结果为空</strong><p>输出为 0 字符，可复制空文本。</p>".to_owned()
        } else {
            format!("<p>{}</p>", tool.hint)
        };
        let _ = write!(html, r#"<div class="empty-state">{hint}"#);
        if !current && state.input.is_empty() {
            html.push_str(r#"<div class="empty-state-actions"><button id="empty-sample" data-action="sample" class="secondary-button">填入示例</button></div>"#);
        }
        html.push_str("</div>");
    } else if state.output.len() > 65_536 {
        paged_output(&mut html, state);
    } else if current && !state.source_view && tool.id == "radix" {
        if state.output.len() > result_actions::NUMBER_PREVIEW_LIMIT {
            html.push_str(r#"<div class="result-preview"><p class="preview-note">结果较大，请使用源码视图查看完整内容。</p></div>"#);
        } else {
            let _ = write!(
                html,
                r#"<div class="result-preview"><div class="number-result"><span class="result-kicker">BASE {} → BASE {}</span><code id="tool-output">{}</code>{}<p class="preview-note">整数换算使用 BigInt，保留大整数精度。</p></div></div>"#,
                state.bases.from,
                state.bases.to,
                state.output,
                result_actions::number_copy()
            );
        }
    } else if current && !state.source_view && tool.id.starts_with("color-") {
        if let Some(preview) = crate::color_tools::render_color_preview(tool.id, &state.input, mode) {
            html.push_str(&preview);
        } else {
            let _ = write!(html, r#"<pre class="raw-result" id="tool-output">{}</pre>"#, escape(&state.output));
        }
    } else if current && !state.source_view && tool.id == "diff" {
        html.push_str(&render_diff_preview(&state.input, &state.target, mode == "json"));
    } else if current && !state.source_view && tool.id == "regex" {
        html.push_str(&render_regex_preview(state, mode));
    } else if current && !state.source_view && tool.id == "css-flex" {
        html.push_str(&render_css_flex_preview(&state.input, mode));
    } else if current && !state.source_view && tool.id == "css-motion-shadow" {
        html.push_str(&render_motion_shadow_preview(&state.input, mode));
    } else if !hl_lang.is_empty() {
        let _ = write!(
            html,
            r#"<pre class="raw-result" id="tool-output">{}</pre>"#,
            crate::highlight::highlight_code(&state.output, hl_lang)
        );
    } else {
        let _ = write!(
            html,
            r#"<pre class="raw-result" id="tool-output">{}</pre>"#,
            escape(&state.output)
        );
    }
    html.push_str("</div>");
    let length = state.output.encode_utf16().count();
    if tool.id != "radix" && current {
        let input = state.input.encode_utf16().count();
        let sign = if length >= input { "+" } else { "-" };
        let _ = write!(
            html,
            r#"<div class="conversion-summary"><span>输入 {} 字符</span>{}<span>输出 {} 字符</span><small>差值 {sign}{}</small></div>"#,
            grouped(input),
            catalog::icon("run", 13),
            grouped(length),
            grouped(length.abs_diff(input))
        );
    }
    let marker = if current {
        format!(
            r#"<span class="success-text">{}当前结果</span>"#,
            catalog::icon("check", 12)
        )
    } else if length > 0 {
        r#"<span class="previous-result">上次结果</span>"#.into()
    } else {
        String::new()
    };
    let _ = write!(
        html,
        r#"<div class="editor-footer"><span>{} 字符 · {out_lang}</span>{marker}</div>"#,
        grouped(length)
    );
    html
}

fn mode_selector(tool: &Tool, active: &str) -> String {
    if tool.modes.is_empty() {
        return String::new();
    }
    let mut html = format!(
        r#"<div class="option field-mode"><span>{}</span><div class="segmented-control" role="group" aria-label="{}">"#,
        tool.option_label, tool.option_label
    );
    for (key, label) in tool.modes {
        let pressed = *key == active;
        let _ = write!(
            html,
            r#"<button type="button" id="mode-{key}" data-action="mode-{key}" aria-pressed="{pressed}" tabindex="{}">{label}</button>"#,
            if pressed { 0 } else { -1 }
        );
    }
    html.push_str("</div></div>");
    html
}

pub fn content(state: &Workbench) -> String {
    let pane = match state.nav.page {
        Page::Home | Page::Favorites | Page::Recent => views::overview_pane(state),
        Page::Settings => views::settings_pane(state),
        Page::Shared(id) => crate::shared_views::render_shared_pane(&state.shared, id),
        Page::Task => task_pane(state),
    };
    shell::render(state, &pane)
}

fn task_pane(state: &Workbench) -> String {
    let draft = &state.drafts[state.active];
    let tool = state.active_tool();
    let undo = if draft.undo.is_some() {
        format!(
            r#"<button id="undo" data-action="undo">{}撤销</button>"#,
            catalog::icon("undo", 13)
        )
    } else {
        String::new()
    };
    let shortcut = if cfg!(target_os = "macos") {
        "⌘ ↵"
    } else {
        "Ctrl ↵"
    };
    let input = escape(&draft.input);
    let count = input_count(state);
    let feedback = feedback(state);
    let run_feedback = motion_feedback(state);
    let run = format!(
        r#"<div class="run-actions"><button id="run" data-action="run" class="run-button motion-button" data-motion-feedback="{run_feedback}"><span class="motion-glyph-slot"><span class="motion-original-glyph">{arrow}</span><svg class="motion-pending-glyph" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/></svg><svg class="motion-check" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4 10-10"/></svg><svg class="motion-error-glyph" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 6 12 12M6 18 18 6"/></svg></span><span class="motion-label-slot"><span class="motion-text"><span class="motion-text-current">{label}</span></span></span><kbd>{shortcut}</kbd></button></div>"#,
        arrow = catalog::icon("run", 15),
        label = tool.run
    );
    let mut extra_input_card = String::new();
    let (workflow, toolbar, body, input_lang) = if tool.id == "radix" {
        let from = segment("from", "输入进制", draft.bases.from);
        let to = segment("to", "输出进制", draft.bases.to);
        (
            "calculate",
            String::new(),
            format!(
                include_str!("radix.html"),
                from = from,
                to = to,
                input = input.replace('"', "&quot;"),
                run = run
            ),
            "",
        )
    } else {
        let active_mode = draft.active_mode(tool);
        let mut options = mode_selector(tool, active_mode);
        if tool.id == "diff" {
            let _ = write!(
                options,
                r#"<button type="button" id="swap-texts" data-action="swap-texts" class="secondary-button" title="交换左右内容">{}<span>交换左右</span></button>"#,
                icons::svg("arrow-left-right", 14)
            );
            let target_esc = escape(&draft.target);
            let target_count = format!(
                "{} 行 · {} 字符",
                draft.target.split('\n').count(),
                grouped(draft.target.encode_utf16().count())
            );
            let _ = write!(
                extra_input_card,
                r#"<section class="editor-card target-card"{inert}><div class="editor-title"><div class="editor-label"><span class="panel-dot"></span><strong>修改后文本</strong><small>{lang}</small></div></div><div class="editor-body"><textarea id="tool-target" aria-label="修改后文本" rows="7" spellcheck="false">
{target_esc}</textarea></div><div class="editor-footer"><span id="target-count">{target_count}</span><span>右侧对比文本</span></div></section>"#,
                inert = if draft.expanded == Some(Panel::Output) { " inert" } else { "" },
                lang = if active_mode == "json" { "JSON" } else { "TEXT" }
            );
        } else if tool.id == "regex" {
            let pat = escape(&draft.regex_pattern).replace('"', "&quot;");
            let flg = escape(if draft.regex_flags.is_empty() { "g" } else { &draft.regex_flags }).replace('"', "&quot;");
            let rep = if active_mode == "replace" {
                let rv = escape(&draft.regex_replacement).replace('"', "&quot;");
                format!(r#"<input id="regex-replacement" type="text" aria-label="替换模板" placeholder="替换模板（支持 $1, $2, $&）" value="{rv}">"#)
            } else {
                String::new()
            };
            let _ = write!(
                options,
                r#"<div class="regex-pattern-bar"><input id="regex-pattern" type="text" aria-label="正则表达式" placeholder="正则表达式（如 [\w.+-]+@[\w.-]+）" value="{pat}"><input id="regex-flags" type="text" aria-label="正则标志" placeholder="gim" value="{flg}">{rep}</div>"#
            );
        }
        let toolbar =
            format!(r#"<div class="tool-parameters"><div class="options">{options}</div>{run}</div>"#);
        let body = format!(
            "<div class=\"editor-body\"><textarea id=\"tool-input\" aria-label=\"{}\" rows=\"7\" spellcheck=\"false\">\n{input}</textarea></div>",
            tool.input
        );
        let lang = match tool.id {
            "json" | "json-lines" | "json-code" => "<small>JSON</small>",
            "html" => "<small>HTML</small>",
            "xml" => "<small>XML</small>",
            "sql" => "<small>SQL</small>",
            "env" | "properties" => "<small>ENV</small>",
            "css-unit" | "css-flex" | "css-motion-shadow" => "<small>CSS</small>",
            _ if tool.id.starts_with("color-") => "<small>COLOR</small>",
            _ => "<small>TEXT</small>",
        };
        (tool.workflow, toolbar, body, lang)
    };
    let is_fav = state.nav.favorites.iter().any(|f| f == tool.id);
    let fav_label = format!("{}{}", if is_fav { "取消收藏" } else { "收藏" }, tool.name);
    format!(
        include_str!("tool-pane.html"),
        tab_id = state.active_tab().id,
        id = tool.id,
        cat_key = tool.category_key,
        name = tool.name,
        label = tool.input,
        input_lang = input_lang,
        icon = catalog::icon(tool.id, 20),
        copy_plus = icons::svg("copy-plus", 14),
        fav_class = if is_fav { " is-favorite" } else { "" },
        fav_label = fav_label,
        is_fav = is_fav,
        star = icons::svg_filled("star", 17, is_fav),
        upload = icons::svg("upload", 14),
        paste = icons::svg("paste", 14),
        clear = catalog::icon("clear", 14),
        sample_icon = catalog::icon("sample", 13),
        input_maximize = Panel::Input.button(draft.expanded),
        focus = draft
            .expanded
            .map(|p| format!(r#" data-focus="{}""#, p.id()))
            .unwrap_or_default(),
        input_inert = if draft.expanded == Some(Panel::Output) {
            " inert"
        } else {
            ""
        },
        output_inert = if draft.expanded == Some(Panel::Input) {
            " inert"
        } else {
            ""
        },
        workflow = workflow,
        toolbar = toolbar,
        body = body,
        extra_input_card = extra_input_card,
        count = count,
        undo = undo,
        feedback = feedback,
        status = status(state),
        output = output(state)
    )
}

pub fn page(state: &Workbench) -> String {
    format!(
        r#"<!doctype html><html lang="zh-CN" data-theme="light" data-theme-style="{}" data-display-mode="{}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DevKit · 本地开发工作台</title><style>{}</style></head><body><div id="native-workbench">{}</div></body></html>"#,
        state.nav.theme_style,
        state.nav.display_mode,
        theme_css(),
        content(state)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_matches_names_and_clear_undo_stays_with_the_source_task() {
        let mut w = Workbench::default();
        for (input, action) in [("项目中心", "shared-projects"), ("Unicode Escape", "tool-unicode")] {
            w.set_smart_input(input.to_owned());
            assert_eq!(w.first_smart_action().as_deref(), Some(action));
        }
        w.apply("tool-radix", "");
        w.apply("clear", "42");
        w.apply("new-task", "");
        w.apply("edit", "17");
        w.apply("undo-tab-radix", "17");
        assert_eq!(w.saved_input(), "17");
        w.apply("tab-radix", "17");
        assert_eq!(w.saved_input(), "42");
        for _ in 0..12 { w.apply("new-task", "42"); }
        assert_eq!(w.nav.tasks.len(), 12);
        assert!(w.toasts.render().contains("最多打开 12 个任务"));
    }

    #[test]
    fn workbench_actions_keep_drafts_and_previous_results() {
        let mut state = Workbench::radix_task();
        for action in ["from-16", "to-10", "run"] {
            state.apply(action, "-0x20000000000001");
        }
        assert!(output(&state).contains(r#"<code id="tool-output">-9007199254740993</code>"#));
        assert!(state.apply("edit", "invalid"));
        assert!(feedback(&state).contains("结果待更新"));
        state.apply("run", "invalid");
        let outcome = feedback(&state);
        assert!(outcome.contains("请输入有效的 16 进制整数。"));
        assert!(output(&state).contains("-9007199254740993"));
        state.apply("clear", "invalid");
        state.apply("undo", "");
        assert_eq!(state.drafts[state.active].input, "invalid");
    }

    #[test]
    fn user_input_stays_text_and_counts_utf16() {
        let mut state = Workbench::radix_task();
        state.apply("edit", "\" < &");
        assert!(content(&state).contains(r#"value="&quot; &lt; &amp;""#));
        state.apply("tool-unicode", "\" < &");
        state.apply("edit", "😀\n</textarea><button>&");
        assert_eq!(input_count(&state), "2 行 · 23 字符");
        assert!(content(&state).contains("😀\n&lt;/textarea&gt;&lt;button&gt;&amp;"));
        assert!(!content(&state).contains("</textarea><button>"));
    }

    #[test]
    fn tool_tabs_restore_inputs_modes_and_outputs() {
        let mut state = Workbench::radix_task();
        state.apply("tool-base64", "54");
        state.apply("mode-decode", "SGVsbG8=");
        state.apply("run", "SGVsbG8=");
        assert!(output(&state).contains(">Hello</pre>"));
        state.apply("tool-url", "SGVsbG8=");
        state.apply("run", "中&");
        assert!(output(&state).contains(">%E4%B8%AD%26</pre>"));
        state.apply("tool-unicode", "中&");
        state.apply("mode-decode", "\\u{1F600}");
        state.apply("run", "\\u{1F600}");
        assert!(output(&state).contains(">😀</pre>"));
        state.apply("tool-base64", "\\u{1F600}");
        let html = content(&state);
        assert!(html.contains("SGVsbG8="));
        assert!(html.contains(r#"data-action="mode-decode" aria-pressed="true""#));
        assert!(html.contains(">Hello</pre>"));
        state.apply("tool-radix", "SGVsbG8=");
        assert_eq!(state.drafts[state.active].input, "54");
    }

    #[test]
    fn empty_success_and_decode_sample_follow_original_editor() {
        let mut state = Workbench::radix_task();
        state.apply("tool-unicode", "");
        state.apply("mode-decode", "");
        state.apply("run", "");
        assert!(output(&state).contains("输出为 0 字符"));
        state.apply("sample", "");
        assert_eq!(status(&state), "stale");
        assert!(!feedback(&state).contains("stale-banner"));
        let input = state.drafts[state.active].input.clone();
        state.apply("run", &input);
        assert!(output(&state).contains(">你好 DevKit 😄</pre>"));
    }

    #[test]
    fn native_json_hash_jwt_and_overview_smart_open_work() {
        let mut state = Workbench::radix_task();
        state.apply("nav-home", "");
        assert!(content(&state).contains("开发工作台"));
        state.set_smart_input(r#"{"id":9007199254740993,"ok":true}"#.into());
        assert!(!content(&state).contains("smart-open-json"));
        state.apply("smart-detect", "");
        assert!(content(&state).contains("smart-open-json"));
        state.apply("smart-open-json", "");
        assert!(state.is_task_page());
        let json_in = state.saved_input().to_owned();
        state.apply("run", &json_in);
        assert!(output(&state).contains("9007199254740993"));
        state.apply("tool-hash", &json_in);
        state.apply("run", "Hello, DevKit!");
        assert!(output(&state).contains("SHA-256") || output(&state).len() > 64);
        state.apply("nav-settings", "");
        state.apply("set-style-nord", "");
        assert_eq!(state.theme_style(), "nord");
        state.apply("set-mode-performance", "");
        assert_eq!(state.display_mode(), "performance");
        assert!(content(&state).contains("性能模式"));
    }

    #[test]
    fn diff_regex_color_highlight_geo_and_visual_tools_work() {
        let mut state = Workbench::radix_task();

        // 1. Dual-pane Diff + swap + preview table + highlighted unified diff source
        state.apply("tool-diff", "");
        assert!(content(&state).contains(r#"id="tool-target""#));
        state.apply("sample", "");
        let left = state.saved_input().to_owned();
        state.apply("run", &left);
        assert!(output(&state).contains("native-diff-table"));
        state.apply("source", &left);
        assert!(output(&state).contains("--diff-added-bg"));
        state.apply("swap-texts", &left);
        assert!(state.saved_input().contains("rust-blitz"));

        // 2. Regex match highlighting + capture groups + replace mode
        state.apply("tool-regex", "");
        state.apply("sample", "");
        let txt = state.saved_input().to_owned();
        state.apply("run", &txt);
        let rx_out = output(&state);
        assert!(rx_out.contains("<mark>dev@devkit.local</mark>"));
        state.apply("mode-replace", &txt);
        state.apply("run", &txt);
        assert!(output(&state).contains("[dev at devkit.local]"));

        // 3. All 6 Color tools + visual previews
        for (id, expect) in [
            ("color-picker", "#147D64"),
            ("color-convert", "rgb("),
            ("color-palette", "950"),
            ("color-gradient", "linear-gradient"),
            ("color-contrast", "WCAG 2.2"),
            ("color-mix", "100%"),
        ] {
            let mut state = Workbench::default();
            state.apply(&format!("tool-{id}"), "");
            state.apply("sample", "");
            let v = state.saved_input().to_owned();
            state.apply("run", &v);
            assert!(
                output(&state).contains(expect),
                "{id} preview did not contain {expect}"
            );
        }

        // 4. Geo, Visual CSS, File Signature, SQL syntax highlighting
        for (id, expect) in [
            ("geo-coordinates", "WGS84"),
            ("coord-convert", "GCJ-02"),
            ("css-unit", "1.5000rem"),
            ("css-flex", "Item 01"),
            ("css-motion-shadow", "cubic-bezier"),
            ("file-signature", "PNG 图像"),
            ("log-analyze", "P95"),
            ("secret-scan", "AWS Access Key"),
            ("sql", "syntax-keyword"),
            ("xml", "syntax-keyword"),
            ("env", "syntax-key"),
        ] {
            let mut state = Workbench::default();
            state.apply(&format!("tool-{id}"), "");
            state.apply("sample", "");
            let v = state.saved_input().to_owned();
            state.apply("run", &v);
            assert!(
                output(&state).contains(expect),
                "{id} output did not contain {expect}"
            );
        }

        // 5. SmartOpen matches for new tools (Color, Geo, SQL, Cron, Secret)
        assert!(views::detect_content("#147D64").iter().any(|m| m.tool_id == "color-picker"));
        assert!(views::detect_content("116.3913, 39.9075").iter().any(|m| m.tool_id == "geo-coordinates"));
        assert!(views::detect_content("SELECT * FROM users").iter().any(|m| m.tool_id == "sql"));
        assert!(views::detect_content("*/15 9-18 * * 1-5").iter().any(|m| m.tool_id == "cron"));
        assert!(views::detect_content("AKIAIOSFODNN7EXAMPLE").iter().any(|m| m.tool_id == "secret-scan"));
    }

    #[test]
    fn all_23_shared_workspaces_open_and_persist_records() {
        let tmp = std::env::temp_dir().join("devkit-native-shared-ui-test");
        let _ = std::fs::remove_dir_all(&tmp);
        let mut state = Workbench::radix_task();
        state.shared = crate::shared_views::SharedStore::open(tmp.clone());

        // Sidebar shared panel lists all 23 modules
        state.apply("category-shared", "");
        let panel = content(&state);
        assert_eq!(crate::shared_views::SHARED_MODULES.len(), 23);
        for m in &crate::shared_views::SHARED_MODULES {
            assert!(
                panel.contains(&format!(r#"data-action="shared-{}""#, m.id)),
                "sidebar missing shared module {}",
                m.id
            );
        }

        // Open each of the 23 shared workspaces cleanly
        for m in &crate::shared_views::SHARED_MODULES {
            assert!(state.apply(&format!("shared-{}", m.id), ""));
            let html = content(&state);
            assert!(html.contains(m.name), "shared view missing name {}", m.name);
            assert!(html.contains(&format!("/api/{}", m.id)));
        }

        // Add, persist, reload, and remove a record
        state.apply("shared-projects", "");
        state.set_shared_draft_field("shared-new-title", "核心网关".into());
        state.set_shared_draft_field("shared-new-endpoint", "http://127.0.0.1:8080".into());
        assert!(state.apply("shared-add", ""));
        assert!(content(&state).contains("核心网关"));
        let reloaded = crate::shared_views::SharedStore::open(tmp.clone());
        assert_eq!(reloaded.items("projects").len(), 1);
        let rec_id = reloaded.items("projects")[0].id.clone();
        assert!(state.apply(&format!("shared-del-{rec_id}"), ""));
        assert!(!content(&state).contains("核心网关"));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
