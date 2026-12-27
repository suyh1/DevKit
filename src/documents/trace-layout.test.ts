import { describe, expect, it } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { failing, inverted, serviceGroups, traceSegment, traceTicks } from './trace-layout';

const input = [
  '--- gateway ---',
  '2026-12-07T10:00:00.120Z traceId=test-id spanId=g op=read durationMs=60 status=200',
  '--- store ---',
  '2026-12-07T10:00:00.100Z traceId=test-id spanId=a parentId=g op=write durationMs=100 status=500',
  '2026-12-07T10:00:00.195Z traceId=test-id spanId=b parentId=g op=write durationMs=3 status=200',
].join('\r\n');

function capture(skewMs = '5') {
  const details: AnalysisDetails = {};
  const csv = runAnalysis('trace-stitch', input, { skewMs }, details);
  expect(csv).toEqual(runAnalysis('trace-stitch', input, { skewMs }));
  return details.trace!;
}

describe('trace layout', () => {
  it('uses a common origin and duration, and keeps narrow labels within the track', () => {
    const { nodes, totalWindow } = capture();
    expect(traceTicks(totalWindow)).toEqual(['0 ms', '50 ms', '100 ms']);
    expect(traceSegment(nodes[1], totalWindow)).toEqual({ start: 20, width: 60, position: 'inside' });
    expect(traceSegment(nodes[2], totalWindow)).toEqual({ start: 95, width: 3, position: 'before' });
  });
  it('keeps original line references when the clock order differs from the log order', () => {
    const trace = capture();
    expect(serviceGroups(trace).map(g => [g.service, g.nodes.map(n => n.line)])).toEqual([
      ['gateway', [2]], ['store', [4, 5]],
    ]);
    expect(trace.nodes.map(n => n.attempt)).toEqual([1, 1, 2]);
    expect(trace.nodes.map(failing)).toEqual([true, false, false]);
    expect(trace.nodes.map(inverted)).toEqual([true, false, false]);
    expect(capture('20').nodes.some(inverted)).toBe(false);
  });
});
