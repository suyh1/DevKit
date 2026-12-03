//! Pure-Rust syntax highlighting using DevKit's --syntax-* theme tokens.

fn esc_char(out: &mut String, c: char) {
    match c {
        '&' => out.push_str("&amp;"),
        '<' => out.push_str("&lt;"),
        '>' => out.push_str("&gt;"),
        _ => out.push(c),
    }
}

fn esc_str(out: &mut String, s: &str) {
    for c in s.chars() {
        esc_char(out, c);
    }
}

fn span(out: &mut String, color_var: &str, text: &str) {
    out.push_str(r#"<span style="color:var(--"#);
    out.push_str(color_var);
    out.push_str(r#")">"#);
    esc_str(out, text);
    out.push_str("</span>");
}

pub fn highlight_code(code: &str, lang: &str) -> String {
    match lang {
        "json" => highlight_json(code),
        "diff" => highlight_diff(code),
        "sql" => highlight_sql(code),
        "xml" | "html" => highlight_markup(code),
        "yaml" | "env" => highlight_kv(code),
        _ => {
            let mut s = String::with_capacity(code.len());
            esc_str(&mut s, code);
            s
        }
    }
}

fn highlight_json(code: &str) -> String {
    let bytes = code.as_bytes();
    let mut out = String::with_capacity(code.len() * 2);
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' {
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
            let end = i.min(bytes.len());
            let mut j = end;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            let is_key = bytes.get(j) == Some(&b':');
            span(&mut out, if is_key { "syntax-key" } else { "syntax-string" }, &code[start..end]);
        } else if b == b'-' || b.is_ascii_digit() {
            let start = i;
            i += 1;
            while i < bytes.len()
                && (bytes[i].is_ascii_digit() || matches!(bytes[i], b'.' | b'e' | b'E' | b'+' | b'-'))
            {
                i += 1;
            }
            span(&mut out, "syntax-number", &code[start..i]);
        } else if code[i..].starts_with("true") {
            span(&mut out, "syntax-keyword", "true");
            i += 4;
        } else if code[i..].starts_with("false") {
            span(&mut out, "syntax-keyword", "false");
            i += 5;
        } else if code[i..].starts_with("null") {
            span(&mut out, "syntax-keyword", "null");
            i += 4;
        } else {
            let ch = code[i..].chars().next().unwrap();
            esc_char(&mut out, ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn highlight_diff(code: &str) -> String {
    let mut out = String::with_capacity(code.len() * 2);
    for (idx, line) in code.lines().enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        if line.starts_with("@@") {
            out.push_str(r#"<span style="color:var(--accent);font-weight:600">"#);
            esc_str(&mut out, line);
            out.push_str("</span>");
        } else if line.starts_with('+') && !line.starts_with("+++") {
            out.push_str(r#"<span style="display:inline-block;width:100%;background:var(--diff-added-bg);color:var(--diff-added)">"#);
            esc_str(&mut out, line);
            out.push_str("</span>");
        } else if line.starts_with('-') && !line.starts_with("---") {
            out.push_str(r#"<span style="display:inline-block;width:100%;background:var(--diff-deleted-bg);color:var(--diff-deleted)">"#);
            esc_str(&mut out, line);
            out.push_str("</span>");
        } else {
            esc_str(&mut out, line);
        }
    }
    out
}

fn highlight_sql(code: &str) -> String {
    const KW: &[&str] = &[
        "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON", "GROUP", "BY",
        "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
        "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "INDEX", "AND", "OR", "NOT", "IN", "IS",
        "NULL", "AS", "DISTINCT", "HAVING", "UNION", "ALL", "CASE", "WHEN", "THEN", "ELSE", "END",
    ];
    let bytes = code.as_bytes();
    let mut out = String::with_capacity(code.len() * 2);
    let mut i = 0;
    while i < bytes.len() {
        if code[i..].starts_with("--") {
            let end = code[i..].find('\n').map(|n| i + n).unwrap_or(bytes.len());
            span(&mut out, "syntax-comment", &code[i..end]);
            i = end;
        } else if bytes[i] == b'\'' {
            let start = i;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\'' {
                    i += 1;
                    if bytes.get(i) == Some(&b'\'') {
                        i += 1;
                        continue;
                    }
                    break;
                }
                i += 1;
            }
            span(&mut out, "syntax-string", &code[start..i]);
        } else if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let word = &code[start..i];
            if KW.iter().any(|k| k.eq_ignore_ascii_case(word)) {
                span(&mut out, "syntax-keyword", word);
            } else {
                esc_str(&mut out, word);
            }
        } else if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                i += 1;
            }
            span(&mut out, "syntax-number", &code[start..i]);
        } else {
            let ch = code[i..].chars().next().unwrap();
            esc_char(&mut out, ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn highlight_markup(code: &str) -> String {
    let mut out = String::with_capacity(code.len() * 2);
    let mut rest = code;
    while let Some(lt) = rest.find('<') {
        esc_str(&mut out, &rest[..lt]);
        rest = &rest[lt..];
        if let Some(gt) = rest.find('>') {
            let tag = &rest[..=gt];
            if tag.starts_with("<!--") {
                span(&mut out, "syntax-comment", tag);
            } else {
                span(&mut out, "syntax-keyword", tag);
            }
            rest = &rest[gt + 1..];
        } else {
            esc_str(&mut out, rest);
            return out;
        }
    }
    esc_str(&mut out, rest);
    out
}

fn highlight_kv(code: &str) -> String {
    let mut out = String::with_capacity(code.len() * 2);
    for (idx, line) in code.lines().enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        let trimmed = line.trim_start();
        if trimmed.starts_with('#') {
            span(&mut out, "syntax-comment", line);
        } else if let Some((k, v)) = line.split_once(':').or_else(|| line.split_once('=')) {
            let sep = &line[k.len()..k.len() + 1];
            span(&mut out, "syntax-key", k);
            out.push_str(sep);
            span(&mut out, "syntax-string", v);
        } else {
            esc_str(&mut out, line);
        }
    }
    out
}
