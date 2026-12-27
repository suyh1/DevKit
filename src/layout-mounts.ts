import type { Layout } from './AppearanceExtensions';
import type { resolveLayout } from './layout-selection';

// Check only the mounts the host promises to keep on screen. A hidden
// workspace, a collapsed drawer and an unopened menu are normal states.
export function watchLayoutMounts(layout: ReturnType<typeof resolveLayout>, suspend: (entry: Layout) => void) {
  const shell = document.querySelector<HTMLElement>('.app');
  if (!shell || typeof ResizeObserver === 'undefined') return;
  const probes: (() => Layout | undefined)[] = [];
  let frame = 0;
  function check() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!shell?.isConnected || document.hidden) return;
      for (const probe of probes) {
        const failed = probe();
        if (failed) { suspend(failed); return; }
      }
    });
  }
  const observer = new ResizeObserver(check);
  const mutations = new MutationObserver(check);
  const observeItems = (area: Element, selector: string) => {
    mutations.observe(area,{ childList:true, subtree:true });
    for (const item of area.querySelectorAll(selector)) observer.observe(item);
    observer.observe(area);
  };
  const attributes: Record<string, string> = {
    'shell.navigation': 'navigation', 'shell.layout': 'frame', 'overview.layout': 'overview', 'tool.card': 'card',
  };
  for (const [slot, attribute] of Object.entries(attributes)) {
    const entry = layout.active(slot)[0];
    if (!entry) continue;
    probes.push(() => shell.dataset[attribute] === entry.layout.variant ? undefined : entry);
  }
  const nav = layout.active('shell.navigation')[0];
  if (nav) {
    const sidebar = shell.querySelector<HTMLElement>(':scope > .sidebar');
    if (sidebar) observer.observe(sidebar);
    probes.push(() => !sidebar?.isConnected || (!sidebar.inert && (!sidebar.offsetWidth || !sidebar.offsetHeight)) ? nav : undefined);
  }
  const frameEntry = layout.active('shell.layout')[0];
  if (frameEntry) {
    const main = shell.querySelector<HTMLElement>(':scope > main');
    if (main) observer.observe(main);
    probes.push(() => !main?.isConnected || !main.offsetWidth || !main.offsetHeight ? frameEntry : undefined);
  }
  const footer = shell.querySelector('.extension-status');
  if (layout.status.length) {
    if (footer) observeItems(footer, '[data-layout-status]');
    probes.push(() => {
      // The document focus mode hides the entire footer while it owns the viewport.
      if (shell.hasAttribute('data-editor-focus')) return;
      if (!footer?.isConnected || !footer.getClientRects().length) return layout.status[0];
      const open = !!footer.querySelector(':popover-open');
      const keys = new Set(Array.from(footer.querySelectorAll<HTMLElement>('[data-layout-status]'))
        .filter(e => !open || e.offsetHeight).map(e => e.dataset.layoutStatus));
      return layout.status.find(entry => !keys.has(entry.key));
    });
  }
  if (layout.widgets.length) {
    const overview = shell.querySelector('.overview-workspace');
    if (overview) observeItems(overview,'[data-layout-widget]');
    probes.push(() => {
      if (!overview?.querySelector<HTMLElement>('.home-launch-content')?.offsetWidth) return;
      const keys = new Set(Array.from(overview.querySelectorAll<HTMLElement>('[data-layout-widget]'))
        .filter(e => e.offsetHeight).map(e => e.dataset.layoutWidget));
      return layout.widgets.find(entry => !keys.has(entry.key));
    });
  }
  if (!probes.length) return;
  mutations.observe(shell, { childList:true, attributes:true, attributeFilter:['data-editor-focus', ...Object.values(attributes).map(v => 'data-' + v)] });
  document.addEventListener('visibilitychange', check);
  check();
  return () => {
    mutations.disconnect();
    observer.disconnect();
    document.removeEventListener('visibilitychange', check);
    cancelAnimationFrame(frame);
  };
}
