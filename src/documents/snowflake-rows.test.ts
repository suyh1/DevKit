import { expect, it, vi } from 'vitest';
import { snowflakeTool } from '../analysis/geo-security-extra';
import { snowflakeLayout } from '../analysis/snowflake-layout';
import { dissect, records } from './snowflake-rows';

const generated = {
  mode: 'generate',
  preset: 'twitter',
  baseTimestamp: '1330779680453',
  datacenter: '1',
  worker: '0',
  startSequence: '7',
};
it('reconstructs eight consecutive, precise identifiers including the sample', () => {
  const rows = records(snowflakeTool('8', generated), true);
  expect(rows.map((r) => r.id)).toEqual(
    Array.from({ length: 8 }, (_, n) => (175928847299117063n + BigInt(n)).toString()),
  );
  const inputs = records(snowflakeTool(rows.map((r) => r.id).join('\n'), { preset: 'twitter' }), false);
  expect(inputs.map((r) => r.seq)).toEqual(['7', '8', '9', '10', '11', '12', '13', '14']);
  expect(inputs.map((r) => r.utc)).toEqual(rows.map((r) => r.utc));
  const { parts } = dissect(inputs[0], snowflakeLayout(generated));
  expect(parts.map((p) => [p.key, p.bits, p.value])).toEqual([
    ['time', 41, '41,944,705,796'],
    ['dc', 5, '1'],
    ['worker', 5, '0'],
    ['seq', 12, '7'],
  ]);
});
it('preserves Sonyflake ordering and rolls sequence overflow into the next 10ms tick', () => {
  const cfg = {
    ...generated,
    preset: 'sonyflake',
    worker: '65535',
    baseTimestamp: '1767225600009',
    startSequence: '254',
  };
  const rows = records(snowflakeTool('1000', cfg), true);
  expect(new Set(rows.map((r) => r.timestamp + '-' + r.seq)).size).toBe(1000);
  expect(rows[2]).toMatchObject({ seq: '0', timestamp: '1767225600010', offset: '1' });
  const parsed = records(snowflakeTool(rows[0].id, { preset: 'sonyflake' }), false)[0];
  expect(parsed).toMatchObject({ dc: '-', worker: '65535', seq: '254' });
  expect(dissect(parsed, snowflakeLayout(cfg)).parts.map((p) => p.bits)).toEqual([39, 8, 16]);
});
it('preserves original current time defaults and validates customized starting points', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1767225600000);
  try {
    const rows = records(snowflakeTool('2', { mode: 'generate' }), true);
    expect(rows[0]).toMatchObject({ timestamp: '1767225600000', seq: '0', worker: '1', dc: '1' });
  } finally {
    clock.mockRestore();
  }
  expect(() => snowflakeTool('1', { ...generated, startSequence: '4096' })).toThrow('起始序列号');
  expect(() => snowflakeTool('1', { ...generated, baseTimestamp: '133.5' })).toThrow('毫秒时间戳');
  expect(() => snowflakeTool('1', { ...generated, baseTimestamp: '1' })).toThrow('早于');
});
it('supports zero-width fields, highest bit, and sequence overflow at the final time value', () => {
  const custom = {
    ...generated,
    preset: 'custom',
    dcBits: '0',
    workerBits: '0',
    seqBits: '0',
    epoch: '0',
    startSequence: '7', // Hidden fields must not affect zero-width layouts.
  };
  const rows = records(snowflakeTool('3', custom), true);
  expect(rows.map((r) => r.offset)).toEqual(['0', '1', '2']);
  const last = records(snowflakeTool('18446744073709551615', { ...custom, mode: 'parse' }), false)[0];
  const high = dissect(last, snowflakeLayout(custom));
  expect(high.sign).toBe('1');
  expect(high.parts.map((p) => p.bits)).toEqual([63]);
  expect(() =>
    snowflakeTool('2', {
      ...generated,
      baseTimestamp: String(1288834974657n + (1n << 41n) - 1n),
      startSequence: '4095',
    }),
  ).toThrow('时间超出');
});
