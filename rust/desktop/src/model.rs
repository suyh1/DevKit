use devkit_text_tools::transform_for_workbench;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool {
    Base64,
    Url,
    Hash,
}

impl Tool {
    pub const ALL: [Self; 3] = [Self::Base64, Self::Url, Self::Hash];

    pub fn name(self) -> &'static str {
        match self {
            Self::Base64 => "Base64 编解码",
            Self::Url => "URL 编解码",
            Self::Hash => "哈希计算",
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Base64 => "base64",
            Self::Url => "url",
            Self::Hash => "hash",
        }
    }

    pub fn options(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Self::Hash => &[
                ("SHA-256", "SHA-256"),
                ("SHA-384", "SHA-384"),
                ("SHA-512", "SHA-512"),
                ("SHA-1", "SHA-1"),
            ],
            _ => &[("编码", "encode"), ("解码", "decode")],
        }
    }

    pub fn sample(self, option: usize) -> &'static str {
        match (self, option) {
            (Self::Base64, 1) => "5L2g5aW977yMRGV2S2l077yB",
            (Self::Base64, _) => "你好，开发者！Hello, DevKit.",
            (Self::Url, 1) => "q%3D%E7%A8%8B%E5%BA%8F%E5%91%98%26lang%3D%E4%B8%AD%E6%96%87",
            (Self::Url, _) => "https://example.com/search?q=程序员&lang=中文",
            (Self::Hash, _) => "Hello, DevKit!",
        }
    }
}

#[derive(Default)]
pub struct Draft {
    pub input: String,
    pub option: usize,
    pub output: Option<String>,
    pub error: Option<String>,
    pub stale: bool,
    pub elapsed: std::time::Duration,
    pub input_page: usize,
    pub output_page: usize,
    pub expected: String,
    pub(crate) input_units: usize,
    pub(crate) input_newlines: usize,
    pub(crate) output_units: usize,
}

impl Draft {
    fn measure_input(&mut self) {
        self.input_units = self.input.encode_utf16().count();
        self.input_newlines = self.input.bytes().filter(|&b| b == b'\n').count();
    }

    pub fn edited(&mut self) {
        self.measure_input();
        self.stale = self.output.is_some();
        self.error = None;
    }

    pub fn run(&mut self, tool: Tool) {
        let started = std::time::Instant::now();
        self.measure_input();
        match transform_for_workbench(tool.id(), &self.input, tool.options()[self.option].1) {
            Ok(value) => {
                self.output_units = value.encode_utf16().count();
                self.output = Some(value);
                self.error = None;
                self.stale = false;
                self.output_page = 0;
            }
            Err(error) => {
                self.error = Some(error);
                self.stale = self.output.is_some();
            }
        }
        self.elapsed = started.elapsed();
    }
}

// Keep layout of very large text bounded while processing and copying the entire document.
pub const PAGE_BYTES: usize = 16 * 1024;

pub fn page_range(text: &str, page: usize) -> std::ops::Range<usize> {
    let start = text.floor_char_boundary((page * PAGE_BYTES).min(text.len()));
    let end = text.floor_char_boundary(((page + 1) * PAGE_BYTES).min(text.len()));
    start..end
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editing_one_page_preserves_utf8_at_both_boundaries() {
        let mut text = "中🙂".repeat(9000);
        let pages: Vec<_> = (0..text.len().div_ceil(PAGE_BYTES))
            .map(|p| page_range(&text, p))
            .collect();
        assert_eq!(
            pages.iter().map(|r| &text[r.clone()]).collect::<String>(),
            text
        );
        let range = pages[1].clone();
        let suffix = text[range.end..].to_owned();
        text.replace_range(range, "新");
        assert!(text.ends_with(&suffix));
    }

    #[test]
    fn failed_decode_keeps_last_success_including_empty_output() {
        let mut draft = Draft::default();
        draft.run(Tool::Base64);
        assert_eq!(draft.output.as_deref(), Some(""));
        draft.option = 1;
        draft.input = "!".into();
        draft.edited();
        draft.run(Tool::Base64);
        assert!(draft.stale && draft.error.is_some());
        assert_eq!(draft.output.as_deref(), Some(""));
        draft.input = "YQ==".into();
        draft.edited();
        assert!(draft.error.is_none());
        draft.run(Tool::Base64);
        assert_eq!(draft.output.as_deref(), Some("a"));
        assert!(!draft.stale);
    }
}
