import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, PanelsTopLeft, SlidersHorizontal } from 'lucide-react';
import { createPortal } from 'react-dom';

export const SessionToolTarget = createContext<HTMLElement | null>(null);
type Pane = 'sessions' | 'tools';
const DockPanels = createContext({ pane: null as Pane | null, setPane: (_pane: Pane | null) => {}, id: '' });
export const useDockPanels = () => useContext(DockPanels);

export function DockButton({ panel, count }: { panel: Pane; count?: number }) {
  const { pane, setPane, id } = useDockPanels();
  const sessions = panel === 'sessions';
  const Icon = sessions ? PanelsTopLeft : SlidersHorizontal;
  return <button type="button" className="lan-dock-button" aria-controls={id + panel} aria-expanded={pane === panel}
    onClick={() => setPane(pane === panel ? null : panel)}>
    <Icon size={16} /><span>{sessions ? '全部会话' : '工具'}</span>{sessions && <b>{count}</b>}<ChevronDown size={12} />
  </button>;
}

export function DockTools({ children, target, inline = false }: { children?: ReactNode; target?: (node: HTMLDivElement | null) => void; inline?: boolean }) {
  const { pane, id } = useDockPanels();
  return <div id={id + 'tools'} className={inline ? 'lan-inline-tools' : 'lan-dock-tools'} hidden={!inline && pane !== 'tools'} ref={target}>{children}</div>;
}

export function SessionToolGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="lan-tool-group" role="group" aria-label={label}>
    <span className="lan-tool-label" aria-hidden="true">{label}</span><div className="lan-tool-items">{children}</div>
  </div>;
}

export function SessionTools({ children }: { children: ReactNode }) {
  const target = useContext(SessionToolTarget);
  return target ? createPortal(children, target) : children;
}

export function SessionDock({ full, children }: { full: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<Pane | null>(null);
  const keyboard = useRef(false);
  const dock = useRef<HTMLDivElement>(null), handle = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    setOpen(false); setPane(null);
    const element = dock.current;
    if (!full || !element) return;
    // Session tools render through a portal. Listen on the actual panel so
    // moving between a tab and its tools is one continuous hover.
    function hide() { setOpen(false); setPane(null); }
    function enter(event: PointerEvent) { if (event.pointerType === 'mouse') { keyboard.current = false; setOpen(true); } }
    function leave(event: PointerEvent) {
      if (!element || event.pointerType !== 'mouse' || keyboard.current && element.contains(document.activeElement)) return;
      if (element.contains(document.activeElement)) {
        element.parentElement?.querySelector<HTMLElement>(
          '[role=tabpanel]:not([hidden]) :is(.xterm-helper-textarea, .lan-vnc-screen canvas), .lan-rdp-viewport [tabindex]'
        )?.focus({ preventScroll: true });
      }
      hide();
    }
    function blur(event: FocusEvent) {
      if (event.relatedTarget && !element?.contains(event.relatedTarget as Node) && !element?.matches(':hover')) hide();
    }
    function outside(event: PointerEvent) {
      if (!dock.current?.contains(event.target as Node)) hide();
    }
    function shortcut(event: KeyboardEvent) {
      if (!event.altKey || !event.shiftKey || event.code !== 'KeyM') return;
      event.preventDefault();
      event.stopPropagation();
      keyboard.current = true;
      setOpen(true);
      handle.current?.focus();
    }
    function pointerMove() { keyboard.current = false; }
    function keyDown(event: KeyboardEvent) {
      keyboard.current = true;
      if (event.key !== 'Escape') return;
      const trigger = element?.querySelector<HTMLButtonElement>('.lan-dock-button[aria-expanded=true]');
      if (!trigger) return;
      event.preventDefault(); event.stopPropagation();
      trigger.focus(); setPane(null);
    }
    element.addEventListener('pointermove', pointerMove);
    element.addEventListener('keydown', keyDown);
    element.addEventListener('pointerenter', enter);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('focusout', blur);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', shortcut, true);
    return () => {
      element.removeEventListener('pointermove', pointerMove);
      element.removeEventListener('keydown', keyDown);
      element.removeEventListener('pointerenter', enter);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('focusout', blur);
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', shortcut, true);
    };
  }, [full]);
  return <div ref={dock} className="lan-session-dock" data-floating={full} data-open={open}>
    {full && <button ref={handle} className="lan-dock-handle" aria-label="会话控制栏" title="会话控制栏（Alt+Shift+M）"
      aria-controls={id} aria-expanded={open} aria-keyshortcuts="Alt+Shift+M"
      onClick={() => { setOpen(value => !value); setPane(null); }}><span /></button>}
    <div id={id} className={full ? 'lan-dock-panel floating-navbar' : 'lan-dock-panel'} inert={full && !open}>
      <DockPanels.Provider value={{ pane, setPane, id }}>{children}</DockPanels.Provider>
    </div>
  </div>;
}
