import { describe, expect, it } from 'vitest';
import { tools } from './tools';
import { inputHistory, inputLabel, reportedOffset } from './task-input';
import { createTask, editTask, patchTask, importWorkspace, workspaceSnapshot, transferOrigin } from './workbench';
import { taskExample } from './task-example';
import { tablePreview, replaceRecord } from './analysis/report-model';
import { tableDelimiter, reconcile } from './analysis/tabular';

describe('工具输入来源和交付', () => {
  it.each(tools.map(tool => [tool.id] as const))('%s does not pass an old source file on after replacing input', id => {
    const task = { ...createTask(id), input: 'A', fileName: 'source.txt', encoding: 'UTF-16LE', originFile: 'origin.txt' };
    const changed = editTask(task, { input: 'A!' });
    expect(inputLabel(changed)).toBe('源自 source.txt · 已修改');
    const pasted = editTask(changed, { input: 'B', fileName: undefined, encoding: undefined, inputMeta: { kind: 'clipboard' } });
    expect(inputLabel(pasted)).toBe('剪贴板');
    expect(transferOrigin(pasted).originFile).toBeUndefined();
    const undone = editTask(pasted, inputHistory(changed));
    expect([inputLabel(undone), undone.encoding, undone.input]).toEqual(['源自 source.txt · 已修改', 'UTF-16LE', 'A!']);
  });

  it('keeps the previous result tied to its original file and preserves the two encodings after restore', () => {
    const draft = createTask('diff');
    const first = editTask(draft, { input: 'one', fileName: 'a.txt', encoding: 'UTF-8',
      options: { ...draft.options, target: 'two', targetFileName: 'b.txt', targetEncoding: 'UTF-16BE' } });
    const completed = patchTask(first, { status: 'success', output: '+two', elapsed: 1 });
    const edited = editTask(completed, { input: 'three', fileName: 'c.txt', encoding: 'UTF-16LE' });
    for (const status of ['error', 'cancelled'] as const) {
      const prior = patchTask(edited, { status });
      expect(prior.outputOrigin).toEqual('a.txt → b.txt');
      expect(prior.output).toBe('+two');
    }
    const [restored] = importWorkspace(workspaceSnapshot([edited], edited.id)).tasks;
    expect([inputLabel(restored), inputLabel(restored, true), restored.encoding, restored.options.targetEncoding])
      .toEqual(['c.txt', 'b.txt', 'UTF-16LE', 'UTF-16BE']);
    expect(restored.outputOrigin).toBe('a.txt → b.txt');
  });

  it('swaps both provenance labels and clears provenance for an emptied second input', () => {
    const task = createTask('diff');
    const pasted = editTask(task, { input: 'one', inputMeta: { kind: 'clipboard' },
      options: { ...task.options, target: 'two', targetFileName: 'b.txt' } });
    const swapped = editTask(pasted, { input: 'two', fileName: 'b.txt',
      options: { ...pasted.options, target: 'one', targetFileName: '' } });
    expect([inputLabel(swapped), inputLabel(swapped, true)]).toEqual(['b.txt', '剪贴板']);
    const [restored] = importWorkspace(workspaceSnapshot([swapped], swapped.id)).tasks;
    expect(inputLabel(restored, true)).toEqual('剪贴板');
    const cleared = editTask(restored, { options: { ...restored.options, target: '' } });
    expect(inputLabel(cleared, true)).toBe('');
  });

  it('locates the correct side, physical line and CodeMirror offset for CRLF', () => {
    const left = 'id,memo\r\n1,ok';
    const right = 'id,memo\r\n1,"a\r\nb"\r\n2';
    expect(() => reconcile(left, { target: right, keys: 'id' })).toThrow(/右表.*第 4 行/);
    expect(() => reconcile(right, { target: left, keys: 'id' })).toThrow(/左表.*第 4 行/);
    expect(() => reconcile(left, { target: left + '\r\n2,"a', keys: 'id' })).toThrow(/右表.*引号未闭合.*第 3 行/);
    expect(reportedOffset('a\r\nbad', '第 2 行第 2 列')).toBe(3);
    expect(reportedOffset('a\r\nbad', 'position 4')).toBe(3);
  });

  it('reserves the sample hosts and observation times for explicit examples', () => {
    for (const [id, key] of [['cookie-context', 'origin'], ['http-cache', 'at']] as const) {
      const task = createTask(id);
      expect(task.options[key]).toBe('');
      expect(taskExample(task).options?.[key]).toBeTruthy();
    }
  });

  it('uses physical lines for multiline CSV locations and only changes one logical record', () => {
    const text = '"标\r\n识"\t备注\r\n001\t"甲\n乙"\r\n002\t';
    expect(tableDelimiter(text)).toEqual('\t');
    expect(tableDelimiter('"标\n识\t",备注\n')).toEqual(',');
    expect(tablePreview(text, true, false, true).lines).toEqual([{first:1,last:2},{first:3,last:4},{first:5,last:5}]);
    expect(replaceRecord(text, 3, ['002', '完成'])).toEqual(text + '完成');
    expect(reportedOffset('a\nbad', '第 2 行第 2 列')).toBe(3);
    expect(reportedOffset('a\nbad', '第 4 行')).toBeNull();
    expect(reportedOffset('a\nbad', '第 2 条记录')).toBeNull();
    expect(reportedOffset('a\nbad', 'position 4')).toBe(4);
  });
});
