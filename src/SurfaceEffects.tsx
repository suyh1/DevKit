import {
  Component, Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore,
  type ReactNode, type RefObject,
} from 'react';
import { usePerformanceMode } from './DisplayMode';
import { reducedMotion } from './motion-primitives';
import './surface-effects.css';

// Keep these imports separate. In particular, the intake and transfer pages
// must not pull Motion or a second React into their static dependency graph.
const Spotlight = lazy(() => import('../build/ui-sources/SpotlightCard'));
const Beam = lazy(() => import('border-beam'));
const NumberRoll = lazy(() => import('./DetailMotion').then(m => ({ default: m.SlidingNumber })));
const Expand = lazy(() => import('./DetailMotion').then(m => ({ default: m.Expand })));
const Marker = lazy(() => import('./DetailMotion').then(m => ({ default: m.TabMarker })));

class Decoration extends Component<{children: ReactNode; fallback?: ReactNode}, {failed:boolean}> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const { children, fallback = null } = this.props;
    return this.state.failed ? fallback : <Suspense fallback={fallback}>{children}</Suspense>;
  }
}

const media = '(prefers-reduced-motion: reduce), (forced-colors: active)';
const subscribe = (notify: () => void) => {
  const query = window.matchMedia?.(media);
  document.addEventListener('visibilitychange', notify);
  query?.addEventListener('change', notify);
  return () => {
    document.removeEventListener('visibilitychange', notify);
    query?.removeEventListener('change', notify);
  };
};
const inactive = () => false;
const skipSubscription = () => () => {};
const available = () => !document.hidden && !!window.matchMedia && !window.matchMedia(media).matches;
function useEffects() {
  const performance = usePerformanceMode();
  return useSyncExternalStore(performance ? skipSubscription : subscribe, performance ? inactive : available, inactive);
}

// A retained pane can be hidden while its job continues. Keep visibility
// checks off the pointer and render hot paths.
function useInView(ref: RefObject<HTMLElement | null>, enabled:boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, enabled]);
  return enabled && visible;
}

export function SurfaceLight() {
  const ref = useRef<HTMLSpanElement>(null);
  const enabled = useEffects();
  const visible = useInView(ref, enabled);
  const [pointed, setPointed] = useState(false);
  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!visible || !host) { setPointed(false); return; }
    // Keyboard-only and touch use should not load or run a global pointer
    // tracker. The first local pointer move opts this surface in.
    const start = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      host.removeEventListener('pointermove', start);
      setPointed(true);
    };
    host.addEventListener('pointermove', start, {passive: true});
    return () => host.removeEventListener('pointermove', start);
  }, [visible]);
  if (!enabled) return null;
  return <span ref={ref} aria-hidden="true" className="surface-light">
    {visible && pointed && <Decoration><Spotlight ambient={false} flare={false} grain={0}
      spotlightColor="var(--accent)" intensity={0.17} borderGlow={0.65} proximity={32} /></Decoration>}
  </span>;
}

export function TaskBeam({active}: {active:boolean}) {
  const enabled = useEffects();
  const ref = useRef<HTMLSpanElement>(null);
  const [lit, setLit] = useState(false);
  // Only a rising edge starts the pulse. Never replay it on returning to
  // a running task or when turning performance mode off.
  useEffect(() => {
    const node = ref.current;
    if (!active || !node || reducedMotion() || document.hidden || !node.getClientRects().length) return;
    setLit(true);
    const off = () => setLit(false);
    const timer = window.setTimeout(off, 1800);
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) off(); }) : null;
    observer?.observe(node);
    return () => { clearTimeout(timer); observer?.disconnect(); off(); };
  }, [active]);
  useEffect(() => { if (!enabled) setLit(false); }, [enabled]);
  if (!enabled || !active) return null;
  return <span ref={ref} className="task-beam" aria-hidden="true">
    {lit && <Decoration><Beam colorVariant="ocean" staticColors duration={1.6}
      strength={0.78} borderRadius={10} theme={document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}>
      <span />
    </Beam></Decoration>}
  </span>;
}

export function SummaryNumber({value}: {value:number}) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useInView(ref, useEffects());
  return <span className="summary-number" ref={ref}>
    {visible && Number.isSafeInteger(value) && value >= 0 && value <= 999999
      ? <Decoration fallback={value}><NumberRoll number={value} initiallyStable /></Decoration>
      : value}
  </span>;
}

// Only short, read-only descriptions go here. Inputs, actions and focus
// remain in the permanent parent, including during a lazy import failure.
export function ShortDetail({open, children}: {open:boolean; children:ReactNode}) {
  const enabled = useEffects();
  // Native details owns the closed state. In particular, opening the
  // plugin directory alone must not request the Motion dependency graph.
  if (!open) return null;
  return enabled ? <Decoration fallback={children}><Expand open={open}>{children}</Expand></Decoration> : children;
}

export function TabHighlight({group, value}: {group: RefObject<HTMLElement | null>; value: string}) {
  return useEffects() ? <Decoration><Marker group={group} value={value} /></Decoration> : null;
}
