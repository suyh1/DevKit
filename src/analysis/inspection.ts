import type { ReactNode } from 'react';
import type { FileReport } from './file-analysis';
export type InspectorProps = {
  id: 'file-signature' | 'encoding-repair' | 'binary-struct';
  headingActions?: ReactNode;
  file?: File;
  pick: (file?: File) => void;
  paste: boolean;
  text: string;
  onText: (text: string) => void;
  options: Record<string, string>;
  option: (key: string, value: string) => void;
  busy: boolean;
  cancel: () => void;
  error: string;
  run: () => void;
  report?: FileReport;
};
export type InspectorState = InspectorProps & {
  copy: (text: string, name: string) => Promise<void>;
  save: () => Promise<void>;
  filename: string;
  compact: boolean;
};
export const formats = [
  ['auto', '自动识别'],
  ['elf', 'ELF'],
  ['pe', 'PE / COFF'],
  ['macho', 'Mach-O / Universal'],
  ['png', 'PNG · CRC32'],
  ['ipv4-tcp', 'IPv4 / TCP / UDP'],
  ['modbus-rtu', 'Modbus RTU · CRC16'],
  ['u16be', '无符号 16 位 · 大端'],
  ['custom', '自定义 JSON 位域'],
];
export const encodings = ['utf-8', 'gb18030', 'utf-16le', 'utf-16be'];
export function outputFilename({ id, file, paste, options }: InspectorProps) {
  const source = paste ? '' : file?.name.replace(/\.[^.]+$/, '') || '';
  const name =
    id === 'encoding-repair'
      ? '编码修复副本-' + (options.dest || 'utf-8') + '.txt'
      : id === 'file-signature'
        ? '文件类型与签名报告.csv'
        : '二进制字段报告.csv';
  return [source.slice(0, 92), name].filter(Boolean).join('-');
}
