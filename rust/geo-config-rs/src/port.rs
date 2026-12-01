//! Coordinate workbench settings and calculation cache keys.
#![forbid(unsafe_code)]

use crate::js::{string_units, utf16_string};
use indexmap::IndexMap;
use serde_json::Value;
use std::sync::LazyLock;

// Each list starts with its default. The JSON object preserves the workbench field order.
pub(crate) static SETTINGS: LazyLock<IndexMap<String, Vec<Value>>> = LazyLock::new(|| {
    // INFALLIBLE: this checked-in catalog is parsed when every verification test runs.
    serde_json::from_str(include_str!("../settings.json"))
        .expect("invalid coordinate settings catalog")
});
pub(crate) fn defaults() -> impl Iterator<Item = (String, Value)> {
    SETTINGS
        .iter()
        .map(|(key, choices)| (key.clone(), choices[0].clone()))
}

pub fn validate_geo_options(options: Value) -> Result<Value, String> {
    let mut values: IndexMap<_, _> = defaults().collect();
    let indexed = match options {
        Value::Object(extra) => {
            values.extend(extra);
            Vec::new()
        }
        Value::Array(items) => items,
        Value::String(s) => s.encode_utf16().map(|unit| utf16_string(&[unit])).collect(),
        _ => Vec::new(),
    };
    for (index, value) in indexed.into_iter().enumerate() {
        values.insert(index.to_string(), value);
    }
    for (key, allowed) in SETTINGS.iter() {
        if allowed.len() > 1 && !allowed.contains(&values[key]) {
            return Err(format!("经纬度选项 {key} 无效。"));
        }
    }
    for (key, max) in [("decimals", 10), ("seconds", 6)] {
        let raw = &values[key];
        let precision = raw.as_str().map_or_else(|| raw.to_string(), String::from);
        let in_range = precision.parse::<u8>().is_ok_and(|n| n <= max);
        if !in_range || !precision.bytes().all(|b| b.is_ascii_digit()) {
            return Err(format!("精度 {key} 超出范围。"));
        }
    }
    for key in ["lon", "lat", "centerLon", "centerLat", "radius"] {
        if string_units(&values[key]).is_none_or(|units| units.len() > 200) {
            return Err("坐标或半径输入过长。".into());
        }
    }
    // JavaScript enumerates canonical array indexes first, and all other keys in insertion order.
    values.sort_by_cached_key(|key, _| array_index(key));
    Ok(Value::Object(values.into_iter().collect()))
}

pub(crate) fn array_index(s: &str) -> u32 {
    s.parse::<u32>()
        .ok()
        .filter(|n| n.to_string() == s)
        .unwrap_or(u32::MAX)
}

fn json_field(value: &Value) -> String {
    let Some(units) = value.get("$utf16").and_then(|_| string_units(value)) else {
        return value.to_string();
    };
    let mut result = String::from("\"");
    for scalar in char::decode_utf16(units) {
        match scalar {
            Ok(c) if c > '\u{1f}' && c != '"' && c != '\\' => result.push(c),
            Ok(c) => {
                let escaped = Value::String(c.to_string()).to_string();
                result.push_str(&escaped[1..escaped.len() - 1]);
            }
            Err(e) => result.push_str(&format!("\\u{:04x}", e.unpaired_surrogate())),
        }
    }
    result.push('"');
    result
}

/// Empty key denotes raw input; option names are the public workspace fields.
pub fn signature_fields(mode: Option<&str>) -> &'static [&'static str] {
    match mode {
        Some("convert") => &["mode", "lon", "lat"],
        Some("circle") => &[
            "mode",
            "centerLon",
            "centerLat",
            "radius",
            "unit",
            "algorithm",
            "direction",
        ],
        _ => &["mode", "", "inputOrder", "dedupe"],
    }
}

pub fn geo_signature(input: Value, options: Value) -> Result<String, String> {
    let get = |k: &str| options.get(k).unwrap_or(&SETTINGS[k][0]);
    let fields = signature_fields(get("mode").as_str())
        .iter()
        .map(|key| json_field(if key.is_empty() { &input } else { get(key) }))
        .collect::<Vec<_>>();
    Ok(format!("[{}]", fields.join(",")))
}
