export function decodeLogText(bytes, legacy = process.platform === 'win32') {
  const utf8 = new TextDecoder().decode(bytes);
  if (!legacy || !utf8.includes('�')) return utf8;
  try { return new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
  catch { return utf8; }
}
