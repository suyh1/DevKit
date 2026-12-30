import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfirmationProvider } from './Confirmation';
import { PublishedFileShares, ShareRoots } from './FileShares';
import { setRemoteAccess } from './workspace-remote';
import { emptySharingServices } from '../shared/sharing.mjs';
import { QuickTransfer } from './QuickTransfer';

vi.mock('./workspace-links', async importOriginal => ({
  ...await importOriginal<typeof import('./workspace-links')>(),
  useWorkspaceResource: () => undefined,
}));

vi.mock('./collab-api', async importOriginal => ({
  ...await importOriginal<typeof import('./collab-api')>(),
  useCollabList: () => ({
    value: [
      { id: 'old', kind: 'link', text: 'https://expired.example/', sender: '旧数据', size: 1, expires: Date.now() - 500, locked: false },
      { id: 'locked', kind: 'file', name: '会议记录.pdf', sender: '测试', size: 10, expires: Date.now() + 60_000, locked: true },
      { id: 'large', kind: 'file', name: '文档.zip', sender: '其他设备', size: 65 * 1024 * 1024, expires: Date.now() + 60_000, locked: true, direct: true },
    ],
  }),
}));

afterEach(() => vi.unstubAllGlobals());

it('文件共享管理面板要求明确授权，不从旧角色或文件传输权限推断', () => {
  const view = () => renderToStaticMarkup(<ConfirmationProvider><PublishedFileShares active /></ConfirmationProvider>);
  const services = emptySharingServices();
  try {
    services['file-shares'].enabled = true;
    setRemoteAccess({ role: 'owner', services });
    expect(view()).not.toContain('管理共享主机上的文件');
    setRemoteAccess({ role: 'editor', services, remoteAdmin: true });
    expect(view()).toContain('管理共享主机上的文件');
    services['file-shares'].enabled = false;
    expect(view()).not.toContain('管理共享主机上的文件');
  } finally { setRemoteAccess(null); }
});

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

it.each([false, true])('HTTP 快传超限文件在输入密码前提示，不能代其他发送方改存，发送授权为 %s', edit => {
  vi.stubGlobal('window', { isSecureContext: false });
  vi.stubGlobal('RTCPeerConnection', vi.fn());
  const page = renderToStaticMarkup(<ConfirmationProvider><QuickTransfer active edit={edit} quickLink /></ConfirmationProvider>);
  const large = page.split('data-id="large"')[1].split('</article>')[0];
  expect(large).toContain('64 MiB');
  expect(large).toContain('无法直收');
  expect(large).not.toContain('凭密码取件');
  expect(page).not.toContain('加入暂存待发');
});
