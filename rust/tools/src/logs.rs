use crate::csv_row;
use indexmap::IndexMap;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;
use wasm_bindgen::prelude::*;

static UUID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new("(?i-u)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap()
});
static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new("/[0-9]+").unwrap());

#[derive(Default)]
struct Group {
    total: usize,
    errors: usize,
    samples: Vec<f64>,
}

fn field<'a>(row: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter()
        .find_map(|k| row.get(k).filter(|v| !v.is_null()))
}
fn text<'a>(row: &'a Value, keys: &[&str]) -> Option<&'a str> {
    field(row, keys).map_or(Some(""), Value::as_str)
}
fn number(v: Option<&Value>) -> Option<f64> {
    match v {
        None => Some(0.),
        Some(Value::Number(n)) => n.as_f64(),
        // Reject non-finite string parses ("inf", "INF", "infinity", "NaN") so the JS parser handles uncommon coercions identically.
        Some(Value::String(s)) if !s.trim().is_empty() => {
            s.trim().parse::<f64>().ok().filter(|n| n.is_finite())
        }
        _ => None,
    }
}

#[derive(serde::Deserialize)]
struct AccessRecord<'a> {
    method: &'a str,
    path: &'a str,
    level: &'a str,
    status: f64,
    #[serde(rename = "latencyMs")]
    latency: f64,
}

fn path_key(method: &str, path: &str) -> String {
    let path = path.split('?').next().unwrap_or("");
    let mut key = String::with_capacity(method.len() + 1 + path.len());
    if !method.is_empty() {
        key.push_str(method);
        key.push(' ');
    }
    let normalized = if path.len() >= 37 && path.contains('-') {
        UUID.replace_all(path, "/:uuid")
    } else {
        std::borrow::Cow::Borrowed(path)
    };
    key.push_str(&NUMBER.replace_all(&normalized, "/:id"));
    key
}

#[wasm_bindgen]
#[derive(Default)]
pub struct JsonLogGroups {
    groups: IndexMap<String, Group>,
}

#[wasm_bindgen]
impl JsonLogGroups {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// The caller supplies complete lines. Uncommon JS coercions and mixed formats
    /// return false so the existing multi-format parser handles the entire input.
    pub fn append(&mut self, lines: &str) -> bool {
        for line in lines.lines().map(str::trim).filter(|s| !s.is_empty()) {
            if let Ok(record) = serde_json::from_str::<AccessRecord>(line) {
                if !record.path.is_empty() {
                    let group = self
                        .groups
                        .entry(path_key(record.method, record.path))
                        .or_default();
                    group.total += 1;
                    group.errors += usize::from(
                        record.status >= 400.
                            || record.level.eq_ignore_ascii_case("ERROR")
                            || record.level.eq_ignore_ascii_case("FATAL"),
                    );
                    group.samples.push(record.latency);
                    continue;
                }
            }
            let Ok(row) = serde_json::from_str::<Value>(line) else {
                return false;
            };
            if !row.is_object() {
                return false;
            }
            let Some(status) = number(field(&row, &["status", "statusCode", "code"])) else {
                return false;
            };
            let level = match field(&row, &["level", "severity"]) {
                None if status >= 500. => "ERROR".into(),
                None if status >= 400. => "WARN".into(),
                None => "INFO".into(),
                Some(Value::String(s)) => s.to_uppercase(),
                _ => return false,
            };
            let Some(path) = text(&row, &["path", "url", "uri"]) else {
                return false;
            };
            let key = if path.is_empty() {
                let Some(msg) = text(&row, &["msg", "message", "error"]) else {
                    return false;
                };
                // A UTF-16 slice could split a surrogate. Preserve the original result in that case.
                let prefix = msg.encode_utf16().take(80).collect::<Vec<_>>();
                let Ok(s) = String::from_utf16(&prefix) else {
                    return false;
                };
                format!("[{level}] {s}")
            } else {
                let Some(method) = text(&row, &["method"]) else {
                    return false;
                };
                path_key(method, path)
            };
            let group = self.groups.entry(key).or_default();
            group.total += 1;
            group.errors += usize::from(status >= 400. || level == "ERROR" || level == "FATAL");
            if let Some(value) = field(
                &row,
                &[
                    "latencyMs",
                    "durationMs",
                    "latency",
                    "duration",
                    "request_time",
                ],
            ) {
                let Some(n) = number(Some(value)) else {
                    return false;
                };
                if n.is_finite() {
                    group.samples.push(n);
                }
            }
        }
        true
    }
    pub fn finish(mut self) -> Option<String> {
        if self.groups.is_empty() {
            return None;
        }
        self.groups.sort_by(|_, a, _, b| b.total.cmp(&a.total));
        let mut csv = "接口 / 消息归组,请求数,错误数,错误率,P50 ms,P95 ms,最大 ms".to_owned();
        for (key, mut g) in self.groups {
            g.samples.sort_unstable_by(f64::total_cmp);
            let pct = |p| {
                if g.samples.is_empty() {
                    String::new()
                } else {
                    let n = g.samples[(g.samples.len() * p as usize).div_ceil(100) - 1];
                    js_sys::Number::from(js_sys::Math::round(n * 100.) / 100.)
                        .to_string_with_radix(10)
                        .unwrap()
                        .into()
                }
            };
            let rate = js_sys::Number::from(g.errors as f64 / g.total as f64 * 100.)
                .to_fixed(1)
                .unwrap();
            let max = g
                .samples
                .last()
                .map(|&v| String::from(js_sys::Number::from(v).to_string_with_radix(10).unwrap()))
                .unwrap_or_default();
            csv.push_str("\r\n");
            csv_row(
                &mut csv,
                &[
                    key,
                    g.total.to_string(),
                    g.errors.to_string(),
                    format!("{}%", String::from(rate)),
                    pct(50),
                    pct(95),
                    max,
                ],
            );
        }
        Some(csv)
    }
}
