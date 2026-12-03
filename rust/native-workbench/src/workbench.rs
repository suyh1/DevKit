//! Native text-tool workbench shared by the interactive host and offline renderer.
use std::fmt::Write;
use std::time::Instant;

#[path = "tool_catalog.rs"]
mod catalog;
#[path = "shell.rs"]
mod shell;
use catalog::{TOOLS, Tool};
const BASES: [(u8, &str); 4] = [
    (2, "二进制"),
    (8, "八进制"),
    (10, "十进制"),
    (16, "十六进制"),
];
const THEME: &str = concat!(
    include_str!("../../../src/theme-tokens.css"),
    include_str!("../../../src/styles.css"),
    include_str!("../../../src/workbench.css"),
    include_str!("../../../src/tool-experience.css"),
    include_str!("../../../src/segmented-control.css"),
    include_str!("../../../src/design.css"),
    include_str!("../../../src/category-navigation.css"),
    include_str!("../../../src/workspace-surfaces.css"),
    include_str!("../../../src/workbench-forms.css"),
    include_str!("../../../shared/text-controls.css"),
    include_str!("../../../shared/focus.css"),
    include_str!("workbench.css"),
    include_str!("shell.css"),
    include_str!("result_actions.css")
);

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
    Stale,
    Error(String),
}

#[derive(Default)]
struct Draft {
    input: String,
    bases: Bases,
    output: String,
    status: Status,
    elapsed: Option<u128>,
    undo: Option<(String, Bases, bool)>,
    source_view: bool,
    decode: bool,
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
            if self == Self::Input {
                "输入"
            } else {
                "结果"
            }
        );
        let icon = catalog::icon(if restore { "minimize" } else { "maximize" }, 14);
        format!(
            r#"<button class="icon-button" id="focus-{id}" data-action="focus-{id}" aria-label="{label}" title="{label}">{icon}</button>"#
        )
    }
}

#[derive(Default)]
pub struct Workbench {
    active: usize,
    drafts: [Draft; TOOLS.len()],
    nav: shell::Navigation,
}

impl Workbench {
    pub fn saved_input(&self) -> &str {
        &self.drafts[self.active].input
    }
    pub fn input_hidden(&self) -> bool {
        self.drafts[self.active].expanded == Some(Panel::Output)
    }

    pub fn apply(&mut self, action: &str, input: &str) -> bool {
        let draft = &mut self.drafts[self.active];
        let dismissed = (action != "edit" || input != draft.input) && draft.result_ui.reset();
        if let Some(changed) = self.nav.apply(action, &mut self.active) {
            return draft.sync_input(input) || changed || dismissed;
        }
        draft.apply(&TOOLS[self.active], action, input) || dismissed
    }
}

impl Draft {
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
        let feedback_changed = matches!(self.status, Status::Success | Status::Error(_))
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
                match self.transform(tool) {
                    Ok(result) => {
                        self.output = result;
                        self.elapsed = Some((start.elapsed().as_micros() + 500) / 1000);
                        self.status = Status::Success;
                    }
                    Err(error) => self.status = Status::Error(error),
                }
            }
            "sample" | "clear" => {
                self.undo = Some((std::mem::take(&mut self.input), self.bases, self.decode));
                if action == "sample" {
                    self.input.push_str(if tool.id == "unicode" && self.decode {
                        r"\u4f60\u597d DevKit \ud83d\ude04"
                    } else {
                        tool.sample
                    });
                }
                self.invalidate();
            }
            "undo" => {
                let Some((input, bases, decode)) = self.undo.take() else {
                    return changed;
                };
                self.input = input;
                self.bases = bases;
                self.decode = decode;
                self.invalidate();
            }
            "source" | "preview" if matches!(self.status, Status::Success) => {
                self.source_view = action == "source";
            }
            "mode-encode" | "mode-decode" if tool.id != "radix" => {
                self.decode = action == "mode-decode";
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

    fn transform(&self, tool: &Tool) -> Result<String, String> {
        let mode = if self.decode { "decode" } else { "encode" };
        match tool.id {
            "radix" => devkit_text_tools::convert_radix(
                &self.input,
                self.bases.from.into(),
                self.bases.to.into(),
            ),
            "unicode" => {
                let input: Vec<_> = self.input.encode_utf16().collect();
                let units = devkit_text_tools::transform_unicode(&input, mode, true)?;
                // Blitz text nodes take Unicode scalar text, like the displayed text of a browser.
                Ok(String::from_utf16_lossy(&units))
            }
            _ => devkit_text_tools::transform_for_workbench(tool.id, &self.input, mode),
        }
    }
}

fn escape(value: &str) -> String {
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
        Status::Idle => "idle",
        Status::Stale => "stale",
        Status::Error(_) => "error",
        Status::Success => "success",
    }
}

pub fn feedback(state: &Workbench) -> String {
    let class = status(state);
    let state = &state.drafts[state.active];
    let label = match state.status {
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

#[path = "result_actions.rs"]
mod result_actions;

pub fn output(state: &Workbench) -> String {
    let tool = &TOOLS[state.active];
    let state = &state.drafts[state.active];
    let current = matches!(state.status, Status::Success);
    let previewable = tool.id == "radix" && !state.output.is_empty();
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
    } else if tool.id == "radix" && current && !state.source_view {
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
        r#"<div class="editor-footer"><span>{} 字符 · TEXT</span>{marker}</div>"#,
        grouped(length)
    );
    html
}

fn direction(tool: &Tool, decode: bool) -> String {
    let (label, encode_label, decode_label) = if tool.id == "unicode" {
        ("转换方向", "文本 → Unicode", "Unicode → 文本")
    } else {
        ("处理方式", "编码", "解码")
    };
    format!(
        r#"<div class="option field-mode"><span>{label}</span><div class="segmented-control" role="group" aria-label="{label}"><button id="mode-encode" data-action="mode-encode" aria-pressed="{}" tabindex="{}">{encode_label}</button><button id="mode-decode" data-action="mode-decode" aria-pressed="{decode}" tabindex="{}">{decode_label}</button></div></div>"#,
        !decode,
        if decode { -1 } else { 0 },
        if decode { 0 } else { -1 }
    )
}

pub fn content(state: &Workbench) -> String {
    let draft = &state.drafts[state.active];
    let tool = &TOOLS[state.active];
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
    let run = format!(
        r#"<div class="run-actions"><button id="run" data-action="run" class="run-button">{}{}<kbd>{shortcut}</kbd></button></div>"#,
        catalog::icon("run", 15),
        tool.run
    );
    let (workflow, toolbar, body) = if tool.id == "radix" {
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
        )
    } else {
        let mode = direction(tool, draft.decode);
        let toolbar =
            format!(r#"<div class="tool-parameters"><div class="options">{mode}</div>{run}</div>"#);
        let body = format!(
            "<div class=\"editor-body\"><textarea id=\"tool-input\" aria-label=\"{}\" rows=\"7\" spellcheck=\"false\">\n{input}</textarea></div>",
            tool.input
        );
        ("codec", toolbar, body)
    };
    let pane = format!(
        include_str!("tool-pane.html"),
        id = tool.id,
        name = tool.name,
        label = tool.input,
        icon = catalog::icon(tool.id, 20),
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
        count = count,
        undo = undo,
        feedback = feedback,
        status = status(state),
        output = output(state)
    );
    shell::render(state, &pane)
}

pub fn page(state: &Workbench) -> String {
    format!(
        r#"<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DevKit</title><style>{THEME}</style></head><body><div id="native-workbench">{}</div></body></html>"#,
        content(state)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workbench_actions_keep_drafts_and_previous_results() {
        let mut state = Workbench::default();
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
        let mut state = Workbench::default();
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
        let mut state = Workbench::default();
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
        let mut state = Workbench::default();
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
}
