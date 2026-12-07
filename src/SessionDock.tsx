import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const SessionToolTarget = createContext<HTMLElement | null>(null);

export function SessionTools({ children }: { children: ReactNode }) {
  const target = useContext(SessionToolTarget);
  return target ? createPortal(children, target) : children;
}

export function SessionDock({ full, children }: { full: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const dock = useRef<HTMLDivElement>(null), handle = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    setOpen(false);
    const element = dock.current;
    if (!full || !element) return;
    // Session tools render through a portal. Listen on the actual panel so
    // moving between a tab and its tools is one continuous hover.
    function enter(event: PointerEvent) { if (event.pointerType === 'mouse') setOpen(true); }
    function leave(event: PointerEvent) {
      if (!element || event.pointerType !== 'mouse' || element.querySelector(':focus-visible')) return;
      if (element.contains(document.activeElement)) {
        element.parentElement?.querySelector<HTMLElement>(
          '[role=tabpanel]:not([hidden]) :is(.xterm-helper-textarea, .lan-vnc-screen canvas), .lan-rdp-viewport [tabindex]'
        )?.focus({ preventScroll: true });
      }
      setOpen(false);
    }
    function blur(event: FocusEvent) {
      if (!element?.contains(event.relatedTarget as Node | null) && !element?.matches(':hover')) setOpen(false);
    }
    function outside(event: PointerEvent) {
      if (!dock.current?.contains(event.target as Node)) setOpen(false);
    }
    function shortcut(event: KeyboardEvent) {
      if (!event.altKey || !event.shiftKey || event.code !== 'KeyM') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(true);
      handle.current?.focus();
    }
    element.addEventListener('pointerenter', enter);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('focusout', blur);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', shortcut, true);
    return () => {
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
      onClick={() => setOpen(value => !value)}><span /></button>}
    <div id={id} className={full ? 'lan-dock-panel floating-navbar' : 'lan-dock-panel'} inert={full && !open}>
      {children}
    </div>
  </div>;
}
