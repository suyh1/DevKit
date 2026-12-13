const assert = require('node:assert/strict');

// macOS runners can start with Reduce transparency enabled. Verify both the
// user's actual preference and both rendering modes without changing the OS.
module.exports = async function checkTransparency(window) {
  const wc = window.webContents;
  const read = () => wc.executeJavaScript(`({
    reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches,
    forced: matchMedia('(forced-colors: active)').matches,
    filter: getComputedStyle(document.querySelector('.settings-section')).backdropFilter
  })`);
  const verify = ({ reduced, forced, filter }) => {
    if (reduced || forced) assert.equal(filter, 'none');
    else assert.match(filter, /blur\(24px\)/);
  };
  const native = await read();
  console.log('Panel transparency', native);
  verify(native);
  const session = wc.debugger;
  const attached = session.isAttached();
  if (!attached) session.attach('1.3');
  try {
    for (const value of ['no-preference','reduce']) {
      await session.sendCommand('Emulation.setEmulatedMedia', {features: [
        {name: 'prefers-reduced-transparency', value}, {name: 'forced-colors', value: 'none'}
      ]});
      const panel = await read();
      assert.equal(panel.forced, false);
      assert.equal(panel.reduced, value === 'reduce');
      verify(panel);
    }
  } finally {
    try { await session.sendCommand('Emulation.setEmulatedMedia', {features: []}); }
    finally { if (!attached) session.detach(); }
  }
  assert.deepEqual(await read(), native);
};
