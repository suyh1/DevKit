pub(super) struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    pub input: &'static str,
    pub result: &'static str,
    pub run: &'static str,
    pub hint: &'static str,
    pub sample: &'static str,
}

pub(super) const TOOLS: [Tool; 4] = [
    Tool {
        id: "radix",
        name: "进制转换",
        input: "待换算整数",
        result: "进制换算",
        run: "换算进制",
        hint: "支持正负整数与大整数，选择输入及输出进制。",
        sample: "9007199254740993",
    },
    Tool {
        id: "base64",
        name: "Base64 编解码",
        input: "待转换文本",
        result: "Base64 / 文本",
        run: "转换 Base64",
        hint: "选择编码或解码方向，支持 UTF-8 中文。",
        sample: "你好，开发者！Hello, DevKit.",
    },
    Tool {
        id: "url",
        name: "URL 编解码",
        input: "参数文本",
        result: "转换结果",
        run: "转换 URL 编码",
        hint: "转换 URL 参数中的特殊字符。",
        sample: "https://example.com/search?q=程序员&lang=中文",
    },
    Tool {
        id: "unicode",
        name: "Unicode 转义",
        input: "文本或转义序列",
        result: "Unicode 转换结果",
        run: "转换 Unicode",
        hint: "支持 Unicode 代理对与码点转义。",
        sample: "你好，DevKit 😄",
    },
];

// Paths from the original lucide-react icons in src/ui.ts (license in rust/ui-home/LICENSE-lucide).
pub(super) fn icon(id: &str, size: u8) -> String {
    let paths = match id {
        "maximize" => {
            r#"<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>"#
        }
        "minimize" => {
            r#"<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" x2="21" y1="10" y2="3"/><line x1="3" x2="10" y1="21" y2="14"/>"#
        }
        "undo" => {
            r#"<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>"#
        }
        "sample" => {
            r#"<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>"#
        }
        "check" => r#"<path d="M20 6 9 17l-5-5"/>"#,
        "radix" => r#"<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>"#,
        "url" => {
            r#"<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>"#
        }
        "run" => r#"<path d="M5 12h14m-7-7 7 7-7 7"/>"#,
        "clear" => {
            r#"<path d="M3 6h18m-2 0v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6m3 0V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6m4-6v6"/>"#
        }
        _ => {
            r#"<rect x="14" y="14" width="4" height="6" rx="2"/><rect x="6" y="4" width="4" height="6" rx="2"/><path d="M6 20h4M14 10h4M6 14h2v6M14 4h2v6"/>"#
        }
    };
    format!(
        r#"<svg aria-hidden="true" width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{paths}</svg>"#
    )
}
