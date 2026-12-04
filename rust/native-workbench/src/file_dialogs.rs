use super::{NativeWorkbench, files, motion::ToastKind};
use rfd::FileDialog;
use std::{fs, io, sync::mpsc};

impl NativeWorkbench {
    /// File choosers are user-modal. Compression runs separately so the window
    /// can still be navigated while a large configuration directory is saved.
    pub(super) fn file_action(&mut self, action: &str) -> Option<io::Result<()>> {
        Some(match action {
            "upload-input" => self.import_input(),
            "download-result" => self.save_result(),
            "restore-workspace" => self.restore_workspace(),
            "write-workspace" => self.save_workspace(),
            "config-copy" => {
                let dir = self.state.shared.directory().display().to_string();
                self.document
                    .shell_provider
                    .set_clipboard_text(dir)
                    .map_err(|_| io::Error::other("无法访问剪贴板。"))
                    .map(|()| self.notice("路径已复制"))
            }
            "config-open" => {
                let dir = self.state.shared.directory();
                fs::create_dir_all(dir).and_then(|()| open::that_detached(dir))
            }
            "config-backup" => self.start_backup(),
            _ => return None,
        })
    }

    fn notice(&mut self, text: impl Into<String>) {
        self.state.toasts.push(text, ToastKind::Success, None);
        self.update_notices();
    }

    fn import_input(&mut self) -> io::Result<()> {
        let Some(file) = FileDialog::new().set_title("导入文本文件").pick_file() else {
            return Ok(());
        };
        let text = files::read_text(&file)?;
        self.state.replace_input(text);
        self.repaint_shell(Some("tool-input".into()));
        self.notice(format!(
            "已导入 {}",
            file.file_name().unwrap_or_default().to_string_lossy()
        ));
        Ok(())
    }

    fn save_result(&mut self) -> io::Result<()> {
        let Some((tool, result)) = self.state.current_result() else {
            return Ok(());
        };
        let ext = match tool {
            "json" | "csv-json" | "json-lines" => "json",
            "sql" => "sql",
            "xml" => "xml",
            _ => "txt",
        };
        let Some(path) = FileDialog::new()
            .set_file_name(format!("devkit-{tool}.{ext}"))
            .save_file()
        else {
            return Ok(());
        };
        files::save_text(&path, result)?;
        self.notice(format!("已保存 {}", path.display()));
        Ok(())
    }

    fn restore_workspace(&mut self) -> io::Result<()> {
        let Some(path) = FileDialog::new()
            .add_filter("DevKit 工作区", &["json"])
            .pick_file()
        else {
            return Ok(());
        };
        let bytes = files::read_limited(&path, 36_000_000)?;
        let text = std::str::from_utf8(&bytes).map_err(io::Error::other)?;
        let count = self.state.restore(text)?;
        self.repaint_shell(Some("tool-input".into()));
        self.notice(format!("已恢复 {count} 个文本任务。"));
        Ok(())
    }

    fn save_workspace(&mut self) -> io::Result<()> {
        let data = self.state.snapshot(self.state.include_sensitive)?;
        let Some(path) = FileDialog::new()
            .set_file_name("devkit-workspace.json")
            .save_file()
        else {
            return Ok(());
        };
        files::save_text(&path, &data)?;
        self.state.dialog = None;
        self.repaint_shell(Some("save-workspace".into()));
        self.notice(format!("已保存 {}", path.display()));
        Ok(())
    }

    fn start_backup(&mut self) -> io::Result<()> {
        if self.backup.is_some() {
            return Ok(());
        }
        let root = self.state.shared.directory().to_owned();
        fs::create_dir_all(&root)?;
        let Some(dest) = FileDialog::new()
            .set_file_name("DevKit-configs.zip")
            .save_file()
        else {
            return Ok(());
        };
        let (tx, rx) = mpsc::channel();
        let shell = self.document.shell_provider.clone();
        std::thread::Builder::new()
            .name("config-backup".into())
            .spawn(move || {
                let result =
                    files::backup(&root, &dest).map(|()| format!("已保存 {}", dest.display()));
                let _ = tx.send(result);
                shell.request_redraw();
            })?;
        self.backup = Some(rx);
        self.state.backing_up = true;
        self.repaint_shell(Some("config-close".into()));
        Ok(())
    }

    pub(super) fn check_backup(&mut self) {
        let Some(rx) = &self.backup else { return };
        let result = match rx.try_recv() {
            Err(mpsc::TryRecvError::Empty) => return,
            Err(mpsc::TryRecvError::Disconnected) => Err(io::Error::other("备份未完成。")),
            Ok(result) => result,
        };
        self.backup = None;
        self.state.backing_up = false;
        if self.state.dialog == Some("config-storage") {
            self.replace_contents("native-overlay", &self.state.dialog_html());
        }
        match result {
            Ok(message) => self.notice(message),
            Err(error) => {
                self.state
                    .toasts
                    .push(error.to_string(), ToastKind::Error, None);
                self.update_notices();
            }
        }
    }
}
