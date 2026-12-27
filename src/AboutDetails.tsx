import type { NoticeKind } from './ToastStack';
import { Copy, Github, ArrowUpRight } from 'lucide-react';
import { MotionButton } from './Motion';
import { copyText } from './motion-primitives';
import { isProjectDesktop, openProjectUrl } from './project-api';
import LicenseDetails from './LicenseDetails';
import { version, author, homepage } from '../package.json';

export default function AboutDetails({ onNotice }: { onNotice: (message: string, kind: NoticeKind) => void }) {
  return (
    <dl className="about-details">
      <div><dt>版本</dt><dd className="about-contact">
        <span>{version}</span>
        <MotionButton type="button" variant="copy" className="secondary-button" onClick={async () => {
          try { await copyText(version); onNotice('版本号已复制', 'success'); }
          catch { onNotice('无法复制，请选中版本号手动复制。', 'error'); }
        }}><Copy size={14} aria-hidden/>复制版本</MotionButton>
      </dd></div>
      <div><dt>软件许可</dt><dd><LicenseDetails /></dd></div>
      <div><dt>作者</dt><dd>{author.name}</dd></div>
      <div><dt>联系邮箱</dt><dd className="about-contact">
        <span>{author.email}</span>
        <MotionButton type="button" variant="copy" className="secondary-button" onClick={async () => {
          try { await copyText(author.email); onNotice('联系邮箱已复制', 'success'); }
          catch (error) { onNotice(error instanceof Error ? error.message : '无法复制联系邮箱', 'error'); }
        }}><Copy size={14} aria-hidden="true" />复制邮箱</MotionButton>
      </dd></div>
      <div><dt>项目地址</dt><dd>
        <a className="about-repository" href={homepage} target="_blank" rel="noopener noreferrer"
          aria-label="在浏览器打开 DevKit 的 GitHub 仓库" onClick={event => {
            if (!isProjectDesktop()) return;
            event.preventDefault();
            void openProjectUrl(homepage).catch(() => onNotice('无法打开 DevKit 的 GitHub 仓库', 'error'));
          }}>
          <Github size={16} aria-hidden="true" />
          <span>{new URL(homepage).pathname.replace(/^\//, '')}</span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
        <details className="about-url"><summary>查看完整地址</summary><code>{homepage}</code></details>
      </dd></div>
    </dl>
  );
}
