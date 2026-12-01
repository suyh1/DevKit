use js_sys::JsString;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = transformText)]
pub fn transform_text(tool: &str, input: JsString, option: &str) -> Result<JsString, JsError> {
    if input.length() > 2_000_000 {
        return Err(JsError::new("输入超过 2 MB，请缩小内容后重试。"));
    }
    if tool == "url" && !input.is_well_formed() {
        // encodeURIComponent rejects isolated surrogates. decodeURIComponent copies raw
        // UTF-16 code units and applies UTF-8 validation only to percent-encoded bytes.
        if option != "decode" {
            return Err(JsError::new("URI malformed"));
        }
        let original: Vec<u16> = (0..input.length())
            .map(|i| input.char_code_at(i) as u16)
            .collect();
        let result =
            devkit_text_tools::decode_url_utf16(&original).map_err(|e| JsError::new(&e))?;
        let parts = js_sys::Array::<JsValue>::new();
        for chunk in result.chunks(8192) {
            parts.push(&JsString::from_char_code(chunk).into());
        }
        return Ok(parts.join(""));
    }
    // The generated UTF-8 binding applies the same USVString conversion as TextEncoder.
    let text = input.as_string().unwrap_or_default();
    devkit_text_tools::transform_for_workbench(tool, &text, option)
        .map(|s| JsString::from(s.as_str()))
        .map_err(|e| JsError::new(&e))
}
