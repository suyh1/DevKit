import { expect, it } from 'vitest';
import { checksumPaths, checksumRows, manifestText, parseManifest } from './checksum-model';

const sha = 'ab'.repeat(32);
const item = { hex: sha, bytes: 10 };
it('uses complete values and exports every page in stable order, omitting missing files', () => {
  const rows = new Map(Array.from({ length: 51 }, (_, i) => [`目录 ${i}/report.txt`, item] as const));
  const text = manifestText(rows);
  expect(text.split('\n')).toHaveLength(52);
  const manifest = parseManifest(text.replaceAll('\n', '\r\n'));
  expect(manifest.get('目录 50/report.txt')).toBe(sha);
  manifest.set('目录 0/report.txt', 'f'.repeat(64));
  manifest.delete('目录 1/report.txt');
  manifest.set('目录 51/report.txt', sha);
  const result = checksumRows(rows, { entries: manifest, name: 'SHA256SUMS' });
  expect(result).toMatchObject({ missing: 1, mismatches: 1, unlisted: 1 });
  expect(result.rows.slice(0, 3).map((r) => r.status)).toEqual(['清单不一致', '清单未列出', '清单一致']);
  expect(result.rows.at(-1)).toMatchObject({ actual: undefined, expected: sha, status: '缺少文件' });
  expect(manifestText(rows)).toBe(text);
});
it('accepts binary markers and normalizes casing while rejecting ambiguous files', () => {
  expect(parseManifest(sha.toUpperCase() + ' *example file.txt').get('example file.txt')).toBe(sha);
  expect(() => parseManifest('')).toThrow('为空');
  expect(() => parseManifest(sha + '  a\n' + sha + ' *a')).toThrow('重复');
  expect(() => parseManifest('11  bad')).toThrow('无效');
  const file = (path: string) => ({ name: 'file.txt', webkitRelativePath: path }) as File;
  expect(checksumPaths([file('top/a/file.txt'), file('top/b/file.txt')])).toEqual([
    'a/file.txt',
    'b/file.txt',
  ]);
  expect(() => checksumPaths([file(''), file('')])).toThrow('唯一');
});
