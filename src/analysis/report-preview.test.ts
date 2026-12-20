import { expect, it } from 'vitest';
import { reportPreview } from './report-preview';
import { parseCsv } from '../practical';

it('keeps small files intact and limits the first render by complete records', () => {
  const sample = 'name,code\r\n"one\r\n""two""",2\r\n';
  expect(reportPreview(sample)).toBeNull();
  expect(reportPreview('a\n' + 'b\n'.repeat(500))).toBeNull();
  const view = reportPreview(sample + 'item,3\n'.repeat(99998))!;
  expect(view.rows).toBe(500);
  const parsed = parseCsv(view.text,',',true);
  expect(parsed).toHaveLength(501);
  expect(parsed[1]).toEqual(['one\r\n"two"', '2']);
  const blank = reportPreview('header\n' + 'r\n'.repeat(499) + '\nend')!;
  expect(parseCsv(blank.text, ',', true)).toHaveLength(501);
  expect(parseCsv(blank.text, ',', true).at(-1)).toEqual(['']);
});

it('keeps column and character limits independent of escaping and long records', () => {
  const row = '"a,b",'.repeat(41) + 'last';
  const view = reportPreview(row + '\n' + row)!;
  expect(view.wide).toBe(true);
  expect(parseCsv(view.text,',')[1]).toEqual(Array(40).fill('a,b'));
  expect(reportPreview('col\nvalue\n"' + 'x'.repeat(300000) + '"')?.text).toBe('col\r\nvalue');
  expect(reportPreview('x'.repeat(300000))?.rows).toBe(0);
});
