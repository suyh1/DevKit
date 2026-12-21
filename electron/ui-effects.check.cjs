const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const dir = process.env.DEVKIT_EFFECTS_TEST;
app.setPath('userData', dir);
app.commandLine.appendSwitch('force-device-scale-factor', '1');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show:false, frame:false, width:780, height:670,
    webPreferences: { offscreen:true, backgroundThrottling:false } });
  const web = win.webContents;
  const js = code => web.executeJavaScript(code);
  const sleep = ms => new Promise(done => setTimeout(done, ms));
  const wait = async expression => {
    for (let i=0; i<100; i++) {
      if (await js(expression)) return;
      await sleep(40);
    }
    throw Error('Missing ' + expression + ': ' + await js('document.body.innerHTML.slice(0,1600)'));
  };
  const found = selector => wait('!!document.querySelector(' + JSON.stringify(selector) + ')');
  const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
  web.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
  web.session.webRequest.onBeforeRequest((info, next) => next({ cancel:/^https?:/.test(info.url) }));
  await win.loadFile(join(dir, 'index.html'));
  await found('.home-bento.grid [data-slot=sliding-number-roller]');
  const point = () => wait(`(() => {
    const host = document.querySelector('.surface-light')?.parentElement;
    host?.dispatchEvent(new PointerEvent('pointermove', {pointerType:'mouse', clientX:40, clientY:58, bubbles:true}));
    return !!host?.querySelector('.spotlight-card');
  })()`);
  assert.equal(await js('!!document.querySelector(".spotlight-card")'), false);
  await point();
  await found('[data-view=a] .detail-marker-fill');
  await js('document.querySelector("[data-view=b]").focus()');
  await click('[data-view=b]');
  await found('[data-view=b] .detail-marker-fill');
  assert.equal(await js('document.activeElement.dataset.view'), 'b');
  await click('#expand');
  await found('#hint');
  await wait('document.querySelector("#hint").getBoundingClientRect().height > 0 && document.querySelector("#hint").parentElement !== document.getElementById("root")');
  await click('#task');
  await found('.task-beam [data-beam]');
  assert.equal(await js('getComputedStyle(document.querySelector(".task-beam")).pointerEvents'), 'none');
  await sleep(1950);
  await wait('!document.querySelector(".task-beam [data-beam]")');
  assert.equal(await js('document.getElementById("task").textContent'), '停止');
  const quiet = '!document.querySelector(".surface-light,.task-beam,.detail-marker,[data-slot=sliding-number]")';
  await click('#mode');
  await wait(quiet);
  assert.equal(await js('document.querySelector(".summary-number").textContent'), '34');
  assert.equal(await js('document.querySelector("#hint").textContent'), '安装命令');
  await click('#mode');
  await point();
  await click('#task');
  await click('#expand');
  web.debugger.attach('1.3');
  for (const [name, value] of [['prefers-reduced-motion','reduce'], ['forced-colors','active']]) {
    await web.debugger.sendCommand('Emulation.setEmulatedMedia', { features:[{ name, value }] });
    await wait(quiet);
    await web.debugger.sendCommand('Emulation.setEmulatedMedia', { features:[] });
    await found('[data-view=b] .detail-marker-fill');
  }
  web.debugger.detach();
  console.log('Six UI libraries rendered offline. Focus, pulse expiry, live mode, reduced motion and forced colors passed.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
