use wasm_bindgen::prelude::*;

/// The host passes registry IDs only. All markup, text, and SVG originate in the Rust registry.
#[wasm_bindgen(js_name = renderSharedCard)]
pub fn render_shared_card(visible: Vec<String>, pinned: bool, apple: bool, search: bool) -> String {
    let ids: Vec<_> = visible.iter().map(String::as_str).collect();
    devkit_ui_home::shared_card_contents(&ids, pinned, apple, search)
}

#[wasm_bindgen(js_name = skeletonLayouts)]
pub fn skeleton_layouts() -> String {
    devkit_ui_home::skeleton_layouts()
}
