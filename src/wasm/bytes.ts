// Vite embeds this local asset in its lazy chunk so file, custom-protocol and
// offline HTTP clients all load exactly the bytes shipped with the application.
export function embeddedWasm(url: string): Uint8Array<ArrayBuffer> {
  const offset = url.indexOf(',');
  if (offset < 0 || !url.slice(0, offset).endsWith(';base64')) throw Error('本地 Rust 模块资源无效');
  const raw = atob(url.slice(offset + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
