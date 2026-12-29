import { describe, expect, it } from 'vitest';
import { changeToolOption, createTask, editTask, importWorkspace, patchTask, workspaceSnapshot, yamlDraftModes, type Task } from './workbench';
import { transform } from './tools';
import { delimitedRows, exportSelection, sheetFilename } from './documents/sheet-preview';

function restore(task: Task) {
  return importWorkspace(workspaceSnapshot([task], task.id, true)).tasks[0];
}
describe('工作区的导出范围', () => {
  const input = '[{"id":"A1","note":"内部","total":null},{"id":"B2","note":"保密"}]';
  const task = { ...createTask('json-csv', '2', input), fileName: 'orders.json' };
  it('keeps a subset in its selected order, including missing/null markers', async () => {
    const configured = { ...task, options: {
      ...task.options, columns: 'total,id', nullMarker: '(空)', missingMarker: '(缺)', delimiter: 'tab',
    } };
    const saved = restore(configured);
    expect(saved.options).toEqual(configured.options);
    const output = await transform(saved.toolId, saved.input, saved.options);
    expect(output).toBe('total\tid\r\n(空)\tA1\r\n(缺)\tB2');
    expect(delimitedRows(output, saved.options, true).headers).toEqual(['total', 'id']);
    expect(sheetFilename(saved.options, saved.fileName)).toBe('orders.tsv');
    expect(sheetFilename(task.options, 'C:\\User\\a.b.json')).toBe('a.b.csv');
    expect(sheetFilename(task.options, 'CON.json')).toBe('_CON.csv');
  });
  it('requires an explicit choice for a missing selection, even after another save', async () => {
    const raw = JSON.parse(workspaceSnapshot([task], task.id));
    delete raw.tasks[0].options.columns;
    const pending = restore(importWorkspace(JSON.stringify(raw)).tasks[0]);
    expect(exportSelection(pending.options, ['id', 'note'])).toMatchObject({ blocked: true, columns: [] });
    await expect(transform(task.toolId, input, pending.options)).rejects.toThrow('先选择列');
    const selected = restore({ ...pending, options: { ...pending.options, columns: 'id', columnsReview: '' } });
    expect(await transform(task.toolId, input, selected.options)).toBe('id\r\nA1\r\nB2');
    expect(exportSelection(restore(task).options, ['id', 'note'])).toMatchObject({ blocked: false, columns: ['id', 'note'] });
    raw.tasks[0].options.columns = ['id'];
    expect(() => importWorkspace(JSON.stringify(raw))).toThrow('工作区参数');
  });
  it('reports missing original columns without expanding to newly available ones', async () => {
    const options = { ...task.options, columns: 'id,removed' };
    expect(exportSelection(options, ['id', 'note'])).toEqual({
      columns: ['id', 'removed'], missing: ['removed'], blocked: true, review: false,
    });
    await expect(transform(task.toolId, input, options)).rejects.toThrow('找不到导出列：removed');
  });
  it('retains string columns and formula escaping across the other table directions', async () => {
    const csv = createTask('csv-json', '2', 'id,qty,postcode\n123,3,200000');
    csv.options = { ...csv.options, types: 'infer', keepColumns: '1,3' };
    expect(JSON.parse(await transform(csv.toolId, csv.input, restore(csv).options))).toEqual([{ id: '123', qty: 3, postcode: '200000' }]);
    const markdown = createTask('markdown-table', '2', '| code |\n| --- |\n| =1+1 |');
    markdown.options = { ...markdown.options, mode: 'delimited', excelSafe: 'on' };
    expect(await transform(markdown.toolId, markdown.input, restore(markdown).options)).toContain("'=1+1");
  });
});

describe('可编辑文稿和独立草稿', () => {
  const original = patchTask(createTask('changelog'), { status: 'success', output: '初稿' });
  it('protects edited text from failure, cancellation and regeneration until explicitly replaced', () => {
    const saved = restore(editTask(original, { output: '手写稿' }));
    expect(saved).toMatchObject({ status: 'stale', output: '手写稿', generatedOutput: '初稿' });
    for (const status of ['running', 'cancelled', 'error'] as const) {
      expect(patchTask(saved, { status })).toMatchObject({ output: '手写稿', generatedOutput: '初稿' });
    }
    const result = patchTask(saved, { status: 'success', output: '新生成' });
    expect(result).toMatchObject({ output: '手写稿', generatedOutput: '新生成' });
    expect(editTask(result, { output: result.generatedOutput }).generatedOutput).toBeUndefined();
    expect(patchTask(restore(original), { status: 'success', output: '新生成' }).output).toBe('新生成');
    const empty = restore(editTask(original, { output: '' }));
    expect(patchTask(empty, { status: 'success', output: '新生成' }).output).toBe('');
  });
  it('keeps legacy documents of unknown provenance without inventing a generated original', () => {
    const raw = JSON.parse(workspaceSnapshot([original], null));
    delete raw.tasks[0].edited;
    const draft = restore(importWorkspace(JSON.stringify(raw)).tasks[0]);
    expect(draft.restoredDraft).toBe(true);
    expect(draft.generatedOutput).toBeUndefined();
    expect(patchTask(draft, { status: 'success', output: '新生成' })).toMatchObject({ output: '初稿', generatedOutput: '新生成' });
    raw.tasks[0].generatedOutput = 42;
    expect(() => importWorkspace(JSON.stringify(raw))).toThrow('生成原稿');
    raw.tasks[0].generatedOutput = 'x'.repeat(4_000_001);
    expect(() => importWorkspace(JSON.stringify(raw))).toThrow('生成原稿');
  });
  it('keeps only known YAML directions, preserving empty values and never writing obsolete copies', () => {
    const samples = { 'yaml-json': '名称: 工作台', 'json-yaml': '', 'yaml-toml': 'empty: null', 'toml-yaml': 'n=9007199254740997' };
    const switchTo = (task: Task, mode: string) => editTask(task, changeToolOption(task, 'mode', mode));
    let task = createTask('yaml');
    for (const [mode, input] of Object.entries(samples)) task = editTask(switchTo(task, mode), { input });
    task.options['draft-unknown'] = '旧版本未知输入';
    task.options['draft-toml-yaml'] = '过期副本';
    const snapshot = workspaceSnapshot([task], null);
    expect(snapshot).not.toMatch(/过期副本|旧版本未知输入/);
    task = importWorkspace(snapshot).tasks[0];
    expect(yamlDraftModes(task)).toEqual(Object.keys(samples));
    for (const [mode, input] of Object.entries(samples)) {
      task = switchTo({ ...task, status: 'success', output: '应优先使用已存草稿' }, mode);
      expect(task.input).toBe(input);
    }
    delete task.options['draft-yaml-json'];
    expect(yamlDraftModes(restore(task))).not.toContain('yaml-json');
    const raw = JSON.parse(snapshot);
    raw.tasks[0].options['draft-json-yaml'] = 7;
    expect(() => importWorkspace(JSON.stringify(raw))).toThrow('工作区参数');
    raw.tasks[0].options['draft-json-yaml'] = 'x'.repeat(2_000_001);
    expect(() => importWorkspace(JSON.stringify(raw))).toThrow('工作区参数');
  });
});
