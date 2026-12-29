import './select-menu';
import { createRoot } from 'react-dom/client';
import { ArrowLeftRight, Server } from 'lucide-react';
import { ConfirmationProvider } from './Confirmation';
import { QuickTransfer } from './QuickTransfer';
import './theme-tokens.css';
import './workspace-surfaces.css';
import '../shared/scrollbars.css';
import './collaboration.css';
import './projects.css';
import './segmented-control.css';
import './motion.css';
import './adaptations.css';
import './workbench-forms.css';
import './local-file-picker.css';
import './select.css';
import '../shared/text-controls.css';
import '../shared/focus.css';
import './transfer-page.css';

import {TransferAppearance} from './WebTheme';

createRoot(document.getElementById('root')!).render(
  <ConfirmationProvider>
    <main className="collab-page" data-module="transfer">
      <header className="collab-header">
        <div className="collab-identity">
          <span className="collab-emblem">
            <ArrowLeftRight size={25} />
          </span>
          <h1>局域网快传</h1>
        </div>
        <span className="transfer-link-host" title={location.host}>
          <Server size={16} aria-hidden/><bdi>{location.host}</bdi>
        </span>
        <TransferAppearance/>
      </header>
      <p className="transfer-link-storage">主机暂存会把内容上传至上方主机，保留时长见发送设置。在线直传需保持发送页打开，接收文件保存在当前设备。</p>
      <QuickTransfer active edit quickLink />
    </main>
  </ConfirmationProvider>,
);
