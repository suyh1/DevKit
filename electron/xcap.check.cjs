const assert = require('node:assert/strict');
const test = require('node:test');
const { loadXcap, nativeFrames, mapMonitors } = require('./xcap.cjs');
const { crop, shift } = require('./capture-scroll.cjs');
const { readFileSync } = require('node:fs');
const path = require('node:path');

test('the installed N-API module supports raw XCap frames without reading any pixels', async (t) => {
  if (process.platform === 'darwin' && process.arch === 'x64')
    return t.skip('Intel packaging runner checks the arm64 payload at staging');
  const native = loadXcap();
  assert.equal(typeof native.Monitor.prototype.captureImage, 'function');
  assert.equal(typeof native.Image.prototype.toRaw, 'function');
  const { checkXcap } = await import('../scripts/xcap.mjs');
  const file = Object.keys(require.cache).find(
    (f) => f.endsWith('.node') && path.basename(f).startsWith('node-screenshots.'),
  );
  const bytes = readFileSync(file);
  checkXcap(bytes, process.platform + '-' + process.arch);
  assert.throws(() => checkXcap(bytes.subarray(1), process.platform + '-' + process.arch));
});
test('pair negative origins and raw RGBA frames without depending on native display IDs', async () => {
  const fake = (x, v) => ({
    x: () => x,
    y: () => 0,
    width: () => 100,
    height: () => 100,
    captureImage: async () => ({ width: 100, height: 100, toRaw: () => Buffer.alloc(40000, v) }),
  });
  const first = fake(-100, 3),
    second = fake(0, 8);
  const displays = [-100, 0].map((x) => ({ bounds: { x, y: 0 } }));
  const native = {
    Monitor: { all: () => [second, first] },
    Window: {
      all: () => [
        {
          isMinimized: () => false,
          pid: () => 0,
          x: () => -50,
          y: () => 0,
          width: () => 120,
          height: () => 110,
        },
      ],
    },
  };
  const targets = await nativeFrames(native, displays, {}, true);
  assert.deepEqual(
    targets.map((t) => t.frame.pixels[0]),
    [3, 8],
  );
  assert.deepEqual(
    targets.map((t) => t.frame.rects),
    [[[50, 0, 100, 100]], [[0, 0, 70, 100]]],
  );
  assert.throws(() => mapMonitors(displays, [first], {}));
});
test('long capture appends only new rows and rejects ambiguous, unchanged or unrelated frames', () => {
  const width = 200,
    height = 300;
  const pixels = require('node:crypto').randomBytes(width * height * 4);
  const frame = { width, height, pixels };
  const a = crop(frame, [10, 0, 160, 180]);
  const b = crop(frame, [10, 120, 160, 180]);
  assert.equal(shift(a, b, 160, 180), 120);
  assert.equal(shift(a, a, 160, 180), 0);
  assert.equal(shift(a, Buffer.alloc(a.length), 160, 180), 0);
  assert.throws(() => crop(frame, [-1, 0, 200, 300]));
  assert.deepEqual(Buffer.concat([a, b.subarray(60 * 160 * 4)]), crop(frame, [10, 0, 160, 300]));
});
test('multi-display pixel budget rejects oversized batches before any native capture', async () => {
  let calls = 0;
  const monitors = [0, 7680].map((x) => ({
    x: () => x,
    y: () => 0,
    width: () => 7680,
    height: () => 4320,
    captureImage: async () => {
      calls++;
    },
  }));
  const displays = monitors.map((m) => ({ bounds: { x: m.x(), y: 0 } }));
  const native = { Monitor: { all: () => monitors } };
  await assert.rejects(nativeFrames(native, displays, {}, false), /尺寸超出范围/);
  assert.equal(calls, 0);
});
test('early rejection still checks every plausible overlap, including later ties and noisy matches', () => {
  const width = 131,
    height = 199;
  const bytesPerRow = width * 4;
  function compare(period, noise) {
    const frame = Buffer.alloc((height + 30) * bytesPerRow);
    for (let y = 0; y < height + 30; y++)
      frame.fill(24 + (((y % period) ** 2 * 29) % 223), y * bytesPerRow, (y + 1) * bytesPerRow);
    const next = Buffer.from(frame.subarray(30 * bytesPerRow));
    for (let i = 0; i < next.length; i++) next[i] += noise;
    return shift(frame.subarray(0, height * bytesPerRow), next, width, height);
  }
  assert.equal(compare(60, 0), 0);
  assert.equal(compare(233, 6), 30);
  assert.equal(compare(233, 7), 0);
});
