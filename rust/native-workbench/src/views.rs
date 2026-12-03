//! Native Rust views for Overview (Launch + Tool Library), Favorites, Recent,
//! Settings (12 theme styles, density, font size, performance mode), and Command Palette.
use super::{
    Status, Workbench,
    catalog::{self, CATEGORIES, TOOLS},
    shell::Page,
};
use crate::icons;
use std::fmt::Write;

struct ThemeStyle {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    l_bg: &'static str,
    l_surface: &'static str,
    l_accent: &'static str,
    l_line: &'static str,
    l_text: &'static str,
    d_bg: &'static str,
    d_surface: &'static str,
    d_accent: &'static str,
    d_line: &'static str,
    d_text: &'static str,
}

const THEME_STYLES: [ThemeStyle; 12] = [
    ThemeStyle { id: "default", name: "默认主题", description: "雾蓝底色、深灰蓝与清晰的选中态", l_bg: "#eef2f6", l_surface: "#ffffff", l_accent: "#365fae", l_line: "#d1dce8", l_text: "#20334e", d_bg: "#161d28", d_surface: "#202a38", d_accent: "#b4caff", d_line: "#39475d", d_text: "#edf2fb" },
    ThemeStyle { id: "minimal", name: "极简扁平", description: "纯粹黑白灰、零阴影与利落边线", l_bg: "#fafafa", l_surface: "#ffffff", l_accent: "#27272a", l_line: "#d8d8de", l_text: "#18181b", d_bg: "#111113", d_surface: "#19191c", d_accent: "#e4e4e7", d_line: "#303036", d_text: "#f4f4f5" },
    ThemeStyle { id: "organic", name: "自然有机", description: "暖米林纸、森林青绿与舒缓大圆角", l_bg: "#f4f2e8", l_surface: "#fffef9", l_accent: "#2f6842", l_line: "#d1d8c5", l_text: "#233629", d_bg: "#131b16", d_surface: "#1c2820", d_accent: "#9fd49a", d_line: "#3a4e3e", d_text: "#edf1e6" },
    ThemeStyle { id: "editorial", name: "编辑杂志", description: "温润书纸、酒红点缀与衬线排版", l_bg: "#f7f0e6", l_surface: "#fffcf6", l_accent: "#96384d", l_line: "#d8cabd", l_text: "#302426", d_bg: "#1d1619", d_surface: "#282024", d_accent: "#f0a3b3", d_line: "#513e44", d_text: "#f6ece4" },
    ThemeStyle { id: "brutalist", name: "新野兽派", description: "粗墨边框、实色位移阴影与明快撞色", l_bg: "#fff8e6", l_surface: "#fffef7", l_accent: "#5638c5", l_line: "#2a2434", l_text: "#211c29", d_bg: "#16141d", d_surface: "#24202e", d_accent: "#d4baff", d_line: "#baa9cc", d_text: "#fff7de" },
    ThemeStyle { id: "soft", name: "柔和界面", description: "低饱和藕紫、圆润浮岛与柔弹光影", l_bg: "#f6f1f8", l_surface: "#fffcfe", l_accent: "#7e4d75", l_line: "#ddd0e3", l_text: "#35293a", d_bg: "#1a1520", d_surface: "#272030", d_accent: "#e5aad6", d_line: "#4d3d59", d_text: "#f5eaf7" },
    ThemeStyle { id: "glass", name: "macOS 毛玻璃", description: "冰川冷灰、通透毛玻璃与高光折边", l_bg: "#ebf1f8", l_surface: "#f8fbff", l_accent: "#276499", l_line: "#c1d0e1", l_text: "#213347", d_bg: "#131b25", d_surface: "#202c3a", d_accent: "#96c7f5", d_line: "#41566e", d_text: "#edf4fd" },
    ThemeStyle { id: "gradient", name: "现代渐变", description: "紫青弥散画布、通透面板与流光按钮", l_bg: "#f0f1fd", l_surface: "#fcfcff", l_accent: "#5e3ec0", l_line: "#d0c9e8", l_text: "#2b2646", d_bg: "#151428", d_surface: "#23203b", d_accent: "#c2aeff", d_line: "#4b436b", d_text: "#f2edff" },
    ThemeStyle { id: "retro", name: "复古怀旧", description: "奶油纸纹、铜橙浮雕影与经典衬线", l_bg: "#f4ead6", l_surface: "#fff8e9", l_accent: "#9a4f20", l_line: "#c5ae86", l_text: "#3b2f21", d_bg: "#1e1814", d_surface: "#2d241c", d_accent: "#f0b476", d_line: "#6b553b", d_text: "#f8ecce" },
    ThemeStyle { id: "nord", name: "北欧极光", description: "极地雪灰与峡湾青蓝，冷静护眼层次", l_bg: "#edf2f7", l_surface: "#fafcff", l_accent: "#2d6b85", l_line: "#cad6e2", l_text: "#243242", d_bg: "#1d222c", d_surface: "#252c38", d_accent: "#88c0d0", d_line: "#3e4a5d", d_text: "#eceff4" },
    ThemeStyle { id: "cyber", name: "赛博终端", description: "细网格底纹、青碧荧光与利落工程边角", l_bg: "#edf5f4", l_surface: "#f9fdfc", l_accent: "#0d7a6b", l_line: "#bdd5d2", l_text: "#162d2c", d_bg: "#0d1319", d_surface: "#141e28", d_accent: "#52e5c6", d_line: "#2b444c", d_text: "#e7f5f2" },
    ThemeStyle { id: "sunset", name: "落日余晖", description: "暖杏暮色底、珊瑚橙红与柔和晚霞光晕", l_bg: "#fcf2ea", l_surface: "#fffaf5", l_accent: "#bf472a", l_line: "#e3c9b9", l_text: "#3c251d", d_bg: "#1f1614", d_surface: "#2d201d", d_accent: "#ffa180", d_line: "#5a4139", d_text: "#fceddf" },
];

pub(super) struct SmartMatch {
    pub tool_id: &'static str,
    pub reason: &'static str,
    pub decode: bool,
    pub from_base: Option<u8>,
}

/// Content recognizer for Overview SmartOpen (matches original `src/detection.ts` rules).
pub(super) fn detect_content(raw: &str) -> Vec<SmartMatch> {
    let text = raw.trim();
    if text.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut push = |tool_id: &'static str, reason: &'static str, decode: bool, from_base: Option<u8>| {
        if TOOLS.iter().any(|t| t.id == tool_id) && !out.iter().any(|m: &SmartMatch| m.tool_id == tool_id) {
            out.push(SmartMatch { tool_id, reason, decode, from_base });
        }
    };

    // JWT: three base64url segments starting with eyJ
    let parts: Vec<_> = text.split('.').collect();
    if parts.len() == 3 && parts[0].starts_with("eyJ") && parts[1].starts_with("eyJ") {
        push("jwt", "识别到 JWT 令牌（三段 Base64URL）", true, None);
    }

    // JSON object / array
    if (text.starts_with('{') && text.ends_with('}')) || (text.starts_with('[') && text.ends_with(']')) {
        push("json", "识别到 JSON 对象或数组", false, None);
        if text.starts_with('[') {
            push("json-lines", "可将 JSON 数组拆分为 JSON Lines", false, None);
        }
    }

    // URL / query string
    if text.starts_with("http://") || text.starts_with("https://") {
        push("url-inspect", "识别到 HTTP(S) 链接，可解析路径与查询参数", false, None);
        if text.contains('%') {
            push("url", "包含百分号转义，可直接解码 URL", true, None);
        } else {
            push("url", "可对 URL 进行百分号编码", false, None);
        }
    } else if text.contains('%') && text.as_bytes().windows(3).any(|w| w[0] == b'%' && w[1].is_ascii_hexdigit() && w[2].is_ascii_hexdigit()) {
        push("url", "识别到 URL 百分号编码", true, None);
    }

    // Unicode escape sequences
    if text.contains(r"\u") || text.contains(r"\U") {
        push("unicode", "识别到 Unicode 转义序列，可解码为文本", true, None);
    }

    // Hex / Binary / Octal integers -> radix
    let unsigned = text.strip_prefix('-').or_else(|| text.strip_prefix('+')).unwrap_or(text);
    if let Some(hex) = unsigned.strip_prefix("0x").or_else(|| unsigned.strip_prefix("0X")) {
        if !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            push("radix", "识别到十六进制整数，可换算为十进制", false, Some(16));
        }
    } else if let Some(bin) = unsigned.strip_prefix("0b").or_else(|| unsigned.strip_prefix("0B")) {
        if !bin.is_empty() && bin.bytes().all(|b| b == b'0' || b == b'1') {
            push("radix", "识别到二进制整数，可换算为十进制", false, Some(2));
        }
    } else if text.len() == 10 && text.bytes().all(|b| b.is_ascii_digit()) {
        push("timestamp", "识别到 10 位秒级 Unix 时间戳", false, None);
    } else if text.len() == 13 && text.bytes().all(|b| b.is_ascii_digit()) {
        push("timestamp", "识别到 13 位毫秒级 Unix 时间戳", false, None);
    } else if text.len() == 3 && text.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(code) = text.parse::<u16>() {
            if (100..=599).contains(&code) {
                push("http-status", "识别到 HTTP 状态码", false, None);
            }
        }
    } else if (text.len() == 3 || text.len() == 4) && text.bytes().all(|b| matches!(b, b'0'..=b'7')) {
        push("chmod", "识别到 Unix 八进制权限值", false, None);
    }

    // IPv4 / CIDR
    if text.contains('/') {
        let mut split = text.split('/');
        if let (Some(ip), Some(prefix), None) = (split.next(), split.next(), split.next()) {
            if ip.split('.').count() == 4 && prefix.parse::<u8>().is_ok_and(|p| p <= 32) {
                push("ipv4", "识别到 IPv4 CIDR 网段", false, None);
            }
        }
    }

    // Color values (HEX / RGB / HSL)
    if crate::color_tools::Rgba::parse(text.lines().next().unwrap_or(text)).is_some() {
        push("color-picker", "识别到颜色值，可查看全格式色卡与相对亮度", false, None);
        push("color-palette", "以此色为主色生成 50–950 色阶与配色方案", false, None);
        if text.lines().filter(|l| !l.trim().is_empty()).count() >= 2 {
            push("color-contrast", "检测到双色输入，可检查 WCAG 2.2 对比度", false, None);
            push("color-gradient", "可生成双色 CSS 渐变", false, None);
        }
    }

    // Secrets / tokens scan
    if text.contains("AKIA")
        || text.contains("ghp_")
        || text.contains("sk-")
        || text.contains("-----BEGIN ")
        || text.contains("Bearer ")
    {
        push("secret-scan", "检测到疑似密钥或令牌，建议离线扫描与脱敏", false, None);
    }

    // SQL query
    let upper = text.to_ascii_uppercase();
    if upper.starts_with("SELECT ")
        || upper.starts_with("INSERT ")
        || upper.starts_with("UPDATE ")
        || upper.starts_with("DELETE ")
        || upper.starts_with("WITH ")
    {
        push("sql", "识别到 SQL 查询语句，可进行格式化与高亮", false, None);
    }

    // HTTP raw request / response
    if text.starts_with("HTTP/1.")
        || ["GET ", "POST ", "PUT ", "DELETE ", "PATCH "]
            .iter()
            .any(|m| text.starts_with(m) && text.contains("HTTP/1."))
    {
        push("http-raw", "识别到原始 HTTP/1.1 报文，可拆解请求头与正文", false, None);
    }

    // Cron 5-field expression
    let fields: Vec<&str> = text.split_whitespace().collect();
    if fields.len() == 5
        && !text.contains('\n')
        && fields.iter().all(|f| f.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'*' | b'/' | b'-' | b',')))
        && fields.iter().any(|f| f.contains('*') || f.contains('/'))
    {
        push("cron", "识别到 5 段 Crontab 定时表达式", false, None);
    }

    // Snowflake ID (17–19 digits)
    if (17..=19).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()) {
        push("snowflake", "识别到 64 位 Snowflake 雪花 ID", false, None);
    }

    // Geographic coordinates (lon, lat)
    if let Some(first_line) = text.lines().next() {
        let parts: Vec<f64> = first_line
            .replace(['，', ';', '；', '\t'], ",")
            .split(',')
            .filter_map(|p| p.trim().parse::<f64>().ok())
            .collect();
        if parts.len() == 2 && parts[0].abs() <= 180.0 && parts[1].abs() <= 90.0 && first_line.contains('.') {
            push("geo-coordinates", "识别到经纬度坐标，可换算 DMS 或计算距离", false, None);
            push("coord-convert", "可在 WGS84 / GCJ-02 / BD-09 间转换坐标系", false, None);
        }
    }

    // CSS unit (e.g., 24px, 1.5rem)
    let lower_trim = text.to_ascii_lowercase();
    if ["px", "rem", "em", "pt", "vw", "vh"].iter().any(|u| {
        lower_trim
            .strip_suffix(u)
            .is_some_and(|n| !n.is_empty() && n.trim().parse::<f64>().is_ok())
    }) {
        push("css-unit", "识别到 CSS 长度单位，可换算 px / rem / vw", false, None);
    }

    // .env / KEY=VALUE lines
    if text.lines().filter(|l| l.contains('=') && !l.trim_start().starts_with('#')).count() >= 2 {
        push("env", "识别到多行 KEY=VALUE 配置，可转为 JSON / YAML", false, None);
    }

    // HTML / XML entities or markup
    if text.contains('&') && (text.contains("&lt;") || text.contains("&gt;") || text.contains("&amp;") || text.contains("&#")) {
        push("html", "识别到 HTML 实体，可解码为原文", true, None);
    } else if text.starts_with("<?xml") || (text.starts_with('<') && text.ends_with('>')) {
        push("xml", "识别到 XML / SVG 文档，可缩进格式化与高亮", false, None);
        push("html", "识别到 HTML 片段，可进行实体转义", false, None);
    }

    // Base64 heuristic (length multiple of 4, >= 8 chars, valid alphabet)
    if text.len() >= 8
        && text.len() % 4 == 0
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
        && (text.ends_with('=') || text.bytes().any(|b| b.is_ascii_uppercase()) && text.bytes().any(|b| b.is_ascii_digit()))
    {
        push("base64", "疑似 Base64 编码，可尝试解码", true, None);
    }

    // Fallback useful tools for any non-empty text
    push("text-stats", "统计字符数、UTF-8 字节数与行数", false, None);
    push("hash", "计算文本 SHA-256 等摘要", false, None);
    push("base64", "对文本进行 Base64 编码", false, None);
    out.truncate(6);
    out
}

pub(super) fn rank_tools(query: &str, favorites: &[String], recent: &[String]) -> Vec<usize> {
    let q = query.trim().to_lowercase();
    let terms: Vec<&str> = q.split_whitespace().collect();
    let mut scored: Vec<(usize, usize)> = Vec::new();
    for (idx, tool) in TOOLS.iter().enumerate() {
        let hay_name = format!("{} {} {}", tool.name, tool.english, tool.id).to_lowercase();
        let hay_alias = tool.aliases.to_lowercase();
        let hay_all = format!(
            "{hay_name} {} {} {hay_alias}",
            tool.category().name,
            tool.hint
        )
        .to_lowercase();
        let mut score = 0usize;
        let mut matched = true;
        for term in &terms {
            if hay_alias.split_whitespace().any(|w| w == *term) {
                score += 32;
            } else if hay_name.contains(term) {
                score += 30;
            } else if hay_alias.contains(term) {
                score += 20;
            } else if hay_all.contains(term) {
                score += 5;
            } else {
                matched = false;
                break;
            }
        }
        if !matched {
            continue;
        }
        if favorites.iter().any(|f| f == tool.id) {
            score += 5;
        }
        if let Some(pos) = recent.iter().position(|r| r == tool.id) {
            score += 4usize.saturating_sub(pos);
        }
        scored.push((score, idx));
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    scored.into_iter().map(|(_, idx)| idx).collect()
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub(super) fn overview_pane(state: &Workbench) -> String {
    let nav = &state.nav;
    let is_home = nav.page == Page::Home;
    let paste_kbd = if cfg!(target_os = "macos") { "⌘ V" } else { "Ctrl V" };
    let search_kbd = if cfg!(target_os = "macos") { "⌘ K" } else { "Ctrl K" };
    let run_kbd = if cfg!(target_os = "macos") { "⌘ ↵" } else { "Ctrl ↵" };

    // Filter tools for library / favorites / recent
    let ranked = rank_tools(&nav.library_query, &nav.favorites, &nav.recent);
    let scoped: Vec<usize> = ranked
        .into_iter()
        .filter(|&i| match nav.page {
            Page::Favorites => nav.favorites.iter().any(|f| f == TOOLS[i].id),
            Page::Recent => nav.recent.iter().any(|r| r == TOOLS[i].id),
            _ => true,
        })
        .collect();
    let visible: Vec<usize> = scoped
        .iter()
        .copied()
        .filter(|&i| nav.library_category == "all" || TOOLS[i].category_key == nav.library_category)
        .collect();

    let mut lib = String::new();
    let _ = write!(
        lib,
        r#"<section class="tool-library"><div class="library-toolbar"><div class="library-heading"><div{}>"#,
        if is_home { r#" class="home-library-title""# } else { "" }
    );
    if is_home {
        let _ = write!(
            lib,
            r#"<button class="overview-back icon-button" type="button" data-action="overview-launch" aria-label="回到总览" title="回到总览">{}</button>"#,
            icons::svg("arrow-up", 17)
        );
    }
    let _ = write!(
        lib,
        r#"<h2>{}<span role="status">{}</span></h2></div><div class="library-controls"><div class="library-search">{}<input id="library-search" type="text" aria-label="筛选工具库" placeholder="搜索名称、用途或别名…" value="{}"><kbd>/</kbd></div><div class="segmented-control view-toggle" role="group" aria-label="工具展示方式"><button type="button" data-action="library-view-grid" aria-pressed="{}" aria-label="卡片视图">{}</button><button type="button" data-action="library-view-list" aria-pressed="{}" aria-label="列表视图">{}</button></div></div></div>"#,
        if is_home { "工具库" } else { "工具" },
        visible.len(),
        icons::svg("search", 16),
        escape_html(&nav.library_query),
        nav.library_grid,
        icons::svg("grid", 15),
        !nav.library_grid,
        icons::svg("list", 15),
    );
    let _ = write!(
        lib,
        r#"<div class="{}" role="group" aria-label="按工具分类筛选"><button type="button" data-action="libcat-all" aria-pressed="{}" class="{}">全部<span>{}</span></button>"#,
        if is_home { "library-category-strip" } else { "category-filters" },
        nav.library_category == "all",
        if nav.library_category == "all" { "selected" } else { "" },
        scoped.len()
    );
    for cat in &CATEGORIES {
        let count = scoped.iter().filter(|&&i| TOOLS[i].category_key == cat.key).count();
        let sel = nav.library_category == cat.key;
        let _ = write!(
            lib,
            r#"<button type="button" data-action="libcat-{}" aria-pressed="{sel}" class="{}">{}<span>{count}</span></button>"#,
            cat.key,
            if sel { "selected" } else { "" },
            cat.name
        );
    }
    lib.push_str("</div></div>");

    let _ = write!(
        lib,
        r#"<div class="tool-grid{}">"#,
        if nav.library_grid { "" } else { " tool-list" }
    );
    for idx in &visible {
        let tool = &TOOLS[*idx];
        let is_fav = nav.favorites.iter().any(|f| f == tool.id);
        let is_open = nav.tasks.contains(idx);
        let _ = write!(
            lib,
            r#"<article class="tool-card category-{key}"><button type="button" id="card-tool-{id}" data-action="tool-{id}" class="tool-card-open"><div class="tool-card-top"><span class="tool-icon">{icon}</span>{badge}</div><div class="tool-card-copy"><div class="tool-card-title"><h3 class="catalog-tool-name">{name}</h3>{list_badge}<span class="card-english">{en}</span></div><p>{hint}</p></div></button><footer><span>{cat_name}</span><div><button type="button" class="card-star{fav_cls}" data-action="fav-{id}" aria-pressed="{is_fav}" aria-label="{fav_label}">{star}</button></div></footer></article>"#,
            key = tool.category_key,
            id = tool.id,
            icon = catalog::icon(tool.id, 20),
            badge = if nav.library_grid && is_open {
                r#"<span class="card-open-badge">已开 1</span>"#
            } else {
                ""
            },
            list_badge = if !nav.library_grid && is_open {
                r#"<span class="card-open-badge">已开 1</span>"#
            } else {
                ""
            },
            name = tool.name,
            en = tool.english,
            hint = tool.hint,
            cat_name = tool.category().name,
            fav_cls = if is_fav { " is-favorite" } else { "" },
            fav_label = if is_fav { "取消收藏" } else { "收藏工具" },
            star = icons::svg_filled("star", 15, is_fav),
        );
    }
    lib.push_str("</div>");
    if visible.is_empty() {
        lib.push_str(r#"<div class="library-empty"><h3>没有匹配的工具</h3><p>试试其他关键词，或切换回全部分类。</p><button type="button" class="secondary-button" data-action="libcat-all">显示全部工具</button></div>"#);
    }
    lib.push_str("</section>");

    if !is_home {
        let heading = if nav.page == Page::Favorites { "我的收藏" } else { "最近使用" };
        return format!(
            r#"<div class="workspace overview-workspace" id="overview-pane"><div class="overview"><header class="overview-heading"><h1>{heading}</h1></header>{lib}<footer class="overview-footer"><span><span></span>所有处理在本地完成</span><span><kbd>{search_kbd}</kbd> 快速打开 <i></i> <kbd>{run_kbd}</kbd> 运行</span></footer></div></div>"#
        );
    }

    // Home Launch Screen + Library Deck
    let matches = detect_content(&nav.smart_input);
    let mut smart_results = String::new();
    if !matches.is_empty() {
        smart_results.push_str(r#"<div class="smart-open-results" role="region" aria-label="识别结果">"#);
        for (i, m) in matches.iter().enumerate() {
            if let Some(tool) = TOOLS.iter().find(|t| t.id == m.tool_id) {
                let _ = write!(
                    smart_results,
                    r#"<button type="button" class="smart-open-match" id="smart-match-{i}" data-action="smart-open-{id}"><span class="tool-icon category-{key}">{icon}</span><span class="smart-open-copy"><strong>{name}</strong><small>{reason}</small></span></button>"#,
                    id = tool.id,
                    key = tool.category_key,
                    icon = catalog::icon(tool.id, 16),
                    name = tool.name,
                    reason = m.reason,
                );
            }
        }
        smart_results.push_str("</div>");
    }

    let mut quick_buttons = String::new();
    if !nav.tasks.is_empty() {
        for &idx in nav.tasks.iter().rev().take(3) {
            let tool = &TOOLS[idx];
            let dot = match state.drafts[idx].status {
                Status::Success => "dot-success",
                Status::Error(_) => "dot-error",
                Status::Stale => "dot-stale",
                Status::Idle => "dot-idle",
            };
            let _ = write!(
                quick_buttons,
                r#"<button type="button" data-action="tab-{id}"><i class="bento-dot {dot}" aria-hidden="true"></i>{icon}<span>{name}</span></button>"#,
                id = tool.id,
                icon = catalog::icon(tool.id, 14),
                name = tool.name
            );
        }
    } else {
        for tool in TOOLS.iter().take(3) {
            let _ = write!(
                quick_buttons,
                r#"<button type="button" data-action="tool-{id}">{icon}<span>{name}</span></button>"#,
                id = tool.id,
                icon = catalog::icon(tool.id, 14),
                name = tool.name
            );
        }
    }

    let screen = if nav.overview_library { "library" } else { "launch" };
    let primary_head = if !nav.tasks.is_empty() {
        format!(r#"<span>继续工作</span><small>{} 个任务</small>"#, nav.tasks.len())
    } else {
        r#"<span>常用工具</span>"#.to_owned()
    };
    let smart_disabled = if nav.smart_input.trim().is_empty() { " disabled" } else { "" };

    format!(
        r#"<div class="workspace overview-workspace" id="overview-pane"><div class="overview home-overview" data-screen="{screen}"><div class="overview-deck"><section class="home-launch" aria-labelledby="overview-title"><div class="home-launch-layout"><div class="home-launch-content"><header class="overview-heading home-heading"><h1 id="overview-title">开发工作台</h1><p>粘贴内容，本机即时匹配工具与共享栏目</p></header><div class="smart-open"><div class="smart-open-input"><textarea id="smart-open-input" rows="3" aria-label="粘贴内容以匹配工具" placeholder="粘贴 JSON、JWT、时间戳、URL、Base64、进制整数、IPv4 网段或文本…">{smart_val}</textarea></div><div class="smart-open-actions"><button type="button" class="secondary-button smart-open-paste motion-button" data-action="smart-paste">{paste_icon}<span>输入内容</span><kbd>{paste_kbd}</kbd></button><button type="button" class="run-button motion-button" data-action="smart-detect"{smart_disabled}>{scan_icon}<span>识别内容</span></button></div>{smart_results}</div><div class="home-bento has-shared"><div class="home-bento-card home-bento-primary"><div class="home-bento-head">{primary_head}</div><div class="quick-start" role="group">{quick_buttons}</div></div><div class="home-bento-card home-bento-shared"><div class="home-bento-head"><span>常用置顶 · 共享栏目</span><button type="button" class="home-bento-link" data-action="open-search" aria-label="打开全局搜索"><kbd>{search_kbd}</kbd></button></div><div class="home-shared-shortcuts" role="group"><button type="button" data-action="shared-projects">{folder_icon}<span>项目中心</span></button><button type="button" data-action="shared-http">{send_icon}<span>HTTP 调试</span></button><button type="button" data-action="shared-jar">{cog_icon}<span>服务管理</span></button><button type="button" data-action="shared-logs">{list_icon}<span>日志中心</span></button><button type="button" data-action="shared-lan-hosts">{term_icon}<span>局域网主机</span></button></div></div></div></div><button type="button" class="overview-library-entry" data-action="overview-library" title="向下滚动或点击浏览工具库">浏览工具库{down_icon}</button></div></section><section id="overview-library" class="home-catalog">{lib}</section></div></div></div>"#,
        smart_val = escape_html(&nav.smart_input),
        paste_icon = icons::svg("paste", 14),
        scan_icon = icons::svg("scan-line", 15),
        folder_icon = icons::svg("folder-open", 14),
        send_icon = icons::svg("send", 14),
        cog_icon = icons::svg("settings", 14),
        list_icon = icons::svg("list", 14),
        term_icon = icons::svg("terminal-square", 14),
        down_icon = icons::svg("chevron-down", 17),
    )
}

pub(super) fn settings_pane(state: &Workbench) -> String {
    let nav = &state.nav;
    let search_kbd = if cfg!(target_os = "macos") { "⌘ K" } else { "Ctrl K" };
    let run_kbd = if cfg!(target_os = "macos") { "⌘ ↵" } else { "Ctrl ↵" };

    let mut style_cards = String::new();
    for style in &THEME_STYLES {
        let selected = nav.theme_style == style.id;
        let _ = write!(
            style_cards,
            r#"<button type="button" class="theme-option" data-action="set-style-{id}" data-preview-style="{id}" data-selected="{selected}"><span class="theme-preview" aria-hidden="true" style="--pv-l-bg:{l_bg};--pv-l-surface:{l_surface};--pv-l-accent:{l_accent};--pv-l-line:{l_line};--pv-l-text:{l_text};--pv-d-bg:{d_bg};--pv-d-surface:{d_surface};--pv-d-accent:{d_accent};--pv-d-line:{d_line};--pv-d-text:{d_text};"><i class="pv-side"></i><span class="pv-main"><i class="pv-bar"></i><i class="pv-card"></i></span><span class="theme-option-check">{check}</span></span><span class="theme-option-body"><strong>{name}</strong><small>{desc}</small></span></button>"#,
            id = style.id,
            l_bg = style.l_bg,
            l_surface = style.l_surface,
            l_accent = style.l_accent,
            l_line = style.l_line,
            l_text = style.l_text,
            d_bg = style.d_bg,
            d_surface = style.d_surface,
            d_accent = style.d_accent,
            d_line = style.d_line,
            d_text = style.d_text,
            check = icons::svg("check", 11),
            name = style.name,
            desc = style.description,
        );
    }

    let theme_btn = |val: &str, label: &str| {
        let active = nav.theme_pref == val;
        format!(
            r#"<button type="button" data-action="set-theme-{val}" aria-pressed="{active}" tabindex="{}">{label}</button>"#,
            if active { 0 } else { -1 }
        )
    };
    let density_btn = |val: &str, label: &str| {
        let active = nav.density == val;
        format!(
            r#"<button type="button" data-action="set-density-{val}" aria-pressed="{active}" tabindex="{}">{label}</button>"#,
            if active { 0 } else { -1 }
        )
    };
    let mode_btn = |val: &str, label: &str| {
        let active = nav.display_mode == val;
        format!(
            r#"<button type="button" data-action="set-mode-{val}" aria-pressed="{active}" tabindex="{}">{label}</button>"#,
            if active { 0 } else { -1 }
        )
    };

    format!(
        r#"<div class="workspace" id="settings-pane"><div class="settings-page"><div class="settings-heading"><h1>偏好设置</h1><p>偏好设置保存在本机，任务内容默认只留在内存中。</p></div><section class="settings-section"><h2>{settings_icon}外观</h2><div class="setting-row"><span><strong>明暗模式</strong><small>跟随系统时会自动响应系统主题变化</small></span><div class="segmented-control" role="group" aria-label="明暗模式">{t_sys}{t_light}{t_dark}</div></div><div class="setting-row" style="flex-direction:column;align-items:stretch;gap:12px;"><span><strong>主题风格</strong><small>共 12 套风格，独立适配浅色与深色</small></span><div class="theme-options">{style_cards}</div></div><div class="setting-row"><span><strong>界面密度</strong><small>调整工具列表和工作区的留白</small></span><div class="segmented-control" role="group" aria-label="界面密度">{d_comf}{d_comp}</div></div></section><section class="settings-section"><h2>编辑器</h2><div class="setting-row"><span><strong>代码字号</strong><small>应用到所有任务和结果区域（12–18 px）</small></span><div class="number-stepper"><button type="button" data-action="font-dec" aria-label="减小字号"{dec_dis}>−</button><span style="display:grid;place-items:center;font-variant-numeric:tabular-nums;">{font_size} px</span><button type="button" data-action="font-inc" aria-label="增大字号"{inc_dis}>+</button></div></div></section><section class="settings-section"><h2>性能</h2><div class="setting-row"><span><strong>运行模式</strong><small>性能模式减少动效与背景模糊，直接呈现最终状态。</small></span><div class="segmented-control" role="group" aria-label="运行模式">{m_norm}{m_perf}</div></div></section><section class="settings-section"><h2>{shield_icon}原生 Rust 运行时</h2><p>当前窗口由纯 Rust（Blitz + Stylo + Tiny-Skia + Winit）直接渲染，无 Electron / Chromium / Node 桌面依赖。共内置 {tool_count} 款原生离线工具与 23 个原生共享栏目。</p></section><section class="settings-section"><h2>键盘操作</h2><dl class="shortcut-list"><div><dt>全局搜索</dt><dd><kbd>{search_kbd}</kbd></dd></div><div><dt>执行当前任务</dt><dd><kbd>{run_kbd}</kbd></dd></div><div><dt>任务标签导航</dt><dd>方向键 / Home / End</dd></div><div><dt>关闭抽屉或搜索</dt><dd><kbd>Esc</kbd></dd></div></dl></section></div></div>"#,
        settings_icon = icons::svg("settings", 17),
        shield_icon = icons::svg("shield", 17),
        t_sys = theme_btn("system", "跟随系统"),
        t_light = theme_btn("light", "浅色"),
        t_dark = theme_btn("dark", "深色"),
        d_comf = density_btn("comfortable", "舒适"),
        d_comp = density_btn("compact", "紧凑"),
        dec_dis = if nav.font_size <= 12 { " disabled" } else { "" },
        inc_dis = if nav.font_size >= 18 { " disabled" } else { "" },
        font_size = nav.font_size,
        m_norm = mode_btn("normal", "正常模式"),
        m_perf = mode_btn("performance", "性能模式"),
        tool_count = TOOLS.len(),
    )
}

pub(super) fn command_palette(state: &Workbench) -> String {
    let nav = &state.nav;
    if !nav.search_open {
        return String::new();
    }
    let matches = rank_tools(&nav.search_query, &nav.favorites, &nav.recent);
    let mut rows = String::new();
    for (pos, &idx) in matches.iter().take(24).enumerate() {
        let tool = &TOOLS[idx];
        let sel = pos == nav.search_index.min(matches.len().saturating_sub(1));
        let _ = write!(
            rows,
            r#"<button type="button" id="command-{pos}" data-action="tool-{id}" role="option" aria-selected="{sel}" class="command-result{cls}"><span class="tool-icon category-{key}">{icon}</span><span class="command-result-copy"><strong>{name}</strong><small>{en} · {hint}</small></span><span class="command-category">{cat}</span></button>"#,
            id = tool.id,
            cls = if sel { " selected" } else { "" },
            key = tool.category_key,
            icon = catalog::icon(tool.id, 18),
            name = tool.name,
            en = tool.english,
            hint = tool.hint,
            cat = tool.category().name,
        );
    }
    let q_lower = nav.search_query.trim().to_lowercase();
    let shared_matches: Vec<&crate::shared_views::SharedModule> = crate::shared_views::SHARED_MODULES
        .iter()
        .filter(|m| {
            q_lower.is_empty()
                || m.name.to_lowercase().contains(&q_lower)
                || m.id.contains(&q_lower)
                || m.group.to_lowercase().contains(&q_lower)
                || m.description.to_lowercase().contains(&q_lower)
        })
        .take(if q_lower.is_empty() { 5 } else { 10 })
        .collect();
    for m in &shared_matches {
        let _ = write!(
            rows,
            r#"<button type="button" data-action="shared-{id}" role="option" aria-selected="false" class="command-result"><span class="tool-icon category-code">{icon}</span><span class="command-result-copy"><strong>{name}</strong><small>{group} · {desc}</small></span><span class="command-category">共享栏目</span></button>"#,
            id = m.id,
            icon = icons::svg(m.icon, 18),
            name = m.name,
            group = m.group,
            desc = m.description,
        );
    }
    if rows.is_empty() {
        rows.push_str(r#"<div class="command-empty"><strong>暂时没有匹配结果</strong></div>"#);
    }
    format!(
        r#"<div class="native-modal-backdrop" data-action="close-search"><div class="native-command-dialog" role="dialog" aria-modal="true" aria-label="搜索工具与资源"><div class="command-search">{search}<input id="command-search-input" type="text" aria-label="搜索全部工具" placeholder="搜索工具、英文名或别名…" value="{q}"><button type="button" class="icon-button" data-action="close-search" aria-label="关闭搜索">{close}</button></div><div class="command-section-label" style="padding:8px 16px 4px;color:var(--subtle);">{section}</div><div class="command-results" id="command-results" role="listbox">{rows}</div><div class="command-footer"><span>↑ ↓ 选择 · Enter 打开</span><span><kbd>Esc</kbd> 关闭</span></div></div></div>"#,
        search = icons::svg("search", 18),
        q = escape_html(&nav.search_query),
        close = icons::svg("close", 17),
        section = if nav.search_query.trim().is_empty() {
            format!("快速打开（{} 款原生工具）", matches.len())
        } else {
            format!("找到 {} 项", matches.len())
        },
    )
}
