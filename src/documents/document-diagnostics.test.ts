import { it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { markdown } from '../analysis/content';
import { invisible } from '../analysis/diagnostics';
import { editorPositions, editOriginal } from '../editor-positions';
import { controlLocations, lintLocations, orderedLint } from './document-diagnostics';

it('matches code point columns to the raw and normalized UTF-16 offsets', () => {
  const input = '\ufeff订单\u200b编号\r\n😄计\u00a012\n';
  const controls = controlLocations(input, invisible(input));
  expect(controls.map((row) => row.label)).toEqual(['BOM', '零宽空格', 'CRLF', 'NBSP', 'LF']);
  expect(controls[2]).toMatchObject({ code: 'U+000D U+000A', offset: 6, from: 6, to: 7 });
  expect(controls[3]).toMatchObject({ offset: 11, from: 10, line: 2, column: 3 });
  expect(controlLocations(input, invisible(input, { lineBreaks: 'off' }))).toMatchObject([
    { offset: 0 },
    { offset: 3, line: 1, column: 4 },
    { offset: 11 },
  ]);
  expect(controlLocations('订单\u200b编号', invisible('订单\u200b编号'))[0]).toMatchObject({ offset: 2, column: 3 });
});

it('preserves line endings in the unaffected spans of a multi-cursor edit', () => {
  const raw = 'one\r\ntwo\n趣味😀\rthree';
  const state = EditorState.create({ doc: raw });
  const { doc, source } = editorPositions(raw);
  const start = doc(raw.indexOf('three'));
  const changes = state.changes([
    { from: 0, to: 3, insert: '1' },
    { from: start, to: start + 5, insert: '3' },
  ]);
  expect(editOriginal(raw, changes)).toBe('1\r\ntwo\n趣味😀\r3');
  expect(source(start)).toBe(raw.indexOf('three'));
  const cut = state.changes({ from: 3, to: 4, insert: '' });
  expect(editOriginal(raw, cut)).toBe('onetwo\n趣味😀\rthree');
});

it('keeps worker order available while locating Markdown issues in document order', () => {
  const input = '# 文档\r\n  ### 使用方式\r\n[跳转](#错误)\r\n\r\n|a|b|\r\n|---|---|\r\n|1|';
  const items = lintLocations(input, markdown(input));
  expect(items.map((row) => row.line)).toEqual([2, 7, 3]);
  expect(orderedLint(items, '', 'asc').map((row) => row.line)).toEqual([2, 3, 7]);
  expect(orderedLint(items, '', 'report')).toEqual(items);
  expect(orderedLint(items, '', 'desc').map((row) => row.line)).toEqual([7, 3, 2]);
  expect(orderedLint(items, '标题', 'asc')[0]).toMatchObject({ example: '  ## 使用方式', from: 5 });
  const fixed = input.replace('###', '##');
  expect(lintLocations(fixed, markdown(fixed)).map((row) => row.group)).toEqual(['表格', '锚点']);
  expect(lintLocations('# A', markdown('# A'))).toEqual([]);
});
