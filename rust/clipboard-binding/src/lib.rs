use devkit_clipboard_formats::check_text_utf16;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = checkClipboardText)]
pub fn check_clipboard_text(units: &[u16], protocol: &str) -> String {
    check_text_utf16(units, protocol).to_owned()
}
