//! Actions operate on the latest successful draft, never on rendered HTML.
use super::{Draft, Panel, Status, TOOLS, Tool, Workbench};
use blitz_traits::shell::ClipboardError;
use std::fmt::Write;

pub(super) const NUMBER_PREVIEW_LIMIT: usize = 300_000; // radix output is ASCII
const ROUTE_LIMIT: usize = 2_000_000; // UTF-16 units, as in the original task router

#[derive(Clone, Copy, Default, PartialEq)]
pub(super) enum ResultUi {
    #[default]
    Closed,
    Destinations,
    ClipboardUnavailable,
}

impl ResultUi {
    pub(super) fn reset(&mut self) -> bool {
        std::mem::take(self) != Self::Closed
    }
}

fn routable(output: &str) -> bool {
    // UTF-8 bytes are an upper bound; avoid rescanning ordinary results.
    output.len() <= ROUTE_LIMIT || output.encode_utf16().nth(ROUTE_LIMIT).is_none()
}

fn json_output(source: &Tool, draft: &Draft) -> bool {
    matches!(source.id, "json" | "csv-json")
        || (draft.output.len() <= 300_000 && serde_json::from_str::<serde_json::Value>(&draft.output).is_ok())
}

fn destination(source: &Tool, target: &Tool, draft: &Draft, json: bool) -> bool {
    match target.id {
        "base64" | "url" | "html" | "hash" | "text" | "text-stats" | "xml"
            | "gzip" | "regex" | "diff" | "unicode" | "code-format" | "type-json" => true,
        "json" | "json-code" | "json-csv" | "yaml" | "json-path" | "json-schema" => json,
        "json-lines" => json && draft.output.trim_start().starts_with('['),
        "csv-json" => source.id == "json-csv" || (source.id == "markdown-table" && draft.active_mode(source) == "csv"),
        "markdown-table" => source.id == "json-csv",
        _ => false,
    }
}

fn destination_mode(source: &Tool, mode: &str, target: &Tool) -> Option<&'static str> {
    let next = match target.id {
        "json-lines" => "lines",
        "yaml" => "json-yaml",
        "markdown-table" if source.id == "json-csv" => "md",
        "base64" | "url" | "html" | "unicode" if source.id == target.id =>
            if mode == "encode" { "decode" } else { "encode" },
        "json" if source.id == "json" && mode == "escape" => "unescape",
        "json" if source.id == "json" && mode == "unescape" => "escape",
        _ => return None,
    };
    target.modes.iter().find(|(id, _)| *id == next).map(|(id, _)| *id)
}

// Installed lucide-react Copy and Send, v0.468.0; see rust/ui-home/LICENSE-lucide.
const COPY: &str = r#"<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>"#;
const SEND: &str = r#"<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg>"#;

pub(super) fn toolbar(html: &mut String, draft: &Draft) {
    let current = matches!(draft.status, Status::Success);
    html.push_str(r#"<div class="editor-actions">"#);
    if current || !draft.output.is_empty() {
        let open = draft.result_ui == ResultUi::Destinations;
        let disabled = if !current {
            r#" disabled title="请重新处理后发送结果""#
        } else if !routable(&draft.output) {
            r#" disabled title="超过 2,000,000 字符的结果不能发送""#
        } else {
            r#" title="发送到其他工具""#
        };
        let _ = write!(
            html,
            r#"<button type="button" id="result-destinations" data-action="result-destinations" class="secondary-button result-routing-trigger" aria-label="发送到其他工具" aria-expanded="{open}"{disabled}>{SEND}<span>发送到</span></button>"#
        );
    }
    let disabled = if current { "" } else { " disabled" };
    let download = crate::icons::svg("download", 14);
    let _ = write!(
        html,
        r#"<button type="button" id="copy-result" data-action="copy-result" class="icon-button" aria-label="复制结果" title="复制结果"{disabled}>{COPY}</button><button type="button" id="download-result" data-action="download-result" class="icon-button" aria-label="导出结果文件" title="另存结果"{disabled}>{download}</button>{}</div>"#,
        Panel::Output.button(draft.expanded)
    );
}

pub(super) fn number_copy() -> String {
    format!(
        r#"<button type="button" class="secondary-button" id="copy-number" data-action="copy-number">{COPY}复制数值</button>"#
    )
}

pub(super) fn action_details(html: &mut String, draft: &Draft, source: &Tool) {
    if !matches!(draft.status, Status::Success) {
        return;
    }
    match draft.result_ui {
        ResultUi::Closed => (),
        ResultUi::ClipboardUnavailable => html.push_str(r#"<p class="native-copy-error" role="alert">无法访问系统剪贴板，请选中结果后手动复制。</p>"#),
        ResultUi::Destinations => {
            // In-flow disclosure: the chooser stays attached to the result and never gets
            // clipped inside the card or covers the text the user is about to send.
            html.push_str(r#"<div class="result-routing" id="result-targets"><span>发送到任务输入区（可撤销）</span>"#);
            let json = json_output(source, draft);
            for target in TOOLS.iter().filter(|target| destination(source, target, draft, json)) {
                let _ = write!(html, r#"<button type="button" id="result-to-{id}" data-action="result-to-{id}" class="secondary-button">{name}</button>"#, id = target.id, name = target.name);
            }
            html.push_str("</div>");
        }
    }
}

impl Workbench {
    /// `None` leaves non-result commands to `apply`; `Some` reports whether markup changed.
    /// The live input is checked even for a click arriving before its edit notification.
    pub fn result_action(
        &mut self,
        action: &str,
        input: &str,
        copy: impl FnOnce(String) -> Result<(), ClipboardError>,
    ) -> Option<bool> {
        let to = action.strip_prefix("result-to-");
        if to.is_none()
            && !matches!(
                action,
                "copy-result" | "copy-number" | "result-destinations"
            )
        {
            return None;
        }
        if !self.is_task_page() { return Some(false); }
        let tool = self.active_tool();
        let draft = &mut self.drafts[self.active];
        let changed = draft.sync_input(input);
        if !matches!(draft.status, Status::Success) {
            return Some(draft.result_ui.reset() || changed);
        }
        if matches!(action, "copy-number" | "copy-result") {
            if action == "copy-number"
                && (tool.id != "radix"
                    || draft.source_view
                    || draft.output.is_empty()
                    || draft.output.len() > NUMBER_PREVIEW_LIMIT)
            {
                return Some(false);
            }
            let next = if copy(draft.output.clone()).is_ok() {
                // Blitz's window shell queued the write; do not claim an OS acknowledgement.
                self.toasts.push("已发送到系统剪贴板", crate::motion::ToastKind::Success, None);
                ResultUi::Closed
            } else {
                ResultUi::ClipboardUnavailable
            };
            return Some(std::mem::replace(&mut draft.result_ui, next) != next);
        }
        if !routable(&draft.output) {
            return Some(draft.result_ui.reset());
        }
        if action == "result-destinations" {
            draft.result_ui = if draft.result_ui == ResultUi::Destinations {
                ResultUi::Closed
            } else {
                ResultUi::Destinations
            };
            return Some(true);
        }
        if draft.result_ui != ResultUi::Destinations {
            return Some(false);
        }
        let json = json_output(tool, draft);
        let Some(target) = TOOLS
            .iter()
            .find(|target| Some(target.id) == to && destination(tool, target, draft, json))
        else {
            return Some(false);
        };
        let next_mode = destination_mode(tool, draft.active_mode(tool), target);
        let text = draft.output.clone();
        draft.result_ui.reset();
        let index = TOOLS.iter().position(|tool| tool.id == target.id).unwrap();
        if !self.open_task(index, true) { return Some(true); }
        let target = &mut self.drafts[self.active];
        // The destination has its own draft, even if another tab uses the same tool.
        target.undo = Some((
            std::mem::replace(&mut target.input, text),
            target.bases,
            target.mode,
        ));
        target.mode = next_mode;
        target.expanded = None;
        target.result_ui.reset();
        target.invalidate();
        Some(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbench::{output, page, status};
    use blitz_dom::DocumentConfig;
    use blitz_html::HtmlDocument;
    use blitz_traits::shell::{ColorScheme, ShellProvider, Viewport};
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemoryShell(Mutex<Vec<String>>);

    impl ShellProvider for MemoryShell {
        fn set_clipboard_text(&self, text: String) -> Result<(), ClipboardError> {
            self.0.lock().unwrap().push(text);
            Ok(())
        }
    }

    fn result_action(w: &mut Workbench, action: &str) -> bool {
        let input = w.saved_input().to_owned();
        w.result_action(action, &input, |_| panic!("unexpected clipboard write"))
            .expect("expected a result action")
    }

    #[test]
    fn copy_uses_exact_result_not_live_input_or_markup() {
        let mut w = Workbench::radix_task();
        let clipboard = MemoryShell::default();
        let copy = |text| clipboard.set_clipboard_text(text);
        assert_eq!(w.result_action("edit", "123", copy), None);
        assert_eq!(w.result_action("copy-result", "", copy), Some(false));
        w.apply("from-16", "-0x20000000000001");
        w.apply("to-10", "-0x20000000000001");
        w.apply("run", "-0x20000000000001");
        for action in ["copy-number", "copy-result"] {
            assert_eq!(
                w.result_action(action, "-0x20000000000001", copy),
                Some(false)
            );
        }
        w.apply("source", "-0x20000000000001");
        assert_eq!(
            w.result_action("copy-number", "-0x20000000000001", copy),
            Some(false)
        );
        assert!(!output(&w).contains(r#"id="copy-number""#));
        // Even if the native editor's edit notification hasn't arrived yet.
        assert_eq!(w.result_action("copy-result", "Z", copy), Some(true));
        assert_eq!(status(&w), "stale");
        assert!(!result_action(&mut w, "result-destinations"));
        w.apply("run", "Z");
        assert_eq!(status(&w), "error");
        assert_eq!(w.result_action("copy-number", "Z", copy), Some(false));
        assert_eq!(w.result_action("copy-result", "Z", copy), Some(false));
        w.apply("tool-url", "Z");
        let encoded = "%3C%2Fbutton%3E%26%F0%9F%98%80%0A";
        w.apply("mode-decode", encoded);
        w.apply("run", encoded);
        assert!(output(&w).contains("&lt;/button&gt;&amp;😀"));
        w.result_action("copy-result", encoded, copy);
        // Empty successful result is a real clipboard write, not "no result".
        w.apply("run", "");
        assert!(output(&w).contains("输出为 0 字符"));
        w.result_action("copy-result", "", copy);
        assert_eq!(
            *clipboard.0.lock().unwrap(),
            [
                "-9007199254740993",
                "-9007199254740993",
                "</button>&😀\n",
                ""
            ]
        );
    }

    #[test]
    fn clipboard_provider_failure_is_not_a_transform_failure() {
        let mut w = Workbench::radix_task();
        w.apply("run", "31");
        assert_eq!(
            w.result_action("copy-result", "31", |_| Err(ClipboardError)),
            Some(true)
        );
        assert!(output(&w).contains("无法访问系统剪贴板"));
        assert_eq!(status(&w), "success");
        assert_eq!(w.result_action("copy-result", "31", |_| Ok(())), Some(true));
        assert!(!output(&w).contains("无法访问系统剪贴板"));
    }

    #[test]
    fn send_opens_an_independent_task_in_encode_mode() {
        let mut w = Workbench::radix_task();
        w.apply("tool-base64", "255");
        w.apply("mode-decode", "aGk=");
        w.apply("run", "aGk=");
        w.apply("tool-radix", "aGk=");
        w.apply("run", "255");
        assert!(!result_action(&mut w, "result-to-base64")); // closed chooser
        assert!(result_action(&mut w, "result-destinations"));
        for id in ["base64", "url", "unicode"] {
            assert!(output(&w).contains(&format!(r#"id="result-to-{id}""#)));
        }
        for excluded in ["radix", "unknown"] {
            assert!(!result_action(&mut w, &format!("result-to-{excluded}")));
        }
        assert!(result_action(&mut w, "result-to-base64"));
        assert_eq!(w.nav.tasks.iter().filter(|tab| TOOLS[tab.tool].id == "base64").count(), 2);
        let received = w.saved_input().to_owned();
        assert_eq!(received, w.drafts[0].output);
        assert_eq!(w.drafts[w.active].mode, None);
        assert_eq!(status(&w), "idle");
        assert!(!output(&w).contains(r#"id="result-to-url""#));
        w.apply("run", &received);
        assert_eq!(status(&w), "success");
        w.apply("tab-base64", &received);
        assert_eq!(w.saved_input(), "aGk=");
        assert_eq!(w.drafts[w.active].mode, Some("decode"));
        w.apply("tab-radix", "aGk=");
        assert_eq!(w.saved_input(), "255");
        assert_eq!(status(&w), "success");
    }

    #[test]
    fn old_menu_cannot_send_stale_or_oversized_data() {
        let mut w = Workbench::radix_task();
        w.apply("run", "12");
        assert!(result_action(&mut w, "result-destinations"));
        assert_eq!(
            w.result_action("result-to-url", "13", |_| unreachable!()),
            Some(true)
        );
        assert_eq!(w.active, 0);
        assert!(!output(&w).contains(r#"id="result-targets""#));
        let text = "😀".repeat(ROUTE_LIMIT / 2);
        assert!(routable(&text));
        w.drafts[0].output = format!("{text}x");
        w.drafts[0].status = Status::Success;
        assert!(!result_action(&mut w, "result-destinations"));
        assert!(output(&w).contains("结果不能发送"));
        assert!(!result_action(&mut w, "copy-number")); // preview limit, full copy still allowed
    }

    #[test]
    fn preview_toolbar_actions_share_one_row_and_wrap_below_the_view_switch_on_phones() {
        for width in [390, 1080] {
            let mut w = Workbench::radix_task();
            w.set_narrow(width == 390);
            w.apply("run", "255");
            let mut doc = HtmlDocument::from_html(
                &page(&w),
                DocumentConfig {
                    viewport: Some(Viewport::new(width, 720, 1., ColorScheme::Light)),
                    ..Default::default()
                },
            );
            doc.resolve(0.);
            let rect = |id| {
                doc.get_client_bounding_rect(doc.get_element_by_id(id).unwrap())
                    .unwrap()
            };
            let view = rect("preview");
            let send = rect("result-destinations");
            assert!(send.width > 32. && send.height >= 26., "{send:?}");
            if width == 390 {
                assert!(send.y >= view.y + view.height, "narrow: {view:?}, {send:?}");
            } else {
                assert!(
                    send.x >= view.x + view.width && send.y < view.y + view.height,
                    "wide: {view:?}, {send:?}"
                );
            }
            for id in ["copy-result", "focus-output"] {
                let r = rect(id);
                assert!(
                    r.x >= send.x + send.width && (r.y - send.y).abs() < 3.,
                    "{id}: {r:?}, {send:?}"
                );
            }
        }
    }
}
