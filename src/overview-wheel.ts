// A burst that has scrolled within one pane must stop at its edge. Only a new
// burst starting at the edge can switch panes. Everything else stays native.
export function overviewWheel() {
  let at = -Infinity, direction = 0, distance = 0, scrolling = false;
  return (now: number, switched: number, delta: number, inLibrary: boolean, canScroll: () => boolean) => {
    const sign = Math.sign(delta);
    if (now - at > 160 || direction !== sign) {
      direction = sign;
      distance = 0;
      scrolling = false;
    }
    at = now;
    if (scrolling) return false;
    if (now - switched < 420 || direction !== (inLibrary ? -1 : 1) || canScroll()) {
      scrolling = true;
      return false;
    }
    distance += Math.abs(delta);
    if (distance < 30) return false;
    scrolling = true;
    return true;
  };
}
