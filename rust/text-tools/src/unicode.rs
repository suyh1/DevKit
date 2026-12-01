use super::{INPUT_LIMIT, OUTPUT_LIMIT};

const HEX: &[u8; 16] = b"0123456789abcdef";

/// Unicode escapes in the original editor address UTF-16 code units, including lone surrogates.
pub fn transform_unicode(
    input: &[u16],
    mode: &str,
    limit_output: bool,
) -> Result<Vec<u16>, String> {
    if input.len() > INPUT_LIMIT {
        return Err("输入超过 2 MB，请缩小内容后重试。".into());
    }
    if mode == "decode" {
        return decode(input);
    }
    let mut out = Vec::with_capacity(input.len());
    for &unit in input {
        if (0x20..=0x7e).contains(&unit) && unit != u16::from(b'\\') {
            out.push(unit);
        } else {
            out.extend([u16::from(b'\\'), u16::from(b'u')]);
            for shift in [12, 8, 4, 0] {
                out.push(u16::from(HEX[usize::from((unit >> shift) & 15)]));
            }
        }
        if limit_output && out.len() > OUTPUT_LIMIT {
            return Err("结果超过 4,000,000 字符，请缩小输入或生成数量。".into());
        }
    }
    Ok(out)
}

fn hex_digit(unit: u16) -> Option<u32> {
    char::from(u8::try_from(unit).ok()?).to_digit(16)
}

fn escape(input: &[u16]) -> Option<(u32, usize)> {
    if input.first() == Some(&u16::from(b'{')) {
        let mut value = 0;
        for (index, &unit) in input.iter().enumerate().skip(1).take(7) {
            if unit == u16::from(b'}') {
                return (index > 1 && value <= 0x10ffff).then_some((value, index + 1));
            }
            value = (value << 4) | hex_digit(unit)?;
        }
        None
    } else {
        let value = input
            .get(..4)?
            .iter()
            .try_fold(0, |n, &unit| hex_digit(unit).map(|digit| (n << 4) | digit))?;
        Some((value, 4))
    }
}

fn decode(input: &[u16]) -> Result<Vec<u16>, String> {
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if input[i] != u16::from(b'\\') || input.get(i + 1) != Some(&u16::from(b'u')) {
            out.push(input[i]);
            i += 1;
            continue;
        }
        let (value, consumed) =
            escape(&input[i + 2..]).ok_or_else(|| format!("位置 {i} 的 Unicode 转义无效。"))?;
        if let Ok(unit) = u16::try_from(value) {
            out.push(unit);
        } else {
            let pair = value - 0x10000;
            out.extend([0xd800 + (pair >> 10) as u16, 0xdc00 + (pair & 0x3ff) as u16]);
        }
        i += 2 + consumed;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_utf16_code_units_round_trip() {
        let units: Vec<u16> = (0..=u16::MAX).collect();
        let encoded = transform_unicode(&units, "encode", true).unwrap();
        assert_eq!(transform_unicode(&encoded, "decode", true).unwrap(), units);
    }
}
