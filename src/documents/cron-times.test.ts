import { expect, it } from 'vitest';
import { zonedCron } from '../analysis/zoned-cron';
import { cronTokens, utcClock, zonedGroups } from './cron-times';

it('maps fields and the first extra token to source selections', () => {
  const expression = '\t*/15  9-18 * * 1-5\n0 9 * * *';
  const fields = cronTokens(expression);
  expect(fields.map((f) => expression.slice(f.from, f.to))).toEqual(['*/15', '9-18', '*', '*', '1-5', '0']);
  expect(fields[5].from).toBe(expression.indexOf('\n') + 1);
});
it('keeps the repeated New York hour as two ordered instants on one day', () => {
  const source = zonedCron('30 1 * * *', { start: '2026-10-31T00:00:00Z', zone: 'America/New_York', count: '5' });
  const { groups, count, zone } = zonedGroups(source);
  expect(count).toBe(5);
  expect(zone).toBe('America/New_York');
  const fold = groups[1];
  expect(fold.day).toBe('2026-11-01');
  expect(fold.rows.map((r) => [r.value, r.offset, utcClock(r.iso)])).toEqual([
    ['01:30:00', 'UTC-04:00', '05:30:00'],
    ['01:30:00', 'UTC-05:00', '06:30:00'],
  ]);
  expect(fold.rows[1].interval).toBe('1');
});
it('does not invent a missing time during spring or round quarter-hour zones', () => {
  const { groups } = zonedGroups(
    zonedCron('30 2 * * *', { start: '2026-03-07T00:00:00Z', zone: 'America/New_York', count: '2' }),
  );
  expect(groups.map((r) => r.day)).toEqual(['2026-03-07', '2026-03-09']);
  const nepali = zonedGroups(
    zonedCron('0 0 * * *', { start: '2026-01-01T00:00:00Z', zone: 'Asia/Kathmandu', count: '1' }),
  );
  expect(nepali.groups[0].rows[0].offset).toBe('UTC+05:45');
  expect(nepali.groups[0].rows[0].iso).toBe('2026-01-01T18:15:00.000Z');
});
