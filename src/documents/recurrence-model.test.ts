import { expect, it } from 'vitest';
import { recurrence } from '../analysis/dependencies';
import { scheduleDates, monthGrid, sameTime, byMonth } from './recurrence-model';

async function dates(input: string, zone: string, count = '12') {
  return scheduleDates(await recurrence(input, { zone, count }), zone);
}
it('preserves the last weekday for each hit month and the two-count limit', async () => {
  const rule = 'DTSTART:20260101T090000Z\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=12';
  const rows = await dates(rule, 'Asia/Shanghai', '2');
  expect(rows.map((r) => r.key)).toEqual(['2026-01-30', '2026-02-27']);
  expect(rows[1].clock).toBe('17:00');
  expect(byMonth(rows).length).toBe(2);
  expect(sameTime(rows)).toBe(true);
  expect(monthGrid('2024-02').at(-1)).toBe(29);
  expect(monthGrid('2026-01').indexOf(1)).toBe(3);
});
it('separates repeated local times with distinct offsets in the fall DST fold', async () => {
  const rows = await dates('DTSTART:20261101T053000Z\nRRULE:FREQ=HOURLY;COUNT=2', 'America/New_York');
  expect(rows.map((r) => r.clock)).toEqual(['01:30', '01:30']);
  expect(rows.map((r) => r.utc)).toEqual(['05:30', '06:30']);
  expect(rows[0].offset).not.toEqual(rows[1].offset);
  expect(sameTime(rows)).toBe(false);
});
it('keeps UTC dates when an occurrence belongs to another local date', async () => {
  const rows = await dates('DTSTART:20251231T230000Z\nRRULE:FREQ=DAILY;COUNT=2', 'Asia/Shanghai');
  expect(rows[0].key).toBe('2026-01-01');
  expect(rows[0].utcDay).toBe('2025-12-31');
  expect(sameTime(rows)).toBe(false);
});
