import { describe, expect, it } from 'vitest';
import { createTask, editTask, importWorkspace, snapshotTasks, transferOrigin, workspaceSnapshot, workspaceSensitivity } from './workbench';

describe('工作区逐项选择', () => {
  it('换方向后排除隐藏字典、原文与多级后续任务，选择单项不会连带写入其他任务', () => {
    const source = createTask('repro-anonymize', '2', 'private-original');
    const withDict = editTask(source, { options: { ...source.options, mode: 'restore', target: 'private-map' } });
    const anonymized = editTask(withDict, { options: { ...withDict.options, mode: 'anonymize' }, output: 'private-result' });
    const csv = { ...createTask('csv-json', '2', 'private-next'), ...transferOrigin(anonymized) };
    const next = { ...createTask('json', '2', 'private-nested'), ...transferOrigin(csv) };
    const safe = createTask('json', '2', 'ordinary');
    const all = [anonymized, csv, next, safe, createTask('screen-capture')];
    expect(workspaceSensitivity(anonymized)).toContain('字典');
    expect(snapshotTasks(all, false)).toEqual([safe]);
    expect(workspaceSnapshot(all, safe.id)).not.toContain('private-');
    const single = workspaceSnapshot(all, next.id, new Set([anonymized.id, all[4].id]));
    expect(single).not.toContain('private-next');
    expect(single).not.toContain('ordinary');
    expect(importWorkspace(single).tasks).toMatchObject([{ input: 'private-original', options: { target: 'private-map' } }]);
    const orphan = importWorkspace(workspaceSnapshot(all, next.id, new Set([next.id])));
    expect(snapshotTasks(orphan.tasks, false)).toHaveLength(0);
  });
  it('旧工作区在重新保存时自动保护脱敏链', () => {
    const parent = createTask('pseudonym');
    const child = { ...createTask('json'), ...transferOrigin(parent), sensitiveOrigin: undefined };
    const archived = importWorkspace(workspaceSnapshot([child, parent], null, true)).tasks;
    expect(snapshotTasks(archived, false)).toHaveLength(0);
    expect(snapshotTasks(archived.slice(0, 1), false)).toHaveLength(0);
  });
  it('配置、泄露扫描与请求工具默认排除，普通预览不受影响', () => {
    const ids = ['secret-scan', 'pseudonym', 'env', 'http-code', 'http-raw', 'spring-config'];
    const tasks = ids.map(id => createTask(id));
    expect(snapshotTasks(tasks, false)).toEqual([]);
    expect(snapshotTasks(tasks, true)).toEqual(tasks);
    expect(snapshotTasks(tasks, new Set([tasks[0].id]))).toEqual([tasks[0]]);
    expect(snapshotTasks(Array.from({length:1000}, () => createTask('json')), false)).toHaveLength(1000);
  });
});

it('导错设置文件时指明正确入口，超限任务可以单独排除', () => {
  expect(() => importWorkspace('{"format":"devkit-preferences"}')).toThrow('导入设置');
  const large = { ...createTask('json'), fileName: '大订单.json', output: 'x'.repeat(4_000_001) };
  const other = createTask('json');
  expect(() => workspaceSnapshot([large, other], null)).toThrow('大订单.json');
  expect(importWorkspace(workspaceSnapshot([large, other], null, new Set([other.id]))).tasks).toHaveLength(1);
});
