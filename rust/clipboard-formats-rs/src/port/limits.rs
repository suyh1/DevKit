//! Clipboard payload limits shared by the desktop and web clients.
#![forbid(unsafe_code)]

pub const DESKTOP_TEXT_LIMIT: usize = 4 * 1024 * 1024;
pub const GATEWAY_TEXT_LIMIT: usize = 256 * 1024;
pub const BITMAP_LIMIT: usize = 40 * 1024 * 1024;
pub const TRANSFER_LIMIT: usize = 128 * 1024 * 1024;

const DESKTOP_ERROR: &str = "VNC 文本最多 4 MiB。";
const UTF8_ERROR: &str = "网关的 UTF-8 剪贴板缓冲区最多 256 KiB（含结束符）。";
const UTF16_ERROR: &str = "RDP 文本转换为 UTF-16 后超过 256 KiB，请分段粘贴或作为文件发送。";

fn check_lengths(
    utf8_bytes: usize,
    utf16_units: impl FnOnce() -> usize,
    protocol: &str,
) -> &'static str {
    if protocol == "desktop-vnc" {
        if utf8_bytes > DESKTOP_TEXT_LIMIT {
            DESKTOP_ERROR
        } else {
            ""
        }
    } else if utf8_bytes >= GATEWAY_TEXT_LIMIT {
        UTF8_ERROR
    } else if protocol == "web-rdp" && utf16_units() >= GATEWAY_TEXT_LIMIT / 2 {
        UTF16_ERROR
    } else {
        ""
    }
}

/// Checks native UTF-8 clipboard text. Gateway protocols reserve space for their terminator.
pub fn check_text_str(text: &str, protocol: &str) -> &'static str {
    check_lengths(text.len(), || text.encode_utf16().count(), protocol)
}

/// Checks raw UTF-16 from a browser or OS clipboard. TextEncoder replaces unpaired surrogates.
pub fn check_text_utf16(text: &[u16], protocol: &str) -> &'static str {
    let bytes = char::decode_utf16(text.iter().copied())
        .map(|decoded| decoded.unwrap_or(char::REPLACEMENT_CHARACTER).len_utf8())
        .fold(0usize, usize::saturating_add);
    check_lengths(bytes, || text.len(), protocol)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_checks_utf8_bytes_without_a_terminator() {
        let exact = "😀".repeat(DESKTOP_TEXT_LIMIT / 4);
        assert_eq!(check_text_str(&exact, "desktop-vnc"), "");
        assert_eq!(check_text_str(&(exact + "x"), "desktop-vnc"), DESKTOP_ERROR);
    }

    #[test]
    fn gateway_checks_utf8_first_and_reserves_one_byte() {
        let exact = "界".repeat((GATEWAY_TEXT_LIMIT - 1) / 3);
        assert_eq!(check_text_str(&exact, "web-vnc"), "");
        assert_eq!(check_text_str(&exact, "web-rdp"), "");
        let over = exact + "x";
        for protocol in ["web-vnc", "web-rdp", "unknown"] {
            assert_eq!(check_text_str(&over, protocol), UTF8_ERROR);
        }
        assert_eq!(
            check_text_str(&"a".repeat(GATEWAY_TEXT_LIMIT), "web-rdp"),
            UTF8_ERROR
        );
    }

    #[test]
    fn rdp_counts_utf16_code_units_including_the_terminator() {
        let exact = "a".repeat(GATEWAY_TEXT_LIMIT / 2 - 3) + "😀";
        assert_eq!(check_text_str(&exact, "web-rdp"), "");
        let over = exact + "\0";
        assert_eq!(check_text_str(&over, "web-rdp"), UTF16_ERROR);
        assert_eq!(check_text_str(&over, "web-vnc"), "");
        assert_eq!(
            check_text_utf16(&over.encode_utf16().collect::<Vec<_>>(), "web-rdp"),
            UTF16_ERROR
        );
    }

    #[test]
    fn unpaired_surrogates_take_three_utf8_bytes_and_one_utf16_unit() {
        let mut raw = vec![0xd800; (GATEWAY_TEXT_LIMIT - 1) / 3];
        assert_eq!(check_text_utf16(&raw, "web-rdp"), "");
        raw.push(0x20);
        assert_eq!(check_text_utf16(&raw, "web-rdp"), UTF8_ERROR);
    }
}
