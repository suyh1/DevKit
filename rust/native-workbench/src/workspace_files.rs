use super::{BASES, Draft, Status, Workbench, catalog::TOOLS, shell::MAX_TASKS};
use serde_json::{Value, json};
use std::io;

impl Workbench {
    pub fn snapshot(&self, sensitive: bool) -> io::Result<String> {
        let mut tasks = Vec::new();
        let mut active = -1;
        for tab in &self.nav.tasks {
            let tool = &TOOLS[tab.tool];
            if tool.id.starts_with("color-")
                || (!sensitive && matches!(tool.id, "password" | "jwt" | "hmac" | "otp-debug"))
            {
                continue;
            }
            if tab.slot == self.active {
                active = tasks.len() as i64;
            }
            let d = &self.drafts[tab.slot];
            if d.input.encode_utf16().count() > 2_000_000
                || d.output.encode_utf16().count() > 4_000_000
            {
                return Err(io::Error::other("工作区输入或结果超出限制。"));
            }
            let mut options = json!({});
            if !tool.modes.is_empty() {
                options["mode"] = d.active_mode(tool).into();
            }
            match tool.id {
                "radix" => {
                    options["from"] = d.bases.from.to_string().into();
                    options["to"] = d.bases.to.to_string().into();
                }
                "diff" => options["target"] = d.target.as_str().into(),
                "regex" => {
                    options["pattern"] = d.regex_pattern.as_str().into();
                    options["flags"] = d.regex_flags.as_str().into();
                    options["replacement"] = d.regex_replacement.as_str().into();
                }
                _ => {}
            }
            if options
                .as_object()
                .unwrap()
                .values()
                .filter_map(Value::as_str)
                .any(|v| v.encode_utf16().count() > 2_000_000)
            {
                return Err(io::Error::other("工作区参数超出限制。"));
            }
            tasks.push(json!({"toolId":tool.id,"input":d.input,"output":d.output,"options":options,"elapsed":d.elapsed}));
        }
        if tasks.is_empty() {
            return Err(io::Error::other("工作区没有可保存的文本任务。"));
        }
        let data = serde_json::to_string_pretty(
            &json!({"format":"devkit-workspace","version":1,"active":active,"tasks":tasks}),
        )?;
        if data.encode_utf16().count() > 12_000_000 {
            return Err(io::Error::other("工作区超过字符限制。"));
        }
        Ok(data)
    }

    pub fn restore(&mut self, data: &str) -> io::Result<usize> {
        if data.encode_utf16().count() > 12_000_000 {
            return Err(io::Error::other("工作区超过字符限制。"));
        }
        let json: Value = serde_json::from_str(data)?;
        let tasks = json["tasks"]
            .as_array()
            .filter(|t| t.len() <= MAX_TASKS)
            .filter(|_| json["format"] == "devkit-workspace" && json["version"] == 1)
            .ok_or_else(|| io::Error::other("不是受支持的 DevKit 工作区。"))?;
        if self.nav.tasks.len() + tasks.len() > MAX_TASKS {
            return Err(io::Error::other("恢复后超过 12 个任务，请先关闭部分任务。"));
        }
        let mut drafts = Vec::new();
        for task in tasks {
            let tool = TOOLS
                .iter()
                .position(|tool| {
                    Some(tool.id) == task["toolId"].as_str() && !tool.id.starts_with("color-")
                })
                .ok_or_else(|| io::Error::other("工作区包含不支持的工具。"))?;
            let string = |key: &str, max| {
                task[key]
                    .as_str()
                    .filter(|s| s.encode_utf16().count() <= max)
                    .map(str::to_owned)
                    .ok_or_else(|| io::Error::other("工作区输入或结果超出限制。"))
            };
            let mut draft = Draft {
                input: string("input", 2_000_000)?,
                output: string("output", 4_000_000)?,
                status: Status::Stale,
                ..Draft::default()
            };
            let options = task["options"]
                .as_object()
                .ok_or_else(|| io::Error::other("工作区参数无效。"))?;
            for key in [
                "mode",
                "from",
                "to",
                "target",
                "pattern",
                "flags",
                "replacement",
            ] {
                if options.get(key).is_some_and(|v| {
                    !v.as_str()
                        .is_some_and(|s| s.encode_utf16().count() <= 2_000_000)
                }) {
                    return Err(io::Error::other("工作区参数超出限制。"));
                }
            }
            let opt = |key| options.get(key).and_then(Value::as_str).unwrap_or("");
            draft.mode = TOOLS[tool]
                .modes
                .iter()
                .find(|(mode, _)| *mode == opt("mode"))
                .map(|(mode, _)| *mode);
            for (field, base) in [("from", &mut draft.bases.from), ("to", &mut draft.bases.to)] {
                if let Some(n) = opt(field)
                    .parse::<u8>()
                    .ok()
                    .filter(|n| BASES.iter().any(|(b, _)| b == n))
                {
                    *base = n;
                }
            }
            draft.target = opt("target").into();
            draft.regex_pattern = opt("pattern").into();
            draft.regex_flags = opt("flags").into();
            draft.regex_replacement = opt("replacement").into();
            drafts.push((tool, draft));
        }
        let active = json["active"]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .filter(|n| *n < drafts.len())
            .unwrap_or(0);
        let mut focus = self.active;
        for (i, (tool, draft)) in drafts.into_iter().enumerate() {
            self.open_task(tool, true);
            self.drafts[self.active] = draft;
            if i == active {
                focus = self.active;
            }
        }
        self.active = focus;
        Ok(tasks.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_roundtrip_keeps_independent_tasks_and_validates_before_append() {
        let mut w = Workbench::radix_task();
        w.apply("from-16", "FF");
        w.apply("to-10", "FF");
        w.apply("run", "FF");
        w.apply("new-task", "FF");
        w.apply("edit", "42");
        w.apply("tool-jwt", "42");
        w.apply("edit", "private-token");
        let data = w.snapshot(false).unwrap();
        assert!(!data.contains("private-token"));
        let mut restored = Workbench::default();
        assert_eq!(restored.restore(&data).unwrap(), 2);
        assert_eq!(restored.saved_input(), "FF");
        assert_eq!(restored.drafts[restored.active].output, "255");
        let mut invalid: Value = serde_json::from_str(&data).unwrap();
        invalid["tasks"][1]["toolId"] = json!("missing");
        assert!(restored.restore(&invalid.to_string()).is_err());
        assert_eq!(restored.nav.tasks.len(), 2);
    }
}

impl Workbench {
    pub fn dialog_html(&self) -> String {
        match self.dialog {
            Some("save-workspace") => {
                let checked = if self.include_sensitive {
                    " checked"
                } else {
                    ""
                };
                let count = self
                    .nav
                    .tasks
                    .iter()
                    .filter(|tab| {
                        let id = TOOLS[tab.tool].id;
                        !id.starts_with("color-")
                            && (self.include_sensitive
                                || !matches!(id, "password" | "jwt" | "hmac" | "otp-debug"))
                    })
                    .count();
                let disabled = if count > 0 { "" } else { " disabled" };
                format!(
                    r#"<div class="native-modal-backdrop"><section class="save-dialog" role="dialog" aria-modal="true" aria-labelledby="save-title"><div class="dialog-heading"><h2 id="save-title">保存当前工作区</h2><button class="icon-button" id="config-close" data-action="dialog-close" aria-label="关闭保存窗口">{}</button></div><p>文件将包含文本任务的输入、参数和结果。请妥善保管，文件未加密。</p><div class="snapshot-summary"><strong>{count}</strong> 个文本任务将被保存</div><label class="sensitive-toggle"><input id="include-sensitive" type="checkbox" class="form-check" data-action="include-sensitive"{checked}>同时包含密码、JWT 和 HMAC 任务（可能含敏感信息）</label><p class="preview-note">颜色任务、图片和正在执行的任务状态不保存。恢复后请重新运行验证结果。</p><button class="run-button" data-action="write-workspace"{disabled}>选择位置并保存</button></section></div>"#,
                    crate::icons::svg("close", 17)
                )
            }
            Some("theme-library") => super::views::theme_dialog(self),
            Some("config-storage") => {
                let path = super::escape(&self.shared.directory().display().to_string());
                let (save, disabled) = if self.backing_up {
                    ("正在保存…", " disabled")
                } else {
                    ("下载 configs ZIP", "")
                };
                format!(
                    r#"<div class="native-modal-backdrop"><section class="pc-dialog config-storage-dialog" role="dialog" aria-modal="true" aria-labelledby="storage-title"><header><h2 id="storage-title">工作台配置目录</h2><button id="config-close" data-action="dialog-close" class="icon-button" aria-label="关闭">{}</button></header><div class="pc-modal-body"><div class="pc-path"><code>{path}</code><div class="pc-actions"><button class="run-button" data-action="config-backup"{disabled}>{save}</button><button class="secondary-button" data-action="config-open">打开目录</button><button class="secondary-button" data-action="config-copy">复制路径</button></div></div><h3>备份与迁移</h3><p>备份前请保存修改。ZIP 包含整个 configs 下的数据和凭据，请妥善保管。恢复时先关闭目标端的 DevKit，再用解压出的 configs 替换已备份的原目录。</p><h3>目录与文件说明</h3><div class="config-directory-list"><details><summary><code>rust-shared/</code>共享栏目记录</summary><p>各栏目的本地条目按栏目分别保存在 TSV 文件中。</p></details></div></div><footer><button data-action="dialog-close" class="secondary-button">知道了</button></footer></section></div>"#,
                    crate::icons::svg("close", 17)
                )
            }
            _ => String::new(),
        }
    }
}
