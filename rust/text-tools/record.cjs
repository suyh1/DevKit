// Records the original transform in the same Chromium worker environment as the workbench.
const { join, resolve } = require('node:path');
const { writeFileSync } = require('node:fs');

if (!process.versions.electron) {
  const { spawn } = require('node:child_process');
  const { once } = require('node:events');
  async function run() {
    const { createServer } = await import('vite');
    const server = await createServer({
      root: resolve(__dirname, '../..'),
      configFile: false,
      server: { host: '127.0.0.1', port: 0, hmr: false },
      plugins: [{ name: 'record-page', configureServer(server) {
        server.middlewares.use('/record-page', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Parity</title>'); });
      } }],
    });
    try {
      await server.listen();
      const env = { ...process.env, DEVKIT_TEXT_RECORD_PORT: String(server.httpServer.address().port) };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
      const [status] = await once(child, 'exit');
      process.exitCode = status ?? 1;
    } finally {
      await server.close();
    }
  }
  run().catch(error => { console.error(error); process.exitCode = 1; });
  return;
}

const { app, BrowserWindow } = require('electron');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const profile = mkdtempSync(join(tmpdir(), 'devkit-text-record-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();

const cases = [];
function add(tool, option, input, repeat = 1, suffix = '', workbench = false) {
  cases.push({ tool, option, input, ...(repeat !== 1 && { repeat }), ...(suffix && { suffix }), ...(workbench && { workbench }) });
}
for (const sample of ['', '测试 😀\n\0', '\uFEFFa', '!\'()*-._~+ /:?@#$&=;%']) {
  add('base64', 'encode', sample);
  add('url', 'encode', sample);
  for (const algorithm of ['', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']) add('hash', algorithm, sample);
}
for (const sample of ['', 'Zg==', 'Zh==', 'Zg', 'Zm8', 'Zm9', 'Zm9v', 'Z\n \t\u000b\u000c\r\u00a0\ufeffg==',
  '77u/', '77u/YQ==', '77u/77u/', '/w==', '7aCA', 'wK8=', 'wA', 'z', 'x=','zz=', 'AAAA=', '====', 'Z=g=', 'Zg===', 'Zg==x', '-_', '_w', 'ß', '\u0085Zg==', 'Zg＝＝']) add('base64', 'decode', sample);
for (const sample of ['', 'a+b=c', '%00%2F', '%2f%41', '汉%F0%9F%98%80', '%EF%BB%BF', '%C2%A2', '%E2%82%AC', '%F0%9F%98%80',
  '%', '%G0', '%0', '%%41', '%80', '%C0%AF', '%ED%A0%80', '%E2%82', '%F4%90%80%80', '%E2x%82%AC']) add('url', 'decode', sample);
add('url', 'other', 'a b');
add('base64', 'other', 'a b');
add('hash', 'sha-256', 'x');
add('hash', 'SHA-1', '😀', 1000000);
add('hash', 'bad', '😀', 1000000, 'x');
add('base64', 'decode', 'a', 2000001);
add('url', 'encode', '界', 2000000);
add('url', 'encode', '界', 2000000, '', true);
add('url', 'encode', 'a', 2000001);
add('base64', 'encode', '界', 1000000, '', true);
add('base64', 'encode', '界', 1000001, '', true);
for (const input of ['', '你好，DevKit 😄', '\0\n\t\\\x7e\x7f', '\\u0041', '\uFEFF']) {
  add('unicode', 'encode', input);
}
for (const input of ['', '😀\\u003c', '\\u{1F600}\\uD83D\\uDE03', '\\U1234', '\\u00411',
  '\\\\u0041', '\\u{000000}', '\\u{10FFFF}', '\\u{}', '\\u{110000}', '\\u{0000001}',
  '😀\\u{abc', 'a\\u123', '\\ux1234', '\\u１２３４']) add('unicode', 'decode', input);
add('unicode', 'other', '中');
add('unicode', 'encode', '中', 666666, 'abcd', true);
add('unicode', 'encode', '中', 666666, 'abcde', true);
add('unicode', 'decode', 'x', 2000000, '\\u');

async function record() {
  const verify = process.argv.includes('--verify');
  if (verify) {
    for (const input of ['\ud800', '\udfff', 'x\ud800\\u0061', '\\uD800', '\\u{dfff}', '😀\ud800\\u?']) {
      add('unicode', 'encode', input);
      add('unicode', 'decode', input);
    }
    for (const input of ['\ud800', '\udfff%2F', '%E4%B8%AD\ud800', '%C2\ud800%A2']) {
      for (const [id, mode] of [['url','encode'], ['url','decode'], ['base64','encode'], ['base64','decode'], ['hash','SHA-256']]) add(id, mode, input);
    }
  }
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  try {
    await window.loadURL(`http://127.0.0.1:${process.env.DEVKIT_TEXT_RECORD_PORT}/record-page`);
    const results = await window.webContents.executeJavaScript(`(async (cases, verify) => {
      const core = new Worker('/rust/text-tools/record-worker.mjs', { type: 'module' });
      const workbench = new Worker('/src/tool.worker.ts', { type: 'module' });
      const results = [];
      for (const item of cases) {
        const input = item.input.repeat(item.repeat ?? 1) + (item.suffix ?? '');
        const options = { [item.tool === 'hash' ? 'algorithm' : 'mode']: item.option };
        const ask = (worker) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Original worker timed out')), 60000);
          worker.onerror = e => { clearTimeout(timer); reject(Error(e.message)); };
          worker.onmessage = e => { clearTimeout(timer); resolve(e.data); };
          worker.postMessage({ id: item.tool, input, options, limit: verify || !!item.workbench });
        });
        const result = await ask(core);
        if (verify) {
          const actual = await ask(workbench);
          if (actual.error !== result.error || actual.output !== result.output) {
            throw Error('Worker differs for '+item.tool+' '+item.option+' at case '+results.length+': '+(actual.error || 'output'));
          }
          results.push(true);
          continue;
        }
        if (result.output?.length > 256) {
          const bytes = new TextEncoder().encode(result.output);
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          results.push({ bytes: bytes.length, sha256: Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('') });
        } else results.push(result.error === undefined ? { output: result.output } : { error: result.error });
      }
      core.terminate();
      workbench.terminate();
      return results;
    })(${JSON.stringify(cases)}, ${verify})`);
    if (verify) {
      console.log(`Rust/Wasm matches the original in Chromium for ${results.length} worker inputs.`);
      return;
    }
    const lines = cases.map((item, i) => JSON.stringify({ ...item, ...results[i] })).join('\n') + '\n';
    writeFileSync(join(__dirname, 'cases.jsonl'), lines);
    console.log(`Recorded ${cases.length} cases; SHA-256 ${createHash('sha256').update(lines).digest('hex')}`);
  } finally {
    window.destroy();
  }
}
app.whenReady().then(record).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
app.on('quit', () => { try { rmSync(profile, { recursive: true, force: true }); } catch {} });
