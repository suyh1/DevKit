const assert = require('node:assert/strict');

module.exports = async function projectCardLayout(js) {
  const sizes = await js(`[...document.querySelectorAll('.pc-card')].map(card => {
    const bar = card.querySelector('.pc-card-actions'), bounds = bar.getBoundingClientRect();
    const buttons = [...bar.querySelectorAll('button')].filter(item => item.offsetWidth && !item.closest('[popover], .pc-probe-result'));
    const rects = buttons.map(item => item.getBoundingClientRect());
    const aligned = rects.length >= 2 && rects.every((r, i) => r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
      Math.abs(r.top - rects[0].top) < 1 && r.height === rects[0].height && (!i || rects[i-1].right <= r.left + 1));
    // Hover and focus change the positioning context. Measure in the
    // card's own coordinates so a changed offsetParent isn't a layout shift.
    const box = card.getBoundingClientRect();
    return [aligned, card.offsetHeight, Math.round(bounds.top - box.top), card.offsetTop,
      ...rects.map(rect => Math.round(rect.left - bounds.left))];
  })`);
  assert.ok(sizes.length);
  for (const [index, row] of sizes.entries()) {
    assert.ok(row[0], 'Project ' + index + ' has misaligned or overflowing controls');
    // A missing variable or wrapped name can make its grid row taller.
    // Within a row controls share a baseline and probes must preserve all measured sizes.
    const first = sizes.find(size => size[3] === row[3]);
    assert.equal(row[1], first[1], 'Project ' + index + ' breaks alignment in its row');
    assert.equal(row[2], first[2], 'Project ' + index + ' moved its action bar');
  }
  return sizes;
};
