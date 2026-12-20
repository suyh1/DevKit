import { EditorState, Transaction } from '@codemirror/state';
import { history, undoDepth } from '@codemirror/commands';
import { describe, expect, it, vi } from 'vitest';
import { replaceEditorText } from './editor-sync';
import { ensureLanMonitor } from './monitor-api';
import { filterResultRows, indexResultTable, sortResultRows } from './analysis/result-table';
import { pageWindow } from './usePageSlice';

describe('workbench data paths', () => {
  it('discards read-only output history but preserves undo for locked drafts', () => {
    let state = EditorState.create({ doc: 'old', extensions: [history(), EditorState.readOnly.of(true)] });
    for (let i = 1; i <= 125; i++) {
      const edit = replaceEditorText(state.doc.length, 'log ' + i, true);
      state = state.update(edit, { annotations: Transaction.time.of(i * 2000) }).state;
    }
    expect(state.doc.toString()).toBe('log 125');
    expect(undoDepth(state)).toBe(0);
    state = state.update(replaceEditorText(state.doc.length, 'draft', false)).state;
    expect(undoDepth(state)).toBe(1);
  });

  it('requests summaries for both LAN monitor reads and writes, including a revision retry', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ data: { revision: 1, monitors: [] } })
      .mockResolvedValueOnce({ error: '配置已被更新' })
      .mockResolvedValueOnce({ data: { revision: 2, monitors: [] } })
      .mockResolvedValueOnce({ data: {} })
      .mockResolvedValueOnce({ data: { revision: 3, monitors: [{ id: 'saved', source: { type: 'lan', id: 'a' } }] } });
    vi.stubGlobal('window', { devkitMonitor: { request } });
    try {
      const host = { id: 'a', name: 'demo' };
      expect(await ensureLanMonitor(host)).toBe('lan-a');
      expect(await ensureLanMonitor(host)).toBe('saved');
      expect(request.mock.calls.map(([action, payload]) => [action, payload.compact, payload.revision])).toEqual([
        ['get', true, undefined], ['upsert', true, 1], ['get', true, undefined], ['upsert', true, 2], ['get', true, undefined],
      ]);
      expect(request.mock.calls[3][1].monitor).toMatchObject({ type: 'tcp', enabled: true, source: { type: 'lan', id: 'a' } });
    } finally { vi.unstubAllGlobals(); }
  });

  it('keeps facets and row identities across filtering, numeric sorts and page moves', () => {
    const records = [['ID', '问题', '隐藏'], ...Array.from({ length: 300 }, (_, i) => [
      String(300 - i), i % 3 ? '缺失：a' : '数量', 'secret',
    ])];
    const index = indexResultTable(records, 2);
    expect(index.counts.get('缺失')).toBe(200);
    expect(filterResultRows(index, '缺失', 'secret')).toHaveLength(0);
    expect(filterResultRows(index, '不存在', '')).toBe(index.rows);
    const filtered = filterResultRows(index, '缺失', '');
    const sorted = sortResultRows(filtered, { column: 0, descending: false });
    expect(pageWindow(sorted, 0, 50).items[0]).toBe(records[300]);
    expect(pageWindow(sorted, 3, 50).items.at(-1)).toBe(records[2]);
    expect(filtered[0]).toBe(records[2]);
    expect(sortResultRows(filtered, { column: 0, descending: true })[0]).toBe(records[2]);
    expect(sortResultRows(filtered, null)).toBe(filtered);
    expect(indexResultTable([], 30).rows).toEqual([]);
  });
});
