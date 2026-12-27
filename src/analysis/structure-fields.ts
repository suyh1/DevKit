import type { FieldRow } from './binary-struct';
import type { ByteField } from './file-evidence';

export type StructurePoint = ByteField & { hex?: string; child?: boolean };
export const sizeDefinition = '[{"name":"size","type":"u16be"}]';

export function structurePoints(template: string, fields: FieldRow[]) {
  const result: StructurePoint[] = [];
  for (const field of fields) {
    const point = {
      start: parseInt(field.offset, 16),
      length: field.length,
      name: field.name,
      value: field.value,
      hex: field.hex,
      note: field.note,
    };
    result.push(point);
    if (template !== 'png' || !/^Chunk\[\d+\] IHDR$/.test(point.name) || point.length < 25) continue;
    const dims = /^(\d+)×(\d+) · bitDepth=(\d+) · colorType=(\d+)/.exec(point.value);
    if (dims) {
      result.push({
        start: point.start + 8,
        length: 8,
        name: '图像宽高',
        value: dims[1] + ' × ' + dims[2] + ' px',
        child: true,
        note: 'IHDR · 各占 4 字节，大端',
      });
      result.push({
        start: point.start + 16,
        length: 2,
        name: '位深与色彩类型',
        value: dims[3] + ' 位 · 类型 ' + dims[4],
        child: true,
        note: 'IHDR',
      });
    }
  }
  return result;
}
export function pointLabel(point: StructurePoint, template: string) {
  if (template !== 'png') return point.name;
  if (point.name === 'PNG.Signature') return 'PNG 文件签名';
  const name = point.name.replace(/^Chunk\[\d+\] /, '');
  if (name === 'IHDR') return 'IHDR · 图像头';
  if (name === 'IDAT') return 'IDAT · 图像数据';
  if (name === 'IEND') return 'IEND · 结束块';
  return name;
}
export function bitString(hex: string) {
  return hex
    .split(' ')
    .filter((v) => /^[\da-f]{2}$/i.test(v))
    .map((v) => parseInt(v, 16).toString(2).padStart(8, '0'))
    .join(' ');
}
