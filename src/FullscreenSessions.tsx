import { ChevronLeft, ChevronRight, List, Minimize } from 'lucide-react';
import { DockButton, DockTools, useDockPanels } from './SessionDock';

type Entry = { id: number; name: string; protocol: string; address: string };
type Props = {
  entries: Entry[]; selected?: number; select: (id: number) => void;
  directory: () => void; exit: () => void; tools: (element: HTMLDivElement | null) => void;
  summary: (element: HTMLDivElement | null) => void;
};

export default function FullscreenSessions({ entries, selected, select, directory, exit, tools, summary }: Props) {
  const { setPane } = useDockPanels();
  const index = Math.max(0, entries.findIndex(entry => entry.id === selected));
  const current = entries[index];
  if (!current) return null;
  const step = (offset: number) => select(entries[(index + entries.length + offset) % entries.length].id);
  return <>
    <div className="lan-dock-bar">
      <div className="lan-quick-switch">
        <button className="lan-dock-button" title="主机与会话" aria-label="主机与会话"
          onClick={() => { setPane(null); directory(); }}><List size={17} /></button>
        {entries.length > 1 && <button className="lan-dock-button" aria-label="上一个会话" title="上一个会话"
          onClick={() => step(-1)}><ChevronLeft size={15} /></button>}
        <span className="lan-full-current" title={current.address}>{current.protocol} · {current.name}</span>
        {entries.length > 1 && <button className="lan-dock-button" aria-label="下一个会话" title="下一个会话"
          onClick={() => step(1)}><ChevronRight size={15} /></button>}
      </div>
      <div className="lan-dock-actions">
        <div className="lan-dock-summary" ref={summary} />
        <DockButton panel="tools" />
        <div className="lan-dock-exits">
          <button className="lan-dock-button" title="退出全屏" aria-label="退出全屏" onClick={exit}><Minimize size={17} /></button>
        </div>
      </div>
    </div>
    <DockTools target={tools} />
  </>;
}
