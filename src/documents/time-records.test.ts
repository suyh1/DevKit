import { it, expect } from 'vitest';
import { upgrade } from '../analysis/upgrades';
import { timeRows } from '../time-conversion';
import { comparableRows, durationLabel, localClock, singleClock, timeValues } from './time-records';

it('keeps invalid, empty and quoted rows in the TSV order without bridging gaps', () => {
  const text = '1735689600\r\n\r\n"oops"\t?\r\n1735691400\r\n1735692300\r\n';
  const { rows } = timeValues(timeRows(text, 's', 'Asia/Shanghai'), 's');
  expect(rows.map((r) => r.line)).toEqual([1, 2, 3, 4, 5]);
  expect(rows[2].raw).toBe('"oops"\t?');
  expect(rows.map((r) => r.delta)).toEqual([undefined, undefined, undefined, undefined, 900000]);
  expect(durationLabel(rows[4].delta!)).toBe('+15 分');
  expect(localClock(rows[0].local)).toEqual({ day: '2025-01-01', clock: '08:00', offset: 'UTC+08:00' });
});
it('labels both occurrences of a repeated wall clock hour with the correct offset', () => {
  const { rows } = timeValues(
    timeRows('2026-11-01T05:30:00Z\n2026-11-01T06:30:00Z', 'ms', 'America/New_York'),
    'ms',
  );
  expect(rows.map((r) => localClock(r.local).offset)).toEqual(['UTC-04:00', 'UTC-05:00']);
  expect(rows[1].delta).toBe(3600000);
});
it('preserves pre-epoch milliseconds and UTC day boundaries', () => {
  expect(singleClock(new Date(-1), true).clock).toBe('23:59:59.999');
  expect(singleClock(new Date(0), true).clock).toBe('00:00:00');
  expect(durationLabel(-1234)).toBe('-1234 ms');
});
it('matches the original CSV in both units, retaining zero, reverse order and invalid line numbers', async () => {
  const result = comparableRows(await upgrade('timestamp', '0\n900\n900\n-1', { unit: 's' }));
  expect(result).toEqual(comparableRows(await upgrade('timestamp', '0\n900000\n900000\n-1000', { unit: 'ms' })));
  expect(result.map((r) => r[2])).toEqual(['', '900000', '0', '-901000']);
  await expect(upgrade('timestamp', ' \r\n1\r\n\r\n2', { unit: 's' })).rejects.toThrow('第 3 行');
});
