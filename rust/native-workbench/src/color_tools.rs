//! Pure-Rust Color Workbench (all 6 color tools: picker, convert, palette, gradient, contrast, mix).
//! Reuses original `src/colors.css` classes and WCAG 2.2 / sRGB / linear-light math.
use crate::icons;
use std::fmt::Write;

#[derive(Clone, Copy, Debug)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: f64,
}

impl Rgba {
    pub fn parse(raw: &str) -> Option<Self> {
        let s = raw.trim();
        if let Some(hex) = s.strip_prefix('#') {
            return match hex.len() {
                3 => {
                    let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
                    let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
                    let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
                    Some(Self { r, g, b, a: 1.0 })
                }
                6 => Some(Self {
                    r: u8::from_str_radix(&hex[0..2], 16).ok()?,
                    g: u8::from_str_radix(&hex[2..4], 16).ok()?,
                    b: u8::from_str_radix(&hex[4..6], 16).ok()?,
                    a: 1.0,
                }),
                8 => Some(Self {
                    r: u8::from_str_radix(&hex[0..2], 16).ok()?,
                    g: u8::from_str_radix(&hex[2..4], 16).ok()?,
                    b: u8::from_str_radix(&hex[4..6], 16).ok()?,
                    a: f64::from(u8::from_str_radix(&hex[6..8], 16).ok()?) / 255.0,
                }),
                _ => None,
            };
        }
        let lower = s.to_lowercase();
        if let Some(inner) = lower
            .strip_prefix("rgb(")
            .or_else(|| lower.strip_prefix("rgba("))
            .and_then(|v| v.strip_suffix(')'))
        {
            let nums: Vec<f64> = inner
                .replace('/', " ")
                .replace(',', " ")
                .split_whitespace()
                .filter_map(|p| {
                    if let Some(pct) = p.strip_suffix('%') {
                        pct.parse::<f64>().ok().map(|n| n / 100.0)
                    } else {
                        p.parse::<f64>().ok()
                    }
                })
                .collect();
            if nums.len() >= 3 {
                return Some(Self {
                    r: nums[0].clamp(0.0, 255.0).round() as u8,
                    g: nums[1].clamp(0.0, 255.0).round() as u8,
                    b: nums[2].clamp(0.0, 255.0).round() as u8,
                    a: nums.get(3).copied().unwrap_or(1.0).clamp(0.0, 1.0),
                });
            }
        }
        if let Some(inner) = lower
            .strip_prefix("hsl(")
            .or_else(|| lower.strip_prefix("hsla("))
            .and_then(|v| v.strip_suffix(')'))
        {
            let clean = inner.replace('/', " ").replace(',', " ");
            let nums: Vec<f64> = clean
                .split_whitespace()
                .filter_map(|p| p.trim_end_matches('%').trim_end_matches("deg").parse::<f64>().ok())
                .collect();
            if nums.len() >= 3 {
                let mut c = Self::from_hsl(nums[0], nums[1], nums[2]);
                if let Some(&a) = nums.get(3) {
                    c.a = (if a > 1.0 { a / 100.0 } else { a }).clamp(0.0, 1.0);
                }
                return Some(c);
            }
        }
        None
    }

    pub fn hex(self) -> String {
        if (self.a - 1.0).abs() < 0.004 {
            format!("#{:02X}{:02X}{:02X}", self.r, self.g, self.b)
        } else {
            format!(
                "#{:02X}{:02X}{:02X}{:02X}",
                self.r,
                self.g,
                self.b,
                (self.a * 255.0).round() as u8
            )
        }
    }

    pub fn to_hsl(self) -> (f64, f64, f64) {
        let r = f64::from(self.r) / 255.0;
        let g = f64::from(self.g) / 255.0;
        let b = f64::from(self.b) / 255.0;
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let l = (max + min) / 2.0;
        let d = max - min;
        if d < 1e-9 {
            return (0.0, 0.0, l * 100.0);
        }
        let s = d / (1.0 - (2.0 * l - 1.0).abs());
        let h = if (max - r).abs() < 1e-9 {
            ((g - b) / d + if g < b { 6.0 } else { 0.0 }) * 60.0
        } else if (max - g).abs() < 1e-9 {
            ((b - r) / d + 2.0) * 60.0
        } else {
            ((r - g) / d + 4.0) * 60.0
        };
        (h.rem_euclid(360.0), s * 100.0, l * 100.0)
    }

    pub fn from_hsl(h: f64, s: f64, l: f64) -> Self {
        let h = h.rem_euclid(360.0);
        let s = (s / 100.0).clamp(0.0, 1.0);
        let l = (l / 100.0).clamp(0.0, 1.0);
        let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
        let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
        let m = l - c / 2.0;
        let (r1, g1, b1) = match h as u32 {
            0..=59 => (c, x, 0.0),
            60..=119 => (x, c, 0.0),
            120..=179 => (0.0, c, x),
            180..=239 => (0.0, x, c),
            240..=299 => (x, 0.0, c),
            _ => (c, 0.0, x),
        };
        Self {
            r: ((r1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
            g: ((g1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
            b: ((b1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
            a: 1.0,
        }
    }

    pub fn to_hsv(self) -> (f64, f64, f64) {
        let (h, _, _) = self.to_hsl();
        let r = f64::from(self.r) / 255.0;
        let g = f64::from(self.g) / 255.0;
        let b = f64::from(self.b) / 255.0;
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let s = if max < 1e-9 { 0.0 } else { (max - min) / max };
        (h, s * 100.0, max * 100.0)
    }

    pub fn to_cmyk(self) -> (f64, f64, f64, f64) {
        let r = f64::from(self.r) / 255.0;
        let g = f64::from(self.g) / 255.0;
        let b = f64::from(self.b) / 255.0;
        let k = 1.0 - r.max(g).max(b);
        if (1.0 - k) < 1e-9 {
            return (0.0, 0.0, 0.0, 100.0);
        }
        let c = (1.0 - r - k) / (1.0 - k);
        let m = (1.0 - g - k) / (1.0 - k);
        let y = (1.0 - b - k) / (1.0 - k);
        (c * 100.0, m * 100.0, y * 100.0, k * 100.0)
    }

    pub fn luminance(self) -> f64 {
        let lin = |v: u8| {
            let c = f64::from(v) / 255.0;
            if c <= 0.04045 {
                c / 12.92
            } else {
                ((c + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * lin(self.r) + 0.7152 * lin(self.g) + 0.0722 * lin(self.b)
    }

    pub fn contrast_ratio(self, other: Self) -> f64 {
        let l1 = self.luminance();
        let l2 = other.luminance();
        let (hi, lo) = if l1 > l2 { (l1, l2) } else { (l2, l1) };
        (hi + 0.05) / (lo + 0.05)
    }

    pub fn mix(self, other: Self, ratio: f64, linear: bool) -> Self {
        let t = ratio.clamp(0.0, 1.0);
        let to_lin = |v: u8| {
            let c = f64::from(v) / 255.0;
            if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
        };
        let from_lin = |c: f64| {
            let s = if c <= 0.0031308 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
            (s * 255.0).round().clamp(0.0, 255.0) as u8
        };
        if linear {
            Self {
                r: from_lin(to_lin(self.r) * (1.0 - t) + to_lin(other.r) * t),
                g: from_lin(to_lin(self.g) * (1.0 - t) + to_lin(other.g) * t),
                b: from_lin(to_lin(self.b) * (1.0 - t) + to_lin(other.b) * t),
                a: self.a * (1.0 - t) + other.a * t,
            }
        } else {
            Self {
                r: (f64::from(self.r) * (1.0 - t) + f64::from(other.r) * t).round() as u8,
                g: (f64::from(self.g) * (1.0 - t) + f64::from(other.g) * t).round() as u8,
                b: (f64::from(self.b) * (1.0 - t) + f64::from(other.b) * t).round() as u8,
                a: self.a * (1.0 - t) + other.a * t,
            }
        }
    }
}

pub fn transform_color(tool_id: &str, input: &str, mode: &str) -> Result<String, String> {
    let lines: Vec<&str> = input.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let first = lines.first().copied().unwrap_or("#147D64");
    let c1 = Rgba::parse(first).ok_or("无法解析颜色，请输入 HEX（#147D64）、rgb() 或 hsl()。")?;
    let second_default = if tool_id == "color-gradient" { "#F5B041" } else { "#FFFFFF" };
    let c2 = lines
        .get(1)
        .and_then(|l| Rgba::parse(l))
        .unwrap_or_else(|| Rgba::parse(second_default).unwrap());

    match tool_id {
        "color-picker" | "color-convert" => {
            let (h, s, l) = c1.to_hsl();
            let (vh, vs, vv) = c1.to_hsv();
            let (cc, cm, cy, ck) = c1.to_cmyk();
            Ok(format!(
                "HEX:  {}\nRGB:  rgb({}, {}, {})\nHSL:  hsl({:.0} {:.0}% {:.0}%)\nHSV:  hsv({:.0} {:.0}% {:.0}%)\nCMYK: cmyk({:.0}% {:.0}% {:.0}% {:.0}%)\n相对亮度: {:.4}",
                c1.hex(), c1.r, c1.g, c1.b, h, s, l, vh, vs, vv, cc, cm, cy, ck, c1.luminance()
            ))
        }
        "color-palette" => {
            let (h, s, l) = c1.to_hsl();
            let harmony: Vec<(&str, Rgba)> = match mode {
                "complementary" => vec![("主色", c1), ("互补色", Rgba::from_hsl(h + 180.0, s, l))],
                "triadic" => vec![
                    ("主色", c1),
                    ("三色 +120°", Rgba::from_hsl(h + 120.0, s, l)),
                    ("三色 +240°", Rgba::from_hsl(h + 240.0, s, l)),
                ],
                _ => vec![
                    ("邻近 -30°", Rgba::from_hsl(h - 30.0, s, l)),
                    ("主色", c1),
                    ("邻近 +30°", Rgba::from_hsl(h + 30.0, s, l)),
                ],
            };
            let steps = [(50, 96.0), (100, 90.0), (200, 80.0), (300, 68.0), (400, 56.0), (500, l), (600, (l * 0.84).max(14.0)), (700, (l * 0.68).max(10.0)), (800, (l * 0.52).max(8.0)), (900, (l * 0.36).max(6.0)), (950, (l * 0.22).max(4.0))];
            let mut out = String::from(":root {\n");
            for (k, lv) in steps {
                let _ = writeln!(out, "  --color-{k}: {};", Rgba::from_hsl(h, s, lv).hex());
            }
            out.push_str("}\n\n/* 配色方案 */\n");
            for (name, col) in harmony {
                let _ = writeln!(out, "{name}: {}", col.hex());
            }
            Ok(out.trim_end().to_owned())
        }
        "color-gradient" => {
            let css = match mode {
                "radial" => format!("background: radial-gradient(circle, {}, {});", c1.hex(), c2.hex()),
                "90deg" => format!("background: linear-gradient(90deg, {}, {});", c1.hex(), c2.hex()),
                "180deg" => format!("background: linear-gradient(180deg, {}, {});", c1.hex(), c2.hex()),
                _ => format!("background: linear-gradient(135deg, {}, {});", c1.hex(), c2.hex()),
            };
            Ok(css)
        }
        "color-contrast" => {
            let ratio = c1.contrast_ratio(c2);
            let aa = if ratio >= 4.5 { "通过" } else { "未通过" };
            let aa_lg = if ratio >= 3.0 { "通过" } else { "未通过" };
            let aaa = if ratio >= 7.0 { "通过" } else { "未通过" };
            let aaa_lg = if ratio >= 4.5 { "通过" } else { "未通过" };
            Ok(format!(
                "前景色: {}\n背景色: {}\nWCAG 2.2 对比度: {:.2} : 1\nAA 正文 (≥4.5):  {aa}\nAA 大字 (≥3.0):  {aa_lg}\nAAA 正文 (≥7.0): {aaa}\nAAA 大字 (≥4.5): {aaa_lg}",
                c1.hex(), c2.hex(), ratio
            ))
        }
        "color-mix" => {
            let linear = mode == "linear";
            let mut out = format!("色彩空间: {}\n", if linear { "线性光 (linear-srgb)" } else { "sRGB" });
            for pct in [0, 25, 50, 75, 100] {
                let m = c1.mix(c2, f64::from(pct) / 100.0, linear);
                let _ = writeln!(out, "{pct:>3}%: {}", m.hex());
            }
            Ok(out.trim_end().to_owned())
        }
        _ => Err("不支持的颜色工具。".into()),
    }
}

/// Renders rich visual preview HTML for the 6 Color Workbench tools inside `#output-card`.
pub fn render_color_preview(tool_id: &str, input: &str, mode: &str) -> Option<String> {
    let lines: Vec<&str> = input.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let c1 = Rgba::parse(lines.first().copied().unwrap_or("#147D64"))?;
    let second_default = if tool_id == "color-gradient" { "#F5B041" } else { "#FFFFFF" };
    let c2 = lines
        .get(1)
        .and_then(|l| Rgba::parse(l))
        .unwrap_or_else(|| Rgba::parse(second_default).unwrap());

    let mut html = String::from(r#"<div class="result-preview" style="padding:18px;display:grid;gap:14px;">"#);
    match tool_id {
        "color-picker" | "color-convert" => {
            let fg = if c1.contrast_ratio(Rgba { r: 255, g: 255, b: 255, a: 1.0 }) >= 4.5 { "#FFFFFF" } else { "#172033" };
            let (h, s, l) = c1.to_hsl();
            let _ = write!(
                html,
                r#"<div style="height:88px;border-radius:12px;background:{hex};color:{fg};display:flex;align-items:flex-end;justify-content:space-between;padding:14px 16px;border:1px solid var(--line);font-family:var(--font-mono);"><strong style="font-size:20px;">{hex}</strong><span>rgb({r}, {g}, {b}) · hsl({h:.0} {s:.0}% {l:.0}%)</span></div>"#,
                hex = c1.hex(),
                r = c1.r,
                g = c1.g,
                b = c1.b,
            );
        }
        "color-palette" => {
            let (h, s, l) = c1.to_hsl();
            let steps = [(50, 96.0), (100, 90.0), (200, 80.0), (300, 68.0), (400, 56.0), (500, l), (600, (l * 0.84).max(14.0)), (700, (l * 0.68).max(10.0)), (800, (l * 0.52).max(8.0)), (900, (l * 0.36).max(6.0)), (950, (l * 0.22).max(4.0))];
            html.push_str(r#"<div style="display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:4px;">"#);
            for (k, lv) in steps {
                let col = Rgba::from_hsl(h, s, lv);
                let fg = if col.luminance() > 0.35 { "#172033" } else { "#FFFFFF" };
                let _ = write!(
                    html,
                    r#"<div style="border-radius:8px;background:{};color:{fg};padding:12px 4px;text-align:center;font:600 10px/1.4 var(--font-mono);border:1px solid var(--line);"><div>{k}</div><div style="font-weight:400;opacity:.85;">{}</div></div>"#,
                    col.hex(),
                    col.hex()
                );
            }
            html.push_str("</div>");
        }
        "color-gradient" => {
            let grad = match mode {
                "radial" => format!("radial-gradient(circle, {}, {})", c1.hex(), c2.hex()),
                "90deg" => format!("linear-gradient(90deg, {}, {})", c1.hex(), c2.hex()),
                "180deg" => format!("linear-gradient(180deg, {}, {})", c1.hex(), c2.hex()),
                _ => format!("linear-gradient(135deg, {}, {})", c1.hex(), c2.hex()),
            };
            let _ = write!(
                html,
                r#"<div style="height:124px;border-radius:12px;background:{grad};border:1px solid var(--line);display:flex;align-items:flex-end;padding:12px;"><span style="padding:4px 10px;border-radius:6px;background:#141518b3;color:#fff;font:12px var(--font-mono);">{grad}</span></div>"#
            );
        }
        "color-contrast" => {
            let ratio = c1.contrast_ratio(c2);
            let badge = |label: &str, ok: bool| {
                let (bg, fg) = if ok { ("var(--success-tint)", "var(--success)") } else { ("var(--error-tint)", "var(--error)") };
                format!(r#"<span style="padding:4px 10px;border-radius:999px;background:{bg};color:{fg};font:600 12px var(--font-ui);">{label} {}</span>"#, if ok { "✓" } else { "✕" })
            };
            let _ = write!(
                html,
                r#"<div style="border-radius:12px;background:{bg};color:{fg};padding:20px;border:1px solid var(--line);"><div style="font-size:22px;font-weight:700;">WCAG 2.2 · {ratio:.2} : 1</div><p style="margin:6px 0 0;font-size:14px;">正文对比度示例：DevKit 本地开发工作台 0123456789</p></div><div style="display:flex;flex-wrap:wrap;gap:8px;">{}{}{}{}</div>"#,
                badge("AA 正文", ratio >= 4.5),
                badge("AA 大字", ratio >= 3.0),
                badge("AAA 正文", ratio >= 7.0),
                badge("AAA 大字", ratio >= 4.5),
                bg = c2.hex(),
                fg = c1.hex(),
            );
        }
        "color-mix" => {
            let linear = mode == "linear";
            html.push_str(r#"<div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;">"#);
            for i in 0..=6 {
                let pct = i as f64 / 6.0;
                let col = c1.mix(c2, pct, linear);
                let fg = if col.luminance() > 0.35 { "#172033" } else { "#FFFFFF" };
                let _ = write!(
                    html,
                    r#"<div style="border-radius:8px;background:{};color:{fg};padding:16px 6px;text-align:center;font:600 11px/1.5 var(--font-mono);border:1px solid var(--line);">{}%<br>{}</div>"#,
                    col.hex(),
                    (pct * 100.0).round() as u32,
                    col.hex()
                );
            }
            html.push_str("</div>");
        }
        _ => return None,
    }
    let _ = write!(
        html,
        r#"<div style="display:flex;align-items:center;gap:6px;color:var(--muted);font-size:12px;">{}提示：在输入区第 1 行输入主色，第 2 行输入辅色/背景色，支持 HEX / RGB / HSL。</div></div>"#,
        icons::svg("palette", 14)
    );
    Some(html)
}
