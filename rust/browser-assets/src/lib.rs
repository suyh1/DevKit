use indexmap::IndexSet;
use serde::Deserialize;
use serde_json::value::RawValue;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    file: String,
    #[serde(default)]
    assets: Vec<String>,
    #[serde(default)]
    css: Vec<String>,
    #[serde(default)]
    imports: Vec<String>,
    #[serde(default)]
    dynamic_imports: Vec<String>,
}

/// File names in the original Vite traversal order, relative to the build root.
pub fn public_files(manifest: &[u8], page: &str) -> Result<Vec<String>, String> {
    let entries: HashMap<String, &RawValue> =
        serde_json::from_slice(manifest).map_err(|e| format!("无效的共享网页构建清单：{e}"))?;
    let root = entries
        .get(page)
        .ok_or("缺少共享网页构建，请先构建应用。")?;
    let mut pending = vec![root];
    let mut files = IndexSet::new();
    while let Some(raw) = pending.pop() {
        let entry: Entry =
            serde_json::from_str(raw.get()).map_err(|e| format!("无效的共享网页构建条目：{e}"))?;
        if !files.insert(entry.file) {
            continue;
        }
        files.extend(entry.css.into_iter().chain(entry.assets));
        pending.extend(
            entry
                .imports
                .iter()
                .chain(&entry.dynamic_imports)
                .rev()
                .filter_map(|key| entries.get(key)),
        );
    }
    files.shift_remove(page);
    Ok(files.into_iter().collect())
}

/// Browser host's case-sensitive MIME table. The caller supplies the extension
/// without its leading dot; unknown extensions (including wasm) stay binary.
pub fn content_type(extension: &str) -> &'static str {
    match extension {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_only_the_requested_pages_imports_in_browser_order() {
        let manifest = br#"{
            "portal.html":{"file":"portal.html","css":["s.css"],"assets":["logo.svg"],"imports":["a","same","absent"],"dynamicImports":["b"]},
            "a":{"file":"a.js","assets":["logo.svg"],"imports":["portal.html"]},
            "same":{"file":"a.js","assets":["ignored.png"]},
            "b":{"file":"b.js","imports":["a"]},
            "transfer.html":{"file":"transfer.js","css":["t.css"]},
            "unused":null
        }"#;
        assert_eq!(
            public_files(manifest, "portal.html").unwrap(),
            ["s.css", "logo.svg", "a.js", "b.js"]
        );
        assert_eq!(
            public_files(manifest, "transfer.html").unwrap(),
            ["transfer.js", "t.css"]
        );
        assert_eq!(
            public_files(manifest, "missing").unwrap_err(),
            "缺少共享网页构建，请先构建应用。"
        );
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = publicFiles)]
pub fn wasm_public_files(
    manifest: &[u8],
    page: &str,
) -> Result<Vec<String>, wasm_bindgen::JsError> {
    public_files(manifest, page).map_err(|message| wasm_bindgen::JsError::new(&message))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = assetContentType)]
pub fn wasm_content_type(extension: &str) -> String {
    content_type(extension).into()
}
