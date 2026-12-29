const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function checkManualProbes(window, fixture, output) {
  console.log('Manual probes: starting UI checks');
  window.webContents.setBackgroundThrottling(false);
  window.setSize(1440, 1000);
  window.show();
  const js = async source => {
    try { return await window.webContents.executeJavaScript(source); }
    catch (error) { console.error('Probe UI expression:', source); throw error; }
  };
  const wait = async expression => {
    for (let i = 0; i < 200; i++) {
      if (await js(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Probe UI condition not met: ' + expression);
  };
  const calls = [];
  let finishFirst;
  const holdFirst = new Promise(resolve => { finishFirst = resolve; });
  const target = http.createServer((request, response) => {
    calls.push(request.url);
    const send = () => { response.writeHead(request.url === '/p2' ? 503 : 200); response.end(); };
    if (calls.length === 1) void holdFirst.then(send);
    else setTimeout(send, 100);
  });
  const layout = () => require('./project-card-layout.cjs')(js);
  const checkTips = async count => {
    const tips = await js(`[...document.querySelectorAll('.pc-probe-result[role=tooltip]')].map(tip => {
      const card = tip.closest('.pc-card'), button = card.querySelector('.pc-probe');
      const box = tip.getBoundingClientRect(), trigger = button.getBoundingClientRect();
      const bounds = card.getBoundingClientRect();
      const arrow = box.left + parseFloat(tip.style.getPropertyValue('--probe-arrow'));
      const above = box.bottom < trigger.top && trigger.top - box.bottom <= 12 &&
        Math.abs(arrow - trigger.left - trigger.width / 2) <= 2;
      const side = card.closest('.pc-list') && box.right <= trigger.left &&
        box.bottom <= bounds.bottom + 1 && Math.abs(box.bottom - trigger.bottom) <= 3;
      if(!(box.width > 0 && (above || side) &&
        box.top >= bounds.top - 1 && box.left >= bounds.left && box.right <= bounds.right &&
        button.getAttribute('aria-describedby') === tip.id && !button.title))return JSON.stringify({box,trigger,bounds,above,side,arrow,title:button.title,described:button.getAttribute('aria-describedby'),id:tip.id});
      return true;
    })`);
    assert.equal(tips.length, count);
    assert.ok(tips.every(tip => tip === true), 'A probe tooltip lost its anchor or escaped its card: ' + tips.find(tip => tip !== true));
  };
  const hover = async selector => {
    const point = await js(`(() => {
      const el = document.querySelector('${selector}');
      el.scrollIntoView({ block:'nearest', behavior:'instant' });
      const {left, top, width, height} = el.getBoundingClientRect();
      return { x:left + width/2, y:top + height/2 };
    })()`);
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({type:'mouseMove', x:Math.round(point.x * zoom), y:Math.round(point.y * zoom)});
  };
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  try {
    const data = await fixture.store.get();
    const projects = Array.from({ length: 26 }, (_, i) => ({ id: `p${i}`, code: `p${i}`, name: `探活项目 ${i}`, group: i % 2 ? 'A' : 'B', description: i === 1 ? '长说明'.repeat(45) : '',
      url: i === 24 ? 'http://{{absent}}/' : `http://127.0.0.1:${target.address().port}/p${i}`, enabled: i !== 25, query: [] }));
    data.profiles = [{ id: 'probe-a', name: '探活配置 A', description: '', variables: [], projects },
      { id: 'probe-b', name: '探活配置 B', description: '', variables: [], projects: [projects[0]] }];
    await fixture.store.save(data, data.revision);
    fixture.options.services.projects.probe = true;
    await fixture.host.start(fixture.options);
    await window.loadURL(fixture.url);
    await wait('!!document.querySelector("input[type=password]")');
    await js(`{const e=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'portal-test-only');e.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await wait(`[...document.querySelectorAll('.portal-login button')].some(e=>e.textContent.trim()==='登录'&&!e.disabled)`);
    await js(`[...document.querySelectorAll('.portal-login button')].find(e=>e.textContent.trim()==='登录').click()`);
    await wait('document.querySelectorAll(".pc-card").length===26');
    // Neither the in-flight state nor a result may move any card or action.
    const initial = await layout();
    await js(`document.querySelector('.pc-address-details > button').click()`);
    await wait(`!!document.querySelector('.pc-address-details [popover]:popover-open code')`);
    assert.deepEqual(await layout(), initial);
    await js(`document.querySelector('.pc-address-details [popover]:popover-open').hidePopover()`);
    await js(`document.querySelector('button[aria-label="探活 探活项目 0"]').click()`);
    await wait(`document.querySelector('.pc-probe[data-state=pending]')?.disabled`);
    await wait(`!!document.querySelector('[data-motion-key=p0] .pc-probe-result button')`);
    assert.equal(await js(`document.querySelector('.pc-probe-progress')`), null);
    assert.deepEqual(await layout(), initial);
    finishFirst();
    await wait(`document.querySelector('[data-motion-key=p0] .pc-probe-result')?.textContent.includes('正常 · HTTP 200')`);
    assert.equal(calls.length, 1);
    assert.equal(await js(`getComputedStyle(document.querySelector('.pc-probe-result')).position`), 'absolute');
    await checkTips(1);
    const readTip = () => js(`[...document.querySelectorAll('.pc-probe-result')].map(tip => [tip.id, tip.textContent])`);
    const originalTip = await readTip();
    assert.deepEqual(await layout(), initial);
    await wait(`!document.querySelector('.pc-probe-result')`);
    await hover('[data-motion-key=p0] .pc-probe');
    await wait(`document.querySelector('.pc-probe-result')?.checkVisibility({visibilityProperty:true})`);
    await checkTips(1);
    assert.deepEqual(await readTip(), originalTip);
    await hover('[data-motion-key=p0] .pc-address-details > button');
    await wait(`!document.querySelector('.pc-probe-result')`);
    await js(`document.querySelector('[data-motion-key=p0] .pc-open').focus()`);
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'Tab', modifiers: ['shift'] });
    await wait(`!!document.querySelector('.pc-probe:focus-visible[aria-describedby]')`);
    assert.ok(await js(`document.querySelector('.pc-probe-result').checkVisibility({visibilityProperty:true})`));
    assert.deepEqual(await readTip(), originalTip);
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'Escape' });
    await wait(`!document.querySelector('.pc-probe-result')`);
    assert.equal(calls.length, 1, 'Reviewing a result must not send another request');
    await js(`document.querySelector('[data-motion-key=p0] .pc-probe').click()`);
    await wait(`!!document.querySelector('.pc-probe-result[data-pinned=true] button')`);
    assert.equal(calls.length, 1, 'Touching an existing result only opens details');
    await js(`document.querySelector('[data-motion-key=p0] .pc-probe').click()`);
    await wait(`!document.querySelector('.pc-probe-result')`);
    assert.deepEqual(await layout(), initial);
    await js(`document.querySelector('.pc-refresh').click()`);
    await wait(`!document.querySelector('.pc-probe[data-state],.pc-busy')`);
    // Probe the entire profile even while only one item is visible.
    await js(`{const e=document.querySelector('input[aria-label="搜索项目"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'探活项目 0');e.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await wait('document.querySelectorAll(".pc-card").length===1');
    await js(`document.querySelector('.pc-probe-menu > button').click()`);
    await wait('!!document.querySelector(".pc-probe-menu :popover-open")');
    await js(`[...document.querySelectorAll('.pc-probe-menu :popover-open button')].find(e=>e.textContent.includes('档案全部启用项')).click()`);
    await wait(`document.querySelector('.pc-probe-progress')?.textContent.includes('主机探活中')`);
    assert.equal(await js(`document.querySelector('button[aria-label="探活 探活项目 0"]').disabled`), true);
    await wait(`document.querySelector('.pc-probe-progress')?.textContent.includes('25/25')`);
    assert.match(await js(`document.querySelector('.pc-probe-progress').textContent`), /正常 23 · 异常 2 · 跳过停用 1/);
    assert.equal(calls.length, 25); // 1 single + 24 valid enabled entries, including p23.
    assert.ok(calls.includes('/p23'));
    const revision = (await fixture.store.get()).revision;
    assert.equal(revision, data.revision + 1);
    await new Promise(resolve => setTimeout(resolve, 200));
    await fs.writeFile(path.join(output, 'project-probe-filtered.png'), (await window.webContents.capturePage()).toPNG());
    await js(`{const e=document.querySelector('input[aria-label="搜索项目"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'');e.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await wait('document.querySelectorAll(".pc-card").length===26');
    assert.equal(await js(`!!document.querySelector('[data-motion-key=p2] .pc-probe[data-state=error]')`), true);
    assert.equal(await js(`document.querySelectorAll('.pc-probe[data-state=online]').length`), 23);
    assert.deepEqual(await layout(), initial);
    assert.equal(await js(`document.querySelector('button[aria-label="探活 探活项目 25"]').disabled`), true);
    assert.equal(await js(`document.querySelector('button[aria-label="探活 探活项目 24"]').disabled`), true);
    // All selected, with no 20-item truncation.
    await js(`document.querySelector('.pc-select-mode').click()`);
    await wait('!!document.querySelector(".pc-selection")');
    await js(`document.querySelector('input[aria-label="选择当前结果"]').click()`);
    await js(`[...document.querySelectorAll('.pc-bulk button')].find(e=>e.textContent.includes('检测所选入口')).click()`);
    await wait(`document.querySelector('.pc-probe-progress')?.textContent.includes('主机探活中')`);
    await wait(`document.querySelector('.pc-probe-progress')?.textContent.includes('主机探活完成')`);
    assert.equal(calls.length, 49);
    assert.equal(await js(`document.querySelectorAll('.pc-card .pc-probe-result').length`), 25);
    assert.equal(await js(`document.querySelectorAll('[data-motion-key=p25] .pc-probe-result').length`), 0);
    assert.match(await js(`document.querySelector('[data-motion-key=p2] .pc-probe-result').textContent`), /异常 · HTTP 503/);
    assert.match(await js(`document.querySelector('[data-motion-key=p1] .pc-probe-result').textContent`), /正常 · HTTP 200/);
    assert.doesNotMatch(await js(`document.querySelector('.pc-probe-progress').textContent`), /HTTP (200|503)/);
    await checkTips(25);
    // Shared card/list controls and narrow viewport.
    await js(`document.querySelector('button[aria-label="列表视图"]').click()`);
    await wait(`document.querySelector('.pc-list .pc-card')?.offsetWidth > 700`);
    await layout();
    await checkTips(25);
    window.setSize(390, 844);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
    await layout();
    await checkTips(25);
    await fs.writeFile(path.join(output, 'project-probe-narrow.png'), (await window.webContents.capturePage()).toPNG());
    await js(`document.querySelector('.pc-probe-progress .text-button').click()`);
    await wait(`document.querySelector('.pc-bulk-review[open]')?.textContent.includes('HTTP 503')`);
    await js(`document.querySelector('.pc-bulk-review li button').click()`);
    await wait(`document.querySelector('.pc-bulk-review[open] li [role=status]')?.textContent.includes('复查 · 异常 · HTTP 503')`);
    assert.equal(calls.length, 50, 'Recheck sends exactly one request');
    await js(`document.querySelector('.pc-bulk-review[open] > header button').click()`);
    await wait(`!document.querySelector('.pc-bulk-review[open]')`);
    await js(`document.querySelector('.pc-profile-switch').click()`);
    await wait('!!document.querySelector(".pc-profile-dialog[open] .pc-profile")');
    await js(`[...document.querySelectorAll('.pc-profile-dialog[open] .pc-profile')].find(e=>e.textContent.includes('探活配置 B')).click()`);
    await wait('document.querySelectorAll(".pc-card").length===1');
    assert.equal(await js(`document.querySelector('.pc-probe-progress')===null`), true);
    assert.equal(await js(`document.querySelector('.pc-probe[data-state]')===null`), true);
    assert.doesNotMatch(await js(`document.querySelector('.pc-card').textContent`), /HTTP 200/);
    // Exercise the maximum profile in the narrow list without probing it.
    const original = await fixture.store.get();
    const large = structuredClone(original);
    large.profiles[1].projects = Array.from({ length: 300 }, (_, i) => ({
      ...projects[0], id: 'item-' + i, name: '分页项目 ' + i, code: 'P' + i,
    }));
    const saved = await fixture.store.save(large, original.revision);
    try {
      await js(`document.querySelector('.pc-refresh').click()`);
      await wait(`document.querySelectorAll('.pc-grid .pc-card').length === 30 && !document.querySelector('.pc-busy')`);
      await js(`document.querySelector('.pc-select-mode').click()`);
      await wait('!!document.querySelector(".pc-card-select input")');
      await js(`document.querySelector('.pc-card-select input').click()`);
      await js(`{const pager=document.querySelector('[aria-label="跳至项目页"]'); pager.value="9"; pager.dispatchEvent(new Event('change',{bubbles:true}));}`);
      await wait(`document.querySelector('[data-motion-key="item-299"]') && document.activeElement.matches('[aria-label="跳至项目页"]')`);
      await js(`document.querySelector('[data-motion-key="item-299"] .pc-card-select input').click()`);
      await wait(`document.querySelector('.pc-selection').textContent.includes('已选 2 项')`);
      await js(`document.querySelector('[aria-label="选择当前结果"]').click()`);
      await wait(`document.querySelector('.pc-selection').textContent.includes('已选 300 项')`);
      await js(`{const e=document.querySelector('input[aria-label="搜索项目"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'P11');e.dispatchEvent(new Event('input',{bubbles:true}));}`);
      await wait(`document.querySelectorAll('.pc-grid .pc-card').length === 11 && document.querySelector('.pc-selection').textContent.includes('含筛选外 289 项')`);
      await js(`location.hash = '#projects/probe-b%3Aitem-299'`);
      await wait(`!!document.querySelector('.pc-grid [data-motion-key="item-299"][data-linked]')`);
      await layout();
      assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
    } finally {
      await fixture.store.save(original, saved.revision);
      await js(`location.hash = '#projects'`);
    }
    console.log('Manual probes: single, whole profile beyond 20, filtered/selected scope, progress, skipped/errors, isolated profiles and narrow list passed.');
  } catch (error) {
    await fs.writeFile(path.join(output, 'project-probe-failure.png'), (await window.webContents.capturePage()).toPNG());
    console.error(await js(`document.querySelector('.project-center')?.textContent.slice(0,2000)||document.body.textContent.slice(0,1000)`));
    throw error;
  } finally {
    finishFirst();
    target.closeAllConnections();
    await new Promise(resolve => target.close(resolve));
  }
};
