//! Temporary rust-anything entry point for the original checkText export.
#![forbid(unsafe_code)]

pub mod limits;

pub fn check_text(text: String, protocol: String) -> Result<String, String> {
    Ok(limits::check_text_str(&text, &protocol).into())
}
