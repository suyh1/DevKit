//! Default features expose the rust-anything verification bridge. Native callers disable it.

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
pub fn geo_signature_utf16(input: &[u16], options: serde_json::Value) -> Result<String, String> {
    port::geo_signature(js::utf16_string(input), options)
}
