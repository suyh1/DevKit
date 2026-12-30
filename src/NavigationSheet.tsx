import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createSpring } from './motion-primitives';

// Height increases when the handle moves up. Beyond an anchor, each extra
// pixel of drag contributes less travel; even a long drag stays in reach.
export function resistedHeight(height: number, low: number, high: number) {
  const limit = Math.max(low, Math.min(high, height));
  const distance = height - limit;
  return limit + distance / (3 + Math.abs(distance) / 32);
}
// A positive release velocity increases the height (upwards).
export function dismissedOnRelease(down: number, velocity: number) {
  return down > 85 || (down > 3 && velocity < -0.65);
}
export function expandedOnRelease(height: number, velocity: number, low: number, high: number) {
  return height + Math.max(-2, Math.min(2, velocity)) * 170 >= (low + high) / 2;
}

export default function NavigationSheet({ open, close, children }: { open: boolean; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const spring = useRef<ReturnType<typeof createSpring> | null>(null);
  const anchors = useRef({ low: 0, high: 0 });
  const expanded = useRef(false);
  const [full, setFull] = useState(false);
  const drag = useRef<{ id: number; y: number; start: number; lastY: number; lastTime: number; velocity: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  function snap(next: boolean) {
    expanded.current = next;
    setFull(next);
    spring.current?.set(next ? anchors.current.high : anchors.current.low);
  }
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    panel.showModal();
    const height = createSpring(0, { stiffness: 330, damping: 30 });
    spring.current = height;
    expanded.current = false;
    setFull(false);
    const measure = () => {
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      // Keep at least the first row reachable below the header, filter and grouping controls.
      const pinned = panel.querySelector<HTMLElement>('.portal-pinned-section');
      const row = pinned?.querySelector<HTMLElement>('.portal-pinned-btn');
      const heading = pinned?.querySelector<HTMLElement>('.portal-pin-heading');
      const tools = panel.querySelector<HTMLElement>('.portal-nav-tools');
      const controls = (tools?.offsetHeight ?? 0) + (panel.querySelector('header')?.offsetHeight ?? 0)
        + (panel.querySelector<HTMLElement>('.sheet-handle')?.offsetHeight ?? 0);
      const visible = controls + (heading?.offsetHeight ?? 0) + (row?.offsetHeight ?? 44) * (viewport < 480 ? 1 : 2) + 58;
      anchors.current = { low: Math.min(viewport * .80, Math.max(viewport * .52, visible)), high: viewport * .94 };
      height.set(expanded.current ? anchors.current.high : anchors.current.low, { hard: true });
      drag.current = null;
    };
    measure();
    const observer = new ResizeObserver(() => { if (!drag.current) measure(); });
    panel.querySelectorAll('.portal-nav-tools, .portal-pin-heading').forEach(node => observer.observe(node));
    height.subscribe(value => panel.style.height = `${value}px`);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      height.stop();
      spring.current = null;
      drag.current = null;
      suppressClick.current = false;
      panel.close();
    };
  }, [open]);
  function move(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const delta = gesture.y - event.clientY;
    if (Math.abs(delta) > 3) gesture.moved = true;
    const dt = event.timeStamp - gesture.lastTime;
    if (dt > 0 && event.clientY !== gesture.lastY) {
      gesture.velocity = (gesture.lastY - event.clientY) / dt;
      gesture.lastTime = event.timeStamp;
      gesture.lastY = event.clientY;
    }
    const { low, high } = anchors.current;
    spring.current?.set(resistedHeight(gesture.start + delta, low, high), { hard: true });
  }
  function end(event: PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (!cancelled) move(event);
    drag.current = null;
    suppressClick.current = gesture.moved;
    const { low, high } = anchors.current;
    const velocity = event.timeStamp - gesture.lastTime > 90 ? 0 : gesture.velocity;
    if (!cancelled && gesture.moved && !expanded.current && dismissedOnRelease(event.clientY - gesture.y, velocity)) {
      close();
      return;
    }
    snap(cancelled || !gesture.moved ? expanded.current : expandedOnRelease(spring.current!.getValue(), velocity, low, high));
  }
  return <dialog className="portal-drawer" ref={dialog} aria-label="共享导航" onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientY < bounds.top || event.clientY > bounds.bottom || event.clientX < bounds.left || event.clientX > bounds.right) close();
    }}>
    <button type="button" className="sheet-handle" aria-label={full ? '收起导航面板' : '展开导航面板'} aria-expanded={full}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || !spring.current) return;
        suppressClick.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
        const start = spring.current.getValue();
        spring.current.set(start, { hard: true });
        drag.current = { id: event.pointerId, y: event.clientY, start, lastY: event.clientY, lastTime: event.timeStamp, velocity: 0, moved: false };
      }}
      onPointerMove={move} onPointerUp={event => end(event, false)} onPointerCancel={event => end(event, true)}
      onLostPointerCapture={event => end(event, true)}
      onClick={event => { if (!event.detail || !suppressClick.current) snap(!expanded.current); suppressClick.current = false; }}
    ><span /></button>
    {children}
  </dialog>;
}
