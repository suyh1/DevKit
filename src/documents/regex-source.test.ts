import { expect, it } from 'vitest';
import { transform } from '../tools';
import type { AnalysisDetails } from '../analysis/run';
import { sourceHits, type MatchData } from './regex-source';

it('keeps real UTF-16 offsets and line numbers separate from displayed CRLF positions', async () => {
  const source = '👩‍💻\r\nfirst@tool.dev\rsecond@tool.dev';
  const data: MatchData = JSON.parse(
    await transform('regex', source, { pattern: '(?<local>\\w+)@([a-z.]+)', flags: 'g' }),
  );
  const hits = sourceHits(source, data.matches);
  expect(hits.map((h) => h.line)).toEqual([2, 3]);
  expect(hits[1].namedGroups).toEqual({ local: 'second' });
  for (const h of hits) {
    expect(h.from).toBe(h.index - 1);
    expect(source.slice(h.index, h.index + h.match.length)).toBe(h.match);
    expect(source.replace(/\r\n?/g, '\n').slice(h.from, h.to)).toBe(h.match);
  }
});
it('uses a zero-width marker on both sides of a non-BMP character', async () => {
  const text = '🚀';
  const { matches } = JSON.parse(await transform('regex', text, { pattern: '(?:)', flags: 'gu' }));
  expect(sourceHits(text, matches).map((h) => [h.empty, h.from, h.to])).toEqual([
    [true, 0, 0],
    [true, 2, 2],
  ]);
});
it('bounds display ranges independently of the replacement count and output', async () => {
  const details: AnalysisDetails = {};
  let count = 0;
  const result = await transform(
    'regex',
    'ab'.repeat(1040),
    { mode: 'replace', pattern: 'a(b)', flags: 'g', replacement: '$1!' },
    (n) => {
      count = n;
    },
    details,
  );
  expect(result).toBe('b!'.repeat(1040));
  expect(count).toBe(1040);
  expect(details.replacements).toHaveLength(1000);
  expect(details.replacements?.at(-1)).toEqual({ from: 1998, to: 2000 });
});
