import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ConfirmationProvider } from './Confirmation';
import SftpWorkbench from './SftpWorkbench';
import { chosenUploads, type PreviewRow } from './SftpPreview';
import { transferSummary } from './session-transfers';
import { setRemoteAccess } from './workspace-remote';
import { emptySharingServices } from '../shared/sharing.mjs';

it('关闭会话时分别核对传输、等待、暂存和失败，空队列不阻断关闭', () => {
  expect(transferSummary(0, 0, 0, 0)).toBe('');
  expect(transferSummary(1, 5, 2, 1)).toBe('1 项传输中、5 项等待、2 项暂存、1 项失败待重试');
  expect(transferSummary(0, 0, 1, 0)).toBe('1 项暂存');
});

function markup(portal: boolean) {
  return renderToStaticMarkup(
    <ConfirmationProvider><SftpWorkbench session="session" portal={portal} /></ConfirmationProvider>,
  );
}

it('完整远程管理、终端和文件传输权限同时有效才展示主机磁盘', () => {
  vi.stubGlobal('window', {});
  try {
    const services = emptySharingServices();
    const grant = services['lan-hosts'];
    grant.enabled = grant.files = grant.terminal = true;
    setRemoteAccess({ role: 'owner', services });
    expect(markup(true)).not.toContain('主机磁盘');
    setRemoteAccess({ role: 'editor', services, remoteAdmin: true });
    expect(markup(true)).toContain('主机磁盘');
    expect(markup(true)).toContain('已发布共享');
    expect(markup(false)).not.toContain('主机磁盘');
    for (const key of ['enabled', 'terminal', 'files']) {
      grant[key] = false;
      expect(markup(true)).not.toContain('主机磁盘');
      grant[key] = true;
    }
  } finally {
    setRemoteAccess(null);
    vi.unstubAllGlobals();
  }
});

it('网页首次打开提示选择文件并提供两种来源，桌面端保留本机目录入口', () => {
  vi.stubGlobal('window', {});
  try {
    const portal = markup(true);
    expect(portal).toContain('左栏文件来源');
    expect(portal).toContain('我的设备');
    expect(portal).toContain('共享主机');
    expect(portal).toContain('尚未选择文件');
    expect(portal).toContain('选择文件夹');
    expect(portal).not.toContain('选择可写目录');
    expect(portal).toContain('256 MiB');
    vi.stubGlobal('window', { isSecureContext: false, showDirectoryPicker: vi.fn() });
    vi.stubGlobal('HTMLInputElement', class {});
    expect(markup(true)).not.toContain('选择可写目录');
    expect(markup(true)).toContain('此浏览器不支持文件夹选择');
    vi.stubGlobal('window', { showDirectoryPicker: vi.fn() });
    expect(markup(true)).toContain('选择可写目录');
    const desktop = markup(false);
    expect(desktop).toContain('选择目录');
    expect(desktop).toContain('预演差异');
    expect(portal).not.toContain('预演差异');
    expect(desktop).not.toMatch(/左栏文件来源|尚未选择文件/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('通用文件会话使用同一双栏与队列，只展示支持的操作', () => {
  const view = renderToStaticMarkup(<ConfirmationProvider>
    <SftpWorkbench session="example" portal={false} label="示例协议" canPreview={false} />
  </ConfirmationProvider>);
  for (const label of ['示例协议 文件传输', '本机打开目录', '目标打开目录', '目标上级目录', '开始队列']) expect(view).toContain(label);
  expect(view).not.toMatch(/SFTP 文件传输|预演差异/);
});

it('差异清单只加入跨页明确勾选的普通文件，空选和冲突不会提交',()=>{
  const rows: PreviewRow[]=Array.from({length:10000},(_,i)=>({
    id:String(i),name:'item-'+i,relative:'sub/item-'+i,file:'/local/sub/item-'+i,from:'/local/sub',to:'/remote/sub',
    status:i===1?'conflict':i===2?'target':'new',size:i
  }));
  const plan={plan:'one',expires:Date.now()+1000,rows};
  expect(chosenUploads(plan,new Set(),'/local','/remote')).toEqual([]);
  const chosen=chosenUploads(plan,new Set(['0','1','2','9999']),'/local','/remote');
  expect(chosen.map(item=>item.name)).toEqual(['item-0','item-9999']);
  expect(chosen[1].preview).toMatchObject({item:'9999',from:'/local/sub',to:'/remote/sub'});
});
