import { describe, expect, it } from 'vitest';
import { transform } from '../tools';
import type { AnalysisDetails } from '../analysis/run';
import { upgrade, type MergeBlock } from '../analysis/upgrades';
import { fieldComparison, textComparison, documentLines } from './diff-lines';
import { mergeResult } from './merge-result';
import { createTask } from '../workbench';
import { taskExample } from '../task-example';

const layout = async (a: string, b: string, ignoreWhitespace = 'off') =>
  textComparison(
    documentLines(a).length,
    documentLines(b).length,
    await transform('diff', a, { target: b, ignoreWhitespace }),
  );

describe('paired comparison', () => {
  it('keeps both new documents empty until example is requested', () => {
    const task = createTask('diff');
    expect(task.options.target).toBe('');
    expect(taskExample(task).options?.target).toContain('0.5.0');
  });
  it('numbers blank lines and keeps deletions, additions and trailing newlines separate', async () => {
    const { rows, blocks } = await layout('aa\r\n\r\nbb\r\nc\r\n', 'aa\r\n1\r\n2\r\nbb\r\nc');
    expect(blocks).toEqual([1, 4]);
    expect(rows.map((row) => [row.left, row.right])).toEqual([
      [1, 1],
      [2, 2],
      [undefined, 3],
      [3, 4],
      [4, 5],
    ]);
    expect((await layout('', '\n')).rows).toEqual([{ right: 1, block: 0 }]);
    expect((await layout('last', '')).rows).toEqual([{ left: 1, block: 0 }]);
    expect((await layout('last  \n', ' last\n', 'on')).blocks).toEqual([]);
  });
  it('reconstructs short context between patch hunks without shifting the next hunk', async () => {
    const source = Array.from({ length: 20 }, (_, i) => 'L' + (i + 1));
    const edited = source.map((s, i) => ([2, 4, 12, 18].includes(i + 1) ? 'new' + s : s));
    const diff = await layout(source.join('\n'), edited.join('\n'));
    expect(diff.rows).toHaveLength(20);
    expect(diff.blocks).toEqual([1, 3, 11, 17]);
    const many = Array.from({ length: 1501 }, (_, i) => String(i));
    const other = [...many];
    other.splice(0, 0, 'new');
    other[1490] = 'edit';
    const long = await layout(many.join('\n'), other.join('\n'));
    expect(long.rows.length).toBeLessThan(40);
    expect(long.rows[long.blocks[1]]).toMatchObject({ left: 1490, right: 1491 });
  });
  it('tracks moved JSON values after ignoring unrelated paths without changing the exported result', async () => {
    const a = '{\r\n"m":1,"items":[\r\n{"id":1,"x":"原始"},\r\n{"id":2}]}';
    const b = '{"m":2,"items":[{"id":2},\n{"id":1,"x":"修改"}]}';
    const options = { mode: 'json', arrayKey: 'id', ignorePaths: '$.m', target: b };
    const details: AnalysisDetails = {};
    const output = await transform('diff', a, options, undefined, details);
    expect(output).toEqual(await transform('diff', a, options));
    const diff = fieldComparison(a, b, output, details.diff);
    expect(diff.ignored).toBe(1);
    expect(diff.rows.map((r) => [r.field?.kind, r.left, r.right])).toEqual([
      ['moved', 3, 2],
      ['changed', 3, 2],
      ['moved', 4, 1],
    ]);
  });
  it('does not export partial text and preserves empty selected fragments', async () => {
    const data = await upgrade('diff', 'local\nmid\nend', { base: 'old\nmid\nbase', target: 'remote\nmid\nlast' });
    const blocks: MergeBlock[] = JSON.parse(data);
    const { conflicts, remaining, text } = mergeResult(blocks, {});
    expect(remaining).toBe(2);
    expect(text).toBeUndefined();
    const [first, last] = conflicts;
    expect(mergeResult(blocks, { [first.index]: 'a' }).text).toBeUndefined();
    expect(mergeResult(blocks, { [first.index]: 'a', [last.index]: 'b' }).text).toBe('local\nmid\nlast');
    expect(mergeResult([{ conflict: { a: [], b: ['word'], o: ['before'] } }], { 0: 'a' }).text).toBe('');
  });
});
