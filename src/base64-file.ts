export function base64File(value: string) {
  const input = value.trim();
  const prefix = /^data:([^,]*);base64,/i.exec(input);
  const body = input.slice(prefix?.[0].length ?? 0).replace(/\s+/g, '');
  if (!body || body.length % 4 === 1 || /=[^=]|={3}/.test(body)) throw Error('无效的 Base64 数据');
  const bytes = Math.floor(body.replace(/=+$/, '').length * 3 / 4);
  if (bytes > 16_000_000) throw Error('解码后的文件上限 16 MB');
  const buffer = new Uint8Array(bytes);
  let cursor = 0;
  for (let at = 0; at < body.length; at += 65536) {
    const raw = atob(body.slice(at, at + 65536));
    for (let i = 0; i < raw.length; i++) buffer[cursor++] = raw.charCodeAt(i);
  }
  return new Blob([buffer], { type: prefix?.[1] || 'application/octet-stream' });
}
