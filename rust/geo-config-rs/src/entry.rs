//! Default features expose the rust-anything verification bridge. Native callers disable it.
use serde_json::Value;

#[cfg(feature = "scaffold")]
#[path = "lib.rs"]
mod bindings;
#[cfg(feature = "scaffold")]
pub use bindings::*;

#[cfg(not(feature = "scaffold"))]
pub mod js;
#[cfg(not(feature = "scaffold"))]
pub mod port;

/// Accept the original text as UTF-16, including unpaired surrogates.
pub fn geo_signature_utf16(input: &[u16], options: Value) -> Result<String, String> {
    port::geo_signature(js::utf16_string(input), options)
}

/// Object entries for clients which receive UTF-16 property names from a workspace.
pub type Utf16GeoOptions = indexmap::IndexMap<Vec<u16>, Value>;

/// All computational field names are ASCII. Keep representable keys when passing
/// values to the signature and validation routines.
pub fn utf8_options(options: &Utf16GeoOptions) -> Value {
    let fields = options
        .iter()
        .filter_map(|(k, v)| Some((String::from_utf16(k).ok()?, v.clone())));
    Value::Object(fields.collect())
}

pub fn validate_utf16_options(options: Utf16GeoOptions) -> Result<Utf16GeoOptions, String> {
    port::validate_geo_options(utf8_options(&options))?;
    let mut result: Utf16GeoOptions = port::DEFAULTS
        .iter()
        .map(|(key, value)| (key.encode_utf16().collect(), value.clone()))
        .collect();
    result.extend(options);
    result.sort_by_cached_key(|key, _| {
        String::from_utf16(key).map_or(u32::MAX, |name| port::array_index(&name))
    });
    Ok(result)
}

/// This development bridge reads JS keys as UTF-16 without replacing lone surrogates.
#[cfg(feature = "scaffold")]
#[napi_derive::napi(js_name = "isGeoOptionKey")]
pub fn is_geo_option_key(key: napi::JsString) -> napi::Result<bool> {
    let name = key.into_utf16()?.as_str();
    Ok(name.is_ok_and(|name| port::DEFAULTS.contains_key(&name)))
}
