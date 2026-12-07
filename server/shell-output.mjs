const WIN_UTF8_PRELUDE = "$ProgressPreference='SilentlyContinue'; $OutputEncoding=[Console]::InputEncoding=[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)\n";

export function buildShellCommand(command, platform = process.platform) {
  const script = String(command ?? '');
  if (platform === 'win32') {
    return {
      bin: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', WIN_UTF8_PRELUDE + script],
    };
  }
  return { bin: '/bin/sh', args: ['-c', script] };
}

export function decodeShellOutput(input, platform = process.platform) {
  const buf = Array.isArray(input)
    ? Buffer.concat(input.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c))))
    : Buffer.isBuffer(input)
      ? input
      : Buffer.from(String(input ?? ''), 'utf8');
  if (!buf.length) return '';

  const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
  let fallbackDecoder;
  if (platform === 'win32') {
    try { fallbackDecoder = new TextDecoder('gb18030'); }
    catch { fallbackDecoder = new TextDecoder('utf-8'); }
  } else {
    fallbackDecoder = new TextDecoder('utf-8');
  }

  // Decode line by line so mixed UTF-8 (PowerShell/Node/Git) and OEM CP936/GB18030
  // (Windows native console tools like ping/cmd/tasklist) both decode cleanly.
  const lines = [];
  let start = 0;
  for (let i = 0; i <= buf.length; i++) {
    if (i === buf.length || buf[i] === 0x0a) {
      const slice = buf.subarray(start, i);
      try {
        lines.push(strictUtf8.decode(slice));
      } catch {
        lines.push(fallbackDecoder.decode(slice));
      }
      start = i + 1;
    }
  }
  return lines.join('\n').replace(/^\uFEFF/, '');
}
