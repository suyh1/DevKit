import { csv } from './csv';
import type { ArchiveEntry } from './file-analysis';
export const archiveStates = ['删除', '变更', '新增', '重复路径', '相同'] as const;
export type ArchiveState = (typeof archiveStates)[number];
export type ArchivePath = {
  path: string;
  state: ArchiveState;
  before: number;
  after: number;
  oldCrc: number[];
  newCrc: number[];
};
export function comparePath(path: string, left: ArchiveEntry[], right: ArchiveEntry[]): ArchivePath {
  const before = left.reduce((sum, item) => sum + item.size, 0);
  const after = right.reduce((sum, item) => sum + item.size, 0);
  const state =
    left.length > 1 || right.length > 1
      ? '重复路径'
      : !left.length
        ? '新增'
        : !right.length
          ? '删除'
          : left[0].crc !== right[0].crc || before !== after
            ? '变更'
            : '相同';
  return { path, state, before, after, oldCrc: left.map((x) => x.crc), newCrc: right.map((x) => x.crc) };
}
export function comparisonCsv(paths: ArchivePath[]) {
  return csv([
    ['状态', '路径', '旧字节', '新字节', '增长字节'],
    ...paths.map((x) => [x.state, x.path, x.before, x.after, x.after - x.before]),
  ]);
}
export function crcList(values: number[]) {
  return values.map((n) => n.toString(16).toUpperCase().padStart(8, '0')).join('、');
}
export function explainComparison(row: ArchivePath) {
  switch (row.state) {
    case '重复路径':
      return '一个压缩包内有多个同路径条目，字节数为各侧合计，不自动配对。';
    case '相同':
      return '文件大小和 CRC32 均相同。仅比较中央目录中的信息。';
    case '新增':
      return '仅新包中存在此路径。';
    case '删除':
      return '仅旧包中存在此路径。';
    case '变更':
      return row.before === row.after
        ? '文件大小相同，两份清单中的 CRC32 不同。'
        : row.oldCrc[0] === row.newCrc[0]
          ? 'CRC32 相同，文件大小不同。'
          : '文件大小和 CRC32 均不同。';
  }
}
