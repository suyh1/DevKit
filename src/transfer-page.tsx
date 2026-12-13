import './select-menu';
import { createRoot } from 'react-dom/client';
import { ArrowLeftRight } from 'lucide-react';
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
        <TransferAppearance/>
      </header>
      <QuickTransfer active edit quickLink />
    </main>
  </ConfirmationProvider>,
);
