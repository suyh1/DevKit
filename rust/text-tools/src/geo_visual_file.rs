//! Pure-Rust Geo, Coordinate, Visual, File Analysis, Code & Ops offline tools.
#![forbid(unsafe_code)]

use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::collections::hash_map::RandomState;
use std::f64::consts::PI;
use std::fmt::Write as _;
use std::hash::{BuildHasher, Hasher};
use std::time::{SystemTime, UNIX_EPOCH};

// ---------- 1. Geographic Coordinates (WGS84 DD <-> DMS, Distance & Bearing) ----------

pub fn transform_geo(input: &str) -> Result<String, String> {
    let pairs = parse_coord_pairs(input);
    if pairs.is_empty() {
        return Err("请输入经纬度坐标，如 116.3913, 39.9075（两行可自动计算 WGS84 距离与方位角）。".into());
    }
    let mut out = String::new();
    for (i, &(lon, lat)) in pairs.iter().enumerate() {
        let _ = writeln!(
            out,
            "点 {}:\n  十进制度 (DD):  {:.6}, {:.6}\n  度分秒 (DMS):   {}, {}",
            i + 1,
            lon,
            lat,
            to_dms(lon, 'E', 'W'),
            to_dms(lat, 'N', 'S')
        );
    }
    if pairs.len() >= 2 {
        let (lon1, lat1) = pairs[0];
        let (lon2, lat2) = pairs[1];
        let (dist_m, bearing) = wgs84_distance_bearing(lat1, lon1, lat2, lon2);
        let _ = writeln!(
            out,
            "\n两点 WGS84 反算 (点 1 → 点 2):\n  球面距离: {:.2} m ({:.4} km)\n  初始方位: {:.2}° ({})",
            dist_m,
            dist_m / 1000.0,
            bearing,
            compass_16(bearing)
        );
    }
    Ok(out.trim_end().to_owned())
}

fn parse_coord_pairs(input: &str) -> Vec<(f64, f64)> {
    let mut res = Vec::new();
    for line in input.lines() {
        let clean = line.replace(['，', ';', '；', '\t'], ",");
        let nums: Vec<f64> = clean
            .split(',')
            .filter_map(|p| p.trim().parse::<f64>().ok())
            .collect();
        if nums.len() >= 2 {
            let (a, b) = (nums[0], nums[1]);
            if a.abs() <= 180.0 && b.abs() <= 90.0 {
                res.push((a, b));
            }
        }
    }
    res
}

fn to_dms(deg: f64, pos: char, neg: char) -> String {
    let dir = if deg >= 0.0 { pos } else { neg };
    let abs = deg.abs();
    let d = abs.floor() as u32;
    let m_float = (abs - f64::from(d)) * 60.0;
    let m = m_float.floor() as u32;
    let s = (m_float - f64::from(m)) * 60.0;
    format!("{d}°{m:02}'{s:05.2}\"{dir}")
}

fn wgs84_distance_bearing(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> (f64, f64) {
    const R: f64 = 6_371_008.8;
    let p1 = lat1.to_radians();
    let p2 = lat2.to_radians();
    let dp = (lat2 - lat1).to_radians();
    let dl = (lon2 - lon1).to_radians();
    let a = (dp / 2.0).sin().powi(2) + p1.cos() * p2.cos() * (dl / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().atan2((1.0 - a).sqrt());
    let y = dl.sin() * p2.cos();
    let x = p1.cos() * p2.sin() - p1.sin() * p2.cos() * dl.cos();
    let brng = (y.atan2(x).to_degrees() + 360.0) % 360.0;
    (R * c, brng)
}

fn compass_16(deg: f64) -> &'static str {
    const DIRS: [&str; 16] = [
        "北 N", "北东北 NNE", "东北 NE", "东东北 ENE", "东 E", "东东南 ESE", "东南 SE",
        "南东南 SSE", "南 S", "南西南 SSW", "西南 SW", "西西南 WSW", "西 W", "西西北 WNW",
        "西北 NW", "北西北 NNW",
    ];
    DIRS[(((deg + 11.25) / 22.5).floor() as usize) % 16]
}

// ---------- 2. WGS84 <-> GCJ-02 <-> BD-09 Coordinate System Converter ----------

pub fn convert_coords(input: &str, mode: &str) -> Result<String, String> {
    let pairs = parse_coord_pairs(input);
    if pairs.is_empty() {
        return Err("请输入经纬度坐标（经度, 纬度），如 116.3913, 39.9075。".into());
    }
    let mut out = String::new();
    for (lon, lat) in pairs {
        let (w_lon, w_lat) = match mode {
            "gcj02" => gcj02_to_wgs84(lon, lat),
            "bd09" => {
                let (gl, ga) = bd09_to_gcj02(lon, lat);
                gcj02_to_wgs84(gl, ga)
            }
            _ => (lon, lat),
        };
        let (g_lon, g_lat) = wgs84_to_gcj02(w_lon, w_lat);
        let (b_lon, b_lat) = gcj02_to_bd09(g_lon, g_lat);
        let _ = writeln!(
            out,
            "WGS84 (GPS):  {w_lon:.6}, {w_lat:.6}\nGCJ-02 (火星): {g_lon:.6}, {g_lat:.6}\nBD-09 (百度):  {b_lon:.6}, {b_lat:.6}\n"
        );
    }
    Ok(out.trim_end().to_owned())
}

fn transform_lat(x: f64, y: f64) -> f64 {
    let mut r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * x.abs().sqrt();
    r += (20.0 * (6.0 * x * PI).sin() + 20.0 * (2.0 * x * PI).sin()) * 2.0 / 3.0;
    r += (20.0 * (y * PI).sin() + 40.0 * (y / 3.0 * PI).sin()) * 2.0 / 3.0;
    r += (160.0 * (y / 12.0 * PI).sin() + 320.0 * (y * PI / 30.0).sin()) * 2.0 / 3.0;
    r
}

fn transform_lon(x: f64, y: f64) -> f64 {
    let mut r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * x.abs().sqrt();
    r += (20.0 * (6.0 * x * PI).sin() + 20.0 * (2.0 * x * PI).sin()) * 2.0 / 3.0;
    r += (20.0 * (x * PI).sin() + 40.0 * (x / 3.0 * PI).sin()) * 2.0 / 3.0;
    r += (150.0 * (x / 12.0 * PI).sin() + 300.0 * (x / 30.0 * PI).sin()) * 2.0 / 3.0;
    r
}

fn wgs84_to_gcj02(lon: f64, lat: f64) -> (f64, f64) {
    if !(72.004..=137.8347).contains(&lon) || !(0.8293..=55.8271).contains(&lat) {
        return (lon, lat);
    }
    const A: f64 = 6378245.0;
    const EE: f64 = 0.00669342162296594323;
    let mut dlat = transform_lat(lon - 105.0, lat - 35.0);
    let mut dlon = transform_lon(lon - 105.0, lat - 35.0);
    let radlat = lat / 180.0 * PI;
    let mut magic = radlat.sin();
    magic = 1.0 - EE * magic * magic;
    let sqrtmagic = magic.sqrt();
    dlat = (dlat * 180.0) / ((A * (1.0 - EE)) / (magic * sqrtmagic) * PI);
    dlon = (dlon * 180.0) / (A / sqrtmagic * radlat.cos() * PI);
    (lon + dlon, lat + dlat)
}

fn gcj02_to_wgs84(lon: f64, lat: f64) -> (f64, f64) {
    let (gl, ga) = wgs84_to_gcj02(lon, lat);
    (lon * 2.0 - gl, lat * 2.0 - ga)
}

fn gcj02_to_bd09(lon: f64, lat: f64) -> (f64, f64) {
    const X_PI: f64 = PI * 3000.0 / 180.0;
    let z = (lon * lon + lat * lat).sqrt() + 0.00002 * (lat * X_PI).sin();
    let theta = lat.atan2(lon) + 0.000003 * (lon * X_PI).cos();
    (z * theta.cos() + 0.0065, z * theta.sin() + 0.006)
}

fn bd09_to_gcj02(lon: f64, lat: f64) -> (f64, f64) {
    const X_PI: f64 = PI * 3000.0 / 180.0;
    let x = lon - 0.0065;
    let y = lat - 0.006;
    let z = (x * x + y * y).sqrt() - 0.00002 * (y * X_PI).sin();
    let theta = y.atan2(x) - 0.000003 * (x * X_PI).cos();
    (z * theta.cos(), z * theta.sin())
}

// ---------- 3. CSS Unit / Flex / Motion-Shadow ----------

pub fn convert_css_unit(input: &str) -> Result<String, String> {
    let s = input.trim().to_lowercase();
    let num_end = s
        .find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+')))
        .unwrap_or(s.len());
    let val: f64 = s[..num_end]
        .parse()
        .map_err(|_| "请输入 CSS 数值，如 16px、1.5rem 或 24。".to_owned())?;
    let unit = s[num_end..].trim();
    let px = match unit {
        "" | "px" => val,
        "rem" | "em" => val * 16.0,
        "pt" => val * 96.0 / 72.0,
        "vw" => val * 14.4,
        "vh" => val * 9.0,
        _ => return Err(format!("暂不支持单位 {unit}，支持 px / rem / em / pt / vw / vh。")),
    };
    Ok(format!(
        "px:  {px:.3}px\nrem: {:.4}rem (root 16px)\nem:  {:.4}em  (parent 16px)\npt:  {:.3}pt\nvw:  {:.4}vw  (1440px)\nvh:  {:.4}vh  (900px)",
        px / 16.0,
        px / 16.0,
        px * 72.0 / 96.0,
        px / 14.4,
        px / 9.0
    ))
}

pub fn format_css_flex(input: &str, mode: &str) -> String {
    let gap = input.trim().parse::<u32>().unwrap_or(12).min(64);
    let (dir, justify, align) = match mode {
        "column" => ("column", "flex-start", "stretch"),
        "between" => ("row", "space-between", "center"),
        "center" => ("row", "center", "center"),
        _ => ("row", "flex-start", "center"),
    };
    format!(
        ".flex-container {{\n  display: flex;\n  flex-direction: {dir};\n  flex-wrap: wrap;\n  justify-content: {justify};\n  align-items: {align};\n  gap: {gap}px;\n}}"
    )
}

pub fn format_motion_shadow(input: &str, mode: &str) -> String {
    let preset = input.trim();
    if mode == "shadow" {
        let css = if preset.is_empty() {
            "0 2px 10px rgba(23, 32, 51, 0.08), 0 10px 28px rgba(23, 32, 51, 0.14)"
        } else {
            preset
        };
        format!(".elevated-card {{\n  box-shadow: {css};\n  border-radius: 14px;\n}}")
    } else {
        let bezier = if preset.contains(',') { preset } else { "0.22, 1, 0.36, 1" };
        format!("/* DevKit 阻尼弹簧缓动 */\n.animated {{\n  transition: transform 280ms cubic-bezier({bezier}), opacity 200ms ease;\n}}")
    }
}

// ---------- 4. File Signature & Checksum Inspector (supports local file path OR hex) ----------

pub fn inspect_file_signature(input: &str) -> Result<String, String> {
    let trimmed = input.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("请输入本机文件路径（如 README.md）或十六进制文件头（如 89 50 4E 47）。".into());
    }
    let path = std::path::Path::new(trimmed);
    if path.is_file() {
        let meta = std::fs::metadata(path).map_err(|e| format!("读取文件元数据失败：{e}"))?;
        let data = std::fs::read(path).map_err(|e| format!("读取文件失败：{e}"))?;
        let head_len = data.len().min(32);
        let hex_head: Vec<String> = data[..head_len].iter().map(|b| format!("{b:02X}")).collect();
        let kind = detect_magic(&data);
        let sha = format!("{:x}", Sha256::digest(&data));
        return Ok(format!(
            "文件路径: {}\n文件大小: {} 字节\n魔数识别: {kind}\n头部字节: {}\nSHA-256:  {sha}",
            path.display(),
            meta.len(),
            hex_head.join(" ")
        ));
    }
    let hex_only: String = trimmed.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex_only.len() >= 4 && hex_only.len() % 2 == 0 {
        let mut bytes = Vec::with_capacity(hex_only.len() / 2);
        for i in (0..hex_only.len()).step_by(2) {
            if let Ok(b) = u8::from_str_radix(&hex_only[i..i + 2], 16) {
                bytes.push(b);
            }
        }
        return Ok(format!(
            "输入字节数: {} 字节\n魔数识别:   {}",
            bytes.len(),
            detect_magic(&bytes)
        ));
    }
    Err("未找到该本机文件，且输入不是有效的十六进制字节序列。".into())
}

fn detect_magic(b: &[u8]) -> &'static str {
    if b.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { "PNG 图像 (image/png)" }
    else if b.starts_with(&[0xFF, 0xD8, 0xFF]) { "JPEG 图像 (image/jpeg)" }
    else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") { "GIF 图像 (image/gif)" }
    else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" { "WebP 图像 (image/webp)" }
    else if b.starts_with(b"%PDF-") { "PDF 文档 (application/pdf)" }
    else if b.starts_with(b"SQLite format 3\0") { "SQLite 3 数据库 (application/vnd.sqlite3)" }
    else if b.starts_with(&[0x50, 0x4B, 0x03, 0x04]) { "ZIP / JAR / XLSX / DOCX 归档" }
    else if b.starts_with(&[0x1F, 0x8B]) { "Gzip 压缩流 (application/gzip)" }
    else if b.starts_with(&[0x28, 0xB5, 0x2F, 0xFD]) { "Zstandard (zstd) 压缩流" }
    else if b.starts_with(b"\x7FELF") { "Linux ELF 可执行文件 / 共享库" }
    else if b.starts_with(b"MZ") { "Windows PE/MZ 可执行文件 / DLL" }
    else if b.starts_with(&[0xCF, 0xFA, 0xED, 0xFE]) || b.starts_with(&[0xFE, 0xED, 0xFA, 0xCF]) || b.starts_with(&[0xCA, 0xFE, 0xBA, 0xBE]) { "macOS Mach-O / Universal 二进制" }
    else if b.starts_with(b"\0asm") { "WebAssembly 模块 (application/wasm)" }
    else if b.starts_with(b"PAR1") { "Apache Parquet 列存文件" }
    else if b.starts_with(b"wOF2") { "WOFF2 字体" }
    else if b.starts_with(b"wOFF") { "WOFF 字体" }
    else if std::str::from_utf8(b).is_ok() { "UTF-8 纯文本 / 源码文件" }
    else { "未知二进制格式 (application/octet-stream)" }
}

// ---------- 5. Offline Log Analyzer (JSONL / Nginx / Latency P95) ----------

pub fn analyze_logs(input: &str) -> Result<String, String> {
    let mut total = 0usize;
    let mut errors = 0usize;
    let mut paths: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for line in input.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        total += 1;
        let path = extract_json_str(l, "path")
            .or_else(|| extract_json_str(l, "url"))
            .or_else(|| l.split('"').nth(1).and_then(|req| req.split_whitespace().nth(1)).map(str::to_owned))
            .unwrap_or_else(|| "(unknown)".into());
        let status = extract_json_num(l, "status").unwrap_or(200.0) as u32;
        if status >= 400 || l.contains("ERROR") || l.contains("FATAL") {
            errors += 1;
        }
        let latency = extract_json_num(l, "latency")
            .or_else(|| extract_json_num(l, "ms"))
            .or_else(|| extract_json_num(l, "duration"))
            .unwrap_or(0.0);
        paths.entry(path).or_default().push(latency);
    }
    if total == 0 {
        return Err("请输入 JSONL 或访问日志（每行一条）。".into());
    }
    let mut out = format!(
        "总日志数: {total} 条 · 错误数: {errors} 条 ({:.1}%)\n\n路径分组统计 (次数 / Avg / P95 ms):\n",
        (errors as f64) * 100.0 / (total as f64)
    );
    let mut rows: Vec<(String, Vec<f64>)> = paths.into_iter().collect();
    rows.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    for (path, mut vals) in rows.into_iter().take(20) {
        vals.sort_by(|a, b| a.total_cmp(b));
        let avg = vals.iter().sum::<f64>() / vals.len() as f64;
        let p95 = vals[((vals.len() as f64 * 0.95).ceil() as usize).saturating_sub(1).min(vals.len() - 1)];
        let _ = writeln!(out, "  {:<32} {:>5} 次 · avg {:>6.1} ms · p95 {:>6.1} ms", path, vals.len(), avg, p95);
    }
    Ok(out.trim_end().to_owned())
}

fn extract_json_str(line: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = line.find(&needle)?;
    let rest = line[pos + needle.len()..].trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    let end = rest.find('"')?;
    Some(rest[..end].to_owned())
}

fn extract_json_num(line: &str, key: &str) -> Option<f64> {
    let needle = format!("\"{key}\"");
    let pos = line.find(&needle)?;
    let rest = line[pos + needle.len()..].trim_start().strip_prefix(':')?.trim_start();
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
    rest[..end].parse().ok()
}

// ---------- 6. Secret & PII Leak Scanner ----------

pub fn scan_secrets(input: &str, redact: bool) -> String {
    let rules: [(&str, &str); 6] = [
        ("AWS Access Key", r"AKIA[0-9A-Z]{16}"),
        ("GitHub Token", r"gh[pousr]_[A-Za-z0-9_]{20,}"),
        ("Private Key Header", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
        ("JWT Token", r"eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"),
        ("中国大陆手机号", r"1[3-9][0-9]{9}"),
        ("Bearer Token", r"Bearer [A-Za-z0-9._-]{16,}"),
    ];
    if redact {
        let mut out = input.to_owned();
        for (name, pat) in rules {
            if let Ok((next, _)) = crate::replace_regex(pat, "g", &out, &format!("[REDACTED:{name}]")) {
                out = next;
            }
        }
        return out;
    }
    let mut findings = Vec::new();
    for (name, pat) in rules {
        if let Ok(matches) = crate::run_regex(pat, "g", input) {
            for m in matches {
                let preview = if m.text.len() > 12 {
                    format!("{}…{}", &m.text[..6], &m.text[m.text.len() - 4..])
                } else {
                    m.text.clone()
                };
                findings.push(format!("[{name}] 偏移 {}..{}: {preview}", m.start, m.end));
            }
        }
    }
    if findings.is_empty() {
        "未发现常见密钥、私钥、JWT 或手机号泄露。".into()
    } else {
        format!("共检测到 {} 处疑似敏感信息：\n\n{}", findings.len(), findings.join("\n"))
    }
}

// ---------- 7. SQL / XML / YAML / ENV / Markdown Table / JSON->CSV / JSON->Code ----------

pub fn format_sql(input: &str) -> Result<String, String> {
    if input.trim().is_empty() {
        return Err("请输入 SQL 查询语句。".into());
    }
    let clauses = ["SELECT", "FROM", "WHERE", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "JOIN", "GROUP BY", "HAVING", "ORDER BY", "LIMIT", "OFFSET", "UNION ALL", "UNION", "SET", "VALUES"];
    let mut normalized = input.split_whitespace().collect::<Vec<_>>().join(" ");
    for c in clauses {
        let lower = c.to_lowercase();
        let mut rebuilt = String::with_capacity(normalized.len() + 16);
        let mut rest = normalized.as_str();
        while let Some(pos) = rest.to_lowercase().find(&lower) {
            let before_ok = pos == 0 || !rest.as_bytes()[pos - 1].is_ascii_alphanumeric();
            let after_idx = pos + lower.len();
            let after_ok = after_idx == rest.len() || !rest.as_bytes()[after_idx].is_ascii_alphanumeric();
            if before_ok && after_ok {
                rebuilt.push_str(rest[..pos].trim_end());
                if !rebuilt.is_empty() {
                    rebuilt.push('\n');
                }
                rebuilt.push_str(c);
                rest = &rest[after_idx..];
            } else {
                rebuilt.push_str(&rest[..after_idx]);
                rest = &rest[after_idx..];
            }
        }
        rebuilt.push_str(rest);
        normalized = rebuilt;
    }
    Ok(normalized)
}

pub fn format_xml(input: &str, compact: bool) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() || !trimmed.starts_with('<') {
        return Err("请输入以 '<' 开头的 XML / SVG 内容。".into());
    }
    let mut out = String::with_capacity(trimmed.len() + 64);
    let mut depth = 0usize;
    let mut rest = trimmed;
    while !rest.is_empty() {
        if rest.starts_with('<') {
            let end = rest.find('>').ok_or("XML 标签未闭合。")?;
            let tag = &rest[..=end];
            let is_close = tag.starts_with("</");
            let is_self = tag.ends_with("/>") || tag.starts_with("<?") || tag.starts_with("<!");
            if is_close {
                depth = depth.saturating_sub(1);
            }
            if !compact && !out.is_empty() {
                out.push('\n');
                for _ in 0..depth * 2 {
                    out.push(' ');
                }
            }
            out.push_str(tag);
            if !is_close && !is_self {
                depth += 1;
            }
            rest = rest[end + 1..].trim_start();
        } else {
            let next = rest.find('<').unwrap_or(rest.len());
            let text = rest[..next].trim();
            if !text.is_empty() {
                out.push_str(text);
            }
            rest = &rest[next..];
        }
    }
    Ok(out)
}

pub fn transform_env_properties(input: &str, mode: &str) -> Result<String, String> {
    let mut map = BTreeMap::new();
    for line in input.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') || l.starts_with('!') {
            continue;
        }
        let l = l.strip_prefix("export ").unwrap_or(l);
        if let Some((k, v)) = l.split_once('=').or_else(|| l.split_once(':')) {
            let val = v.trim().trim_matches('"').trim_matches('\'');
            map.insert(k.trim().to_owned(), val.to_owned());
        }
    }
    if map.is_empty() {
        return Err("未解析到有效的 KEY=VALUE 配置项。".into());
    }
    match mode {
        "json" => {
            let entries: Vec<String> = map
                .iter()
                .map(|(k, v)| {
                    format!(
                        "  {}: {}",
                        crate::transform_json(k, "escape").unwrap_or_default(),
                        crate::transform_json(v, "escape").unwrap_or_default()
                    )
                })
                .collect();
            Ok(format!("{{\n{}\n}}", entries.join(",\n")))
        }
        "yaml" => Ok(map
            .iter()
            .map(|(k, v)| format!("{k}: \"{}\"", v.replace('"', "\\\"")))
            .collect::<Vec<_>>()
            .join("\n")),
        _ => Ok(map
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("\n")),
    }
}

pub fn transform_markdown_table(input: &str, mode: &str) -> Result<String, String> {
    if mode == "csv" {
        let mut out = Vec::new();
        for (i, line) in input.lines().enumerate() {
            let l = line.trim();
            if l.is_empty() || (i == 1 && l.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '))) {
                continue;
            }
            let cells: Vec<String> = l
                .trim_matches('|')
                .split('|')
                .map(|c| {
                    let s = c.trim();
                    if s.contains(',') || s.contains('"') {
                        format!("\"{}\"", s.replace('"', "\"\""))
                    } else {
                        s.to_owned()
                    }
                })
                .collect();
            out.push(cells.join(","));
        }
        if out.is_empty() {
            return Err("请输入 Markdown 表格。".into());
        }
        return Ok(out.join("\n"));
    }
    let delim = if input.lines().next().is_some_and(|l| l.contains('\t')) { '\t' } else { ',' };
    let rows: Vec<Vec<String>> = input
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.split(delim).map(|c| c.trim().trim_matches('"').replace('|', r"\|")).collect())
        .collect();
    if rows.is_empty() {
        return Err("请输入 CSV/TSV 数据。".into());
    }
    let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
    let mut out = String::new();
    for (r_idx, row) in rows.iter().enumerate() {
        out.push('|');
        for c in 0..cols {
            let cell = row.get(c).map(String::as_str).unwrap_or("");
            let _ = write!(out, " {cell} |");
        }
        out.push('\n');
        if r_idx == 0 {
            out.push('|');
            for _ in 0..cols {
                out.push_str(" --- |");
            }
            out.push('\n');
        }
    }
    Ok(out.trim_end().to_owned())
}

pub fn json_to_types(input: &str, lang: &str) -> Result<String, String> {
    let formatted = crate::transform_json(input, "format")?;
    let mut fields = Vec::new();
    for line in formatted.lines() {
        let t = line.trim();
        if let Some((k_part, v_part)) = t.split_once(": ") {
            if k_part.starts_with('"') && k_part.ends_with('"') {
                let key = &k_part[1..k_part.len() - 1];
                let val = v_part.trim_end_matches(',');
                let (ts_ty, java_ty) = if val.starts_with('"') {
                    ("string", "String")
                } else if val == "true" || val == "false" {
                    ("boolean", "boolean")
                } else if val == "null" {
                    ("unknown", "Object")
                } else if val.starts_with('[') {
                    ("unknown[]", "List<Object>")
                } else if val.starts_with('{') {
                    ("Record<string, unknown>", "Map<String, Object>")
                } else if val.contains('.') {
                    ("number", "double")
                } else {
                    ("number", "long")
                };
                if !fields.iter().any(|(k, _, _): &(String, _, _)| k == key) {
                    fields.push((key.to_owned(), ts_ty, java_ty));
                }
            }
        }
    }
    if fields.is_empty() {
        return Err("请输入包含字段的 JSON 对象以推断类型。".into());
    }
    if lang == "java" {
        let mut out = String::from("public record Root(\n");
        for (i, (k, _, jt)) in fields.iter().enumerate() {
            let comma = if i + 1 < fields.len() { "," } else { "" };
            let _ = writeln!(out, "  {jt} {k}{comma}");
        }
        out.push_str(") {}");
        Ok(out)
    } else {
        let mut out = String::from("export interface Root {\n");
        for (k, tt, _) in &fields {
            let _ = writeln!(out, "  {k}: {tt};");
        }
        out.push('}');
        Ok(out)
    }
}

// ---------- 8. UUID v4/v7, Password, Cron, Snowflake, TOTP, HTTP Raw ----------

fn next_rand_u64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

fn entropy_seed() -> u64 {
    let mut h = RandomState::new().build_hasher();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    h.write_u128(nanos);
    h.finish()
}

pub fn generate_uuids(input: &str, version: &str) -> Result<String, String> {
    let count: usize = input.trim().parse().unwrap_or(5).clamp(1, 1000);
    let mut seed = entropy_seed();
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let a = next_rand_u64(&mut seed);
        let b = next_rand_u64(&mut seed);
        let bytes = if version == "v7" {
            let t = ms.wrapping_add(i as u64);
            let mut buf = [0u8; 16];
            buf[0..6].copy_from_slice(&t.to_be_bytes()[2..8]);
            buf[6..8].copy_from_slice(&((a as u16 & 0x0fff) | 0x7000).to_be_bytes());
            buf[8..16].copy_from_slice(&((b & 0x3fff_ffff_ffff_ffff) | 0x8000_0000_0000_0000).to_be_bytes());
            buf
        } else {
            let mut buf = [0u8; 16];
            buf[0..8].copy_from_slice(&a.to_be_bytes());
            buf[8..16].copy_from_slice(&b.to_be_bytes());
            buf[6] = (buf[6] & 0x0f) | 0x40;
            buf[8] = (buf[8] & 0x3f) | 0x80;
            buf
        };
        out.push(format!(
            "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
            bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
        ));
    }
    Ok(out.join("\n"))
}

pub fn generate_passwords(input: &str, mode: &str) -> Result<String, String> {
    let len: usize = input.trim().parse().unwrap_or(20).clamp(8, 128);
    let alphabet: &[u8] = match mode {
        "alnum" => b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789",
        "hex" => b"0123456789abcdef",
        _ => b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+",
    };
    let mut seed = entropy_seed();
    let mut lines = Vec::with_capacity(5);
    for _ in 0..5 {
        let mut pw = String::with_capacity(len);
        for _ in 0..len {
            let idx = (next_rand_u64(&mut seed) as usize) % alphabet.len();
            pw.push(alphabet[idx] as char);
        }
        lines.push(pw);
    }
    let entropy = (len as f64) * (alphabet.len() as f64).log2();
    Ok(format!("{}\n\n长度: {len} 字符 · 熵值: {:.1} bits", lines.join("\n"), entropy))
}

pub fn inspect_cron(input: &str) -> Result<String, String> {
    let fields: Vec<&str> = input.split_whitespace().collect();
    if fields.len() != 5 {
        return Err("请输入标准 5 段 Crontab 表达式（分 时 日 月 周），如 */15 9-18 * * 1-5。".into());
    }
    Ok(format!(
        "分钟 (0-59):   {}\n小时 (0-23):   {}\n日期 (1-31):   {}\n月份 (1-12):   {}\n星期 (0-6):    {}\n\n说明: 每逢 [月={} 日={} 周={}] 的 {}:{} 触发。",
        fields[0], fields[1], fields[2], fields[3], fields[4],
        fields[3], fields[2], fields[4], fields[1], fields[0]
    ))
}

pub fn parse_snowflake(input: &str, epoch_mode: &str) -> Result<String, String> {
    let epoch_ms: u64 = match epoch_mode {
        "discord" => 1_420_070_400_000,
        "custom" => 1_577_836_800_000, // 2020-01-01
        _ => 1_288_834_974_657,        // Twitter default
    };
    let id: u64 = input
        .trim()
        .parse()
        .map_err(|_| "请输入 64 位无符号整数 Snowflake ID。".to_owned())?;
    let ts_offset = id >> 22;
    let worker = (id >> 12) & 0x3FF;
    let seq = id & 0xFFF;
    let ts_ms = epoch_ms.saturating_add(ts_offset);
    let ts_str = crate::transform_timestamp(&ts_ms.to_string(), "ms").unwrap_or_default();
    Ok(format!(
        "Snowflake ID: {id}\n二进制:       {id:064b}\n节点 ID:      {worker} (datacenter {}, worker {})\n序列号:       {seq}\n\n{ts_str}",
        worker >> 5,
        worker & 31
    ))
}

/// Pure-Rust RFC 6238 TOTP (HMAC-SHA1, Base32 secret).
pub fn compute_totp(input: &str) -> Result<String, String> {
    let clean: String = input
        .trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| *c != ' ' && *c != '-' && *c != '=')
        .collect();
    if clean.is_empty() {
        return Err("请输入 Base32 密钥（如 JBSWY3DPEHPK3PXP）。".into());
    }
    let key = base32_decode(&clean)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let step = now / 30;
    let remain = 30 - (now % 30);
    let code = hotp_sha1(&key, step);
    let next = hotp_sha1(&key, step + 1);
    Ok(format!(
        "当前 TOTP (SHA-1 · 30s): {code:06}\n剩余有效时间: {remain} 秒\n下一周期口令: {next:06}"
    ))
}

fn base32_decode(s: &str) -> Result<Vec<u8>, String> {
    const ALPHA: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut out = Vec::new();
    let mut acc = 0u32;
    let mut bits = 0u32;
    for b in s.bytes() {
        let v = ALPHA.iter().position(|&c| c == b).ok_or("无效的 Base32 字符。")? as u32;
        acc = (acc << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

fn hotp_sha1(key: &[u8], counter: u64) -> u32 {
    let msg = counter.to_be_bytes();
    let mut k = if key.len() > 64 { Sha1::digest(key).to_vec() } else { key.to_vec() };
    k.resize(64, 0);
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Sha1::new();
    inner.update(ipad);
    inner.update(msg);
    let h1 = inner.finalize();
    let mut outer = Sha1::new();
    outer.update(opad);
    outer.update(h1);
    let digest = outer.finalize();
    let offset = (digest[19] & 0x0f) as usize;
    let bin = ((u32::from(digest[offset]) & 0x7f) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    bin % 1_000_000
}

pub fn inspect_http_raw(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入原始 HTTP/1.1 报文或 SSE 事件流。".into());
    }
    let (head, body) = trimmed
        .split_once("\r\n\r\n")
        .or_else(|| trimmed.split_once("\n\n"))
        .unwrap_or((trimmed, ""));
    let mut lines = head.lines();
    let start = lines.next().unwrap_or("");
    let mut headers = HashMap::new();
    let mut header_lines = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
            header_lines.push(format!("  {}: {}", k.trim(), v.trim()));
        }
    }
    Ok(format!(
        "起始行: {start}\n请求/响应头 ({} 项):\n{}\n\n正文长度: {} 字节\n{}",
        header_lines.len(),
        header_lines.join("\n"),
        body.len(),
        body
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geo_coords_totp_snowflake_and_sql_work() {
        let g = transform_geo("116.3913,39.9075\n121.4737,31.2304").unwrap();
        assert!(g.contains("WGS84") && g.contains("km"));
        let c = convert_coords("116.3913,39.9075", "wgs84").unwrap();
        assert!(c.contains("GCJ-02") && c.contains("BD-09"));
        assert!(convert_css_unit("24px").unwrap().contains("1.5000rem"));
        assert!(scan_secrets("key=AKIAIOSFODNN7EXAMPLE", false).contains("AWS Access Key"));
        assert!(scan_secrets("key=AKIAIOSFODNN7EXAMPLE", true).contains("[REDACTED:AWS Access Key]"));
        assert!(format_sql("select id, name from users where active = 1 limit 10").unwrap().contains("\nFROM "));
        assert!(parse_snowflake("175928847299117063", "discord").unwrap().contains("2016"));
        assert!(compute_totp("JBSWY3DPEHPK3PXP").unwrap().contains("当前 TOTP"));
        assert_eq!(generate_uuids("3", "v7").unwrap().lines().count(), 3);
    }
}
