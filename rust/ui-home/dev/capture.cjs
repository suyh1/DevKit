// Development-only oracle. Mounts the actual Overview in Electron and Vite.
const { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const root = resolve(__dirname, '../../..');
const crate = resolve(__dirname, '..');
const baseline = '617a1cc00e2e55df90928993c3e7333c575fe8ce';

async function checkHost(web, candidate, profiles, snapshots) {
  const run = code => web.executeJavaScript(code);
  const fixture = "await import('/rust/ui-home/dev/original.mjs')";
  const actual = await run(`(async () => {
    const m = ${fixture};
    await m.selectHost(${candidate});
    const cards = ${JSON.stringify(profiles)}.map(p => m.render(...p).html);
    m.render(['logs','http','git','jar','monitor','projects'],
      ['jar','projects','http','git','monitor','logs'], false, true, true);
    m.opened.length = 0;
    document.querySelector('.home-shared-shortcuts button:first-child svg').firstElementChild
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return cards;
  })()`);
  assert.deepEqual(actual, snapshots.map(s => s.html), 'mounted shared cards');
  const last = '.home-shared-shortcuts button:last-child span';
  const search = '.home-bento-link';
  async function click(selector) {
    const point = await run(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      element.scrollIntoView({ block: 'center' });
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (!element.contains(hit)) throw Error('click target obscured: ' + element.outerHTML + ' at ' + [x, y] + ' under ' + hit?.tagName + '.' + hit?.className);
      return { x, y };
    })()`);
    for (const type of ['mousePressed','mouseReleased']) {
      await web.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
  async function key(selector, key, code, number) {
    await run(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    for (const type of ['keyDown','keyUp']) {
      await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: number,
        text: type === 'keyDown' ? (key === 'Enter' ? '\r' : ' ') : '' });
    }
  }
  await click(last);
  await click(search + ' kbd');
  await key('.home-shared-shortcuts button:first-child', 'Enter', 'Enter', 13);
  await key('.home-shared-shortcuts button:last-child', ' ', 'Space', 32);
  await key(search, 'Enter', 'Enter', 13);
  assert.deepEqual(await run(`(async () => (${fixture}).opened)()`),
    ['jar','logs','search','jar','logs','search'], candidate ? 'Rust host events' : 'original host events');
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', process.env.DEVKIT_ORACLE_PROFILE);
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, width: 1080, height: 720, useContentSize: true,
      webPreferences: { sandbox: true, backgroundThrottling: false } });
    await window.loadURL(process.env.DEVKIT_ORACLE_URL);
    const result = await window.webContents.executeJavaScript(`(async () => {
      const { order, pinned, render } = await import('/rust/ui-home/dev/original.mjs');
      const entries = order.map(id => ({ id, ...render([id], [], false, true, false).buttons[0] }));
      const profiles = [
        [order, pinned, false, true, true], [order, pinned, true, true, true],
        [order.slice().reverse(), [], false, true, true],
        [order, ['invalid', ...order.slice(-8).reverse()], true, true, false],
        [order.slice(0,2), [order.at(-1)], false, true, false],
        [order, pinned, false, false, true], [[], [], false, true, true],
        [order.slice(1,4), [], false, true, false]
      ];
      return { entries, pinned, profiles, snapshots: profiles.map(p => render(...p)) };
    })()`);
    if (!process.env.DEVKIT_ORACLE_WRITE) {
      window.webContents.debugger.attach('1.3');
      for (const width of [1080, 390]) {
        await window.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
          width, height: 720, deviceScaleFactor: 1, mobile: false,
        });
        assert.equal(await window.webContents.executeJavaScript('innerWidth'), width);
        for (const candidate of [false, true]) {
          await checkHost(window.webContents, candidate, result.profiles, result.snapshots);
        }
      }
      window.webContents.debugger.detach();
    }
    writeFileSync(process.env.DEVKIT_ORACLE_JSON, JSON.stringify(result));
    window.destroy();
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
  return;
}

function rustString(text) {
  assert.ok(!text.includes('"##')); return 'r##"' + text + '"##';
}

function launchFromReference(path) {
  const doc = readFileSync(path, 'utf8');
  const start = doc.indexOf('<section class="home-launch"');
  const browse = doc.indexOf('class="overview-library-entry"', start);
  const ending = '</button></div></section>';
  const end = doc.indexOf(ending, browse);
  assert.ok(start >= 0 && browse > start && end > browse);
  return doc.slice(start, end + ending.length).replace(/ data-reference-id="[^"]*"/g, '');
}

async function main() {
  const original = execFileSync('git', ['show', baseline + ':src/Overview.tsx'], { cwd: root, encoding: 'utf8' });
  let baselineLoaded = false;
  const scratch = mkdtempSync(join(tmpdir(), 'devkit-ui-home-'));
  const { createServer } = await import('vite');
  const server = await createServer({
    root, cacheDir: join(scratch, 'vite'), server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    plugins: [{ name: 'home-oracle', enforce: 'pre', load(id) {
      if (id.replaceAll('\\', '/').endsWith('/src/Overview.tsx?home-original')) {
        baselineLoaded = true;
        return original;
      }
    }, configureServer(server) {
      server.middlewares.use('/render-home', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta charset="utf-8"><main id="root" class="workspace overview-workspace" style="height:100vh"></main>'); });
    } }],
  });
  try {
    await server.listen();
    const fixture = join(scratch, 'dom.json');
    const env = { ...process.env, DEVKIT_ORACLE_URL: `http://127.0.0.1:${server.httpServer.address().port}/render-home`,
      DEVKIT_ORACLE_JSON: fixture, DEVKIT_ORACLE_PROFILE: join(scratch, 'profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    if (process.argv.includes('--write')) env.DEVKIT_ORACLE_WRITE = '1';
    const child = spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
    const [status] = await once(child, 'exit');
    assert.equal(status, 0, 'original component render failed');
    assert.ok(baselineLoaded, 'the immutable Overview source must be loaded');
    const { entries, pinned, profiles, snapshots } = JSON.parse(readFileSync(fixture, 'utf8'));
    const references = ['1080-light','390-light','1080-dark','390-dark']
      .map(name => join(root, 'artifacts/rust-ui-fidelity', `original-${name}.html`))
      .filter(existsSync).map(launchFromReference);
    const full = references[0] ?? readFileSync(join(crate, 'dev/default.html'), 'utf8');
    for (const reference of references) assert.equal(reference, full, 'full application defaults differ');
    const autoId = html => /<textarea\b[^>]*\bid="([^"]+)"/.exec(html)[1];
    const fullId = autoId(full);
    const standaloneId = autoId(snapshots[0].section);
    assert.equal(snapshots[0].section.replace(standaloneId, fullId), full, 'isolated and full application render differ');
    const icons = snapshots[0].actionIcons;
    assert.deepEqual(icons[0].slice(1), icons[1].slice(1));
    const shortcut = ({ id, name, icon }) => `    Workspace { id: ${JSON.stringify(id)}, name: ${rustString(name)}, icon: ${rustString(icon)} },`;
    const registry = '// Generated from the original Overview DOM by dev/capture.cjs.\nuse super::Workspace;\n\n' +
      'pub(super) const DEFAULT_PINNED: &[&str] = &[' + pinned.map(JSON.stringify).join(', ') + '];\n\n' +
      '#[rustfmt::skip]\npub(super) const WORKSPACES: &[Workspace] = &[\n' +
      entries.map(shortcut).join('\n') + '\n];\n\n' +
      '#[rustfmt::skip]\npub(super) const QUICK: &[Workspace] = &[\n' +
      snapshots[0].quick.map((item, i) => shortcut({ id: ['json','timestamp','diff'][i], ...item })).join('\n') + '\n];\n\n' +
      '#[rustfmt::skip]\npub(super) const ACTION_ICONS: &[&str] = &[\n' +
      [icons[0][0],icons[1][0],...icons[0].slice(1)].map(s => '    '+rustString(s)+',').join('\n') + '\n];\n\n' +
      'pub(super) const LABEL_WIDTHS: &[&str] = &[' + snapshots[0].labelWidths.map(JSON.stringify).join(', ') + '];\n' +
      'pub(super) const FIELD_ID: &str = ' + JSON.stringify(fullId) + ';\n';
    const outputs = {
      'src/registry.rs': registry,
      'dev/default.html': full,
      'src/browse.svg': snapshots[0].browse,
    };
    if (process.argv.includes('--write')) {
      for (const [name, data] of Object.entries(outputs)) writeFileSync(join(crate, name), data);
      console.log(`Updated ${entries.length} original workspace buttons and initial launch assets`);
      return;
    }
    for (const [name, data] of Object.entries(outputs)) assert.equal(readFileSync(join(crate, name), 'utf8'), data, name);
    // The comparison tool uses no web assets or Node at runtime.
    for (const [index, [order, pins, apple, workspace, search]] of profiles.entries()) {
      const run = spawnSync('cargo', ['run', '--quiet', '--locked', '--manifest-path', join(crate, 'Cargo.toml'), '--',
        '--shared', order.join(','), pins.join(','), String(apple), String(workspace), String(search)], { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout, snapshots[index].html, `shared profile ${index}`);
    }
    for (let i = 0; i < 2; i++) {
      const run = spawnSync('cargo', ['run', '--quiet', '--locked', '--manifest-path', join(crate, 'Cargo.toml'), '--', i ? '--apple' : '--ctrl'], { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout, snapshots[i].section.replace(standaloneId, fullId), `launch profile ${i}`);
      if (!i) assert.equal(run.stdout, full, 'full application launch subtree');
    }
    console.log(`${profiles.length} shared cards and 2 complete launch sections matched original Electron DOM, ${references.length} full-window references available; original and Rust host passed mouse/keyboard callbacks`);
  } finally {
    await server.close();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
