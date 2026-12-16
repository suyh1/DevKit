import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmationProvider } from './Confirmation';
import { ShareRoots } from './FileShares';
import { QuickTransfer } from './QuickTransfer';

vi.mock('./collab-api', async importOriginal => ({
  ...await importOriginal<typeof import('./collab-api')>(),
  useCollabList: () => ({
    value: [
      { id: 'old', kind: 'link', text: 'https://expired.example/', sender: '旧数据', size: 1, expires: Date.now() - 500, locked: false },
      { id: 'locked', kind: 'file', name: '会议记录.pdf', sender: '测试', size: 10, expires: Date.now() + 60_000, locked: true },
    ],
  }),
}));

afterEach(() => vi.unstubAllGlobals());

it('共享目录默认仅展示公开名称，桌面管理员可原地查看路径', () => {
  const roots = [{ directory: true, label: '合同', path: '/private/contracts' }];
  const guest = renderToStaticMarkup(<ShareRoots roots={roots}/>);
  const owner = renderToStaticMarkup(<ShareRoots roots={roots} allowPaths/>);
  expect(guest).toContain('合同');
  expect(guest).not.toContain('private');
  expect(owner).toContain('<summary>本机路径</summary>');
  expect(owner).toContain('/private/contracts');
});

it.each([false, true])('快传过期条目不暴露领取入口和旧链接，发送授权为 %s', edit => {
  vi.stubGlobal('window', {});
  const page = renderToStaticMarkup(<ConfirmationProvider><QuickTransfer active edit={edit} quickLink /></ConfirmationProvider>);
  expect(page).toContain('已过期');
  expect(page).not.toContain('expired.example');
  expect(page).not.toContain('复制链接');
  expect(page).toContain('会议记录.pdf');
  expect(page).toContain('凭密码取件');
  expect(page.includes('选择或拖入文件')).toBe(edit);
  expect(page.includes('暂存 24 小时')).toBe(edit);
});
