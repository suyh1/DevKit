import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { equalDraft } from './http-model';
import { settleLimited } from './settle-limited';
import { fileDigest } from './file-digest';
import { taskAncestors, taskIndex, type Task } from './workbench';

describe('bounded data paths', () => {
  it('indexes a long task chain once and handles an orphan, a cycle and a new list', () => {
    const tasks = Array.from({ length: 1000 }, (_, index) => ({
      id: String(index), toolId: 'json', source: { id: String((index + 999) % 1000) },
    })) as Task[];
    const index = taskIndex(tasks);
    expect(taskIndex(tasks)).toBe(index);
    expect(index.children.get('42')?.[0]).toBe(tasks[43]);
    expect(index.position.get('42')).toBe(43);
    expect(taskAncestors(tasks[999], tasks)).toEqual(tasks);
    expect(taskAncestors(tasks[999], tasks.slice(995))).toHaveLength(5);
  });
  it('bounds simultaneous catalog jobs, preserves errors and stops issuing new jobs on abort', async () => {
    const controller = new AbortController();
    let live = 0, peak = 0;
    const started: number[] = [];
    const results = await settleLimited([0, 1, 2, 3, 4], 2, async i => {
      started.push(i);
      peak = Math.max(++live, peak);
      await Promise.resolve();
      live--;
      if (!i) throw Error('offline');
      if (i === 2) controller.abort();
    }, controller.signal);
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3]);
    expect(results.map(r => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  });
  it('detects endpoint edits and reversions, including optional fields and order', () => {
    const original = { path: '/', parameters: [{ id: '1' }, { id: '2' }] };
    expect(equalDraft(original, { ...structuredClone(original), example: undefined })).toBe(true);
    expect(equalDraft(original, { ...original, method: 'POST' })).toBe(false);
    expect(equalDraft(original, { ...original, parameters: [...original.parameters].reverse() })).toBe(false);
    expect(equalDraft(original, { ...original, path: '/changed' })).toBe(false);
    expect(equalDraft(original, { ...original, path: '/' })).toBe(true);
  });
  it('reports incremental digest progress, accepts empty files and honors pause', async () => {
    const bytes = new Uint8Array(1024 * 1024 + 3).fill(221);
    const progress: number[] = [];
    const file = new Blob([bytes]);
    expect(await fileDigest(file, size => progress.push(size))).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(progress).toEqual([1024 * 1024, bytes.length]);
    expect(await fileDigest(new Blob())).toBe(createHash('sha256').digest('hex'));
    let pause = false;
    await expect(fileDigest(file, () => { pause = true; }, () => pause)).rejects.toThrow(/已暂停/);
  });
});
