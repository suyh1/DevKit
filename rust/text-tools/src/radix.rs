use num_bigint::BigUint;

// The browser accepts numeric option spellings such as "2e0".
fn supported_base(value: f64) -> Result<u32, String> {
    match value {
        2.0 => Ok(2),
        8.0 => Ok(8),
        10.0 => Ok(10),
        16.0 => Ok(16),
        _ => Err("仅支持 2、8、10、16 进制。".into()),
    }
}

pub fn convert_radix(input: &str, from: f64, to: f64) -> Result<String, String> {
    if super::exceeds_utf16_limit(input, super::INPUT_LIMIT) {
        return Err("输入超过 2 MB，请缩小内容后重试。".into());
    }
    let from = supported_base(from)?;
    let to = supported_base(to)?;
    let text =
        input.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}');
    let negative = text.starts_with('-');
    let unsigned = text.strip_prefix(['-', '+']).unwrap_or(text);
    let digits = match (from, unsigned.as_bytes()) {
        (2, [b'0', b'b' | b'B', ..])
        | (8, [b'0', b'o' | b'O', ..])
        | (16, [b'0', b'x' | b'X', ..]) => &unsigned[2..],
        _ => unsigned,
    };
    if super::exceeds_utf16_limit(digits, 4096) {
        return Err("数字最多支持 4096 位。".into());
    }
    let invalid = || format!("请输入有效的 {from} 进制整数。");
    // BigUint also accepts a '+' and underscores; only the original digit alphabet is valid.
    if !digits.bytes().all(|b| char::from(b).is_digit(from)) {
        return Err(invalid());
    }
    let number = BigUint::parse_bytes(digits.as_bytes(), from).ok_or_else(invalid)?;
    let mut output = number.to_str_radix(to);
    if negative && number.bits() != 0 {
        output.insert(0, '-');
    }
    Ok(output)
}
