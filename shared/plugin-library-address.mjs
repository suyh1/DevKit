// Validate the spelling before URL parsing, which accepts abbreviated and octal IPv4.
export function isPluginLibraryIPv4(value) {
  if (typeof value !== 'string' || value.length > 15 || value === '') return false;
  const parts = value.split('.');
  if (parts.length !== 4 || !parts.every(part => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return false;
  const [a, b] = parts.map(Number);
  return value === '127.0.0.1' || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function normalizePluginLibraryAddress(value) {
  if (typeof value !== 'string' || value.length > 128 || /[\r\n]/.test(value)) return;
  const match = /^(?:http:\/\/)?(localhost|[\d.]{7,15}):([1-9]\d{0,4})\/?$/i.exec(value.trim());
  if (!match || Number(match[2]) > 65535) return;
  const host = match[1].toLowerCase() === 'localhost' ? '127.0.0.1' : match[1];
  if (isPluginLibraryIPv4(host)) return 'http://' + host + ':' + match[2];
}
