export type ByteField = { start: number; length: number; name: string; value?: string; note?: string };
export const byteHex = (value: number) => value.toString(16).padStart(2, '0').toUpperCase();
export const hexBytes = (raw: Uint8Array) => Array.from(raw, byteHex).join(' ');
export const offsetLabel = (n: number) => '0x' + n.toString(16).padStart(4, '0').toUpperCase();
export const byteRange = ({ start, length }: ByteField) =>
  length <= 1 ? offsetLabel(start) : offsetLabel(start) + '–' + offsetLabel(start + length - 1);
export const contains = (field: ByteField, offset: number) => field.start <= offset && offset < field.start + field.length;
export function signatureFields(raw: Uint8Array, ext?: string) {
  const fields: ByteField[] = [];
  function add(start: number, length: number, name: string, value?: string) {
    if (start + length <= raw.length) fields.push({ start, length, name, value });
  }
  const tag = (at: number, n: number) => String.fromCharCode(...raw.subarray(at, at + n));
  const head = hexBytes(raw);
  if (ext === 'gif' && ['GIF87a', 'GIF89a'].includes(tag(0, 6))) add(0, 6, '文件签名', tag(0, 6));
  else if (ext === 'png' && head.startsWith('89 50 4E 47 0D 0A 1A 0A')) {
    add(0, 8, '文件签名', 'PNG');
    if (tag(12, 4) === 'IHDR') {
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      add(8, 8, 'IHDR 头块', view.getUint32(8) + ' 字节');
      if (raw.length >= 24) add(16, 8, '图像尺寸', view.getUint32(16) + ' × ' + view.getUint32(20) + ' px');
      if (raw.length >= 29) add(24, 5, '色彩信息', raw[24] + ' 位 · 色彩类型 ' + raw[25]);
      add(29, 4, 'IHDR CRC32');
    }
  } else if (ext && ['webp', 'wav', 'avi'].includes(ext) && tag(0, 4) === 'RIFF') {
    add(0, 4, '容器签名', 'RIFF');
    add(8, 4, '文件类型', tag(8, 4));
  } else if (ext) {
    const labels: Record<string, string[]> = {
      gif: ['47 49 46'],
      jpg: ['FF D8 FF'],
      pdf: ['25 50 44 46 2D'],
      bmp: ['42 4D'],
      tif: ['49 49 2A 00', '4D 4D 00 2A'],
      gz: ['1F 8B 08'],
      zip: ['50 4B 03 04', '50 4B 05 06', '50 4B 07 08'],
      '7z': ['37 7A BC AF 27 1C'],
      exe: ['4D 5A'],
      elf: ['7F 45 4C 46'],
      ico: ['00 00 01 00'],
      mp3: ['49 44 33'],
      flac: ['66 4C 61 43'],
      ogg: ['4F 67 67 53'],
    };
    const prefix = (Object.hasOwn(labels, ext) ? labels[ext] : [])?.find((p) => head.startsWith(p));
    if (prefix) add(0, prefix.split(' ').length, '文件签名', ext.toUpperCase());
  }
  return fields;
}
