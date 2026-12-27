const assert = require('node:assert/strict');

// macOS runners can start with Reduce transparency enabled. Verify both the
// user's actual preference and both rendering modes without changing the OS.
module.exports = async function checkTransparency(window) {
  const wc = window.webContents;
  const read = () => wc.executeJavaScript(`({
    reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches,
    forced: matchMedia('(forced-colors: active)').matches,
    contrast: matchMedia('(prefers-contrast: more)').matches,
    performance: document.documentElement.dataset.displayMode === 'performance',
    navigation: getComputedStyle(document.querySelector('.app > .sidebar')).backdropFilter,
    content: getComputedStyle(document.querySelector('.settings-section')).backdropFilter,
    input: getComputedStyle(document.querySelector('.smart-open textarea')).backdropFilter
  })`);
  const verify = ({ reduced, forced, contrast, performance, navigation, content, input }) => {
    assert.equal(content, 'none', 'settings text stays on a solid panel');
    assert.equal(input, 'none', 'the workbench editor stays sharp');
    if (reduced || forced || contrast || performance) assert.equal(navigation, 'none');
    else assert.match(navigation, /blur\(20px\) saturate\(1\.25\)/);
  };
  const native = await read();
  console.log('Panel transparency', native);
  verify(native);
  const session = wc.debugger;
  const attached = session.isAttached();
  if (!attached) session.attach('1.3');
  try {
    for (const [value, contrast, forced] of [
      ['no-preference', 'no-preference', 'none'],
      ['reduce', 'no-preference', 'none'],
      ['no-preference', 'more', 'none'],
      ['no-preference', 'no-preference', 'active'],
    ]) {
      await session.sendCommand('Emulation.setEmulatedMedia', {features: [
        {name: 'prefers-reduced-transparency', value}, {name: 'forced-colors', value: forced},
        {name: 'prefers-contrast', value: contrast}
      ]});
      const panel = await read();
      assert.equal(panel.forced, forced === 'active');
      if (!panel.forced) assert.equal(panel.contrast, contrast === 'more');
      assert.equal(panel.reduced, value === 'reduce');
      verify(panel);
    }
  } finally {
    try { await session.sendCommand('Emulation.setEmulatedMedia', {features: []}); }
    finally { if (!attached) session.detach(); }
  }
  assert.deepEqual(await read(), native);
};
