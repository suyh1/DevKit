// Local developer gate. Never render a reference HTML file or pass reference pixels to the executable.
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, isDeepStrictEqual } = require('node:util');
const { PNG } = require('pngjs');

const root = path.resolve(__dirname, '../..');
const revision = '617a1cc00e2e55df90928993c3e7333c575fe8ce';
const input = '-0x20000000000001', output = '-9007199254740993';
const matrix = ['1080-light', '390-light', '1080-dark', '390-dark'];
const frozen = path.join(__dirname, 'fixtures/radix-win32-x64');
// Each digest authenticates the exact original metadata, including the original
// PNG digest, not merely a self-consistent pair of replaceable input files.
const metadataHashes = {
  '1080-light': '3f45931547390cbcf29ae8df916717bc85fefcead5112ef1f653297ad32a29d8',
  '390-light': '743810e1bf4ef02753f51657e885c49325e1c06220d0478a7e8dcced0cf6c9b4',
  '1080-dark': '4f5591452485eeb7938af97a68324893eddee6dd6eab94160072a198f30855e1',
  '390-dark': '1add10f368a033deb28b55dfd0e36e830a70a6034323569c7d658c110f2cbac5',
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };

function validateReference(metadata, bytes, width, theme, displayVersion, host = process) {
  check(sha(metadata) === metadataHashes[`${width}-${theme}`], 'Frozen JSON SHA-256 mismatch');
  const meta = JSON.parse(metadata);
  const { source, viewport, versions, paintBackend } = meta;
  check(source?.kind === 'baseline' && source.source === 'git-archive' && source.revision === revision,
    'Not the pinned git-archive Electron baseline');
  check(source.sourceVersion === '3.1.2' && source.displayVersion === displayVersion,
    'Frozen reference has a different source/display version');
  check(meta.pngSha256 === sha(bytes), 'Baseline PNG SHA-256 mismatch');
  check(viewport?.width === width && viewport.height === 720 && viewport.dpr === 1 && meta.theme === theme,
    'Wrong baseline viewport, DPR or theme');
  check(meta.input === input && meta.output === output, 'Wrong radix input/output');
  const result = meta.elements?.find(el => el.selector === '.number-result code');
  check(result?.text === output && result.rect?.top >= 0 && result.rect.bottom <= 720 && result.rect.bottom > result.rect.top,
    'Reference does not show the completed radix result');
  check(versions?.platform === host.platform && versions.arch === host.arch,
    `No frozen reference for ${host.platform}/${host.arch}; recording is ${versions.platform}/${versions.arch}`);
  check(paintBackend?.rasterization === 'disabled_software' && paintBackend.gpu_compositing === 'disabled_software',
    'Expected the reference collector’s software rasterizer and compositor');
  return { provenance: { source, versions, paintBackend }, recorded: { rows: width === 390 ? 2 : 1,
    result: rect(result.rect, 'recorded result') } };
}

const coordinates = ['x', 'y', 'width', 'height'];
function rect(raw, label) {
  check(coordinates.every(key => Number.isFinite(raw?.[key])) && raw.width > 0 && raw.height > 0, `Invalid ${label} rectangle`);
  return Object.fromEntries(coordinates.map(key => [key, raw[key]]));
}

function compareGeometry(stdout, recorded) {
  const lines = (stdout ?? '').split(/\r?\n/).filter(line => line.startsWith('geometry '));
  check(lines.length === 1, `Expected one geometry record in stdout, got ${lines.length}`);
  const raw = JSON.parse(lines[0].slice('geometry '.length));
  check(Number.isSafeInteger(raw?.rows) && raw.rows > 0 && Number.isFinite(raw.paneScroll), 'Invalid rows or paneScroll');
  const native = { rows: raw.rows, paneScroll: raw.paneScroll };
  for (const key of ['result', 'pane', 'header', 'footer']) native[key] = rect(raw[key], key);
  const delta = { rows: native.rows - recorded.rows, result: Object.fromEntries(coordinates.map(key =>
    [key, native.result[key] - recorded.result[key]])) };
  const matches = delta.rows === 0 && Object.values(delta.result).every(n => n === 0);
  return { recorded, native, delta, matches }; // Deltas are native minus original, in CSS px (rows in lines).
}

function decode(bytes, width, height) {
  const png = PNG.sync.read(bytes);
  check(png.width === width && png.height === height, `Expected ${width}x${height}, got ${png.width}x${png.height}`);
  check(png.depth === 8 && [2, 6].includes(png.colorType) && !png.transColor, 'Expected RGB8 or RGBA8 PNG');
  return png.data; // RGBA8; pngjs adds opaque alpha to RGB, no gamma correction or compositing.
}

function compare(a, b, width, height) {
  const diff = new PNG({ width, height });
  const pixels = width * height;
  check(a.length === pixels * 4 && b.length === a.length, 'Invalid RGBA length');
  diff.data.fill(255);
  let changedPixels = 0, maxChannelDelta = 0, firstDifference = null;
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i+1] - b[i+1]),
      Math.abs(a[i+2] - b[i+2]), Math.abs(a[i+3] - b[i+3]));
    if (delta === 0) continue;
    changedPixels++;
    maxChannelDelta = Math.max(delta, maxChannelDelta);
    firstDifference ??= { x: (i / 4) % width, y: Math.floor(i / 4 / width),
      referenceRGBA: [...a.subarray(i, i+4)], nativeRGBA: [...b.subarray(i, i+4)] };
    diff.data[i+1] = diff.data[i+2] = 0; // Red for *every* mismatch, including a single alpha step.
  }
  return { diff, stats: { pixels, changedPixels, maxChannelDelta, firstDifference } };
}

function summarize(rows, runError) {
  const comparedCases = rows.filter(row => Number.isInteger(row.changedPixels)).length;
  const complete = !runError && comparedCases === matrix.length && rows.length === matrix.length &&
    matrix.every(name => rows.some(r => r.name === name)) && rows.every(r => ['different', 'identical'].includes(r.status));
  const changedPixels = complete ? rows.reduce((n, row) => n + row.changedPixels, 0) : null;
  const pixels = complete ? rows.reduce((n, row) => n + row.pixels, 0) : null;
  const exact = complete && changedPixels === 0 && rows.every(row => row.geometry?.matches === true);
  return { comparedCases, changedPixels, pixels, exact, exitCode: !complete ? 2 : exact ? 0 : 1 };
}

// Capture exit, reported state, geometry, and PNG are independent evidence. Keep
// all errors (and a freshly written frame) even if another check failed first.
function inspectCapture(row, child, expected, recorded) {
  const errors = [];
  row.capture = { status: child.status, signal: child.signal, stdout: child.stdout?.trim(), stderr: child.stderr?.trim() };
  if (child.error || child.status !== 0 || child.signal) {
    row.capture.error = child.error?.message ?? `Native --capture failed (exit ${child.status}, signal ${child.signal}): ${row.capture.stderr}`;
    errors.push(row.capture.error);
  }
  if (!row.capture.stdout?.split(/\r?\n/).some(line => line.endsWith(`: ${output}`))) errors.push('Missing native self-check result in stdout');
  row.geometry = { recorded };
  try { row.geometry = compareGeometry(row.capture.stdout, recorded); }
  catch (err) { errors.push(`Geometry: ${err.message}`); }
  try {
    const actual = fs.readFileSync(row.native);
    row.nativeSha256 = sha(actual);
    const { diff, stats } = compare(expected, decode(actual, row.width, row.height), row.width, row.height);
    Object.assign(row, stats);
    fs.writeFileSync(row.difference, PNG.sync.write(diff));
  } catch (err) { errors.push(`Image comparison: ${err.message}`); }
  if (errors.length) throw Error(errors.join('; '));
  row.status = row.changedPixels || !row.geometry.matches ? 'different' : 'identical';
}

function run() {
  const { values } = parseArgs({ options: { exe: { type: 'string' }, reference: { type: 'string' }, 'out-root': { type: 'string' } } });
  check(values.exe, 'Usage: node rust/ui-reference/native-radix.cjs --exe FILE [--reference DIR] [--out-root DIR]');
  const exe = fs.realpathSync(values.exe);
  const reference = path.resolve(values.reference ?? frozen);
  const outRoot = path.resolve(values['out-root'] ?? path.join(root, 'artifacts/rust-ui-fidelity/radix/native'));
  const displayVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
  const executableSha256 = sha(fs.readFileSync(exe));
  fs.mkdirSync(outRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(outRoot, 'run-')); // Never reuse an earlier successful capture.
  const report = { revision, input, output, dpr: 1, comparison: 'Full viewport, RGBA8, zero tolerance',
    startedAt: new Date().toISOString(), harnessSha256: sha(fs.readFileSync(__filename)),
    executable: exe, executableSha256, node: process.version, pngjs: require('pngjs/package.json').version,
    platform: process.platform, arch: process.arch,
    reference, cases: [] };
  for (const name of matrix) {
    const [size, theme] = name.split('-');
    const width = Number(size), height = 720;
    const row = { name, width, height, theme, reference: path.join(reference, `original-${name}.png`),
      metadata: path.join(reference, `original-${name}.json`), native: path.join(dir, `native-${name}.png`),
      difference: path.join(dir, `diff-${name}.png`) };
    report.cases.push(row);
    try {
      const metaBytes = fs.readFileSync(row.metadata);
      const bytes = fs.readFileSync(row.reference);
      row.metadataSha256 = sha(metaBytes);
      row.referenceSha256 = sha(bytes);
      const { provenance, recorded } = validateReference(metaBytes, bytes, width, theme, displayVersion);
      report.baseline ??= provenance;
      check(isDeepStrictEqual(provenance, report.baseline), 'Inconsistent source, renderer or host across baseline cases');
      const expected = decode(bytes, width, height);

      row.argv = ['--capture', row.native, size, String(height), theme];
      const child = spawnSync(exe, row.argv, { cwd: dir, encoding: 'utf8', timeout: 90_000, windowsHide: true });
      inspectCapture(row, child, expected, recorded);
      console.log(`${name}: ${row.changedPixels}/${row.pixels} differing pixels; geometry delta ${JSON.stringify(row.geometry.delta)}`);
    } catch (err) {
      row.status = 'error';
      row.error = err.message;
      console.error(`${name}: ${row.error}${row.pixels ? ` (${row.changedPixels}/${row.pixels} differing pixels, diagnostic only)` : ''}`);
    }
  }
  // The caller may be rebuilding the supplied path. Don't certify a mixed run.
  try { check(sha(fs.readFileSync(exe)) === executableSha256, 'Executable changed during capture'); }
  catch (err) { report.error = err.message; }
  Object.assign(report, summarize(report.cases, report.error));
  const file = path.join(dir, 'comparison.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  console.log(`${report.exitCode !== 2 ? `${report.changedPixels}/${report.pixels} differing pixels` : 'INCOMPLETE'}; exit ${report.exitCode}: ${file}`);
  return report.exitCode;
}

if (require.main === module) {
  try { process.exitCode = run(); }
  catch (err) { console.error(err.message); process.exitCode = 2; }
}
module.exports = { compare, compareGeometry, decode, frozen, inspectCapture, matrix, summarize, validateReference };