import { expect, it } from 'vitest';
import { displayEndpoint, savedAddress, savedConnection, linkedPort } from './lan-protocols';
import type { LanHost } from './lan-api';

const target: LanHost = {
  id: 'target', name: '同名别名', mode: 'sftp', address: 'example.test', port: 22, user: 'Ops',
  platform: 'linux', auth: 'password', modules: { jar: false, nginx: false }, hasPassword: false,
};

it('并发保存按账号、目标和跳板识别，不按别名或列表顺序连接', () => {
  const rows = [
    { ...target, id: 'account', user: 'ops' },
    { ...target, id: 'jump', jumpHostId: 'gateway' },
    { ...target, id: 'another', address: 'another.test' },
    target,
  ];
  const inventory = new Map();
  const draft = { ...target, address: ' Example.Test ', user: ' Ops ' };
  expect(savedConnection(rows, draft, inventory)).toBe(target);
  expect(savedConnection(rows, { ...draft, jumpHostId: 'gateway' }, inventory)).toBe(rows[1]);
  expect(savedConnection(rows, { ...draft, user: 'missing' }, inventory)).toBeUndefined();
  expect(savedConnection([...rows, { ...target, id: 'conflict' }], draft, inventory)).toBeUndefined();
});

it('改址重新分配 ID 或原位编辑时只接受原记录或唯一新记录', () => {
  const known = new Map([['old', true]]);
  expect(savedConnection([target], target, known, 'old')).toBe(target);
  const edited = { ...target, id: 'old' };
  expect(savedConnection([edited], target, known, 'old')).toBe(edited);
  expect(savedConnection([edited], target, known)).toBeUndefined();
  expect(savedConnection([edited], { ...target, address: 'moved.test' }, known, 'old')).toBeUndefined();
  expect(savedConnection([], target, known, 'old')).toBeUndefined();
});

it('兼容协议默认账号、设备端口和共享来源，拒绝错误的共享访客', () => {
  const inventory = new Map();
  const login = { ...target, mode: 'example' };
  expect(savedConnection([login], { ...login, user: '' }, inventory, undefined,
    { kind: 'files', login: { user: 'Ops', passwordLabel: '密码' } })).toBe(login);
  const device = { ...target, mode: 'local', user: '', address: 'COM4', port: 0 };
  expect(savedConnection([device], { ...device, address: 'com4', port: 22 }, inventory, undefined,
    { kind: 'device' })).toBe(device);
  const share = { ...target, mode: 'share', user: '', address: 'https://example.test', visitor: '张三' };
  expect(savedConnection([share], { ...share, address: 'https://EXAMPLE.test:443/' }, inventory)).toBe(share);
  expect(savedConnection([share], { ...share, visitor: '李四' }, inventory)).toBeUndefined();
});

it('保存后按规范化的共享来源、IP 与设备名定位，不改变区分大小写的设备路径', () => {
  expect(savedAddress('https://Example.org:443/', 'share')).toBe('https://example.org');
  expect(savedAddress('http://example.org:8765/', 'share')).toBe('http://example.org:8765');
  expect(savedAddress(' [2001:DB8::1] ', 'ssh')).toBe('2001:db8::1');
  expect(savedAddress(' com10 ', 'device', true)).toBe('COM10');
  expect(savedAddress('/dev/ttyUSB0', 'device', true)).toBe('/dev/ttyUSB0');
});
it('显示号规则仅用于声明该能力的协议，支持直接端口与方括号地址', () => {
  expect(displayEndpoint('example.test:1', 5900, 100)).toEqual({ address: 'example.test', port: 5901 });
  expect(displayEndpoint('[2001:db8::1]:5905', 5900, 100)).toEqual({ address: '2001:db8::1', port: 5905 });
  expect(displayEndpoint('2001:db8::1', 5900, 100)).toBeUndefined();
  expect(displayEndpoint('example.test:65536', 5900, 100)).toBeUndefined();
});
it('协议默认端口随登录选项切换，明确手填时保留原值', () => {
  const config = { value: 'secure', port: 2100 };
  expect(linkedPort(20, 20, config, 'secure', false)).toBe(2100);
  expect(linkedPort(2100, 20, config, 'plain', false)).toBe(20);
  expect(linkedPort(20, 20, config, 'secure', true)).toBe(20);
  expect(linkedPort(221, 20, config, 'secure', false)).toBe(221);
});
