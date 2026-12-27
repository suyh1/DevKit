import { describe, it, expect } from 'vitest';
import { nginxLocation, nginxDelta, nginxLineCount, groupedPaths } from './nginx-presentation';

describe('Nginx editor details', () => {
  it('finds only registered files with a line number, on both path conventions', () => {
    const paths = [{ path: 'C:\\dev kit\\nginx.conf' }, { path: '/etc/nginx/conf/site' }];
    expect(nginxLocation('C:/dev kit/nginx.conf\nin C:/dev kit/nginx.conf:105', paths)).toEqual({ ...paths[0], line: 105 });
    expect(nginxLocation('/etc/nginx/conf/site 第 9 行：缺少指令名称', paths)).toEqual({ ...paths[1], line: 9 });
    expect(nginxLocation('config-2.conf:21', paths)).toBeUndefined();
    expect(nginxLocation('/etc/nginx/conf/site.test:33', paths)).toBeUndefined();
  });
  it('counts replaced lines once and avoids running full diffs on large files', () => {
    expect(nginxDelta('a\nb\nc\nd\n', 'a\nB\nc\nD\nE\n')).toBe(3);
    expect(nginxDelta('a\nb\n', 'a\n')).toBe(1);
    expect(nginxDelta('x'.repeat(500001), 'y')).toBe(null);
    expect(nginxLineCount('abc\r\ndef')).toBe(2);
    expect(nginxLineCount('\n'.repeat(200))).toBe(100);
  });
  it('preserves file names and separates identical names in different directories', () => {
    expect([...groupedPaths('/etc/a/file\n/etc/a/site\n/etc/b/file\n/etc/a/site\nD:\\one\\nginx.exe')]).toEqual([
      ['/etc/a', ['file', 'site']],
      ['/etc/b', ['file']],
      ['D:\\one', ['nginx.exe']],
    ]);
  });
});
