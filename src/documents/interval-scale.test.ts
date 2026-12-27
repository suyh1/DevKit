import { expect, it } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { elapsed, segments, intervalText, updateEndpoints, locatePage } from './interval-scale';

function chart(input: string, target: string) {
  const details: AnalysisDetails = {};
  expect(runAnalysis('intervals', input, { target }, details)).toEqual(runAnalysis('intervals', input, { target }));
  return details.intervals!;
}
it('does not count a shared right endpoint twice or add a zero-length gap', () => {
  const report = chart('2026-01-01T00:00Z/2026-01-01T10:00Z', '2026-01-01T11:00+01:00 / 2026-01-01T20:00Z');
  expect(report.gaps).toEqual([]);
  expect(report.overlap).toEqual([]);
  expect(report.union).toHaveLength(1);
});
it('uses merged coverage for the common time scale and keeps the original line number of each source', () => {
  const report = chart(
    '2026-01-01T08:00Z / 2026-01-01T10:00Z\n\n2026-01-01T09:00Z / 2026-01-01T12:00Z',
    '2026-01-01T10:00Z / 2026-01-01T13:00Z',
  );
  expect(report.sources[0][1].line).toBe(3);
  expect(report.a).toHaveLength(1);
  expect(segments(report.overlap, report.times[0], report.times.at(-1)!)[0]).toMatchObject({ left: 40, width: 40 });
  expect(intervalText(report.overlap[0], report.times[0])).toBe('[10:00, 12:00)');
  expect(
    locatePage(
      Array.from({ length: 66 }, (_, i) => i * 10),
      320,
    ),
  ).toBe(1);
});
it('keeps fractional durations and midnight unambiguous', () => {
  const start = Date.parse('2026-03-15T23:58:00Z');
  expect(intervalText([start, start + 125150], start)).toBe('[23:58, 2026-03-16 00:00:05.150)');
  expect(elapsed(125150)).toBe('2分5秒150毫秒');
});
it('updates only the selected line and leaves the boundary type and other text intact', () => {
  const result = updateEndpoints('old\r\nx\ntail', 2, '2026-03-01T12:00Z', '2026-03-01T14:00Z');
  expect(result).toBe('old\r\n2026-03-01T12:00Z / 2026-03-01T14:00Z\ntail');
  expect(() => updateEndpoints('', 1, '2026-02-29T12:00Z', '2026-03-01T14:00Z')).toThrow('日期无效');
});
