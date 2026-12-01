const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');
const sameDependencyLock = require('../dependency-lock.cjs');
const root = path.resolve(__dirname, '../../..');
const base = '617a1cc00e2e55df90928993c3e7333c575fe8ce';

async function measure(win, reduced) {
  const web = win.webContents;
  const cdp = (cmd, args) => web.debugger.sendCommand(cmd, args);
  const evaluate = code => web.executeJavaScript(code);
  const call = (fn, ...args) => evaluate('MotionCheck.' + fn + '(' + args.map(a => JSON.stringify(a)).join(',') + ')');
  await cdp('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
  assert.equal(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), reduced);
  let timestamp = Date.now() / 1000;
  function mouse(type, x, y, ms = 16) {
    timestamp += ms / 1000;
    return cdp('Input.dispatchMouseEvent', { type, x, y, timestamp, button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
  async function center(selector, fraction = .5) {
    const r = await call('bounds', selector);
    return [r.x + r.width * fraction, r.y + r.height / 2];
  }
  async function click(selector, fraction) {
    const [x, y] = await center(selector, fraction);
    await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
  }
  async function key(key, code) {
    for (const type of ['rawKeyDown','keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  }
  const result = {};
  await call('mount', 'button');
  const button = '.motion-button';
  const [bx, by] = await center(button);
  await mouse('mouseMoved', bx, by);
  await evaluate('document.querySelector(".motion-button").getAnimations().forEach(a => a.finish())');
  await mouse('mousePressed', bx, by);
  result.press = await call('timeline', button, ['transform','box-shadow']);
  await mouse('mouseReleased', bx, by);
  result.release = await call('timeline', button, ['transform','box-shadow']);

  await call('mount', 'capsule');
  await click('[data-search-capsule]');
  const panel = '.command-dialog';
  assert.equal(await evaluate("document.querySelector('.command-dialog').open"), true);
  result.capsule = {morph: await evaluate("document.querySelector('.command-dialog').hasAttribute('data-capsule')")};
  result.capsule.open = await call('timeline', panel, ['clip-path','translate','opacity']);
  await click('[aria-label="关闭搜索"]');
  assert.equal(await evaluate("document.querySelector('.command-dialog').open"), false);
  result.capsule.close = await call('timeline', panel, ['clip-path','translate','opacity']);

  await call('mount', 'chart');
  const slider = '.monitor-chart input';
  result.chart = [await call('chart')];
  const [right, graphY] = await center(slider,.99);
  await mouse('mousePressed',right,graphY);
  result.draggedChartIndices = [];
  for (const fraction of [.72,.39]) {
    const [x,y] = await center(slider, fraction);
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'left',buttons:1});
    result.draggedChartIndices.push((await call('chart')).index);
  }
  await mouse('mouseReleased', ...(await center(slider,.39)));
  await evaluate('new Promise(resolve => setTimeout(resolve, 40))');
  for (const count of [0, 2, 5, 9, 120]) { await call('step', count); result.chart.push(await call('chart')); }
  await key('ArrowRight',39);
  await evaluate('new Promise(resolve => setTimeout(resolve, 40))');
  await call('step', 120); result.chart.push(await call('chart'));

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:1});
  async function touch(type,x,y,ms) {
    timestamp += ms / 1000;
    await cdp('Input.dispatchTouchEvent',{type,timestamp,touchPoints:type === 'touchEnd' ? [] : [{x,y,id:1}]});
  }
  result.drawer = {};
  for (const [name, travel, duration] of [['fastUp', 55, 35], ['slowUp', 55, 600], ['overLow', -125, 280], ['overHigh', 325, 280]]) {
    await call('mount', 'drawer', false); await call('mount', 'drawer', true);
    const [x,y] = await center('.sheet-handle');
    const hit = await evaluate('document.elementFromPoint(' + x + ',' + y + ')?.closest(".sheet-handle") != null');
    assert.ok(hit, 'drawer handle must receive the pointer at ' + [x,y]);
    const row = [await call('drawer')];
    await touch('touchStart', x, y, 50); await touch('touchMove', x, y - travel, duration);
    row.push(await call('drawer'));
    assert.notEqual(row[1].height, row[0].height, 'the touch must drag the handle');
    await touch('touchEnd', x, y - travel, 8);
    for (const count of [0, 2, 5, 12, 120]) { await call('step', count); row.push(await call('drawer')); }
    result.drawer[name] = row;
  }
  return result;
}

function validate({normal, reduced}) {
  assert.ok(normal.press.tracks.some(t => t.name === 'transform' && t.duration === 95));
  assert.match(normal.press.samples.at(-1).transform, /^matrix\(0\.96,/);
  assert.ok(normal.release.tracks.some(t => t.name === 'transform' && t.duration === 360));
  assert.ok(parseFloat(normal.release.samples[2].transform.slice(7)) > 1);
  assert.ok(normal.capsule.morph && !reduced.capsule.morph);
  assert.ok(normal.capsule.open.tracks.some(t => t.duration === 360));
  assert.ok(normal.capsule.close.tracks.some(t => t.name === 'clip-path' && t.duration === 230));
  for (const motion of [normal.capsule.open,normal.capsule.close]) {
    assert.equal(new Set(motion.samples.map(s => s['clip-path'])).size, 5);
  }
  for (const motion of [reduced.press,reduced.release,reduced.capsule.open,reduced.capsule.close]) {
    assert.equal(motion.tracks.length,0);
  }
  for (const profile of [normal,reduced]) {
    assert.deepEqual(profile.draggedChartIndices,[3,2]);
    assert.deepEqual(profile.chart.map(s => s.index),[4,2,2,2,2,2,3]);
    assert.deepEqual(profile.chart.slice(-2).map(s => s.target),['88','123']);
    const {fastUp,slowUp,overHigh,overLow} = profile.drawer;
    assert.deepEqual([fastUp.at(-1).height,slowUp.at(-1).height],[640.8,374.4]);
    assert.ok(overHigh[1].height > 640.8 && overHigh[1].height < overHigh[0].height + 325);
    assert.ok(overLow[1].height < 374.4 && overLow[1].height > overLow[0].height - 125);
  }
  const read = sample => +sample.digits.map(d => d[0]).join('');
  assert.ok(read(normal.chart[2]) > 88 && read(normal.chart[2]) < 254);
  assert.equal(read(reduced.chart[1]),88);
  assert.ok(normal.drawer.fastUp[3].height > 429.4 && normal.drawer.fastUp[3].height < 640.8);
  assert.equal(reduced.drawer.fastUp[2].height,640.8);
}

async function electron() {
  const {app, BrowserWindow} = require('electron');
  const dir = process.env.DEVKIT_MOTION_DIR;
  app.setPath('userData', path.join(dir,'profile'));
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const results = {};
  for (const side of ['original', 'candidate']) {
    results[side] = {};
    for (const reduced of [false,true]) {
      const win = new BrowserWindow({show:false, useContentSize:true, width:1080, height:720,
        webPreferences:{sandbox:true,backgroundThrottling:false}});
      await win.loadFile(path.join(dir,side,'index.html'));
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1080,height:720,deviceScaleFactor:1,mobile:false});
      results[side][reduced ? 'reduced' : 'normal'] = await measure(win,reduced);
      win.destroy();
    }
  }
  fs.writeFileSync(path.join(dir,'samples.json'),JSON.stringify(results,null,2));
  app.exit(0);
}

async function main() {
  const {build} = await import('vite');
  const {default: react} = await import('@vitejs/plugin-react');
  const dir = fs.mkdtempSync(path.join(tmpdir(),'devkit-motion-controls-'));
  const original = path.join(dir,'archive');
  try {
    fs.mkdirSync(original);
    const archive = path.join(dir,'original.tar');
    execFileSync('git',['archive','-o',archive,base,'src','shared','package.json','package-lock.json'],{cwd:root});
    execFileSync('tar',['-xf','original.tar','-C','archive'],{cwd:dir});
    assert.ok(sameDependencyLock(fs.readFileSync(path.join(original,'package-lock.json')),fs.readFileSync(path.join(root,'package-lock.json'))),
      'The controls comparison requires identical locked dependencies');
    fs.symlinkSync(path.join(root,'node_modules'),path.join(original,'node_modules'),'junction');
    for (const [name,source] of [['original',original],['candidate',root]]) {
      const out = path.join(dir,name);
      const entry = path.join(source, 'rust/ui-reference/dev/controls-motion-page.mjs');
      if (name === 'original') {
        fs.mkdirSync(path.dirname(entry),{recursive:true});
        fs.copyFileSync(path.join(__dirname,'controls-motion-page.mjs'),entry);
      }
      let exposedChart = false;
      const expose = {name:'expose-real-latency-component', enforce:'pre', transform(code,id) {
        if (id.replaceAll('\\','/').endsWith('/src/MonitorCenter.tsx')) {
          exposedChart = true; return code + '\nexport { Latency };';
        }
      }};
      await build({root:source,configFile:false,publicDir:false,logLevel:'error',plugins:[expose,react()],
        define:{'process.env.NODE_ENV':'"production"'},build:{outDir:out,emptyOutDir:false,target:'es2022',
          lib:{entry,name:'MotionCheck',formats:['iife'],fileName:()=>'fixture.js',cssFileName:'fixture'},
          rolldownOptions:{output:{codeSplitting:false}}}});
      assert.ok(exposedChart);
      fs.writeFileSync(path.join(out,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><body><div id="root"></div><script src="fixture.js"></script></body></html>');
    }
    const env = {...process.env,DEVKIT_MOTION_DIR:dir}; delete env.ELECTRON_RUN_AS_NODE;
    execFileSync(require('electron'),[__filename],{env,stdio:'inherit',timeout:120000,windowsHide:true});
    const report = JSON.parse(fs.readFileSync(path.join(dir,'samples.json')));
    const destination = path.join(root,'artifacts/rust-ui-fidelity/controls-motion.json');
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    fs.writeFileSync(destination,JSON.stringify({baseline:base,
      candidateRevision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(), candidateSource:'working-tree',
      electron:require('electron/package.json').version,platform:process.platform,...report},null,2));
    validate(report.original);
    assert.deepEqual(report.candidate,report.original);
    console.log('Four original controls matched at intermediate samples in normal and reduced motion:',destination);
  } finally {
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}

if (process.versions.electron) electron().catch(err=>{console.error(err);require('electron').app.exit(1);});
else main().catch(err=>{console.error(err);process.exitCode=1;});
