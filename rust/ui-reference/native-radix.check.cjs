const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PNG } = require('pngjs');
const { compare, compareGeometry, decode, frozen, inspectCapture, matrix, summarize, validateReference } = require('./native-radix.cjs');

test('a single RGBA step at the last pixel is counted and highlighted', () => {
  const a = Buffer.alloc(16, 52);
  for (let channel = 0; channel < 4; channel++) {
    const b = Buffer.from(a);
    b[12 + channel]++;
    const { stats, diff } = compare(a, b, 2, 2);
    assert.equal(stats.pixels, 4);
    assert.equal(stats.changedPixels, 1);
    assert.equal(stats.maxChannelDelta, 1);
    assert.deepEqual([stats.firstDifference.x, stats.firstDifference.y], [1, 1]);
    assert.deepEqual([...diff.data], [...Buffer.alloc(12, 255), 255, 0, 0, 255]);
  }
  assert.equal(compare(a, a, 2, 2).stats.changedPixels, 0);
});

test('refuses a different viewport instead of resizing', () => {
  const bytes = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  assert.throws(() => decode(bytes, 1, 4), /Expected 1x4/);
});

test('a missing case or a failed self-check after PNG output cannot pass', () => {
  const rows = matrix.map(name => ({ name, changedPixels: 0, pixels: 5, status: 'identical', geometry: { matches: true } }));
  assert.equal(summarize(rows.slice(1)).exitCode, 2);
  assert.equal(summarize(rows, 'executable changed').exitCode, 2);
  assert.equal(summarize([rows[0], rows[0], rows[2], rows[3]]).exitCode, 2);
  assert.deepEqual(summarize(rows), { comparedCases: 4, changedPixels: 0, pixels: 20, exact: true, exitCode: 0 });
  rows[1].status = 'error';
  assert.deepEqual(summarize(rows), { comparedCases: 4, changedPixels: null, pixels: null, exact: false, exitCode: 2 });
  Object.assign(rows[1], { changedPixels: 1, status: 'different' });
  assert.deepEqual(summarize(rows), { comparedCases: 4, changedPixels: 1, pixels: 20, exact: false, exitCode: 1 });
  Object.assign(rows[1], { changedPixels: 0, geometry: { matches: false } });
  assert.equal(summarize(rows).exitCode, 1); // Equal pixels cannot hide a different result rectangle or row count.
});

test('all four final frames and metadata are immutable under source checkout; wrong hosts and editions fail closed', () => {
  assert.deepEqual(fs.readdirSync(frozen).sort(), matrix.flatMap(name => ['json','png'].map(ext => `original-${name}.${ext}`)).sort());
  const host = { platform: 'win32', arch: 'x64' }; // Verify fixture integrity on any CI host; no cross-host candidate is compared.
  for (const name of matrix) {
    const [size, theme] = name.split('-'), width = Number(size);
    const base = path.join(frozen, `original-${name}`);
    const meta = fs.readFileSync(base+'.json'), image = fs.readFileSync(base+'.png');
    const verify = (json, png, version = '3.1.3-rust.2', machine = host) => validateReference(json, png, width, theme, version, machine);
    const { recorded } = verify(meta, image);
    assert.equal(decode(image, width, 720).length, width * 720 * 4);
    assert.deepEqual(recorded, width === 390 ? { rows: 2, result: { x: 37, y: 569, width: 304, height: 115.1875 } }
      : { rows: 1, result: { x: 273, y: 624, width: 740, height: 57.59375 } });
    assert.throws(() => verify(Buffer.concat([meta, Buffer.from('\n')]), image), /JSON SHA-256/);
    assert.throws(() => verify(meta, image.subarray(0, -1)), /PNG SHA-256/);
    assert.throws(() => verify(meta, image, 'other'), /display version/);
    for (const machine of [{ platform: 'linux', arch: 'x64' }, { platform: 'linux', arch: 'arm64' }, { platform: 'darwin', arch: 'arm64' }]) {
      assert.throws(() => verify(meta, image, undefined, machine), /No frozen reference/);
    }
  }
});

const recorded = { rows: 2, result: { x: 37, y: 569, width: 304, height: 115.1875 } };
const metrics = { rows: 2, result: recorded.result, pane: { x: 0, y: 40, width: 390, height: 650 },
  header: { x: 0, y: 0, width: 390, height: 40 }, footer: { x: 0, y: 690, width: 390, height: 30 }, paneScroll: 150.5 };
const line = data => 'geometry ' + JSON.stringify(data);
test('geometry must be a single complete report; fractional coordinates and signed deltas are preserved', () => {
  assert.deepEqual(compareGeometry('log\r\n'+line(metrics)+'\r\n', recorded), { recorded, native: metrics,
    delta: { rows: 0, result: { x: 0, y: 0, width: 0, height: 0 } }, matches: true });
  const shifted = compareGeometry(line({ ...metrics, rows: 1, result: { ...metrics.result, y: 568.5 } }), recorded);
  assert.equal(shifted.matches, false);
  assert.equal(shifted.delta.rows, -1);
  assert.equal(shifted.delta.result.y, -0.5);
  for (const invalid of ['', 'geometry not-json', line(metrics)+'\n'+line(metrics), line({ ...metrics, rows: -1 }),
    line({ ...metrics, paneScroll: null }), line({ ...metrics, pane: {} }), line({ ...metrics, result: { ...metrics.result, width: 0 } })]) {
    assert.throws(() => compareGeometry(invalid, recorded));
  }
});

test('capture, geometry and image errors stay visible together; usable diagnostic frames are still compared', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-native-pixel-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const row = { width: 2, height: 2, native: path.join(dir, 'native.png'), difference: path.join(dir, 'diff.png') };
  const expected = Buffer.alloc(16, 50);
  const png = new PNG({ width: 2, height: 2 });
  png.data.set(expected); png.data[15]++;
  fs.writeFileSync(row.native, PNG.sync.write(png));
  const failedChild = { status: 1, stdout: 'geometry malformed', stderr: 'undo failed' };
  assert.throws(() => inspectCapture(row, failedChild, expected, recorded), /undo failed.*Missing native self-check.*Geometry:/);
  assert.equal(row.changedPixels, 1);
  assert.ok(fs.existsSync(row.difference));
  assert.ok(fs.existsSync(row.native));
  const child = { status: 0, stdout: line(metrics) + '\nNative self-check passed: -9007199254740993\n' };
  inspectCapture(row, child, expected, recorded);
  assert.equal(row.status, 'different');
  png.data.set(expected); fs.writeFileSync(row.native, PNG.sync.write(png));
  inspectCapture(row, child, expected, recorded);
  assert.equal(row.status, 'identical');
  fs.writeFileSync(row.native, 'invalid PNG');
  assert.throws(() => inspectCapture(row, failedChild, expected, recorded), /undo failed.*Geometry:.*Image comparison:/);
});

test('retired recording paths are absent and dirty sources are inert text, not entry points', () => {
  const rust = path.resolve(__dirname, '..');
  for (const name of ['ui-reference/capture.mjs', 'ui-reference/electron.cjs', 'ui-reference/dev/radix.cjs',
    'ui-home/dev/capture.cjs', 'ui-home/dev/original.mjs', 'text-tools/record.cjs', 'text-tools/record-worker.mjs']) {
    assert.equal(fs.existsSync(path.join(rust, name)), false, name);
    assert.match(fs.readFileSync(path.join(rust, name+'.txt'), 'utf8').split('\n')[0], /^Historical .+ \(not executable\)\./);
  }
  for (const name of ['ui-reference/dev/cards-motion.cjs', 'ui-reference/dev/controls-motion.cjs', 'ui-reference/verify-home.cjs',
    'ui-home/dev/skeleton.cjs', 'clipboard-binding/dev/check.cjs']) assert.equal(fs.existsSync(path.join(rust, name)), false, name);
});

test('clean source export: gate needs no git/archive/installer and never treats a failing process as an image', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-frozen-export-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const harness = path.join(dir, 'rust/ui-reference'), file = path.join(harness, 'native-radix.cjs');
  fs.mkdirSync(harness, { recursive: true });
  fs.copyFileSync(__filename.replace('.check.cjs', '.cjs'), file);
  fs.cpSync(frozen, path.join(harness, 'fixtures', path.basename(frozen)), { recursive: true });
  fs.cpSync(path.dirname(require.resolve('pngjs/package.json')), path.join(dir, 'node_modules/pngjs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '3.1.3-rust.2' }));
  const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') env[key] = ''; // No external CLI lookup.
  const run = args => spawnSync(process.execPath, [file, ...args], { env, encoding: 'utf8', cwd: dir, timeout: 10_000 });
  const rejected = run(['--record-old']);
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /Unknown option/);
  assert.equal(fs.existsSync(path.join(dir, 'artifacts')), false);
  // Node rejects --capture. It is deliberately *not* a renderer; no frame is forged for this test.
  const failed = run(['--exe', process.execPath]);
  assert.equal(failed.status, 2, failed.stderr);
  const out = path.join(dir, 'artifacts/rust-ui-fidelity/radix/native');
  const [folder] = fs.readdirSync(out);
  const report = JSON.parse(fs.readFileSync(path.join(out, folder, 'comparison.json')));
  assert.equal(report.exact, false);
  assert.equal(report.changedPixels, null);
  assert.deepEqual(report.cases.map(r => r.name), matrix);
  for (const row of report.cases) {
    assert.equal(row.status, 'error');
    assert.equal(fs.existsSync(row.native), false);
    if (process.platform === 'win32' && process.arch === 'x64') {
      assert.notEqual(row.capture.status, 0);
      assert.match(row.error, /Native --capture failed.*Image comparison:/s);
      assert.ok(row.geometry.recorded.result.width > 0);
    } else {
      assert.equal(row.capture, undefined);
      assert.match(row.error, /No frozen reference/);
    }
  }
});