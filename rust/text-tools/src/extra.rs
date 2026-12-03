//! Pure-Rust offline developer tool transforms (zero extra crate dependencies).
#![forbid(unsafe_code)]

use base64::Engine;
use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha384, Sha512};
use std::collections::BTreeSet;
use std::fmt::Write as _;

/// Token-preserving JSON formatter/minifier/validator (matches src/tools.ts `formatJson`).
pub fn transform_json(input: &str, mode: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入 JSON 内容。".into());
    }
    match mode {
        "escape" => {
            let mut out = String::with_capacity(input.len() + 2);
            out.push('"');
            for ch in input.chars() {
                match ch {
                    '"' => out.push_str(r#"\""#),
                    '\\' => out.push_str(r#"\\"#),
                    '\n' => out.push_str(r#"\n"#),
                    '\r' => out.push_str(r#"\r"#),
                    '\t' => out.push_str(r#"\t"#),
                    '\x08' => out.push_str(r#"\b"#),
                    '\x0c' => out.push_str(r#"\f"#),
                    c if (c as u32) < 0x20 => {
                        let _ = write!(out, "\\u{:04x}", c as u32);
                    }
                    c => out.push(c),
                }
            }
            out.push('"');
            Ok(out)
        }
        "unescape" => {
            let s = trimmed;
            if !(s.starts_with('"') && s.ends_with('"') && s.len() >= 2) {
                return Err("反转义需要用双引号包裹的 JSON 字符串。".into());
            }
            parse_json_string(s)
        }
        _ => {
            validate_json(trimmed)?;
            let tokens = tokenize_json(trimmed)?;
            if mode == "compact" {
                return Ok(tokens.concat());
            }
            let indent = if mode == "format4" { 4usize } else { 2usize };
            let mut depth = 0usize;
            let mut out = String::with_capacity(trimmed.len() + 64);
            for (i, tok) in tokens.iter().enumerate() {
                let s = tok.as_str();
                if s == "{" || s == "[" {
                    out.push_str(s);
                    let next = tokens.get(i + 1).map(String::as_str);
                    let close = if s == "{" { "}" } else { "]" };
                    if next != Some(close) {
                        depth += 1;
                        if depth > 100 {
                            return Err("JSON 嵌套超过 100 层，请缩小输入结构。".into());
                        }
                        out.push('\n');
                        for _ in 0..(depth * indent) {
                            out.push(' ');
                        }
                    }
                } else if s == "}" || s == "]" {
                    let prev = i.checked_sub(1).and_then(|p| tokens.get(p)).map(String::as_str);
                    let open = if s == "}" { "{" } else { "[" };
                    if prev != Some(open) {
                        depth = depth.saturating_sub(1);
                        out.push('\n');
                        for _ in 0..(depth * indent) {
                            out.push(' ');
                        }
                    }
                    out.push_str(s);
                } else if s == "," {
                    out.push(',');
                    out.push('\n');
                    for _ in 0..(depth * indent) {
                        out.push(' ');
                    }
                } else if s == ":" {
                    out.push_str(": ");
                } else {
                    out.push_str(s);
                }
            }
            Ok(out)
        }
    }
}

fn tokenize_json(input: &str) -> Result<Vec<String>, String> {
    let bytes = input.as_bytes();
    let mut i = 0;
    let mut tokens = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if matches!(b, b'{' | b'}' | b'[' | b']' | b':' | b',') {
            tokens.push((b as char).to_string());
            i += 1;
        } else if b == b'"' {
            let start = i;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i += 2;
                } else if bytes[i] == b'"' {
                    i += 1;
                    break;
                } else {
                    i += 1;
                }
            }
            tokens.push(input[start..i.min(bytes.len())].to_owned());
        } else {
            let start = i;
            while i < bytes.len()
                && !bytes[i].is_ascii_whitespace()
                && !matches!(bytes[i], b'{' | b'}' | b'[' | b']' | b':' | b',' | b'"')
            {
                i += 1;
            }
            tokens.push(input[start..i].to_owned());
        }
    }
    Ok(tokens)
}

fn validate_json(input: &str) -> Result<(), String> {
    let mut parser = JsonValidator {
        bytes: input.as_bytes(),
        pos: 0,
        depth: 0,
    };
    parser.skip_ws();
    parser.parse_value()?;
    parser.skip_ws();
    if parser.pos != parser.bytes.len() {
        return Err(format!("JSON 语法错误：位置 {} 存在多余字符。", parser.pos));
    }
    Ok(())
}

struct JsonValidator<'a> {
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
}

impl JsonValidator<'_> {
    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && matches!(self.bytes[self.pos], b' ' | b'\n' | b'\r' | b'\t') {
            self.pos += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_value(&mut self) -> Result<(), String> {
        self.skip_ws();
        match self.peek() {
            Some(b'{') => self.parse_object(),
            Some(b'[') => self.parse_array(),
            Some(b'"') => self.parse_string(),
            Some(b't') => self.expect_lit(b"true"),
            Some(b'f') => self.expect_lit(b"false"),
            Some(b'n') => self.expect_lit(b"null"),
            Some(b'-' | b'0'..=b'9') => self.parse_number(),
            Some(c) => Err(format!("JSON 语法错误：位置 {} 出现意外字符 '{}'。", self.pos, c as char)),
            None => Err("JSON 语法错误：内容意外结束。".into()),
        }
    }

    fn expect_lit(&mut self, lit: &[u8]) -> Result<(), String> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Ok(())
        } else {
            Err(format!("JSON 语法错误：位置 {} 关键字无效。", self.pos))
        }
    }

    fn parse_string(&mut self) -> Result<(), String> {
        self.pos += 1; // opening "
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b'"' => {
                    self.pos += 1;
                    return Ok(());
                }
                b'\\' => {
                    self.pos += 1;
                    match self.peek() {
                        Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't') => {
                            self.pos += 1;
                        }
                        Some(b'u') => {
                            self.pos += 1;
                            for _ in 0..4 {
                                if !self.peek().is_some_and(|c| c.is_ascii_hexdigit()) {
                                    return Err(format!("JSON 字符串 Unicode 转义无效（位置 {}）。", self.pos));
                                }
                                self.pos += 1;
                            }
                        }
                        _ => return Err(format!("JSON 字符串转义字符无效（位置 {}）。", self.pos)),
                    }
                }
                0x00..=0x1f => return Err(format!("JSON 字符串包含未转义控制字符（位置 {}）。", self.pos)),
                _ => self.pos += 1,
            }
        }
        Err("JSON 字符串未闭合。".into())
    }

    fn parse_number(&mut self) -> Result<(), String> {
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                    self.pos += 1;
                }
            }
            _ => return Err(format!("JSON 数字格式无效（位置 {}）。", self.pos)),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !self.peek().is_some_and(|c| c.is_ascii_digit()) {
                return Err(format!("JSON 小数部分缺少数字（位置 {}）。", self.pos));
            }
            while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !self.peek().is_some_and(|c| c.is_ascii_digit()) {
                return Err(format!("JSON 指数部分缺少数字（位置 {}）。", self.pos));
            }
            while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        Ok(())
    }

    fn parse_array(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > 100 {
            return Err("JSON 嵌套超过 100 层，请缩小输入结构。".into());
        }
        self.pos += 1;
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            self.depth -= 1;
            return Ok(());
        }
        loop {
            self.parse_value()?;
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Ok(());
                }
                _ => return Err(format!("JSON 数组缺少 ',' 或 ']'（位置 {}）。", self.pos)),
            }
        }
    }

    fn parse_object(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > 100 {
            return Err("JSON 嵌套超过 100 层，请缩小输入结构。".into());
        }
        self.pos += 1;
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            self.depth -= 1;
            return Ok(());
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(format!("JSON 对象键必须为双引号字符串（位置 {}）。", self.pos));
            }
            self.parse_string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return Err(format!("JSON 对象键后缺少 ':'（位置 {}）。", self.pos));
            }
            self.pos += 1;
            self.parse_value()?;
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Ok(());
                }
                _ => return Err(format!("JSON 对象缺少 ',' 或 '}}'（位置 {}）。", self.pos)),
            }
        }
    }
}

fn parse_json_string(raw: &str) -> Result<String, String> {
    let inner = &raw[1..raw.len() - 1];
    let mut chars = inner.chars();
    let mut out = String::with_capacity(inner.len());
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('"') => out.push('"'),
            Some('\\') => out.push('\\'),
            Some('/') => out.push('/'),
            Some('b') => out.push('\x08'),
            Some('f') => out.push('\x0c'),
            Some('n') => out.push('\n'),
            Some('r') => out.push('\r'),
            Some('t') => out.push('\t'),
            Some('u') => {
                let hex: String = chars.by_ref().take(4).collect();
                if hex.len() != 4 {
                    return Err("无效的 \\uXXXX 转义。".into());
                }
                let code = u16::from_str_radix(&hex, 16).map_err(|_| "无效的 \\uXXXX 转义。")?;
                if (0xD800..=0xDBFF).contains(&code) {
                    // Surrogate pair
                    if chars.next() == Some('\\') && chars.next() == Some('u') {
                        let low_hex: String = chars.by_ref().take(4).collect();
                        if let Ok(low) = u16::from_str_radix(&low_hex, 16) {
                            if (0xDC00..=0xDFFF).contains(&low) {
                                let cp = 0x10000 + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                if let Some(ch) = char::from_u32(cp) {
                                    out.push(ch);
                                    continue;
                                }
                            }
                        }
                    }
                    out.push(char::REPLACEMENT_CHARACTER);
                } else {
                    out.push(char::from_u32(code as u32).unwrap_or(char::REPLACEMENT_CHARACTER));
                }
            }
            _ => return Err("JSON 字符串包含无效转义序列。".into()),
        }
    }
    Ok(out)
}

/// JSON Lines <-> JSON Array (preserving big numbers).
pub fn transform_json_lines(input: &str, mode: &str) -> Result<String, String> {
    if mode == "lines" {
        let trimmed = input.trim();
        validate_json(trimmed)?;
        if !trimmed.starts_with('[') || !trimmed.ends_with(']') {
            return Err("拆分为 JSON Lines 需要输入 JSON 数组 [...] 。".into());
        }
        let inner = trimmed[1..trimmed.len() - 1].trim();
        if inner.is_empty() {
            return Ok(String::new());
        }
        let items = split_top_level_json(inner);
        let mut lines = Vec::with_capacity(items.len());
        for item in items {
            lines.push(transform_json(item.trim(), "compact")?);
        }
        Ok(lines.join("\n"))
    } else {
        let mut items = Vec::new();
        for (idx, line) in input.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            validate_json(trimmed).map_err(|e| format!("第 {} 行无效：{e}", idx + 1))?;
            items.push(trimmed);
        }
        let joined = format!("[{}]", items.join(","));
        transform_json(&joined, "format")
    }
}

fn split_top_level_json(s: &str) -> Vec<&str> {
    let bytes = s.as_bytes();
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut in_str = false;
    let mut start = 0usize;
    let mut i = 0;
    while i < bytes.len() {
        if in_str {
            if bytes[i] == b'\\' {
                i += 2;
                continue;
            } else if bytes[i] == b'"' {
                in_str = false;
            }
        } else {
            match bytes[i] {
                b'"' => in_str = true,
                b'{' | b'[' => depth += 1,
                b'}' | b']' => depth = depth.saturating_sub(1),
                b',' if depth == 0 => {
                    parts.push(&s[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        i += 1;
    }
    if start < s.len() {
        parts.push(&s[start..]);
    }
    parts
}

/// HTML entities encode/decode (matches src/utilities.ts `htmlEntities`).
pub fn transform_html(input: &str, mode: &str) -> String {
    if mode != "decode" {
        let mut out = String::with_capacity(input.len() + 16);
        for c in input.chars() {
            match c {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                '\'' => out.push_str("&#39;"),
                _ => out.push(c),
            }
        }
        return out;
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        if let Some(semi) = rest.find(';') {
            let entity = &rest[1..semi];
            let decoded = match entity {
                "amp" => Some("&".to_owned()),
                "lt" => Some("<".to_owned()),
                "gt" => Some(">".to_owned()),
                "quot" => Some("\"".to_owned()),
                "apos" => Some("'".to_owned()),
                "nbsp" => Some("\u{00a0}".to_owned()),
                "copy" => Some("©".to_owned()),
                "reg" => Some("®".to_owned()),
                "trade" => Some("™".to_owned()),
                s if s.starts_with("#x") || s.starts_with("#X") => {
                    u32::from_str_radix(&s[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string())
                }
                s if s.starts_with('#') => s[1..]
                    .parse::<u32>()
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string()),
                _ => None,
            };
            if let Some(ch) = decoded {
                out.push_str(&ch);
                rest = &rest[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = &rest[1..];
    }
    out.push_str(rest);
    out
}

/// JWT decoder (header + payload, never verifies signature).
pub fn decode_jwt(input: &str) -> Result<String, String> {
    let token = input.trim().strip_prefix("Bearer ").unwrap_or(input.trim()).trim();
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return Err("JWT 应由三段点分 Base64URL 组成（header.payload.signature）。".into());
    }
    let decode_part = |seg: &str, label: &str| -> Result<String, String> {
        let clean = seg.trim_end_matches('=');
        let bytes = URL_SAFE_NO_PAD
            .decode(clean)
            .or_else(|_| STANDARD_NO_PAD.decode(clean))
            .map_err(|_| format!("JWT {label} Base64URL 解码失败。"))?;
        let text = String::from_utf8(bytes).map_err(|_| format!("JWT {label} 不是有效的 UTF-8 文本。"))?;
        transform_json(&text, "format").map_err(|_| format!("JWT {label} 不是有效的 JSON。"))
    };
    let header = decode_part(parts[0], "Header")?;
    let payload = decode_part(parts[1], "Payload")?;
    Ok(format!(
        "{{\n  \"header\": {},\n  \"payload\": {},\n  \"signature\": \"{}\"\n}}",
        indent_block(&header, 2),
        indent_block(&payload, 2),
        parts[2]
    ))
}

fn indent_block(s: &str, spaces: usize) -> String {
    let pad = " ".repeat(spaces);
    s.lines()
        .enumerate()
        .map(|(i, line)| if i == 0 { line.to_owned() } else { format!("{pad}{line}") })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Pure RFC 2104 HMAC over SHA-256 / SHA-384 / SHA-512 / SHA-1.
pub fn compute_hmac(input: &str, key: &str, algo: &str) -> Result<String, String> {
    fn hmac_core<D: Digest + Default>(key: &[u8], msg: &[u8], block_size: usize) -> Vec<u8> {
        let mut k = if key.len() > block_size {
            D::digest(key).to_vec()
        } else {
            key.to_vec()
        };
        k.resize(block_size, 0);
        let mut ipad = vec![0x36u8; block_size];
        let mut opad = vec![0x5cu8; block_size];
        for i in 0..block_size {
            ipad[i] ^= k[i];
            opad[i] ^= k[i];
        }
        let mut inner = D::new();
        inner.update(&ipad);
        inner.update(msg);
        let inner_hash = inner.finalize();
        let mut outer = D::new();
        outer.update(&opad);
        outer.update(&inner_hash);
        outer.finalize().to_vec()
    }
    let bytes = match algo {
        "" | "SHA-256" => hmac_core::<Sha256>(key.as_bytes(), input.as_bytes(), 64),
        "SHA-1" => hmac_core::<Sha1>(key.as_bytes(), input.as_bytes(), 64),
        "SHA-384" => hmac_core::<Sha384>(key.as_bytes(), input.as_bytes(), 128),
        "SHA-512" => hmac_core::<Sha512>(key.as_bytes(), input.as_bytes(), 128),
        _ => return Err("不支持的 HMAC 算法。".into()),
    };
    let mut hex = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(hex, "{b:02x}");
    }
    Ok(hex)
}

/// Unix timestamp <-> UTC / Asia/Shanghai (+08:00) ISO 8601 converter.
pub fn transform_timestamp(input: &str, unit: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入 Unix 时间戳（秒或毫秒）或 ISO 日期时间（如 2025-01-01 08:00:00）。".into());
    }
    if let Ok(num) = trimmed.parse::<i64>() {
        let (secs, ms) = match unit {
            "ms" => (num.div_euclid(1000), num.rem_euclid(1000)),
            "s" => (num, 0),
            _ => {
                if num.abs() >= 100_000_000_000 {
                    (num.div_euclid(1000), num.rem_euclid(1000))
                } else {
                    (num, 0)
                }
            }
        };
        let utc = format_epoch_utc(secs, ms);
        let cst = format_epoch_utc(secs + 8 * 3600, ms).replace('Z', "+08:00");
        return Ok(format!(
            "UTC:        {utc}\nAsia/China: {cst}\n秒 (s):     {secs}\n毫秒 (ms):  {}",
            secs.saturating_mul(1000).saturating_add(ms)
        ));
    }
    // Parse YYYY-MM-DD[T ]HH:MM:SS[Z]
    let clean = trimmed.replace('T', " ");
    let clean = clean.strip_suffix('Z').unwrap_or(&clean);
    let mut parts = clean.split_whitespace();
    let date_part = parts.next().ok_or("日期格式无效。")?;
    let time_part = parts.next().unwrap_or("00:00:00");
    let d: Vec<i64> = date_part.split('-').filter_map(|p| p.parse().ok()).collect();
    let t: Vec<i64> = time_part.split(':').filter_map(|p| p.split('.').next()?.parse().ok()).collect();
    if d.len() != 3 || t.len() < 2 {
        return Err("无法识别的时间格式，请输入时间戳或 YYYY-MM-DD HH:MM:SS。".into());
    }
    let secs = civil_to_epoch(d[0], d[1], d[2], t[0], t[1], *t.get(2).unwrap_or(&0))?;
    Ok(format!(
        "秒 (s):     {secs}\n毫秒 (ms):  {}\nUTC:        {}",
        secs * 1000,
        format_epoch_utc(secs, 0)
    ))
}

fn format_epoch_utc(secs: i64, ms: i64) -> String {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let h = rem / 3600;
    let m = (rem % 3600) / 60;
    let s = rem % 60;
    // Howard Hinnant civil-from-days algorithm
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };
    if ms > 0 {
        format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}.{ms:03}Z")
    } else {
        format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}Z")
    }
}

fn civil_to_epoch(y: i64, m: i64, d: i64, hh: i64, mm: i64, ss: i64) -> Result<i64, String> {
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(0..=23).contains(&hh) || !(0..=59).contains(&mm) || !(0..=59).contains(&ss) {
        return Err("日期或时间数值超出范围。".into());
    }
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * mp + 2) / 5 + d as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe as i64 - 719468;
    Ok(days * 86400 + hh * 3600 + mm * 60 + ss)
}

/// Text & identifier case / line transformations.
pub fn transform_text_case(input: &str, mode: &str) -> String {
    match mode {
        "upper" => input.to_uppercase(),
        "lower" => input.to_lowercase(),
        "dedupe" => {
            let mut seen = BTreeSet::new();
            input
                .lines()
                .filter(|line| seen.insert(*line))
                .collect::<Vec<_>>()
                .join("\n")
        }
        "sort" => {
            let mut lines: Vec<&str> = input.lines().collect();
            lines.sort_unstable();
            lines.join("\n")
        }
        "trim" => input
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => input
            .lines()
            .map(|line| {
                let words = split_identifier_words(line);
                if words.is_empty() {
                    return String::new();
                }
                match mode {
                    "pascal" => words.iter().map(|w| capitalize(w)).collect::<String>(),
                    "snake" => words.iter().map(|w| w.to_lowercase()).collect::<Vec<_>>().join("_"),
                    "kebab" => words.iter().map(|w| w.to_lowercase()).collect::<Vec<_>>().join("-"),
                    "constant" => words.iter().map(|w| w.to_uppercase()).collect::<Vec<_>>().join("_"),
                    _ => {
                        // camel
                        let mut iter = words.iter();
                        let mut s = iter.next().map(|w| w.to_lowercase()).unwrap_or_default();
                        for w in iter {
                            s.push_str(&capitalize(w));
                        }
                        s
                    }
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

fn split_identifier_words(line: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = line.chars().collect();
    for i in 0..chars.len() {
        let c = chars[i];
        if !c.is_alphanumeric() {
            if !cur.is_empty() {
                words.push(std::mem::take(&mut cur));
            }
            continue;
        }
        let prev_lower = i > 0 && chars[i - 1].is_lowercase();
        let next_lower = i + 1 < chars.len() && chars[i + 1].is_lowercase();
        let prev_upper = i > 0 && chars[i - 1].is_uppercase();
        if c.is_uppercase() && !cur.is_empty() && (prev_lower || (prev_upper && next_lower)) {
            words.push(std::mem::take(&mut cur));
        }
        cur.push(c);
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    words
}

fn capitalize(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase(),
        None => String::new(),
    }
}

/// Text statistics & analyzer.
pub fn analyze_text_stats(input: &str) -> String {
    let chars = input.chars().count();
    let utf16 = input.encode_utf16().count();
    let bytes = input.len();
    let lines = if input.is_empty() { 0 } else { input.split('\n').count() };
    let non_empty_lines = input.lines().filter(|l| !l.trim().is_empty()).count();
    let words = input.split_whitespace().count();
    let cjk = input.chars().filter(|&c| matches!(c as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF)).count();
    let ascii = input.chars().filter(char::is_ascii).count();
    format!(
        "Unicode 字符数: {chars}\nUTF-16 长度:    {utf16}\nUTF-8 字节数:   {bytes}\n总行数:         {lines}\n非空行数:       {non_empty_lines}\n分词数:         {words}\n中文汉字:       {cjk}\nASCII 字符:     {ascii}"
    )
}

/// URL inspector (protocol, host, port, pathname, query params, hash).
pub fn inspect_url(input: &str) -> Result<String, String> {
    let s = input.trim();
    let (scheme, rest) = s
        .split_once("://")
        .ok_or("请输入包含协议头的完整 URL（如 https://example.com/path?a=1）。")?;
    let (without_hash, hash) = match rest.split_once('#') {
        Some((a, b)) => (a, Some(b)),
        None => (rest, None),
    };
    let (without_query, query) = match without_hash.split_once('?') {
        Some((a, b)) => (a, Some(b)),
        None => (without_hash, None),
    };
    let (authority, path) = match without_query.split_once('/') {
        Some((a, b)) => (a, format!("/{b}")),
        None => (without_query, "/".into()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) => (h, p),
        _ => (authority, ""),
    };
    let mut out = format!(
        "协议:   {scheme}\n主机:   {host}\n端口:   {}\n路径:   {path}\n片段:   {}",
        if port.is_empty() { "(默认)" } else { port },
        hash.unwrap_or("(无)")
    );
    if let Some(q) = query {
        out.push_str("\n\n查询参数:");
        for pair in q.split('&').filter(|p| !p.is_empty()) {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            let dk = crate::transform("url", &k.replace('+', " "), "decode").unwrap_or_else(|_| k.to_owned());
            let dv = crate::transform("url", &v.replace('+', " "), "decode").unwrap_or_else(|_| v.to_owned());
            let _ = write!(out, "\n  {dk} = {dv}");
        }
    }
    Ok(out)
}

/// Query string <-> JSON conversion.
pub fn transform_query_string(input: &str, mode: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if mode == "stringify" {
        validate_json(trimmed)?;
        if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
            return Err("生成查询串需要输入 JSON 对象 {...} 。".into());
        }
        let inner = trimmed[1..trimmed.len() - 1].trim();
        if inner.is_empty() {
            return Ok(String::new());
        }
        let mut pairs = Vec::new();
        for item in split_top_level_json(inner) {
            let (k, v) = item.split_once(':').ok_or("无效的 JSON 键值对。")?;
            let key = parse_json_string(k.trim())?;
            let val_raw = v.trim();
            let val = if val_raw.starts_with('"') && val_raw.ends_with('"') {
                parse_json_string(val_raw)?
            } else {
                val_raw.to_owned()
            };
            pairs.push(format!(
                "{}={}",
                crate::transform("url", &key, "encode")?,
                crate::transform("url", &val, "encode")?
            ));
        }
        Ok(pairs.join("&"))
    } else {
        let query = trimmed
            .split_once('?')
            .map(|(_, q)| q)
            .unwrap_or(trimmed.strip_prefix('?').unwrap_or(trimmed));
        let query = query.split('#').next().unwrap_or(query);
        let mut entries = Vec::new();
        for pair in query.split('&').filter(|p| !p.is_empty()) {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            let dk = crate::transform("url", &k.replace('+', " "), "decode").unwrap_or_else(|_| k.to_owned());
            let dv = crate::transform("url", &v.replace('+', " "), "decode").unwrap_or_else(|_| v.to_owned());
            entries.push(format!(
                "  {}: {}",
                transform_json(&dk, "escape")?,
                transform_json(&dv, "escape")?
            ));
        }
        Ok(format!("{{\n{}\n}}", entries.join(",\n")))
    }
}

/// Unix chmod octal <-> symbolic calculator.
pub fn transform_chmod(input: &str) -> Result<String, String> {
    let s = input.trim();
    if (s.len() == 3 || s.len() == 4) && s.bytes().all(|b| matches!(b, b'0'..=b'7')) {
        let val = u16::from_str_radix(s, 8).map_err(|_| "无效的八进制权限。")?;
        let special = (val >> 9) & 7;
        let u = (val >> 6) & 7;
        let g = (val >> 3) & 7;
        let o = val & 7;
        let tri = |bits: u16, sp: bool, ch: char| {
            let r = if bits & 4 != 0 { 'r' } else { '-' };
            let w = if bits & 2 != 0 { 'w' } else { '-' };
            let x = match (bits & 1 != 0, sp) {
                (true, true) => ch,
                (false, true) => ch.to_ascii_uppercase(),
                (true, false) => 'x',
                (false, false) => '-',
            };
            format!("{r}{w}{x}")
        };
        let sym = format!(
            "{}{}{}",
            tri(u, special & 4 != 0, 's'),
            tri(g, special & 2 != 0, 's'),
            tri(o, special & 1 != 0, 't')
        );
        return Ok(format!(
            "八进制:   {val:04o}\n符号表示: {sym}\n命令示例: chmod {val:03o} <file>\n所有者:   {u} ({})\n所属组:   {g} ({})\n其他用户: {o} ({})",
            tri(u, false, 'x'),
            tri(g, false, 'x'),
            tri(o, false, 'x'),
        ));
    }
    if s.len() == 9 {
        let b = s.as_bytes();
        let parse_tri = |chunk: &[u8]| -> Result<u16, String> {
            let r = match chunk[0] { b'r' => 4, b'-' => 0, _ => return Err("符号权限应由 r/w/x/- 组成。".into()) };
            let w = match chunk[1] { b'w' => 2, b'-' => 0, _ => return Err("符号权限应由 r/w/x/- 组成。".into()) };
            let x = match chunk[2] { b'x' | b's' | b't' => 1, b'-' | b'S' | b'T' => 0, _ => return Err("符号权限应由 r/w/x/- 组成。".into()) };
            Ok(r | w | x)
        };
        let sp = (if matches!(b[2], b's' | b'S') { 4 } else { 0 })
            | (if matches!(b[5], b's' | b'S') { 2 } else { 0 })
            | (if matches!(b[8], b't' | b'T') { 1 } else { 0 });
        let val = (sp << 9) | (parse_tri(&b[0..3])? << 6) | (parse_tri(&b[3..6])? << 3) | parse_tri(&b[6..9])?;
        return transform_chmod(&format!("{val:04o}"));
    }
    Err("请输入 3–4 位八进制权限（如 755）或 9 位符号权限（如 rwxr-xr-x）。".into())
}

/// IPv4 CIDR subnet calculator.
pub fn transform_ipv4(input: &str) -> Result<String, String> {
    let s = input.trim();
    let (ip_str, prefix_str) = s.split_once('/').unwrap_or((s, "24"));
    let octets: Vec<u8> = ip_str
        .split('.')
        .map(|o| o.parse::<u8>())
        .collect::<Result<_, _>>()
        .map_err(|_| "请输入有效的 IPv4 地址（如 192.168.1.10/24）。")?;
    if octets.len() != 4 {
        return Err("IPv4 地址必须包含 4 段数字。".into());
    }
    let prefix: u32 = prefix_str.parse().map_err(|_| "CIDR 前缀长度须为 0–32。")?;
    if prefix > 32 {
        return Err("CIDR 前缀长度须为 0–32。".into());
    }
    let ip = u32::from_be_bytes([octets[0], octets[1], octets[2], octets[3]]);
    let mask: u32 = if prefix == 0 { 0 } else { !0u32 << (32 - prefix) };
    let wildcard = !mask;
    let network = ip & mask;
    let broadcast = network | wildcard;
    let total: u64 = 1u64 << (32 - prefix);
    let (usable, first, last) = if prefix == 32 {
        (1, ip, ip)
    } else if prefix == 31 {
        (2, network, broadcast)
    } else {
        (total.saturating_sub(2), network + 1, broadcast - 1)
    };
    let fmt_ip = |v: u32| {
        let [a, b, c, d] = v.to_be_bytes();
        format!("{a}.{b}.{c}.{d}")
    };
    Ok(format!(
        "CIDR 网段:  {}/{prefix}\n子网掩码:   {}\n通配掩码:   {}\n网络地址:   {}\n广播地址:   {}\n可用范围:   {} - {}\n可用主机数: {usable} (总地址 {total})\n二进制 IP:  {:08b}.{:08b}.{:08b}.{:08b}",
        fmt_ip(network),
        fmt_ip(mask),
        fmt_ip(wildcard),
        fmt_ip(network),
        fmt_ip(broadcast),
        fmt_ip(first),
        fmt_ip(last),
        octets[0], octets[1], octets[2], octets[3]
    ))
}

/// HTTP status code lookup (1xx–5xx).
pub fn lookup_http_status(input: &str) -> Result<String, String> {
    const CODES: &[(u16, &str, &str)] = &[
        (100, "Continue", "客户端应继续发送请求剩余部分。"),
        (101, "Switching Protocols", "服务器同意切换协议（如升级到 WebSocket）。"),
        (200, "OK", "请求成功。"),
        (201, "Created", "请求成功并创建了新资源。"),
        (202, "Accepted", "请求已接受但尚未处理完成。"),
        (204, "No Content", "请求成功，响应不包含正文。"),
        (206, "Partial Content", "返回资源的分片范围（断点续传/Range 请求）。"),
        (301, "Moved Permanently", "资源永久重定向到新 URI。"),
        (302, "Found", "资源临时重定向。"),
        (304, "Not Modified", "资源未修改，客户端可继续使用缓存。"),
        (307, "Temporary Redirect", "临时重定向且保持原 HTTP 方法不变。"),
        (308, "Permanent Redirect", "永久重定向且保持原 HTTP 方法不变。"),
        (400, "Bad Request", "请求语法或参数有误，服务器无法处理。"),
        (401, "Unauthorized", "缺少有效身份认证凭据。"),
        (403, "Forbidden", "服务器理解请求但拒绝授权访问。"),
        (404, "Not Found", "未找到请求的资源。"),
        (405, "Method Not Allowed", "目标资源不支持当前 HTTP 方法。"),
        (408, "Request Timeout", "服务器等待请求超时。"),
        (409, "Conflict", "请求与目标资源当前状态冲突。"),
        (413, "Payload Too Large", "请求体超出服务器限制。"),
        (415, "Unsupported Media Type", "不支持的 Content-Type 媒体类型。"),
        (422, "Unprocessable Content", "语法正确但语义校验失败。"),
        (429, "Too Many Requests", "触发限流，请求过于频繁。"),
        (500, "Internal Server Error", "服务器内部未知错误。"),
        (502, "Bad Gateway", "网关或代理从上游收到无效响应。"),
        (503, "Service Unavailable", "服务暂时不可用（过载或维护中）。"),
        (504, "Gateway Timeout", "网关等待上游服务响应超时。"),
    ];
    let q = input.trim().to_lowercase();
    let matches: Vec<_> = if q.is_empty() {
        CODES.iter().collect()
    } else {
        CODES
            .iter()
            .filter(|(c, name, desc)| {
                c.to_string().contains(&q)
                    || name.to_lowercase().contains(&q)
                    || desc.to_lowercase().contains(&q)
            })
            .collect()
    };
    if matches.is_empty() {
        return Err(format!("未找到匹配 “{}” 的 HTTP 状态码。", input.trim()));
    }
    Ok(matches
        .into_iter()
        .map(|(c, name, desc)| format!("{c} {name}\n  {desc}"))
        .collect::<Vec<_>>()
        .join("\n\n"))
}

/// CSV/TSV -> JSON array.
pub fn csv_to_json(input: &str, delimiter: char) -> Result<String, String> {
    let rows = parse_csv(input, delimiter);
    if rows.len() < 2 {
        return Err("CSV 至少需要包含表头行和一行数据。".into());
    }
    let headers = &rows[0];
    let mut objs = Vec::with_capacity(rows.len() - 1);
    for row in &rows[1..] {
        let mut fields = Vec::with_capacity(headers.len());
        for (i, h) in headers.iter().enumerate() {
            let val = row.get(i).map(String::as_str).unwrap_or("");
            fields.push(format!(
                "{}:{}",
                transform_json(h, "escape")?,
                transform_json(val, "escape")?
            ));
        }
        objs.push(format!("{{{}}}", fields.join(",")));
    }
    transform_json(&format!("[{}]", objs.join(",")), "format")
}

fn parse_csv(input: &str, delim: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            in_quotes = true;
        } else if c == delim {
            row.push(std::mem::take(&mut field));
        } else if c == '\r' || c == '\n' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            if !(row.len() == 1 && row[0].is_empty()) {
                rows.push(std::mem::take(&mut row));
            } else {
                row.clear();
            }
        } else {
            field.push(c);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// ULID timestamp decoder (Crockford Base32).
pub fn parse_ulid(input: &str) -> Result<String, String> {
    const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let mut results = Vec::new();
    for line in input.lines() {
        let s = line.trim().to_ascii_uppercase();
        if s.is_empty() {
            continue;
        }
        if s.len() != 26 {
            return Err(format!("无效 ULID（长度应为 26 位）：{s}"));
        }
        let mut ts: u64 = 0;
        for b in s.as_bytes().iter().take(10) {
            let idx = ALPHABET
                .iter()
                .position(|c| c == b)
                .ok_or_else(|| format!("ULID 包含非法字符：{}", *b as char))?;
            ts = (ts << 5) | (idx as u64);
        }
        let secs = (ts / 1000) as i64;
        let ms = (ts % 1000) as i64;
        results.push(format!(
            "{s}\n  时间 (UTC): {}\n  毫秒时间戳: {ts}",
            format_epoch_utc(secs, ms)
        ));
    }
    if results.is_empty() {
        return Err("请输入 26 位 ULID（如 01ARZ3NDEKTSV4RRFFQ69G5FAV）。".into());
    }
    Ok(results.join("\n\n"))
}

/// SemVer list sorter & validator.
pub fn check_semver(input: &str) -> Result<String, String> {
    let mut valid = Vec::new();
    let mut invalid = Vec::new();
    for line in input.lines() {
        let s = line.trim().trim_start_matches('v');
        if s.is_empty() {
            continue;
        }
        let core = s.split(['-', '+']).next().unwrap_or("");
        let nums: Vec<u64> = core.split('.').filter_map(|p| p.parse().ok()).collect();
        if nums.len() == 3 {
            let is_pre = s.contains('-');
            valid.push(((nums[0], nums[1], nums[2], !is_pre), s.to_owned()));
        } else {
            invalid.push(line.trim().to_owned());
        }
    }
    if valid.is_empty() && invalid.is_empty() {
        return Err("请每行输入一个 SemVer 版本号（如 1.4.0）。".into());
    }
    valid.sort_by(|a, b| b.0.cmp(&a.0));
    let mut out = String::new();
    if let Some((_, top)) = valid.first() {
        let _ = writeln!(out, "最高版本: {top}");
    }
    let _ = writeln!(out, "有效版本（降序，共 {} 个）:", valid.len());
    for (_, v) in &valid {
        let _ = writeln!(out, "  {v}");
    }
    if !invalid.is_empty() {
        let _ = writeln!(out, "\n无效行（{} 个）:", invalid.len());
        for bad in &invalid {
            let _ = writeln!(out, "  {bad}");
        }
    }
    Ok(out.trim_end().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_preserves_bigint_and_escapes() {
        let pretty = transform_json(r#"{"id":9007199254740993,"ok":true}"#, "format").unwrap();
        assert!(pretty.contains("9007199254740993"));
        assert_eq!(
            transform_json(&pretty, "compact").unwrap(),
            r#"{"id":9007199254740993,"ok":true}"#
        );
        let esc = transform_json("a\n\"b\"", "escape").unwrap();
        assert_eq!(esc, r#""a\n\"b\"""#);
        assert_eq!(transform_json(&esc, "unescape").unwrap(), "a\n\"b\"");
    }

    #[test]
    fn html_jwt_hmac_chmod_ipv4_timestamp_and_ulid_work() {
        assert_eq!(transform_html("<a>&\"'</a>", "encode"), "&lt;a&gt;&amp;&quot;&#39;&lt;/a&gt;");
        assert_eq!(transform_html("&lt;a&gt;&amp;&#65;&#x42;", "decode"), "<a>&AB");
        let jwt = decode_jwt("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZXZraXQifQ.sig").unwrap();
        assert!(jwt.contains("\"HS256\"") && jwt.contains("\"devkit\""));
        assert_eq!(
            compute_hmac("The quick brown fox jumps over the lazy dog", "key", "SHA-256").unwrap(),
            "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
        );
        assert!(transform_chmod("755").unwrap().contains("rwxr-xr-x"));
        assert!(transform_ipv4("192.168.1.10/24").unwrap().contains("192.168.1.255"));
        assert!(transform_timestamp("1735689600", "s").unwrap().contains("2025-01-01T00:00:00Z"));
        assert!(parse_ulid("01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap().contains("2016-07-30"));
    }
}
