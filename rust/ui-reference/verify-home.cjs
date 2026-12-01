// Render the Rust-owned section against an independent capture of the full workbench.
// The surrounding sidebar and window chrome come from the reference, so this checks
// the launch section only. Electron and this driver are development dependencies.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const dir = path.join(root, 'artifacts/rust-ui-fidelity');
const cases = ['1080-light', '390-light', '1080-dark', '390-dark'];

if (!process.versions.electron) {
  for (const platform of ['ctrl', 'apple']) {
    execFileSync('cargo', ['run', '--quiet', '--locked', '--manifest-path', 'rust/ui-home/Cargo.toml',
      '--', '--' + platform, '--export', path.join(dir, 'home-' + platform + '.html')], {cwd: root, stdio: 'inherit'});
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawnSync(require('electron'), [__filename], {env, stdio: 'inherit', windowsHide: true});
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
  return;
}

const { app, BrowserWindow, nativeImage, nativeTheme } = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-home-diff-'));
app.setPath('userData', tmp);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('ozone-platform','x11');
}

async function compare(name) {
  const [width, theme] = name.split('-');
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'original-' + name + '.json')));
  const original = nativeImage.createFromPath(path.join(dir, 'original-' + name + '.png'));
  const html = fs.readFileSync(path.join(dir, 'home-' + (report.versions.platform === 'darwin' ? 'apple' : 'ctrl') + '.html'), 'utf8');
  nativeTheme.themeSource = theme;
  const win = new BrowserWindow({ width: Number(width), height: 720, useContentSize: true, show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true } });
  win.webContents.session.webRequest.onBeforeRequest((request, done) => done({cancel: !/^(file:|data:|about:)/.test(request.url)}));
  try {
    await win.loadFile(path.join(dir, 'original-' + name + '.html'));
    const result = await win.webContents.executeJavaScript(`(async(html) => {
      const original = document.querySelector('.home-launch');
      const node = document.createElement('template');
      node.innerHTML = html;
      const candidate = node.content.firstElementChild;
      if (candidate?.className !== original.className || node.content.children.length !== 1) throw Error('Invalid Rust launch section');
      const bounds = original.getBoundingClientRect().toJSON();
      original.replaceWith(candidate);
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return {before: bounds, after: candidate.getBoundingClientRect().toJSON(), html: '<!doctype html>\\n' + document.documentElement.outerHTML};
    })(${JSON.stringify(html)})`);
    assert.deepEqual(result.after, result.before, name + ' layout');
    fs.writeFileSync(path.join(dir, 'rust-section-' + name + '.html'), result.html);
    await new Promise(resolve => setTimeout(resolve, 1100));
    const candidate = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, 'rust-section-' + name + '.png'), candidate.toPNG());
    assert.deepEqual(candidate.getSize(), original.getSize(), name + ' viewport');
    const a = original.toBitmap(), b = candidate.toBitmap();
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++;
    }
    console.log(name, changed, '/', a.length / 4, 'changed pixels');
    return {name, pixels: a.length / 4, changed, section: result.after};
  } finally { win.destroy(); }
}

app.whenReady().then(async () => {
  const reports = [];
  for (const name of cases) reports.push(await compare(name));
  fs.writeFileSync(path.join(dir, 'rust-section-parity.json'), JSON.stringify(reports, null, 2));
  assert.ok(reports.every(item => item.changed === 0), 'Pixel mismatch in launch-section verification');
}).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => {});
app.on('quit', () => fs.rmSync(tmp, {recursive: true, force: true, maxRetries: 4, retryDelay: 250}));
