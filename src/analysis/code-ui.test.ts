import { describe, expect, it } from 'vitest';
import { matchingRules, pathDecisions } from '../documents/path-decisions';
import { createTask, editTask } from '../workbench';
import { changelog, ignorePaths, npmDiff } from './dependencies';
import { lockSnapshot, dependencyGroups, packageExcerpt } from './lock-files';
import { reportTable } from './report-model';
import { components, componentChanges, fieldChanges, sbom } from './sbom-data';
import { astSearch, type SyntaxMatch } from './content';
import { har } from './network';
import { requests, timeSpan } from './har-timing';
import { largeReport } from './large-reports';

describe('Source locations in developer reports', () => {
  it('lists negative candidates without reversing an excluded parent’s decision', async () => {
    const source = '# custom\r\nlib/\r\n!lib/yes.js\r\n*.txt\r\n!keep.txt';
    const rows = pathDecisions(await ignorePaths(source, { target: 'lib/yes.js\nkeep.txt\n../invalid' }));
    expect(rows.map((x) => x.decision)).toEqual(['忽略', '保留（重新包含）', '无效路径']);
    expect(rows.map((x) => x.line)).toEqual([2, 5, 0]);
    expect((await matchingRules(source, 'lib\\yes.js')).map((x) => [x.position, x.include])).toEqual([
      [2, false],
      [3, true],
    ]);
    expect(await matchingRules(source, 'a.txt', AbortSignal.abort())).toEqual([]);
  });
  it('keeps scoped package versions at their own installation paths in nested and flat locks', () => {
    const original = JSON.stringify({
      lockfileVersion: 1,
      dependencies: { '@s/pkg': { version: '1.0.0' }, b: { version: '2.0.0', dependencies: { '@s/pkg': { version: '2.0.0' } } } },
    });
    const nested = 'node_modules/b/node_modules/@s/pkg';
    const updated = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/@s/pkg': { version: '3.0.0' },
        'node_modules/b': { version: '2.0.0' },
        [nested]: { version: '2.0.0' },
      },
    });
    const data = reportTable(npmDiff(original, { target: updated })).rows;
    const left = lockSnapshot(original),
      right = lockSnapshot(updated);
    const [pkg] = dependencyGroups(data, left, right, false);
    expect(pkg).toMatchObject({ name: '@s/pkg', before: 2, after: 2 });
    expect(pkg.versions).toEqual(new Set(['3.0.0', '2.0.0']));
    const excerpt = packageExcerpt(right, pkg.rows, nested);
    expect(excerpt.matches).toEqual(new Set([3]));
    expect(JSON.parse(excerpt.value)[nested].version).toBe('2.0.0');
    expect(dependencyGroups(data, left, right, true)[0]).toMatchObject({ before: 1, after: 1 });
  });
  it('preserves the source hash in oneline summaries and editable Markdown until the next generation', () => {
    const input = 'dbaf490 fix: 修复导出';
    const original = changelog(input, { source: 'oneline' });
    expect(original).toContain('修复导出 (dbaf490)');
    expect(changelog(input, { source: 'subject' })).toContain(input);
    const task = editTask(
      { ...createTask('changelog', '2', input), output: original, status: 'success' },
      { output: '# 本地修订' },
    );
    expect(task).toMatchObject({ input, output: '# 本地修订', saved: false, status: 'success', generatedOutput: original });
    expect(editTask(task, { input: 'fix: 修订' }).status).toBe('stale');
    expect(editTask(task, { output: original }).generatedOutput).toBeUndefined();
    expect(editTask({ ...task, toolId: 'json-map' }, { output: '[]' }).status).toBe('stale');
  });
  it('does not attribute a license change to a reordered component with the same name', () => {
    const item = (version: string, id: string) => ({ name: 'db', version, licenses: [{ license: { id } }] });
    const doc = (list: unknown[]) => JSON.stringify({ bomFormat: 'CycloneDX', components: [{ name: 'host', components: list }] });
    const a = doc([item('2', 'MIT'), item('1', 'BSD')]),
      b = doc([item('1', 'BSD'), item('2', 'ISC')]);
    const left = components(a),
      right = components(b);
    const [{ key }] = componentChanges(left, right);
    const { fields, left: sorted } = fieldChanges(left.get(key)!, right.get(key)!);
    expect(sorted[1].pointer).toBe('/components/0/components/0');
    expect(fields).toEqual([{ label: '许可证', key: 'license', values: ['BSD\nMIT', 'BSD\nISC'], change: '许可变更' }]);
    expect(reportTable(sbom(a, { target: b })).rows).toHaveLength(1);
  });
  it('indexes UTF-16 syntax captures without changing the CSV or matching quoted examples', async () => {
    const input = 'const text="f(test,test)"; // 🌱\n f(user.id,user.id); f(a,b)';
    const hits: SyntaxMatch[] = [];
    const opts = { pattern: 'f($x,$x)' };
    expect(await astSearch(input, opts, hits)).toEqual(await astSearch(input, opts));
    expect(hits).toHaveLength(1);
    const [hit] = hits,
      [bound] = hit.bindings;
    expect(hit).toMatchObject({ type: 'CallExpression', line: 2, column: 2 });
    expect(input.slice(hit.start, hit.end)).toBe('f(user.id,user.id)');
    expect(input.slice(bound.start, bound.end)).toBe('user.id');
    expect(bound).toMatchObject({ name: '$x', type: 'MemberExpression' });
  });
});
describe('HAR presentation remains anchored to the original capture', () => {
  const trace = (count: number) =>
    JSON.stringify({
      log: {
        entries: Array.from({ length: count }, (_, i) => ({
          startedDateTime: i === 1 ? 'invalid' : new Date(i ? 280 : 0).toISOString(),
          time: i ? 260 : 100,
          request: { method: 'GET', url: 'https://example.org/' + i + (i === 499 ? '/\n"a,b"' : '') },
          timings: i ? { receive: -1 } : { wait: 90, receive: 10 },
        })),
      },
    });
  it('preserves parallel starts, unknown phases and row identity under sorting', () => {
    const rows = requests(har(trace(5), { sort: 'slow' }));
    expect(rows.map((x) => x.id)).toEqual(['2', '3', '4', '5', '1']);
    expect(rows.map((x) => x.start)).toEqual([undefined, 280, 280, 280, 0]);
    expect(timeSpan(rows).end).toBe(540);
    expect(rows[0].segments.at(-1)).toBeUndefined();
    expect(rows.at(-1)!.segments.slice(-2)).toEqual([90, 10]);
  });
  it.each([0, 1, 500, 501])(
    'limits previews to 500 complete records for %i entries, including quoted newlines',
    async (count) => {
      const source = trace(count);
      const report = await largeReport('har-waterfall', new File([source], 'session.har'), undefined, { sort: 'slow' });
      expect(report.recordCount).toBe(count);
      expect(requests(report.rows!)).toEqual(requests(har(source, { sort: 'slow' })).slice(0, 500));
      expect(requests(report.data!)).toHaveLength(count);
    },
  );
});
