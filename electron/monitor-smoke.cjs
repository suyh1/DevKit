const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const { BrowserWindow } = require('electron');

module.exports = async (window, output) => {
  window.webContents.setBackgroundThrottling(false); window.show(); window.setSize(1440, 1000);
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const js = async source => { try { return await window.webContents.executeJavaScript(source, true); } catch (error) { console.error('Monitor UI script failed:', source, await window.webContents.executeJavaScript('document.body.innerText')); throw error; } };
  const wait = async (contents, expression) => { for (let i = 0; i < 150; i++) { if (await contents.executeJavaScript(expression, true)) return; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error('Monitor UI condition failed: ' + expression + '\n' + await contents.executeJavaScript('document.body.innerText')); };
  const ipc = async (action, payload) => { const value = await js(`window.devkitMonitor.request(${JSON.stringify(action)},${JSON.stringify(payload) ?? '{}'})`); assert.equal(value.error, undefined); return value.data; };
  const click = text => js(`[...document.querySelectorAll('.monitor-center button,dialog[open] button')].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(text)}).click()`);
  const fill = async (label, value) => { await js(`(()=>{const e=[...document.querySelectorAll('dialog[open] label')].find(e=>e.querySelector('span')?.textContent===${JSON.stringify(label)}).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`); };
  let healthy = false, requests = 0, remote;
  const target = http.createServer((_req, res) => { requests++; res.writeHead(healthy ? 200 : 503); res.end('monitor fixture'); });
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  try {
    await openWorkspace('监控中心');
    await wait(window.webContents, `!!document.querySelector('.monitor-empty .run-button')`);
    await click('添加监控'); await fill('监控名称', '共享健康检测'); await fill('检测地址', `http://127.0.0.1:${target.address().port}/health`); await fill('检测间隔（秒）', '10');
    await js(`(() => {
      const select = document.querySelector('.monitor-content-rule select');
      select.value = 'pointer'; select.dispatchEvent(new Event('change', { bubbles:true }));
    })()`);
    await wait(window.webContents, "document.querySelector('input[name=contentPath]')?.value==='/ok'");
    await js(`(() => {
      document.querySelector('.monitor-content-rule summary').click();
      const area = document.querySelector('.monitor-content-rule textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, '{"ok":"true"}');
      area.dispatchEvent(new Event('input', { bubbles:true }));
    })()`);
    await wait(window.webContents, "document.querySelector('.monitor-content-rule output').textContent.includes('类型不同')");
    assert.equal(requests, 0, 'Testing a sample is offline');
    await js(`(() => {
      const select = document.querySelector('.monitor-content-rule select');
      select.value = 'keyword'; select.dispatchEvent(new Event('change', { bubbles:true }));
    })()`);
    await fill('关键词（区分大小写）', 'monitor fixture');
    await click('保存为暂停'); await wait(window.webContents, `!document.querySelector('dialog[open]')&&document.querySelectorAll('.monitor-card').length===1`);
    let state = await ipc('get'), id = state.monitors[0].id;
    assert.deepEqual(state.monitors[0].contentRule, { kind: 'keyword', value: 'monitor fixture' });
    await js(`document.querySelector('.monitor-menu > button').click(); document.querySelector('.monitor-card button[aria-label="启用 共享健康检测"]').click()`);
    await wait(window.webContents, `document.querySelector('.monitor-card button[aria-label="暂停 共享健康检测"]')!==null`);
    // Scheduler runs on the host even while the monitor page is hidden.
    await js(`document.querySelector('.sidebar .brand').click()`);
    for (let i = 0; i < 60 && !(await ipc('get')).monitors[0].samples.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(requests > 0, 'Scheduled checks continue away from the monitor page');
    await ipc('check', { id }); state = await ipc('get'); assert.equal(state.monitors[0].state, 'down'); assert.equal(state.monitors[0].incidents.length, 1);
    healthy = true; await ipc('check', { id }); state = await ipc('get'); assert.equal(state.monitors[0].state, 'up'); assert.ok(state.monitors[0].incidents[0].end);
    await openWorkspace('监控中心'); await click('刷新'); await wait(window.webContents, `document.querySelector('.monitor-card .monitor-status')?.textContent==='正常'`);
    await wait(window.webContents, `document.querySelector('.shared-sidebar-trigger small')?.textContent==='监控中心'`);
    await js("document.querySelector('.monitor-card-select').focus(); document.querySelector('.monitor-card-select').click()");
    await wait(window.webContents, `document.activeElement.matches('.monitor-detail') && !document.querySelector('.monitor-list').getClientRects().length`);
    assert.deepEqual(await js("[...document.querySelectorAll('.monitor-detail .monitor-incidents li')].map(e=>e.dataset.state)"), ['up','down']);
    await js("document.querySelector('.monitor-return').click()");
    await wait(window.webContents, `document.activeElement.matches('.monitor-card-select')`);
    await js("document.querySelector('.monitor-chart input').focus()");
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Home' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Home' });
    await wait(window.webContents, `document.querySelector('.monitor-chart input').value==='0'`);
    assert.equal(await js("document.querySelector('.monitor-chart time').dateTime"), state.monitors[0].samples[0].at);
    assert.equal(await js("document.querySelector('.monitor-chart-reading .monitor-status').textContent"), '失败');
    assert.ok(await js("document.querySelectorAll('.monitor-chart svg rect').length > 0"));
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'End' });
    await wait(window.webContents, `document.querySelector('.monitor-chart input').value===document.querySelector('.monitor-chart input').max`);
    await new Promise(resolve => setTimeout(resolve, 550));
    await fs.writeFile(path.join(output, 'monitor-desktop.png'), (await window.webContents.capturePage()).toPNG());
    await js(`document.querySelector('.monitor-menu > button').click(); document.querySelector('.monitor-card button[aria-label="编辑 共享健康检测"]').click()`); await fill('监控名称', '未保存修改'); await click('取消');
    await wait(window.webContents, `!!document.querySelector('.pc-discard')`); await click('放弃更改'); await wait(window.webContents, `!document.querySelector('dialog[open]')`);
    const portServer = net.createServer(); await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve)); const port = portServer.address().port; await new Promise(resolve => portServer.close(resolve));
    const settings = { host: '127.0.0.1', port, password: 'monitor-smoke-only', services: { projects: { enabled: false, edit: false, probe: false }, nginx: { enabled: false, edit: false, control: false }, http: { enabled: false, edit: false, send: false }, jar: { enabled: false, edit: false, control: false }, monitor: { enabled: true, edit: false, control: false } } };
    const sharing = await js(`window.devkitProjects.request('start',${JSON.stringify(settings)})`); assert.equal(sharing.error, undefined);
    // The shared preview can be larger than the test desktop. Render it offscreen
    // so an occluded window or a locked Windows session cannot discard the frame.
    remote = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { offscreen: process.platform !== 'darwin', partition: 'monitor-smoke', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    await remote.loadURL(`http://127.0.0.1:${port}/#monitor`);
    await wait(remote.webContents, `!!document.querySelector('.portal-login input[type=password]')&&!document.querySelector('.portal-login button[type=submit]').disabled`);
    await remote.webContents.executeJavaScript(`(()=>{const e=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'monitor-smoke-only');e.dispatchEvent(new Event('input',{bubbles:true}))})()`, true);
    await new Promise(resolve => setTimeout(resolve, 100));
    await remote.webContents.executeJavaScript(`document.querySelector('.portal-login button[type=submit]').click()`, true);
    await wait(remote.webContents, `document.querySelector('.monitor-card .monitor-status')?.textContent==='正常'`);
    assert.equal(await remote.webContents.executeJavaScript(`!![...document.querySelectorAll('.monitor-center button')].find(e=>e.textContent==='添加监控'||e.textContent==='立即检测')`), false, 'Read-only visitor cannot edit or run checks');
    assert.equal(await remote.webContents.executeJavaScript(`[...document.querySelectorAll('.portal-drawer .portal-nav-row > button:first-of-type')].map(button => button.title).join(',')`), '监控中心', 'Only monitoring service is exposed');
    for (const action of ['check', 'upsert', 'toggle', 'remove']) {
      assert.equal(await remote.webContents.executeJavaScript(`fetch('/api/monitor/${action}',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({ id, revision: state.revision }))}}).then(r=>r.status)`), 403, 'Read-only API rejects ' + action);
    }
    for (const width of [1440, 768, 390]) {
      remote.setContentSize(width, 900); await new Promise(resolve => setTimeout(resolve, 200));
      assert.equal(await remote.webContents.executeJavaScript(`document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.monitor-center').scrollWidth<=document.querySelector('.monitor-center').clientWidth`), true, 'Monitor page fits width ' + width);
      remote.webContents.invalidate();
      const image = await remote.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      assert.ok(!image.isEmpty(), 'Shared monitor frame is available at ' + width);
      await fs.writeFile(path.join(output, `monitor-shared-${width}.png`), image.toPNG());
    }
    await remote.webContents.executeJavaScript(`document.querySelector('.portal-menu-button').click()`);
    await wait(remote.webContents, `!!document.querySelector('.portal-drawer[open]')`);
    remote.webContents.debugger.attach('1.3');
    try {
      const debug = remote.webContents.debugger;
      await debug.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      // Wait for the drawer to settle before using its physical hit target.
      await remote.webContents.executeJavaScript(`Promise.allSettled(document.querySelector('.portal-drawer').getAnimations()
        .map(a => Promise.race([a.finished, new Promise(resolve => setTimeout(resolve, 600))])))`);
      await new Promise(resolve => setTimeout(resolve, 350));
      const point = await remote.webContents.executeJavaScript(`(() => { const r = document.querySelector('.sheet-handle').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await debug.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      for (let i = 1; i <= 8; i++) {
        await debug.sendCommand('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y + (50 - point.y) * i / 8 }] });
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      await debug.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await wait(remote.webContents, `document.querySelector('.sheet-handle').getAttribute('aria-expanded')==='true' && Math.abs(document.querySelector('.portal-drawer').offsetHeight - (window.visualViewport?.height ?? innerHeight) * .89)<2`);
    } finally {
      await remote.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
      remote.webContents.debugger.detach();
    }
    remote.setContentSize(1440, 900);
    await wait(remote.webContents, `innerWidth >= 1400 && document.querySelector('.portal-drawer[open]')?.offsetWidth <= 400`);
    await remote.webContents.executeJavaScript(`document.querySelector('.portal-drawer [aria-label=关闭共享导航]').click()`);
    await wait(remote.webContents, `!document.querySelector('.portal-drawer[open]') && document.activeElement.matches('.portal-menu-button')`);
    for (const style of require('./theme-fixtures.cjs').styles) for (const theme of ['light', 'dark']) {
      await remote.webContents.executeJavaScript(`document.documentElement.dataset.themeStyle=${JSON.stringify(style)};document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      assert.equal(await remote.webContents.executeJavaScript(`document.querySelector('.monitor-center').scrollWidth<=document.querySelector('.monitor-center').clientWidth`), true, style + '/' + theme);
    }
    console.log('Monitor UI passed: form CRUD, independent host scheduling, incidents and recovery, dirty draft protection, shared read-only status page and responsive widths.');
  } finally {
    remote?.destroy(); await js(`window.devkitProjects.request('stop')`); target.closeAllConnections(); await new Promise(resolve => target.close(resolve));
  }
};
