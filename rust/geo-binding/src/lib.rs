use geo_config_rs::port::{signature_fields, validate_geo_options};
use js_sys::{Array, Error, JSON, JsString, Reflect};
use serde_json::{Map, Value};
use wasm_bindgen::prelude::*;

/// Validate only known fields; the host returns the original snapshot, retaining
/// opaque extensions. String conversion preserves UTF-16 length, including lone
/// surrogates (which are never valid enumerated choices).
#[wasm_bindgen(js_name = checkOptions)]
pub fn check_options(options: &JsValue, keys: &Array) -> Result<(), JsValue> {
    let mut known = Map::new();
    for key in keys.iter() {
        let value = Reflect::get(options, &key)?;
        let name = key
            .as_string()
            .ok_or_else(|| Error::new("Invalid settings catalog"))?;
        known.insert(name, value.as_string().map_or(Value::Null, Value::String));
    }
    validate_geo_options(Value::Object(known))
        .map(|_| ())
        .map_err(|message| Error::new(&message).into())
}

#[wasm_bindgen(js_name = cacheSignature)]
pub fn cache_signature(input: JsValue, options: &JsValue) -> Result<JsString, JsValue> {
    let mode = Reflect::get(options, &"mode".into())?;
    let fields = Array::new();
    for key in signature_fields(mode.as_string().as_deref()) {
        let value = if key.is_empty() {
            input.clone()
        } else {
            Reflect::get(options, &JsValue::from_str(key))?
        };
        fields.push(&value);
    }
    // Preserve raw UTF-16, JSON hooks and JS numeric formatting across platforms.
    JSON::stringify(&fields)
}
