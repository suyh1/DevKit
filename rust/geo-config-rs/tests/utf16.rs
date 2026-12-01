use geo_config_rs::{Utf16GeoOptions, geo_signature_utf16, utf8_options, validate_utf16_options};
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

#[test]
fn native_extension_keys_preserve_code_units_and_js_enumeration_order() {
    let mut options = Utf16GeoOptions::new();
    for (key, value) in [
        (vec![0xdfff], "low"),
        (vec![0xfffd], "replacement"),
        (vec![0xd800], "high"),
        ("mode".encode_utf16().collect(), "extract"),
        ("9".encode_utf16().collect(), "nine"),
        ("2".encode_utf16().collect(), "two"),
    ] {
        options.insert(key, json!(value));
    }
    let input = [0xd800];
    assert_eq!(
        geo_signature_utf16(&input, utf8_options(&options)).unwrap(),
        r#"["extract","\ud800","lon-lat","off"]"#
    );
    let validated = validate_utf16_options(options).unwrap();
    let keys: Vec<_> = validated.keys().map(Vec::as_slice).collect();
    assert_eq!(&keys[..2], &[&[50][..], &[57][..]]);
    assert_eq!(
        &keys[keys.len() - 3..],
        &[&[0xdfff][..], &[0xfffd][..], &[0xd800][..]]
    );
    assert_eq!(validated[&vec![0xd800]], json!("high"));
    assert_eq!(validated[&vec![0xdfff]], json!("low"));
    assert_eq!(validated[&vec![0xfffd]], json!("replacement"));
}

mod port_tests {
    use geo_config_rs::port::{geo_signature, validate_geo_options};
    use serde_json::json;

    #[test]
    fn precision_and_utf16_length() {
        let valid = json!({"decimals":"00000010","lon":"🙂".repeat(100)});
        assert!(validate_geo_options(valid).is_ok());
        let error = |options| validate_geo_options(options).unwrap_err();
        let multiple_errors = json!({"mode":"invalid","seconds":"9"});
        assert_eq!(error(multiple_errors), "经纬度选项 mode 无效。");
        assert_eq!(error(json!({"seconds":"０"})), "精度 seconds 超出范围。");
        assert_eq!(
            error(json!({"lat":"🙂".repeat(101)})),
            "坐标或半径输入过长。"
        );
    }

    #[test]
    fn signature_ignores_display_options() {
        let options = json!({"lon":"180","lat":"0","order":"lat-lon"});
        let result = geo_signature("unused".into(), options);
        assert_eq!(result.as_deref(), Ok(r#"["convert","180","0"]"#));
    }
}
