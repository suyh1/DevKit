//! Development fixture runner for comparing raw UTF-16 input with the TypeScript original.
use std::io::{self, Read, Write};

fn main() -> io::Result<()> {
    let protocol = std::env::args().nth(1).ok_or(io::ErrorKind::InvalidInput)?;
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes)?;
    let (chunks, remainder) = bytes.as_chunks::<2>();
    if !remainder.is_empty() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let text: Vec<_> = chunks.iter().copied().map(u16::from_le_bytes).collect();
    io::stdout().write_all(devkit_clipboard_formats::check_text_utf16(&text, &protocol).as_bytes())
}
