import { describe, expect, it } from 'vitest';
import { initialState } from '../shared/projects.mjs';
import { compareProfiles, comparisonIndex } from './project-comparison';
import { pageWindow } from './usePageSlice';
import { logWindow } from './live-log';
import { indexHeaders } from './useResponseView';
import { withMultipart } from './HttpMultipart';
import { parseHttpConfig } from './http-model';

describe('bounded workbench lists', () => {
  it('preserves project identity and the full export when paging or filtering four profiles', () => {
    const data = initialState();
    data.profiles = ['a', 'b', 'c', 'd'].map(id => ({
      ...data.profiles[0], id, name: id,
      variables: [{ key: 'domain', value: id }],
      projects: Array.from({ length: 300 }, (_, i) => ({
        id: id + i, code: 'c' + i, name: '项目 ' + i, group: '', description: '', enabled: true,
        url: 'https://{{domain}}.test/' + i, query: [{ id: "q", key: 'k', value: '{{off}}', enabled: false }],
      })),
    }));
    data.profiles[3].projects.pop();
    const report = compareProfiles(data, ['c', 'b', 'a', 'd']);
    const result = comparisonIndex(report);
    expect(result).toMatchObject({ changed: 300, missing: 1, addresses: 300, variables: 1 });
    expect(result.rows.filter(r => r.text.includes('c299'))).toHaveLength(1);
    expect(pageWindow(result.rows, 1, 20)).toMatchObject({ pages: 16, start: 20 });
    expect(report.projects).toHaveLength(300);
    expect(report.projects[299].values.map(v => v?.url)).toEqual(['https://c.test/299','https://b.test/299','https://a.test/299',undefined]);
    expect(report.projects[0].values[0]?.missing).toEqual([]);
  });
  it('keeps the final tool reachable and clamps the page after disabling a provider', () => {
    const tools = Array.from({ length: 133 }, (_, i) => i);
    expect(pageWindow(tools, 0, 24).items).toHaveLength(24);
    expect(pageWindow(tools, 5, 24).items.at(-1)).toBe(132);
    expect(pageWindow(tools.slice(0, 24), 5, 24).page).toBe(0);
    expect(pageWindow([], 1, 24)).toEqual({ page: 0, pages: 0, items: [], start: 0 });
  });
  it('keeps original casing, duplicate headers and order in the search index', () => {
    expect(indexHeaders([['Set-Cookie','A'], ['Set-Cookie','B']])).toEqual([
      { row: ['Set-Cookie','A'], text: 'set-cookie: a' }, { row: ['Set-Cookie','B'], text: 'set-cookie: b' },
    ]);
  });
  it('does not split an emoji at the log retention boundary', () => {
    expect(logWindow('a🐱BC', 3)).toBe('BC');
    expect(logWindow('a🐱BC', 4)).toBe('🐱BC');
  });
  it('discards a cancelled file read before multipart encoding', async () => {
    const file = new File(['abc'], 'data.txt');
    const request = parseHttpConfig('{"method":"POST","url":"https://example.test/"}');
    await expect(withMultipart(request, [{ name: 'data', value: '', kind: 'file', file }], () => false)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
