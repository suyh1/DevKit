// A directory can reappear and receive keyboard focus before ResizeObserver
// measures the new split. Use the current bounds when scrolling a restored row.
export function updateDirectoryRoom(split: HTMLElement, page = split.closest<HTMLElement>('.workspace, .portal-content')) {
  if (!split.getClientRects().length) return;
  const bottom = page ? Math.min(innerHeight, page.getBoundingClientRect().bottom) : innerHeight;
  const top = split.getBoundingClientRect().top + (page?.scrollTop ?? window.scrollY);
  const room = Math.max(160, Math.floor(bottom - top - 12)) + 'px';
  if (split.style.getPropertyValue('--directory-room') !== room) split.style.setProperty('--directory-room', room);
}

// React callback ref for a directory/detail split. Measure in the page's
// unscrolled coordinates so browsing the list never changes its own height.
export function measureDirectoryRoom(split: HTMLElement | null) {
  if (!split) return;
  const page = split.closest<HTMLElement>('.workspace, .portal-content');
  const measure = () => updateDirectoryRoom(split, page);
  measure();
  let frame = 0;
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(split);
  if (split.parentElement) observer.observe(split.parentElement);
  if (page) observer.observe(page);
  window.addEventListener('resize', measure);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('resize', measure);
  };
}
