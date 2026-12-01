//! Coordinate workbench settings and calculation cache keys.
#![forbid(unsafe_code)]

use crate::js::{string_units, utf16_string};
use indexmap::IndexMap;
use serde_json::{Map, Value};
use std::sync::LazyLock;

// Each list starts with its default. The JSON object preserves the workbench field order.
static SETTINGS: LazyLock<IndexMap<String, Vec<Value>>> = LazyLock::new(|| {
    // INFALLIBLE: this checked-in catalog is parsed when every verification test runs.
    serde_json::from_str(include_str!("../settings.json"))
        .expect("invalid coordinate settings catalog")
});
static DEFAULTS: LazyLock<Map<String, Value>> = LazyLock::new(|| {
    SETTINGS
        .iter()
        .map(|(key, choices)| (key.clone(), choices[0].clone()))
        .collect()
});

pub fn validate_geo_options(options: Value) -> Result<Value, String> {
    let mut values = DEFAULTS.clone();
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
        if !precision.bytes().all(|b| b.is_ascii_digit())
            || !precision.parse::<f64>().is_ok_and(|n| n <= f64::from(max))
        {
            return Err(format!("精度 {key} 超出范围。"));
        }
    }
    for key in ["lon", "lat", "centerLon", "centerLat", "radius"] {
        if string_units(&values[key]).is_none_or(|units| units.len() > 200) {
            return Err("坐标或半径输入过长。".into());
        }
    }
    // JavaScript enumerates canonical array indexes first, and all other keys in insertion order.
    let mut entries: Vec<_> = values.into_iter().collect();
    entries.sort_by_key(|(key, _)| array_index(key));
    Ok(Value::Object(entries.into_iter().collect()))
}

fn array_index(s: &str) -> u32 {
    s.parse::<u32>()
        .ok()
        .filter(|n| n.to_string() == s)
        .unwrap_or(u32::MAX)
}

fn json_field(value: &Value) -> String {
    let marked = value.get("$utf16").and_then(|_| string_units(value));
    let Some(units) = marked else {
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

pub fn geo_signature(input: serde_json::Value, options: Value) -> Result<String, String> {
    let get = |key: &str| options.get(key).unwrap_or(&DEFAULTS[key]);
    let mut fields = vec![json_field(get("mode"))];
    let keys: &[&str] = match get("mode").as_str() {
        Some("convert") => &["lon", "lat"],
        Some("circle") => &[
            "centerLon",
            "centerLat",
            "radius",
            "unit",
            "algorithm",
            "direction",
        ],
        _ => {
            fields.push(json_field(&input));
            &["inputOrder", "dedupe"]
        }
    };
    fields.extend(keys.iter().map(|key| json_field(get(key))));
    Ok(format!("[{}]", fields.join(",")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn precision_and_utf16_length() {
        let valid = json!({"decimals":"00000010","lon":"🙂".repeat(100)});
        assert!(validate_geo_options(valid).is_ok());
        let error = |options| validate_geo_options(options).unwrap_err();
        let multiple_errors = json!({"mode":"invalid","seconds":"9"});
        assert_eq!(error(multiple_errors), "经纬度选项 mode 无效。");
        assert_eq!(error(json!({"seconds":"０"})), "精度 seconds 超出范围。");
        assert_eq!(
            error(json!({"lat":"🙂".repeat(101)})),
            "坐标或半径输入过长。"
        );
    }

    #[test]
    fn signature_ignores_display_options() {
        let options = json!({"lon":"180","lat":"0","order":"lat-lon"});
        let result = geo_signature("unused".into(), options);
        assert_eq!(result.as_deref(), Ok(r#"["convert","180","0"]"#));
    }
}
