declare global {
  interface Window { devkitDesktop?: {
    platform?: string;
    captureShortcut?: (enabled?:boolean)=>Promise<boolean>;
    onCaptured?: (listener:(value:{data?:Uint8Array<ArrayBuffer>;error?:string})=>void)=>()=>void;
    pinImage?: (bytes:Uint8Array)=>Promise<boolean>;
    captureRegion?: (mode?:'scroll') => Promise<Uint8Array<ArrayBuffer> | null>;
    openLanHost?: (address: string, module: 'jar' | 'nginx') => Promise<{ error?: string }>;
    lanHosts?: (action: string, value?: unknown) => Promise<{ data?: unknown; error?: string }>;
    saveText: (text: string, filename: string) => Promise<string>;
    saveFile?: (bytes: Uint8Array, filename: string) => Promise<string>;
    onCloseRequest: (listener: (intent: 'close' | 'reload' | 'choose' | 'restore', error?: string) => void) => () => void;
    answerClose: (allow: boolean) => void;
    closeSettings: (action: 'get' | 'set', value?: 'ask' | 'tray' | 'quit') => Promise<{ closeAction: 'ask' | 'tray' | 'quit' }>;
    chooseClose: (action: 'cancel' | 'tray' | 'quit', remember: boolean) => Promise<void>;
  } }
}

export async function captureRegion(): Promise<Blob | null> {
  if (!window.devkitDesktop?.captureRegion) throw Error('当前环境不支持框选屏幕，请使用系统截图后粘贴。');
  const bytes = await window.devkitDesktop.captureRegion();
  return bytes ? new Blob([bytes], { type: 'image/png' }) : null;
}

export function safeFilename(filename: string): string {
  const clean = filename.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
  const safe = reserved.test(clean) ? '_' + clean : clean || 'devkit';
  const extension = /\.[a-z0-9_-]{1,15}$/i.exec(safe)?.[0] || '';
  return safe.length > 180 ? safe.slice(0, 180 - extension.length).replace(/[. ]+$/, '') + extension : safe;
}

export async function saveBlob(blob: Blob, filename: string): Promise<string> {
  if (!window.devkitDesktop?.saveFile) return downloadBlob(blob, filename);
  if (blob.size > 128 * 1024 * 1024) throw new Error('单个导出文件最多 128 MiB。');
  return window.devkitDesktop.saveFile(new Uint8Array(await blob.arrayBuffer()), safeFilename(filename));
}
export async function saveText(text: string, filename: string, notify?: (message: string, kind: 'info' | 'success') => void): Promise<string> {
  const message = window.devkitDesktop
    ? await window.devkitDesktop.saveText(text, safeFilename(filename))
    : downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename);
  notify?.(message, message === '已取消保存' ? 'info' : 'success');
  return message;
}

export function downloadBlob(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = safeFilename(filename); anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return `已请求浏览器下载 ${anchor.download}`;
}

export async function readText(file: File, { maxBytes = 8_000_000, maxCharacters = 2_000_000 } = {}): Promise<{ text: string; encoding: string }> {
  if (file.size > maxBytes) throw new Error(`请选择不超过 ${maxBytes / 1_000_000} MB 的文本文件。`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  else if (bytes.includes(0)) throw new Error('文件包含二进制内容，请选择 UTF-8 或带 BOM 的 UTF-16 文本。');
  let text: string;
  try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new Error('无法读取文件编码，请先转换为 UTF-8 或带 BOM 的 UTF-16。'); }
  if (text.length > maxCharacters) throw new Error(`文本超过 ${maxCharacters.toLocaleString('en-US')} 字符限制。`);
  return { text, encoding: encoding.toUpperCase() };
}
