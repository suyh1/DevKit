import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ConfirmationProvider } from './Confirmation';
import SftpWorkbench from './SftpWorkbench';

function markup(portal: boolean) {
  return renderToStaticMarkup(
    <ConfirmationProvider><SftpWorkbench session="session" portal={portal} /></ConfirmationProvider>,
  );
}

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
    vi.stubGlobal('window', { showDirectoryPicker: vi.fn() });
    expect(markup(true)).toContain('选择可写目录');
    const desktop = markup(false);
    expect(desktop).toContain('选择目录');
    expect(desktop).not.toMatch(/左栏文件来源|尚未选择文件/);
  } finally {
    vi.unstubAllGlobals();
  }
});
