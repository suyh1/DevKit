// React callback ref for a directory/detail split. Measure in the page's
// unscrolled coordinates so browsing the list never changes its own height.
export function measureDirectoryRoom(split: HTMLElement | null) {
  if (!split) return;
  const page = split.closest<HTMLElement>('.workspace, .portal-content');
  function measure() {
    if (!split || !split.getClientRects().length) return;
    const bottom = page ? Math.min(innerHeight, page.getBoundingClientRect().bottom) : innerHeight;
    const top = split.getBoundingClientRect().top + (page?.scrollTop ?? window.scrollY);
    split.style.setProperty('--directory-room', Math.max(160, Math.floor(bottom - top - 12)) + 'px');
  }
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(split);
  if (split.parentElement) observer.observe(split.parentElement);
  if (page) observer.observe(page);
  window.addEventListener('resize', measure);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', measure);
  };
}
