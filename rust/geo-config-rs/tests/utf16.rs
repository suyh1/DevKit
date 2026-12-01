use geo_config_rs::geo_signature_utf16;
use serde_json::json;

#[test]
fn native_utf16_input_preserves_unpaired_code_units() {
    let input = [0xd800, 0x0022, 0xdc00, 0xd83d, 0xde42];
    let signature = geo_signature_utf16(&input, json!({"mode":"extract"}));
    assert_eq!(
        signature.as_deref(),
        Ok(r#"["extract","\ud800\"\udc00🙂","lon-lat","off"]"#)
    );
}
