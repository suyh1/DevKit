use js_sys::JsString;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = convertRadix)]
pub fn convert_radix(input: &str, from: f64, to: f64) -> Result<String, JsError> {
    devkit_text_tools::convert_radix(input, from, to).map_err(|e| JsError::new(&e))
}

fn code_units(input: &JsString) -> Vec<u16> {
    if input.is_well_formed() {
        return String::from(input.clone()).encode_utf16().collect();
    }
    (0..input.length())
        .map(|i| input.char_code_at(i) as u16)
        .collect()
}

fn from_units(units: &[u16]) -> JsString {
    if let Ok(text) = String::from_utf16(units) {
        return JsString::from(text.as_str());
    }
    let parts = js_sys::Array::<JsValue>::new();
    for chunk in units.chunks(8192) {
        parts.push(&JsString::from_char_code(chunk).into());
    }
    parts.join("")
}

#[wasm_bindgen(js_name = transformUnicode)]
pub fn transform_unicode(
    input: JsString,
    mode: &str,
    limit_output: bool,
) -> Result<JsString, JsError> {
    if input.length() > 2_000_000 {
        return Err(JsError::new("输入超过 2 MB，请缩小内容后重试。"));
    }
    let out = devkit_text_tools::transform_unicode(&code_units(&input), mode, limit_output)
        .map_err(|e| JsError::new(&e))?;
    Ok(from_units(&out))
}

#[wasm_bindgen(js_name = transformText)]
pub fn transform_text(tool: &str, input: JsString, option: &str) -> Result<JsString, JsError> {
    if tool == "unicode" {
        return transform_unicode(input, option, true);
    }
    if input.length() > 2_000_000 {
        return Err(JsError::new("输入超过 2 MB，请缩小内容后重试。"));
    }
    if tool == "url" && !input.is_well_formed() {
        // encodeURIComponent rejects isolated surrogates. decodeURIComponent copies raw
        // UTF-16 code units and applies UTF-8 validation only to percent-encoded bytes.
        if option != "decode" {
            return Err(JsError::new("URI malformed"));
        }
        let result = devkit_text_tools::decode_url_utf16(&code_units(&input))
            .map_err(|e| JsError::new(&e))?;
        return Ok(from_units(&result));
    }
    // The generated UTF-8 binding applies the same USVString conversion as TextEncoder.
    let text = input.as_string().unwrap_or_default();
    devkit_text_tools::transform_for_workbench(tool, &text, option)
        .map(|s| JsString::from(s.as_str()))
        .map_err(|e| JsError::new(&e))
}
