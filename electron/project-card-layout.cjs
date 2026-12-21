const assert = require('node:assert/strict');

module.exports = async function projectCardLayout(js) {
  const sizes = await js(`[...document.querySelectorAll('.pc-card')].map(card => {
    const bar = card.querySelector('.pc-card-actions'), bounds = bar.getBoundingClientRect();
    const buttons = [...bar.querySelectorAll('button')].filter(item => item.offsetWidth && !item.closest('[popover], .pc-probe-result'));
    const rects = buttons.map(item => item.getBoundingClientRect());
    const aligned = rects.length >= 2 && rects.every((r, i) => r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
      Math.abs(r.top - rects[0].top) < 1 && r.height === rects[0].height && (!i || rects[i-1].right <= r.left + 1));
    return [aligned, card.offsetHeight, bar.offsetTop, card.offsetTop, ...buttons.map(item => item.offsetLeft)];
  })`);
  assert.ok(sizes.length);
  for (const [index, row] of sizes.entries()) {
    assert.ok(row[0], 'Project ' + index + ' has misaligned or overflowing controls');
    assert.equal(row[1], sizes[0][1], 'Project ' + index + ' changed the card height');
  }
  return sizes;
};
