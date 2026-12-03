//! Native text transforms for the DevKit workbench.
#![forbid(unsafe_code)]

mod radix;
mod unicode;
pub use radix::convert_radix;
pub use unicode::transform_unicode;

use base64::engine::general_purpose::{GeneralPurpose, NO_PAD, STANDARD};
use base64::{Engine, alphabet};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha384, Sha512};

const INPUT_LIMIT: usize = 2_000_000;
const OUTPUT_LIMIT: usize = 4_000_000;
const INVALID_BASE64: &str = "Failed to execute 'atob' on 'WorkerGlobalScope': The string to be decoded is not correctly encoded.";
const NON_LATIN1: &str = "Failed to execute 'atob' on 'WorkerGlobalScope': The string to be decoded contains characters outside of the Latin1 range.";
const INVALID_TEXT: &str =
    "Failed to execute 'decode' on 'TextDecoder': The encoded data was not valid.";
const INVALID_URI: &str = "URI malformed";

fn exceeds_utf16_limit(text: &str, limit: usize) -> bool {
    text.len() > limit && text.encode_utf16().nth(limit).is_some()
}

/// Implements the text modes of base64, url and hash in src/tools.ts.
pub fn transform(tool: &str, input: &str, option: &str) -> Result<String, String> {
    if exceeds_utf16_limit(input, INPUT_LIMIT) {
        return Err("输入超过 2 MB，请缩小内容后重试。".into());
    }
    match (tool, option) {
        ("base64", "decode") => decode_base64(input),
        ("base64", _) => Ok(STANDARD.encode(input)),
        ("url", "decode") => decode_url(input),
        ("url", _) => Ok(encode_url(input)),
        ("hash", "" | "SHA-256") => Ok(format!("{:x}", Sha256::digest(input))),
        ("hash", "SHA-1") => Ok(format!("{:x}", Sha1::digest(input))),
        ("hash", "SHA-384") => Ok(format!("{:x}", Sha384::digest(input))),
        ("hash", "SHA-512") => Ok(format!("{:x}", Sha512::digest(input))),
        ("hash", _) => Err("不支持的哈希算法。".into()),
        _ => Err("不支持的文本工具。".into()),
    }
}

/// Applies the additional text output limit used by src/tool.worker.ts.
pub fn transform_for_workbench(tool: &str, input: &str, option: &str) -> Result<String, String> {
    let output = transform(tool, input, option)?;
    if exceeds_utf16_limit(&output, OUTPUT_LIMIT) {
        return Err("结果超过 4,000,000 字符，请缩小输入或生成数量。".into());
    }
    Ok(output)
}

fn decode_base64(input: &str) -> Result<String, String> {
    // ECMAScript includes BOM in whitespace and excludes U+0085 NEXT LINE.
    let clean: String = input
        .chars()
        .filter(|&c| c == '\u{85}' || !(c.is_whitespace() || c == '\u{feff}'))
        .collect();
    if clean.chars().any(|c| c > '\u{ff}') {
        return Err(NON_LATIN1.into());
    }
    // Forgiving-base64 accepts omitted padding and unused trailing bits.
    // Padding, when supplied, must complete a four-character group exactly.
    let data = if clean.len().is_multiple_of(4) {
        clean
            .strip_suffix("==")
            .or_else(|| clean.strip_suffix('='))
            .unwrap_or(&clean)
    } else {
        &clean
    };
    let decoder = GeneralPurpose::new(
        &alphabet::STANDARD,
        NO_PAD.with_decode_allow_trailing_bits(true),
    );
    let bytes = decoder.decode(data).map_err(|_| INVALID_BASE64)?;
    let mut text = String::from_utf8(bytes).map_err(|_| INVALID_TEXT)?;
    if text.starts_with('\u{feff}') {
        text.drain(..'\u{feff}'.len_utf8());
    }
    Ok(text)
}

fn encode_url(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut output = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            output.push(char::from(byte));
        } else {
            output.push('%');
            output.push(char::from(HEX[usize::from(byte >> 4)]));
            output.push(char::from(HEX[usize::from(byte & 15)]));
        }
    }
    output
}

fn decode_url(input: &str) -> Result<String, String> {
    let mut output = Vec::with_capacity(input.len());
    let mut bytes = input.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let mut nibble = || {
                bytes
                    .next()
                    .and_then(|n| char::from(n).to_digit(16))
                    .ok_or(INVALID_URI)
            };
            output.push(((nibble()? << 4) | nibble()?) as u8);
        } else {
            output.push(byte);
        }
    }
    String::from_utf8(output).map_err(|_| INVALID_URI.into())
}

/// JavaScript URI decoding preserves unescaped UTF-16 units, including isolated surrogates.
pub fn decode_url_utf16(input: &[u16]) -> Result<Vec<u16>, String> {
    let mut output = Vec::with_capacity(input.len());
    let mut index = 0;
    while index < input.len() {
        if input[index] != u16::from(b'%') {
            output.push(input[index]);
            index += 1;
            continue;
        }
        let mut bytes = Vec::new();
        while input.get(index) == Some(&u16::from(b'%')) {
            let hex = |delta: usize| {
                input
                    .get(index + delta)
                    .and_then(|&unit| u8::try_from(unit).ok())
                    .and_then(|byte| char::from(byte).to_digit(16))
                    .ok_or(INVALID_URI)
            };
            bytes.push(((hex(1)? << 4) | hex(2)?) as u8);
            index += 3;
        }
        output.extend(
            std::str::from_utf8(&bytes)
                .map_err(|_| INVALID_URI)?
                .encode_utf16(),
        );
    }
    Ok(output)
}
