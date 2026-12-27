import { it, expect } from 'vitest';
import { runAnalysis, type AnalysisDetails } from './run';
import { largeReport } from './large-reports';
import { errorRate, formatLatency, logKind } from './log-details';
import { reportTable } from './report-model';

const access = '10.0.0.8 - - [29/Nov/2026:10:01:05 +0800] "POST /api/pay HTTP/1.1" 502 128 rt=1.250';
const input = [
  access,
  '',
  'bad example',
  '{"level":"INFO","method":"GET","path":"/test","durationMs":30}',
  'status=200 method=GET path=/ok ms=4',
].join('\r\n');

it('keeps original line numbers and auto-detected kinds without changing any CSV format', async () => {
  for (const view of ['paths', 'records', 'summary', 'errors', 'unparsed']) {
    const details: AnalysisDetails = {};
    const opts = { format: 'auto', view };
    const data = await runAnalysis('log-analyze', input, opts, details);
    expect(data).toBe(await runAnalysis('log-analyze', input, opts));
    const logs = details.logs!;
    expect(logs.rows.map((r) => r.line)).toEqual([1, 4, 5]);
    expect(logs.rejected).toEqual([3]);
    expect(logKind(logs)).toBe('Nginx / Apache Access、JSON Lines、Logfmt');
    expect(logs.slowest).toMatchObject({ method: 'POST', status: 502, latencyMs: 1250, line: 1 });
    expect(errorRate(logs)).toBe('33.33%');
    expect(formatLatency(1250)).toBe('1.25 秒');
    expect(formatLatency(0)).toBe('0 ms');
  }
});
it('links preview records to their source and exports embedded multi-line messages in full', async () => {
  const lines = Array.from({ length: 501 }, (_, i) =>
    JSON.stringify({ status: i === 348 ? 401 : 200, path: '/p/' + i, message: 'a,"b"\nc' }),
  );
  const file = new File(['unrecognized\n\n' + lines.join('\n')], 'access');
  const run = (view: string) => largeReport('log-analyze', file, undefined, { format: 'jsonl', view });
  const all = await run('records');
  expect(all.recordCount).toBe(501);
  expect(all.logs?.original).toHaveLength(500);
  expect(all.logs?.rows).toEqual([]);
  expect(reportTable(all.rows).rows).toHaveLength(500);
  expect(reportTable(all.data!).rows[500][7]).toBe('a,"b"\nc');
  expect((await run('errors')).logs?.original).toEqual([{ line: 351, raw: lines[348] }]);
  expect((await run('unparsed')).logs?.original).toEqual([{ line: 1, raw: 'unrecognized' }]);
  expect((await run('paths')).logs?.original).toEqual([]);
});
