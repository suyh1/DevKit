import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import HostEditor from './LanHostEditor';

it.each([
  ['ssh', true, '保存连接'],
  ['sftp', true, '保存并连接'],
  ['sftp', false, '保存连接'],
] as const)('新增 %s，连接许可 %s 时回车仅保存且只突出一项操作', (mode, allowed, primary) => {
  const html = renderToStaticMarkup(
    <HostEditor
      active
      protocols={['ssh', 'sftp']}
      seed={{ mode }}
      hosts={[]}
      newJump={() => {}}
      canConnect={() => allowed}
      busy={false}
      portal={false}
      error=""
      close={() => {}}
      save={() => {}}
    />,
  );
  const actions = Array.from(html.matchAll(/<button ([^>]*type="submit"[^>]*)>([^<]*)<\/button>/g));
  expect(actions.map(([, , label]) => label)).toEqual(allowed ? ['保存连接', '保存并连接'] : ['保存连接']);
  expect(actions[0][1]).not.toContain('value="connect"');
  if (allowed) expect(actions[1][1]).toContain('value="connect"');
  expect(actions.filter(([, props]) => props.includes('class="run-button"')).map(([, , label]) => label)).toEqual([primary]);
});
