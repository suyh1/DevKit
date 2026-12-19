import { expect, test } from 'vitest';
import { nextLogDelay, readLogBurst } from './live-log';
import type { LogCursor, LogRead } from './logs-api';

const position = (offset: number, identity = 'file1') => ({ kind: 'file', identity, offset });
const part = (offset: number, text = 'line\n'): LogRead => ({ id: 'one', cursor: position(offset), more: true, text });
const active = () => true;

test.each([2, 6])('catches up after 60 seconds at 100 KiB/s with a %i second idle interval', async interval => {
  let time = 0, cursor: LogCursor = position(0);
  let pieces = 0, renders = 0;
  const size = () => Math.min(60000, time) * 102400 / 1000;
  while (time <= 68_000) {
    const burst = await readLogBurst(cursor, async from => {
      expect(from?.offset).toBe(cursor.offset);
      time += 30; // live-read batching delay
      const end = Math.min(from!.offset + 65536, size());
      cursor = position(end);
      pieces++;
      return { ...part(end), more: end < size() };
    }, active, () => time);
    expect(burst.item?.cursor).toEqual(cursor);
    renders++;
    time += nextLogDelay(interval, burst.catchUp);
  }
  expect(cursor.offset).toBe(60 * 102400);
  expect(renders).toBeLessThan(pieces);
});

test('bounds work by chunks, bytes and elapsed time and merges before rendering', async () => {
  for (const [bytes, latency, reads] of [[20, 1, 4], [131072, 10, 2], [100, 250, 1]]) {
    let count = 0;
    const result = await readLogBurst(position(0), async () => part(++count * bytes), active, () => count * latency);
    expect(count).toBe(reads);
    expect(result.item?.text).toBe('line\n'.repeat(count));
    expect(result.catchUp).toBe(true);
  }
});

test('no spin at split characters, no stale prefix across rotation, no requests after pause', async () => {
  let count = 0;
  const stalled = await readLogBurst(position(17), async () => { count++; return part(17, ''); }, active);
  expect(count).toBe(1);
  expect(stalled.catchUp).toBe(false);
  const rotated = await readLogBurst(position(0), async cursor => cursor?.offset === 0
    ? part(10) : { ...part(4, 'new'), cursor: position(4, 'file2'), reset: true }, active);
  expect(rotated.item).toMatchObject({ reset: true, text: 'new' });
  expect(rotated.catchUp).toBe(false);
  let visible = true;
  const read = async () => { visible = false; return part(9, 'one'); };
  expect((await readLogBurst(null, read, () => visible)).item?.text).toBe('one');
  expect((await readLogBurst(null, read, () => visible)).item).toBeUndefined();
});

test('preserves the last successful cursor on a partial failure and backs off', async () => {
  const result = await readLogBurst(null, async cursor => {
    if (cursor) throw Error('offline');
    return part(10);
  }, active);
  expect(result).toMatchObject({ item: part(10), error: 'offline', catchUp: false });
});
