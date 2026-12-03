//! Native text transforms for the DevKit workbench.
#![forbid(unsafe_code)]

mod diff_regex;
mod extra;
mod geo_visual_file;
mod radix;
mod unicode;
pub use diff_regex::{DiffOp, RegexMatch, diff_lines, replace_regex, run_regex, unified_diff};
pub use extra::{
    analyze_text_stats, check_semver, compute_hmac, csv_to_json, decode_jwt, inspect_url,
    lookup_http_status, parse_ulid, transform_chmod, transform_html, transform_ipv4,
    transform_json, transform_json_lines, transform_query_string, transform_text_case,
    transform_timestamp,
};
pub use geo_visual_file::{
    analyze_logs, compute_totp, convert_coords, convert_css_unit, format_css_flex,
    format_motion_shadow, format_sql, format_xml, generate_passwords, generate_uuids,
    inspect_cron, inspect_file_signature, inspect_http_raw, json_to_types, parse_snowflake,
    scan_secrets, transform_env_properties, transform_geo, transform_markdown_table,
};
pub use radix::convert_radix;
pub use unicode::transform_unicode;

pub fn encode_base64_bytes(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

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
        ("json", mode) => transform_json(input, mode),
        ("json-lines", mode) => transform_json_lines(input, mode),
        ("csv-json", "tab") => csv_to_json(input, '\t'),
        ("csv-json", _) => csv_to_json(input, ','),
        ("html", mode) => Ok(transform_html(input, mode)),
        ("jwt", _) => decode_jwt(input),
        ("hmac", opt) => {
            let (algo, key) = opt.split_once(':').unwrap_or(("SHA-256", opt));
            compute_hmac(input, key, algo)
        }
        ("timestamp", unit) => transform_timestamp(input, unit),
        ("text", mode) => Ok(transform_text_case(input, mode)),
        ("text-stats", _) => Ok(analyze_text_stats(input)),
        ("url-inspect", _) => inspect_url(input),
        ("query-string", mode) => transform_query_string(input, mode),
        ("chmod", _) => transform_chmod(input),
        ("ipv4", _) => transform_ipv4(input),
        ("http-status", _) => lookup_http_status(input),
        ("ulid", _) => parse_ulid(input),
        ("semver", _) => check_semver(input),
        ("geo-coordinates", _) => transform_geo(input),
        ("coord-convert", mode) => convert_coords(input, mode),
        ("css-unit", _) => convert_css_unit(input),
        ("css-flex", mode) => Ok(format_css_flex(input, mode)),
        ("css-motion-shadow", mode) => Ok(format_motion_shadow(input, mode)),
        ("file-signature", _) => inspect_file_signature(input),
        ("log-analyze", _) => analyze_logs(input),
        ("secret-scan", "redact") => Ok(scan_secrets(input, true)),
        ("secret-scan", _) => Ok(scan_secrets(input, false)),
        ("sql", _) => format_sql(input),
        ("xml", "compact") => format_xml(input, true),
        ("xml", _) => format_xml(input, false),
        ("env", mode) | ("properties", mode) => transform_env_properties(input, mode),
        ("markdown-table", mode) => transform_markdown_table(input, mode),
        ("json-code", lang) => json_to_types(input, lang),
        ("uuid", ver) => generate_uuids(input, ver),
        ("password", mode) => generate_passwords(input, mode),
        ("cron", _) => inspect_cron(input),
        ("snowflake", epoch) => parse_snowflake(input, epoch),
        ("otp-debug", _) => compute_totp(input),
        ("http-raw", _) => inspect_http_raw(input),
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
