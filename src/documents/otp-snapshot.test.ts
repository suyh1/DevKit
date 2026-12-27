import { expect, it } from 'vitest';
import { byAnalysis } from '../analysis/catalog';
import { otpDebug } from '../analysis/geo-security-extra';
import { concealed, otpSnapshot } from './otp-snapshot';

const sample = byAnalysis.get('otp-debug')!.sample;
it('uses the saved calculation instant, and masks all adjacent windows by default', () => {
  const snapshot = otpSnapshot(otpDebug(sample, { timestamp: '1767225627', digits: '7' }))!;
  expect(snapshot).toMatchObject({
    time: '2026-01-01T00:00:27.000Z',
    remaining: 3,
    deadline: '2026-01-01T00:00:30.000Z',
    period: 30,
  });
  expect(concealed(snapshot.value, false)).toBe('•••• •••');
  expect(snapshot.neighbors).toHaveLength(2);
  for (const [, code] of snapshot.neighbors) expect(concealed(code, false)).not.toMatch(/\d/);
  expect(otpSnapshot(otpDebug(sample, { timestamp: '0' }))?.neighbors).toHaveLength(1);
  expect(otpSnapshot(otpDebug(sample, { timestamp: '30' }))?.remaining).toBe(30);
});
it('displays effective URI options and does not convert a 64-bit counter to a Number', () => {
  const highest = '18446744073709551615';
  const snapshot = otpSnapshot(
    otpDebug('otpauth://hotp/test?secret=' + sample + '&digits=8&counter=' + highest, { mode: 'totp' }),
  )!;
  expect(snapshot.counter).toBe(highest);
  expect(snapshot.time).toBeUndefined();
  expect(snapshot.value).toHaveLength(8);
  expect(snapshot.neighbors).toHaveLength(1);
  expect(JSON.stringify(snapshot)).not.toContain(sample);
});
