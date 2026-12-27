import { it, expect } from 'vitest';
import { ipv4 } from '../extended';
import { octets } from './ip-bits';
it('uses each of the 33 original prefix lengths, including boundaries inside an octet', () => {
  for (let prefix = 0; prefix <= 32; prefix++) {
    const { address } = JSON.parse(ipv4('192.168.128.242/' + prefix));
    const groups = octets(address, prefix);
    expect(groups.map((g) => g.binary)).toEqual(['11000000', '10101000', '10000000', '11110010']);
    expect(groups.reduce((n, g) => n + g.network, 0)).toBe(prefix);
    expect(groups.map((g) => g.word).join('.')).toBe(address);
  }
});
it('uses the original continuous mask, point-to-point and single-host semantics', () => {
  const input = '192.168.128.242/';
  expect(octets(input.split('/')[0], 21)[2]).toMatchObject({ network: 5, role: '网络 5 · 主机 3' });
  expect(ipv4(input + '255.255.248.0')).toBe(ipv4(input + '21'));
  expect(JSON.parse(ipv4(input + '31'))).toMatchObject({
    broadcast: null,
    usableHosts: 2,
    firstHost: '192.168.128.242',
    lastHost: '192.168.128.243',
  });
  expect(JSON.parse(ipv4(input + '32'))).toMatchObject({
    broadcast: null,
    usableHosts: 1,
    firstHost: '192.168.128.242',
    lastHost: '192.168.128.242',
  });
});
