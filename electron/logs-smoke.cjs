const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { BrowserWindow } = require('electron');

module.exports = async (window, output) => {
  window.webContents.setBackgroundThrottling(false); window.show(); window.setContentSize(1440, 900);
  const js = source => window.webContents.executeJavaScript(source, true);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function checkFooters(contents, count) {
    const panes = await contents.executeJavaScript(`(() => {
      const visible = [...document.querySelectorAll('.log-pane')].filter(p => p.getClientRects().length);
      return visible.map(pane => {
        const box = pane.getBoundingClientRect();
        const fields = [...pane.querySelectorAll('footer [role="status"], footer small, footer button')];
        const bounds = fields.map(el => el.getBoundingClientRect());
        const fits = fields.every((el, i) => {
          const r = bounds[i];
          return r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom &&
            el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
            bounds.slice(0, i).every(other => r.left >= other.right || other.left >= r.right ||
              r.top >= other.bottom || other.top >= r.bottom);
        });
        const copy = pane.querySelector('.resource-copy button');
        copy.focus({ preventScroll: true });
        const link = pane.querySelector('.resource-copy input').getBoundingClientRect();
        const reachable = link.width > 0 && link.left >= box.left && link.right <= box.right && link.top >= box.top;
        copy.blur();
        return { width: box.width, fits, reachable, output: pane.querySelector('pre').clientHeight };
      });
    })()`, true);
    assert.equal(panes.length, count);
    for (const p of panes) assert.ok(p.fits && p.reachable && p.output > 32, 'Log controls fit without covering the output ' + JSON.stringify(p));
  }
  const wait = async (contents, expression) => { for (let i = 0; i < 200; i++) { if (await contents.executeJavaScript(expression, true)) return; await delay(50); } throw Error('Log UI condition failed: ' + expression + '\n' + await contents.executeJavaScript('document.body.innerText')); };
  const ipc = async (module, action, value) => { const result = await js(`window.${module}.request(${JSON.stringify(action)},${JSON.stringify(value) ?? '{}'})`); assert.equal(result.error, undefined); return result.data; };
  const click = text => js(`[...document.querySelectorAll('.log-center button')].find(e=>e.textContent.trim()===${JSON.stringify(text)}).click()`);
  const fill = async (label, value) => js(`(()=>{const e=document.querySelector('[aria-label=${JSON.stringify(label)}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  const folder = path.join(output, 'logs-fixture'); await fs.mkdir(folder, { recursive: true });
  const main = path.resolve(folder, 'nginx.conf'), log = path.resolve(folder, 'gateway.log');
  await fs.writeFile(log, 'INFO gateway ready\nERROR upstream failed\n');
  await fs.writeFile(main, 'error_log gateway.log;\nevents {}\nhttp { access_log access.log; }\n'); await fs.writeFile(path.join(folder, 'access.log'), 'INFO request GET /\n');
  for (const [index, name] of ['应用 A', '应用 B'].entries()) {
    const filename = path.resolve(folder, `app${index}.jar`); await fs.writeFile(filename, 'fixture; never executed');
    await fs.writeFile(path.resolve(folder, `app${index}.log`), `INFO started ${index}\nERROR failure ${index} password=private-value\n`);
    const state = await ipc('devkitJar', 'get'); await ipc('devkitJar', 'upsert', { revision: state.revision, instance: { name, jar: filename, logMode: 'file' } });
  }
  await fs.writeFile(path.join(folder,'app0.log.1'), '2026-11-01T08:00:00Z ArchiveException token=archived-secret\n    at archiveFixture\n');
  const nginx = await ipc('devkitNginx', 'get'); await ipc('devkitNginx', 'upsert', { revision: nginx.revision, instance: { name: '网关', main, files: [], prefix: path.resolve(folder), executable: '', platform: process.platform } });
  let remote;
  try {
    assert.equal(await js(`document.querySelector('.shared-sidebar-trigger').getAttribute('aria-expanded')`), 'false', 'Shared sidebar starts collapsed');
    await js(`document.querySelector('.shared-sidebar-trigger').click()`);
    await wait(window.webContents, `!!document.querySelector('#shared-sidebar-panel:popover-open')`);
    const sidebarModules = await js(`[...document.querySelectorAll('#shared-sidebar-panel .category-tool strong')].map(label => label.textContent).sort()`);
    await require('./plugin-test-suite.cjs').desktop('catalog-samples').sidebarSamples({ sidebarModules });
    assert.equal(await js(`!!document.querySelector('#shared-sidebar-panel [title="远程主机与终端"]')`), true);
    await js(`document.querySelector('#shared-sidebar-panel [title="日志中心"]').click()`);
    await wait(window.webContents, `!document.querySelector('#shared-sidebar-panel:popover-open')`);
    const minimum = window.getMinimumSize(); window.setMinimumSize(360, 600);
    await js(`document.querySelector('.topbar button[aria-label="收起导航"]').click()`);
    for (const width of [1440, 1024, 768]) {
      window.setContentSize(width, 900); await delay(150);
      if (await js(`document.querySelector('.app').hasAttribute('data-drawer')`)) {
        await js(`document.querySelector('.topbar button[aria-label="展开导航"]').click()`);
        await wait(window.webContents, `!!document.querySelector('.sidebar[role=dialog]')`);
        await js(`document.querySelector('.shared-sidebar-trigger').click()`);
        await wait(window.webContents, `!!document.querySelector('#shared-sidebar-panel.category-panel-inline')`);
        assert.deepEqual(await js(`[...document.querySelectorAll('#shared-sidebar-panel .category-tool strong')].map(e=>e.textContent).sort()`), sidebarModules);
        await js(`document.querySelector('.sidebar-backdrop').click()`);
        await wait(window.webContents, `!document.querySelector('.sidebar[role=dialog]')`);
        continue;
      }
      await js(`document.querySelector('.shared-nav-trigger').click()`);
      await wait(window.webContents, `document.querySelector('.shared-nav-panel')?.matches(':popover-open')`);
      const geometry = await js(`(()=>{const p=document.querySelector('.shared-nav-panel'),r=p.getBoundingClientRect();return {fits:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,hit:p.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);
      assert.deepEqual(await js(`[...document.querySelectorAll('.shared-nav-item strong')].map(label => label.textContent).sort()`), sidebarModules);
      assert.equal(geometry.fits && geometry.hit, true, 'Shared submenu fits and receives input at ' + width);
      window.show(); window.focus(); window.webContents.focus();
      await wait(window.webContents, `document.activeElement === document.querySelector('.shared-nav-panel input[type=search]')`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
      await wait(window.webContents, `document.activeElement.getAttribute('role')==='menuitem'`);
      if (width === 1440) { window.show(); window.focus(); await delay(200); await fs.writeFile(path.join(output, 'shared-secondary-navigation.png'), (await window.webContents.capturePage()).toPNG()); }
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await wait(window.webContents, `!document.querySelector('.shared-nav-panel')&&document.activeElement.classList.contains('shared-nav-trigger')`);
    }
    window.setMinimumSize(...minimum); window.setContentSize(1440, 900);
    await wait(window.webContents, `!!document.querySelector('.shared-nav-trigger')`);
    for (const name of ['HTTP 调试', '日志中心']) {
      await js(`document.querySelector('.shared-nav-trigger').click()`);
      await wait(window.webContents, `document.querySelector('.shared-nav-panel')?.matches(':popover-open')`);
      await js(`[...document.querySelectorAll('.shared-nav-item')].find(e=>e.querySelector('strong').textContent===${JSON.stringify(name)}).click()`);
      await wait(window.webContents, `document.querySelector('.breadcrumb strong')?.textContent===${JSON.stringify(name)}&&!document.querySelector('.shared-nav-panel')`);
    }
    await wait(window.webContents, `document.querySelectorAll('.log-source-list input[type=checkbox]').length===4`);
    assert.equal(await js(`document.querySelector('.log-layout')?.dataset.stage`), 'choose');
    assert.equal(await js(`!!document.querySelector('.log-toolbar')`), false, 'Filtering starts with a selected stream');
    await js(`document.querySelectorAll('.log-source-list input').forEach(e=>e.click())`);
    await wait(window.webContents, `!!document.querySelector('.log-show-output')`);
    await js(`document.querySelector('.log-show-output').click()`);
    await wait(window.webContents, `document.querySelector('.log-layout')?.dataset.stage==='output' && !document.querySelector('.log-sources')?.checkVisibility()`);
    await wait(window.webContents, `document.querySelectorAll('.log-pane').length===4&&[...document.querySelectorAll('.log-pane pre')].every(e=>e.textContent.includes('INFO'))`);
    assert.equal(await js(`document.querySelector('.log-panels').textContent.includes('private-value')`), false, 'Display masking is on by default');
    await checkFooters(window.webContents, 4);
    const idToPop = (await ipc('devkitLogs', 'sources')).sources[0].id;
    await ipc('devkitLogs', 'open-window', { id: idToPop });
    const popup = window.getChildWindows().find(child => child.getTitle().includes('脱敏日志'));
    assert.ok(popup);
    await wait(popup.webContents, `document.querySelector('.log-pane pre')?.textContent.includes('INFO')`);
    assert.ok(await popup.webContents.executeJavaScript(`!window.devkitLogs && !window.devkitFiles && !document.body.innerText.includes('private-value') && !document.querySelector('[title^="导出"]')`));
    await ipc('devkitLogs', 'open-window', { id: idToPop });
    assert.equal(window.getChildWindows().filter(child => child.getTitle().includes('脱敏日志')).length, 1);
    await fs.writeFile(path.join(output, 'logs-independent.png'), (await popup.webContents.capturePage()).toPNG());
    popup.close();
    await js(`document.querySelector('.log-pane .log-pane-menu > button').click();document.querySelector('.log-pane .log-history-open').click()`);
    await wait(window.webContents, `!!document.querySelector('dialog[open] .log-history')`);
    await js(`(()=>{const field=document.querySelector('.log-history form input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'ArchiveException');
      field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(window.webContents, `!document.querySelector('.log-history form button').disabled`);
    await click('预览文件');
    await wait(window.webContents, `document.querySelector('.log-history')?.textContent.includes('app0.log.1')`);
    await click('搜索以上文件');
    await wait(window.webContents, `!!document.querySelector('.log-history-list summary')`);
    await js(`document.querySelector('.log-history-list summary').click()`);
    const stack = await js(`document.querySelector('.log-history-list details[open] pre').textContent`);
    assert.match(stack,/archiveFixture/);
    assert.doesNotMatch(stack,/archived-secret/);
    await js(`document.querySelector('[aria-label="返回实时日志"]').click()`);
    await wait(window.webContents, `!document.querySelector('.log-history') && document.querySelectorAll('.log-pane').length===4`);
    window.setMinimumSize(360, 600);
    window.setContentSize(390, 780);
    await wait(window.webContents, `[...document.querySelectorAll('.log-pane')].filter(node => node.getClientRects().length).length === 1`);
    await checkFooters(window.webContents, 1);
    await js(`document.querySelectorAll('.log-switcher button')[1].click()`);
    await wait(window.webContents, `document.querySelectorAll('.log-switcher button')[1].getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.log-pane')[1].getClientRects().length > 0`);
    window.setMinimumSize(...minimum);
    window.setContentSize(1440, 900);

    // A maximized pane can restore the previous split without resetting it to equal widths.
    const split = `document.querySelector('.log-split-x')`;
    const pane = `document.querySelectorAll('.log-pane')[1]`;
    const panesVisible = `[...document.querySelectorAll('.log-pane')].filter(node=>node.getClientRects().length).length`;
    await wait(window.webContents, `!!${split}`);
    await js(`${split}.focus()`);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    await wait(window.webContents, `${split}.getAttribute('aria-valuenow') === '48'`);
    for (const inToolbar of [false, true]) {
      await js(`${pane}.querySelector('button[aria-label^="放大"]').click()`);
      await wait(window.webContents, `${panesVisible} === 1`);
      if (inToolbar) await click('恢复分窗');
      else await js(`${pane}.querySelector('button[aria-label^="恢复分窗"]').click()`);
      await wait(window.webContents, `${panesVisible} === 4 && document.activeElement === ${pane}.querySelector('pre')`);
      assert.equal(await js(`${split}.getAttribute('aria-valuenow')`), '48');
    }
    await click('恢复平分');
    await wait(window.webContents, `${split}.getAttribute('aria-valuenow') === '50'`);
    await fill('筛选日志内容', 'ERROR'); await wait(window.webContents, `[...document.querySelectorAll('.log-pane pre')].filter(e=>e.textContent.includes('failure')).length===2&&![...document.querySelectorAll('.log-pane pre')].some(e=>e.textContent.includes('INFO started'))`);
    assert.equal(await js(`[...document.querySelectorAll('.log-pane pre')].some(e=>e.textContent.includes('INFO started'))`), false);
    const filtered = await js("document.querySelector('.log-pane pre').textContent");
    const subset=await require('./smoke-ipc.cjs').saveCase(window,'logs-filter',()=>js("document.querySelector('.log-pane button[aria-label^=另存当前筛选结果]:not(:disabled)').click()"));
    assert.equal(await fs.readFile(subset,'utf8'),filtered);
    assert.doesNotMatch(filtered,/INFO started|private-value/);
    await fill('筛选日志内容', ''); await delay(850);
    await fs.writeFile(path.join(output, 'logs-desktop-four.png'), (await window.webContents.capturePage()).toPNG());
    await click('暂停全部接收');
    // More than one full catch-up burst. The last line must arrive without
    // waiting a normal refresh interval for every 64 KiB of backlog.
    await fs.appendFile(path.join(folder, 'app0.log'), ('INFO ' + 'x'.repeat(58) + '\n').repeat(8192) + 'INFO paused-marker\n');
    await delay(2200);
    assert.equal(await js(`document.querySelector('.log-panels').textContent.includes('paused-marker')`), false);
    await click('继续接收'); await wait(window.webContents, `document.querySelector('.log-panels').textContent.includes('paused-marker')`);
    assert.equal(await js(`document.querySelector('.log-pane pre').textContent.split('paused-marker').length`), 2);
    assert.equal(await js(`document.querySelector('.log-pane-status').textContent.includes('还有未读日志')`), false);
    await js(`document.querySelector('.log-pane [title="清空此窗显示"]').click()`); await delay(2300);
    assert.equal(await js(`document.querySelector('.log-pane pre').textContent.includes('paused-marker')`), false, 'Clear retains the cursor');
    await checkFooters(window.webContents, 4);
    await fs.appendFile(path.join(folder, 'app0.log'), 'INFO next-marker\n'); await wait(window.webContents, `document.querySelector('.log-pane pre').textContent.includes('next-marker')`);
    const file = await require('./smoke-ipc.cjs').saveCase(window, 'logs', () =>
      js(`document.querySelector('.log-pane button[aria-label^="导出近期内容"][aria-label*="不应用筛选"]').click()`));
    const exported = await fs.readFile(file, 'utf8'); assert.match(exported, /INFO/); assert.equal(exported.includes('private-value'), false);
    await fs.appendFile(path.join(folder, 'app0.log'), 'a'.repeat(25000) + '!\n'); await delay(2300);
    await js(`document.querySelector('.log-toolbar input[type=checkbox]').click()`); await fill('筛选日志内容', '(a+)+$');
    await wait(window.webContents, `[...document.querySelectorAll('.log-pane-error')].some(e=>e.textContent.includes('超时'))`);
    await fill('筛选日志内容', ''); await js(`document.querySelector('.log-toolbar input[type=checkbox]').click()`);
    await fs.writeFile(path.join(folder, 'app0.log'), 'INFO rotated-marker\n'); await wait(window.webContents, `document.querySelector('.log-pane pre').textContent.includes('rotated-marker')`);
    for (let remaining = 3; remaining >= 0; remaining--) {
      await js(`document.querySelector('.log-pane .log-pane-menu > button').click()`);
      await wait(window.webContents, `!!document.querySelector('.log-pane .action-popover:popover-open')`);
      await js(`document.querySelector('.log-pane button[aria-label^="关闭 "]').click()`);
      await wait(window.webContents, `${panesVisible} === ${remaining}`);
      await wait(window.webContents, remaining
        ? `document.activeElement === document.querySelector('.log-pane pre')`
        : `document.activeElement?.matches('.log-source-list input[data-source-id]')`);
    }
    const firstSource = `document.querySelector('.log-source-list input[data-source-id]')`;
    await js(`${firstSource}.click()`);
    await wait(window.webContents, `!!document.querySelector('.log-show-output:enabled')`);
    await js(`document.querySelector('.log-show-output').click()`);
    await wait(window.webContents, `${panesVisible} === 1`);
    await js(`document.querySelector('button[aria-label="返回日志来源"]').click()`);
    await wait(window.webContents, `document.activeElement === ${firstSource} && ${firstSource}.checked`);
    await js(`${firstSource}.click()`);
    await wait(window.webContents, `!document.querySelector('dialog[open]') && document.activeElement === ${firstSource} && !${firstSource}.checked`);
    const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve)); const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
    const extension = require('./plugin-test-suite.cjs').desktop('catalog-samples').logs();
    const services = { projects: { enabled: true, edit: false, probe: false }, nginx: { enabled: true, edit: false, control: false }, http: { enabled: true, edit: false, send: false }, jar: { enabled: true, edit: false, control: false }, monitor: { enabled: true, edit: false, control: false }, logs: { enabled: true, jar: true, nginx: true, export: false } };
    const projection = extension.access(services);
    const visible = Object.values(projection.services).filter(service => service.enabled).length;
    await ipc('devkitProjects', 'start', { host: '127.0.0.1', port, password: 'logs-smoke-only',
      ...projection });
    remote = new BrowserWindow({ width: 1440, height: 900, show: true, webPreferences: { partition: `logs-${Date.now()}`, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    await remote.loadURL(`http://127.0.0.1:${port}/#logs`); await wait(remote.webContents, `!!document.querySelector('.portal-login .run-button')&&!document.querySelector('.portal-login .run-button').disabled`);
    await remote.webContents.executeJavaScript(`(()=>{const e=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'logs-smoke-only');e.dispatchEvent(new Event('input',{bubbles:true}))})()`, true); await delay(100); await remote.webContents.executeJavaScript(`document.querySelector('.portal-login .run-button').click()`, true);
    await wait(remote.webContents, `document.querySelectorAll('.log-source-list input[type=checkbox]').length===4`);
    assert.equal(await remote.webContents.executeJavaScript(`[...document.querySelectorAll('.log-sources button')].some(button =>
      ['新建主机', '添加服务来源', '添加 Nginx 来源'].includes(button.textContent.trim()) && !button.disabled && button.getClientRects().length)`),
      false, 'Read-only visitors have no actionable creation controls');
    assert.equal(await remote.webContents.executeJavaScript(`document.querySelectorAll('.portal-bar .portal-navigation').length`), 0);
    assert.equal(await remote.webContents.executeJavaScript(`document.querySelectorAll('.portal-drawer .portal-navigation :is(.portal-nav-row,.portal-pinned-btn)').length`), visible);
    await remote.webContents.executeJavaScript(`document.querySelector('.log-source-list input').click();document.querySelector('.log-show-output').click()`, true); await wait(remote.webContents, `document.querySelector('.log-pane pre')?.textContent.includes('rotated-marker')`);
    assert.equal(await remote.webContents.executeJavaScript(`document.querySelectorAll('.log-pane button[title^="导出"],.log-pane button[aria-label^="另存当前筛选结果"]').length`), 0);
    const id = (await ipc('devkitLogs', 'sources')).sources[0].id;
    assert.equal(await remote.webContents.executeJavaScript(`fetch('/api/logs/export',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({ sources: [{ id }] }))}}).then(r=>r.status)`), 403);
    const incidentJar = (await ipc('devkitJar','get')).instances.find(item => item.name === '应用 A');
    const incidentTime = Date.parse('2026-11-01T09:00:00Z');
    await fs.appendFile(path.join(folder,'app0.log'),'\n2026-11-01T08:01:00Z outside-window\n2026-11-01T09:00:07Z incident-match token=do-not-display\n');
    console.log('Checking shared incident details');
    await remote.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#logs/incident:' + incidentTime + ':' + incidentJar.id)}`);
    await wait(remote.webContents,`document.querySelector('.log-center .devkit-panel pre')?.textContent.includes('incident-match')`);
    assert.doesNotMatch(await remote.webContents.executeJavaScript(`document.querySelector('.log-center .devkit-panel pre').textContent`),/outside-window|do-not-display/);
    for (const width of [1440, 768, 390]) {
      console.log('Checking shared log layout at', width);
      remote.setContentSize(width, 900); await delay(250);
      await checkFooters(remote.webContents, 1);
      assert.equal(await remote.webContents.executeJavaScript(`document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.log-center').scrollWidth<=document.querySelector('.log-center').clientWidth`), true, 'Log layout fits ' + width);
      if (width === 1440) {
        const heights = await remote.webContents.executeJavaScript(`['.portal-content','.portal-page:not([hidden])','.log-center','.log-layout','.log-panels'].map(s=>{const e=document.querySelector(s);return [s,e.clientHeight,e.scrollHeight]})`);
        assert.ok([heights[0],heights.at(-1)].every(([,height,scroll]) => height > 0 && scroll <= height + 1), 'Log scroll regions ' + JSON.stringify(heights));
      }
      if (width <= 780) {
        await remote.webContents.executeJavaScript(`document.querySelector('[aria-label="打开共享导航"]').click()`, true); await wait(remote.webContents, `!!document.querySelector('.portal-drawer[open]')`);
        assert.ok(await remote.webContents.executeJavaScript(`(() => {
          const icons = [...document.querySelectorAll('.portal-drawer[open] .portal-pinned-btn .shared-pinned-icon')];
          return icons.length > 0 && icons.every(icon => Math.abs(icon.clientWidth - icon.clientHeight) <= 1);
        })()`), 'Pinned icons leave the rest of each drawer row for its label');
        assert.equal(await remote.webContents.executeJavaScript(`document.querySelectorAll('.portal-drawer .portal-navigation :is(.portal-nav-row,.portal-pinned-btn)').length`), visible);
        remote.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); remote.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await wait(remote.webContents, `!document.querySelector('.portal-drawer[open]')`);
      }
      remote.show(); remote.focus(); remote.webContents.focus();
      await remote.webContents.executeJavaScript(`(async () => {
        document.querySelector('.log-pane footer').scrollIntoView({ block: 'nearest', behavior: 'instant' });
        // Flush layout before capture even if a covered test window has rendering paused.
        document.querySelector('.log-pane footer').getBoundingClientRect();
      })()`);
      console.log('Capturing shared log window at', width);
      remote.webContents.invalidate();
      const image = await remote.webContents.capturePage(undefined, { stayAwake: true });
      assert.ok(!image.isEmpty(), 'Shared log snapshot at ' + width);
      await fs.writeFile(path.join(output, `logs-shared-${width}.png`), image.toPNG());
    }
    const monitors = await ipc('devkitMonitor', 'get');
    await ipc('devkitMonitor', 'upsert', { revision: monitors.revision, monitor: {
      name: '订单健康检查', type: 'http', url: 'http://127.0.0.1/', enabled: false, interval: 60, timeout: 1, failures: 2, status: 200
    }});
    await extension(window, remote, wait, output);
    console.log('Logs and navigation passed: four-source streaming, mask/filter/regex timeout, pause/resume/clear, rotation, export permissions, sidebar and keyboard-close mobile drawer.');
  } finally { remote?.destroy(); await ipc('devkitProjects', 'stop'); }
};
