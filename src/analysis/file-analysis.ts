import { comparePath, comparisonCsv, type ArchivePath } from './archive-comparison';
import { largeReport, largeReports } from './large-reports';
import { csv, type Opt } from './tabular';
import { inspectBinaryStruct } from './binary-struct';
import { lineCounts } from '../line-counts';
export type FileReport = {
  /** Opaque, transient data interpreted only by the providing plugin. */
  details?: unknown;
  summary: string;
  certificate?: { index:number; count:number; checkedAt:number; host:string; match:boolean; pem:boolean };
  rows: string;
  logs?: import('./log-details').LogDetails;
  recordCount?: number;
  data?: string;
  ext?: string;
  blob?: Blob;
  choices?: string[];
  columnNames?: string[];
  sourceText?: string;
  archive?: ArchivePath[];
  bytesSource?: Blob;
  signature?: {mime?:string;ext?:string;prefix:Uint8Array};
  structure?: {template:string;format:string;fields:import('./binary-struct').FieldRow[]};
  repair?: {original:string; encoding:string;sourceLength:number;outputLength:number;crlf:number;lf:number;cr:number};
};
export type ArchiveEntry = { name: string; size: number; packed: number; crc: number };
function directoryEnd(bytes: ArrayBuffer) {
  const v = new DataView(bytes);
  let e = bytes.byteLength - 22;
  for (; e >= Math.max(0, bytes.byteLength - 65557); e--)
    if (v.getUint32(e, true) === 0x06054b50 && e + 22 + v.getUint16(e + 20, true) === bytes.byteLength) break;
  if (e < 0 || e < bytes.byteLength - 65557 || v.getUint32(e, true) !== 0x06054b50)
    throw Error('没有有效的 ZIP 中央目录');
  const count = v.getUint16(e + 10, true);
  if (count === 65535 || v.getUint16(e + 4, true) !== 0) throw Error('暂不支持 ZIP64 或分卷归档');
  return { e, count, offset: v.getUint32(e + 16, true) };
}
export function archiveEntries(bytes: ArrayBuffer, start = 0) {
  const { e, count, offset } = directoryEnd(bytes);
  let at = offset - start;
  if (at < 0 || at > e) throw Error('中央目录偏移无效');
  const v = new DataView(bytes), data = new Uint8Array(bytes), entries: ArchiveEntry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > e || v.getUint32(at, true) !== 0x02014b50) throw Error('中央目录损坏');
    const len = v.getUint16(at + 28, true),
      extra = v.getUint16(at + 30, true),
      comment = v.getUint16(at + 32, true),
      end = at + 46 + len;
    if (end + extra + comment > e) throw Error('目录项超出文件范围');
    const name = decoder.decode(data.subarray(at + 46, end));
    if (!name.endsWith('/'))
      entries.push({
        name,
        crc: v.getUint32(at + 16, true),
        packed: v.getUint32(at + 20, true),
        size: v.getUint32(at + 24, true),
      });
    at = end + extra + comment;
  }
  return entries;
}
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
async function readDirectory(file: File) {
  const start = Math.max(0, file.size - 65557);
  const tail = await file.slice(start).arrayBuffer();
  const { offset, e } = directoryEnd(tail);
  if (offset > start + e) throw Error('中央目录偏移无效');
  return start <= offset ? archiveEntries(tail, start) : archiveEntries(await file.slice(offset).arrayBuffer(), offset);
}
async function zip(file: File, right?: File): Promise<FileReport> {
  const a = await readDirectory(file);
  function groups(entries: ArchiveEntry[], base: boolean) {
    const result = new Map<string, ArchiveEntry[]>();
    for (const e of entries) {
      const key = base ? e.name.split('/').at(-1)! : e.name;
      const group = result.get(key) ?? [];
      group.push(e);
      result.set(key, group);
    }
    return result;
  }
  const names = groups(a, true),
    manifest = a.find((e) => e.name.toUpperCase() === 'META-INF/MANIFEST.MF');
  const summary = a.length + ' 个文件 · 展开后 ' + a.reduce((s, x) => s + x.size, 0).toLocaleString() + ' 字节';
  if (!right)
    return {
      summary,
      rows: csv([
        ['路径', '字节', '压缩字节', 'CRC32', '分类', '同名文件数'],
        ...a.map((e) => [
          e.name,
          e.size,
          e.packed,
          e.crc.toString(16).padStart(8, '0'),
          e === manifest ? 'Manifest' : '资源',
          names.get(e.name.split('/').at(-1)!)!.length,
        ]),
      ]),
    };
  const left = groups(a, false), b = groups(await readDirectory(right), false);
  const archive = Array.from(new Set([...left.keys(), ...b.keys()]), (path) =>
    comparePath(path, left.get(path) ?? [], b.get(path) ?? []));
  // Keep the original diff CSV in archive order. The view can additionally
  // show unchanged files, both CRCs and the reason for a zero-byte change.
  const changes = archive.filter(item => item.state !== '相同');
  return {
    summary: changes.length + ' 项差异 · 按路径、大小和 CRC32 比较，重复路径不自动配对',
    rows: comparisonCsv(changes), archive,
  };
}
export function certificateBlocks(text: string) {
  return text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
}

export async function analyzeFile(id: string, file: File, o: Opt, right?: File): Promise<FileReport> {
  if (file.size > 128 * 1024 * 1024 || (right?.size ?? 0) > 128 * 1024 * 1024)
    throw Error('单个文件上限 128 MiB');
  if (largeReports.has(id)) return largeReport(id, file, right, o);
  if (id === 'zip-inventory') return zip(file, right);
  if (id === 'file-signature') {
    const { fileTypeFromBlob } = await import('file-type');
    const raw = new Uint8Array(await file.slice(0, 256).arrayBuffer());
    let failed = false;
    const type = await fileTypeFromBlob(file).catch(() => { failed = true; return undefined; });
    const ext = file.name.lastIndexOf('.') > 0 ? file.name.split('.').at(-1)?.toLowerCase() : '',
      aliases: Record<string, string[]> = {
        jpg: ['jpeg', 'jfif'],
        tif: ['tiff'],
        zip: ['jar', 'war', 'ear'],
        exe: ['dll'],
      };
    return {
      signature:{ext:type?.ext,mime:type?.mime,prefix:raw},
      summary: type
        ? type.mime +
          ' · ' +
          (!ext ? '无扩展名' : ext === type.ext || aliases[type.ext]?.includes(ext) ? '扩展名匹配' : '扩展名与签名不符')
        : failed ? '无法解析签名，文件可能不完整' : '未识别签名',
      rows: csv([
        ['偏移', '十六进制（前 256 字节）'],
        ...Array.from({ length: Math.ceil(Math.min(raw.length, 256) / 16) }, (_, i) => [
          i * 16,
          hex(raw.slice(i * 16, i * 16 + 16)),
        ]),
      ]),
    };
  }
  const bytes = await file.arrayBuffer(), raw = new Uint8Array(bytes);
  if (id === 'encoding-repair') {
    const bom =
      raw[0] === 255 && raw[1] === 254
        ? 'utf-16le'
        : raw[0] === 254 && raw[1] === 255
          ? 'utf-16be'
          : raw[0] === 239 && raw[1] === 187 && raw[2] === 191
            ? 'utf-8'
            : '';
    let encoding = o.encoding || 'auto', decoded: string | undefined;
    if (encoding === 'auto') {
      encoding = bom || 'utf-8';
      if (!bom)
        try {
          decoded = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        } catch {
          encoding = 'gb18030';
        }
    }
    let text = decoded ?? new TextDecoder(encoding).decode(raw);
    const original=text.slice(0,20000),sourceLength=text.length;
    if (o.repair === 'gbk') {
      const { default: iconv } = await import('iconv-lite');
      const recovered = iconv.encode(text, 'gb18030');
      if (iconv.decode(recovered, 'gb18030') !== text) throw Error('文本无法无损还原为 GB18030 字节');
      text = new TextDecoder('utf-8', { fatal: true }).decode(recovered);
    }
    if (o.repair === 'latin1') {
      if (Array.from(text).some((c) => c.charCodeAt(0) > 255))
        throw Error('文本含无法还原为 Latin-1 字节的字符');
      text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    }
    const { crlf, lf, cr } = lineCounts(text).lineEndings;
    const replacement = text.indexOf('\uFFFD');
    const dest = o.dest || 'utf-8';
    let out: Uint8Array<ArrayBuffer>;
    if (dest === 'utf-8') out = new TextEncoder().encode(text);
    else if (dest === 'gb18030') {
      const { default: iconv } = await import('iconv-lite');
      out = new Uint8Array(iconv.encode(text, 'gb18030'));
    } else {
      out = new Uint8Array(2 + 2 * text.length);
      const view = new DataView(out.buffer),
        le = dest === 'utf-16le';
      view.setUint16(0, 0xfeff, le);
      for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), le);
    }
    return {
      summary:
        encoding.toUpperCase() +
        ' · BOM ' +
        (bom || '无') +
        (replacement >= 0 ? ' · 含替代字符，部分原文可能已丢失' : ''),
      rows: csv([
        ['检查', '结果'],
        ['前 64 字节', hex(raw.slice(0, 64))],
        ['CRLF', crlf], ['LF', lf], ['CR', cr],
        ...(replacement < 0 ? [] : [['首个替代符位置（UTF-16，从 1 开始）', replacement + 1]]),
      ]),
      repair:{original,encoding,sourceLength,outputLength:text.length,crlf,lf,cr},
      sourceText: text.slice(0, 20000),
      blob: new Blob([out]),
      ext: 'txt',
    };
  }
  if (id === 'cert-inspect') {
    await import('reflect-metadata');
    const { X509Certificate, SubjectAlternativeNameExtension } = await import('@peculiar/x509');
    const certificates = certificateBlocks(new TextDecoder().decode(raw));
    const count = certificates?.length ?? 1;
    const index = Number(o.certificateIndex?.trim() || 1);
    if (!Number.isInteger(index) || index < 1 || index > count) throw Error('证书序号需在 1 到 ' + count + ' 之间');
    const cert = new X509Certificate(certificates?.[index - 1] ?? bytes),
      sans = cert.getExtension(SubjectAlternativeNameExtension)?.names.items ?? [];
    function normalize(value: string) {
      const text = value.trim().toLowerCase().replace(/\.$/, '');
      if (!text || /[/?#@\s]/.test(text)) return '';
      try {
        return new URL('https://' + (text.includes(':') && !text.startsWith('[') ? '[' + text + ']' : text)).hostname;
      } catch { return ''; }
    }
    const host = normalize(o.host ?? '');
    if (o.host?.trim() && !host) throw Error('请输入要核对的域名或 IP 地址，不含协议、路径或端口');
    const match = sans.some((s) => {
        const n = s.value.startsWith('*.') ? '*.' + normalize(s.value.slice(2)) : normalize(s.value);
        return (
          ['dns', 'ip'].includes(s.type.toLowerCase()) &&
          (n === host ||
            (n.startsWith('*.') &&
              host.split('.').length === n.split('.').length &&
              host.endsWith(n.slice(1))))
        );
      });
    const now = Date.now();
    const remaining = +cert.notAfter - now;
    return {
      certificate: {index,count,checkedAt:now,host:o.host?.trim()??'',match:!!host&&match,pem:!!certificates},
      summary:
        '证书 ' + index + ' / ' + count + ' · ' + (now < +cert.notBefore ? '尚未生效' : remaining <= 0 ? '已过期' : '在有效期内'),
      rows: csv([
        ['字段', '值'],
        ['主题', cert.subject],
        ['颁发者', cert.issuer],
        ['序列号', cert.serialNumber],
        ['生效', cert.notBefore.toISOString()],
        ['到期', cert.notAfter.toISOString()],
        ['生效（本地时间）', cert.notBefore.toLocaleString()],
        ['到期（本地时间）', cert.notAfter.toLocaleString()],
        ['剩余有效期', remaining <= 0 ? '已过期' : remaining < 86_400_000 ? '不足 1 天' : Math.floor(remaining / 86_400_000) + ' 天'],
        ['SHA-256', hex(new Uint8Array(await cert.getThumbprint('SHA-256'))).replace(/ /g, ':')],
        ['SAN', sans.map((s) => s.type + ': ' + s.value).join('\n')],
        ['域名核对', host ? host + (match ? ' 匹配' : ' 不匹配') : '未指定'],
      ]),
    };
  }
  if (id === 'binary-struct') return inspectBinaryStruct(bytes, o);
  throw Error('不支持的文件处理方式');
}
