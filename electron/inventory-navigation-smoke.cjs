const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// Exercise the real renderer at inventory limits without starting services or connecting to hosts.
module.exports = async function inventoryNavigation(window, output) {
  const { nginxReadActions } = await import('../server/managed-workspace.mjs');
  const contents = window.webContents;
  contents.setBackgroundThrottling(false);
  const js = async code => {
    let timeout;
    try {
      return await Promise.race([contents.executeJavaScript(code, true), new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('库存窗口未响应 · ' + code.slice(0, 140))), 10000);
      })]);
    } catch (error) { throw new Error('Inventory expression: ' + code.slice(0,320),{cause:error}); } finally { clearTimeout(timeout); }
  };
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const size = window.getSize(), minimum = window.getMinimumSize();
  const previousTheme = await js('document.documentElement.getAttribute("data-theme")');
  const channels = [];
  let count = 2, terminalOpens = 0, pastedText = '';
  let fixtureHostCount, configurationRead;
  let logRevision = 0, failNextConnection = true;
  const fixtures = make => Array.from({length: count}, (_, i) => make(i));
  const state = instances => ({ revision: 1, platform: process.platform, directory: '/fixture', instances });
  const hostCount = () => Math.min(50, count);
  const group = (id, phase) => ({ id, name: id || '本机', platform: 'linux', revision: 1, phase, edit: true, control: true });
  function inventory(payload, makeInstance) {
    if (payload?.scope === 'inventory-progress') return [];
    if (payload?.scope === 'inventory-host') {
      const failed = payload.hostId === 'host-0';
      const remote = group(payload.hostId, failed ? 'failed' : 'ready');
      if (failed) remote.error = '测试连接失败';
      return { ...state([]), groups: [remote] };
    }
    const groups = Array.from({length: hostCount()}, (_, i) => group('host-' + i, 'connecting'));
    if (payload?.scope === 'inventory') {
      for (const remote of groups) Object.assign(remote, { phase: 'failed', error: '测试连接失败', edit: false, control: false });
    }
    return { ...state(fixtures(makeInstance)), groups: [group('', 'ready'), ...groups] };
  }
  const jar = i => ({ id: 'service-' + i, name: '服务 ' + i, jar: '/fixture/' + i + '.jar',
    logMode: i % 2 ? 'console' : 'file', profiles: [], health: { type: 'none' }, restart: {}, jvmArgs: [], appArgs: [] });
  const nginx = i => ({ id: 'ng-' + i, name: '网关 ' + i, main: '/fixture/' + i + '.conf', files: ['/fixture/common.conf'], platform: 'any' });
  function handle(channel, respond) {
    channels.push(channel);
    contents.ipc.handle(channel, async (_event, action, payload) => {
      if (channel === 'devkit:nginx' && action === nginxReadActions.configFiles && configurationRead) {
        configurationRead.started = true;
        const error = await configurationRead.promise;
        if (error) return { error };
      }
      return { data: respond(action, payload) };
    });
  }
  async function wait(expr) {
    for (let i = 0; i < 120; i++) {
      if (await js('Boolean(' + expr + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const context = await js(`(() => {
      const target = document.querySelector('.lan-host-list [data-selected=true] .lan-connection-select');
      const rect = target?.getBoundingClientRect();
      const hit = rect && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { width: innerWidth, full: document.fullscreenElement?.className, active: document.activeElement?.outerHTML.slice(0, 140),
        rect: rect?.toJSON(), hit: hit?.outerHTML.slice(0, 160), sessions: document.querySelectorAll('.lan-child-select').length };
    })()`);
    throw Error('Inventory navigation failed: ' + expr + ' ' + JSON.stringify({ ...context, nativeFull: window.isFullScreen() }));
  }
  const painted = () => js(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('未收到绘制帧 · ' + document.visibilityState)), 5000);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
  })`);
  const element = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  async function click(selector) {
    const el = element(selector);
    await wait(el + ' && !' + el + '.disabled');
    await js(el + '.focus();' + el + '.click()');
  }
  const visible = selector => `(() => {
    const el = ${element(selector)};
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })()`;
  async function resize(width) {
    window.setContentSize(width, 844);
    await wait(width < 500 ? 'innerWidth < 450' : 'innerWidth > 1200');
    await painted();
  }
  async function delayedSelection(selector, deny) {
    await wait(element(selector) + '?.matches(":enabled")');
    await js(element(selector) + '.focus()');
    const gate = Promise.withResolvers();
    configurationRead = gate;
    try {
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      contents.sendInputEvent({ type: 'char', keyCode: '\r' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      await wait('!!document.querySelector(".ng-busy")');
      if (!deny) await js('document.querySelector(".ng-center .host-progress summary").focus()');
    } finally {
      gate.resolve(deny ? '模拟拒绝读取配置' : '');
    }
    await wait('!document.querySelector(".ng-busy")');
    configurationRead = undefined;
    assert.ok(gate.started, 'Read the selected instance through IPC');
    await painted();
    if (deny) {
      assert.equal(await js('document.querySelector(".ng-message[role=alert]")?.textContent'), '模拟拒绝读取配置');
      assert.equal(await js('document.activeElement === ' + element(selector)), true, 'Restore the failed selection for retry');
    } else {
      assert.equal(await js('document.querySelector(".ng-instance-heading h2")?.textContent.includes("网关 0")'), true);
      assert.equal(await js('document.activeElement.matches(".ng-center .host-progress summary")'), true, 'A late selection must respect a newer focus choice');
    }
  }
  async function checkHostProgress(workspace) {
    const details = workspace + ' .host-progress', list = details + ' ul';
    await wait(element(details + ' summary') + '?.textContent.includes("已连接 ' + (hostCount() - 1) + '")');
    assert.match(await js(element(details + ' summary') + '.textContent'), /失败 1/);
    assert.ok(await js('!' + element(details) + '.open && ' + element(details) + '.offsetHeight <= 40'));
    await click(details + ' summary');
    await wait(element(list) + '.offsetHeight > 0');
    const metrics = await js(`(() => { const list = ${element(list)}; return [list.children.length, list.clientHeight, list.scrollHeight]; })()`);
    assert.equal(metrics[0], hostCount());
    assert.ok(metrics[1] <= 180);
    if (hostCount() === 50) assert.ok(metrics[2] > metrics[1]);
    assert.equal(await js(element(list + ' button') + '.textContent'), '重试');
    await click(details + ' summary');
  }
  async function checkDisclosure(selector, listSelector, items) {
    const notice = selector.includes('.notice-list');
    if (notice) listSelector = 'ol';
    const summary = selector + ' > summary', list = element(selector + ' > ' + listSelector);
    await wait(element(summary) + '?.textContent.includes("' + items + '")');
    assert.ok(await js('!' + element(selector) + '.open && ' + element(selector) + '.offsetHeight <= 40'));
    await click(summary);
    await wait(list + '.clientHeight > 0');
    assert.equal(await js(list + '.children.length'), items);
    assert.ok(await js(list + (notice ? '.clientHeight <= Math.min(innerHeight * 0.3 + 1,244)' : '.clientHeight <= 120')));
    const position = await js(`(() => {
      const title = ${element(summary)}, body = ${list};
      const before = title.getBoundingClientRect().top;
      body.scrollTop = body.scrollHeight;
      return { before, after: title.getBoundingClientRect().top, scroll: body.scrollTop };
    })()`);
    if (items === 50) assert.ok(position.scroll > 0);
    assert.equal(position.after, position.before, 'Summary stays in place when scrolling details');
    await click(summary);
  }
  async function hoverHost(summary) {
    await js(element(summary) + ".scrollIntoView({block:'nearest', behavior:'instant'})");
    await painted();
    const locate = () => js(`(() => {
      const target = ${element(summary)};
      const {x,y,width,height} = target.getBoundingClientRect();
      return {x: Math.round(x + width / 2), y: Math.round(y + height / 2)};
    })()`);
    const layout = () => js(`(() => { const list = document.querySelector('.lan-host-list');
      return [list.clientHeight, list.scrollHeight, list.scrollTop, ${element(summary)}.offsetHeight, ${element(summary)}.closest('li').innerText]; })()`);
    const before = await layout();
    let rect;
    for (let frame = 0; frame < 20; frame++) {
      rect = await locate();
      contents.sendInputEvent({type: 'mouseMove', ...rect});
      await painted();
      if (await js(element(summary) + '.matches(":hover")')) break;
    }
    await wait(element(summary) + '.matches(":hover")');
    await painted();
    assert.deepEqual(await layout(), before, 'Hover keeps host content, height and scroll position stable');
    assert.equal(await js('!!document.querySelector(".lan-host-menu:popover-open")'), false);
    return rect;
  }
  async function serviceOutput(index) {
    const trigger = '[data-service-output="service-' + index + '"]';
    const display = '.jar-output-dialog[open] pre';
    await js(element(trigger) + ".scrollIntoView({block:'center'})");
    await wait(visible(trigger));
    const position = () => js(`[${element(trigger)}.getBoundingClientRect().top, ${element(trigger)}.closest('.jar-directory').scrollTop]`);
    // Wait for the previous configuration dialog and row layout to settle after scrollIntoView.
    const settledPosition = async () => {
      let previous = await position();
      for (let sample = 0; sample < 20; sample++) {
        await painted();
        const current = await position();
        if (current.every((value, i) => value === previous[i])) return current;
        previous = current;
      }
      throw new Error('Service row did not settle: ' + trigger);
    };
    const before = await settledPosition();
    await click(trigger);
    await wait(element(display) + '?.textContent.includes("service-' + index + '") && document.activeElement === ' + element(display));
    await wait(visible(display));
    if (index % 2 === 0) {
      const pre = element(display);
      await wait(`${pre}.scrollHeight - ${pre}.clientHeight - ${pre}.scrollTop < 3`);
      await js(pre + '.scrollTop = 40');
      await painted();
      const nextRevision = logRevision + 1;
      await js("[...document.querySelectorAll('.jar-log-tools button')].find(b => b.textContent === '刷新日志').click()");
      await wait('document.querySelector(".jar-paused")?.textContent.includes("有新记录")');
      assert.equal(await js(pre + '.textContent.includes("revision ' + nextRevision + '")'), false);
      assert.ok(Math.abs(await js(pre + '.scrollTop') - 40) <= 1, 'Refreshing preserves the history being read');
      await js("[...document.querySelectorAll('.jar-log-tools button')].find(b => b.textContent === '回到底部').click()");
      await wait(pre + '.textContent.includes("revision ' + nextRevision + '")');
    }
    await js(element(display) + '.scrollTop = ' + element(display) + '.scrollHeight');
    const close = '.jar-output-dialog header > button';
    await wait(visible(close));
    if (index % 2) await wait(visible('.jar-console-input [type=submit]'));
    if (count === 100 && index % 2) {
      await js("Promise.all(document.querySelector('.jar-output-dialog').getAnimations().map(animation => animation.finished))");
      await painted();
      const width = await js('innerWidth');
      await fs.writeFile(path.join(output, 'services-100-console-' + width + '.png'), (await contents.capturePage()).toPNG());
    }
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await wait('!document.querySelector(".jar-output-dialog") && document.activeElement === ' + element(trigger));
    assert.deepEqual(await settledPosition(), before, 'Closing output restores the service row');
  }
  try {
    if (process.env.DEVKIT_TEST_INVENTORY_ONLY === '1') {
      window.show(); window.focus(); contents.focus();
      window.setMinimumSize(360, 600);
      await require('./inventory-performance-smoke.cjs')(window, { openWorkspace, js, resize, wait, click, painted, nginxReadActions });
    }
    handle('devkit:jar', (action, payload) => {
      if (action === 'get') return inventory(payload, jar);
      if (action === 'statuses') return [];
      if (action === 'config-list') return { directory: '/fixture/' + payload.id, files: ['application.yml'] };
      if (action === 'log-tail') return { text: (payload.id + ' log\n').repeat(400) + 'revision ' + (++logRevision), path: '/fixture/log' };
      if (action === 'console-read') return { available: true, inputOpen: true, lease: null, cursor: 1, end: 1,
        ...(!payload.cursor && {reset: true, text: (payload.id + ' console\n').repeat(400)}) };
    });
    handle('devkit:nginx', (action, payload) => {
      if (action === nginxReadActions.inventory) return inventory(payload, nginx);
      if (action === nginxReadActions.statuses) return [];
      if (action === nginxReadActions.configFiles) return { files: [{path: '/fixture/' + payload.id.slice(3) + '.conf', content: 'events {}', hash: 'fixture'},{path:'/fixture/common.conf',content:'worker_processes auto;',hash:'second'}], warnings: [] };
    });
    handle('devkit:logs', (action, payload) => {
      if (action === 'sources' && payload?.hostId) return { sources: [], warnings: ['读取失败'] };
      if (action === 'sources') return { sources: Array.from({ length: count === 2 ? 2 : 300 }, (_, i) => ({
        id: 'log-' + i, name: '日志源 ' + i, kind: 'jar', mode: 'file', instanceId: 'service-' + i, path: '/fixture/' + i + '.log',
      })), warnings: [], hosts: Array.from({length: hostCount()}, (_, i) => ({id: 'host-' + i, name: '主机 ' + i})) };
      if (action === 'read') return { results: payload.sources.map(source => ({ id: source.id, text: 'INFO ' + source.id })) };
    });
    const directoryRanks = new Map();
    let directoryRevision = 0;
    handle('devkit:lan-hosts', (action, payload) => {
      if (action === 'move-host') {
        assert.equal(payload.layoutRevision, 'fixture-order-' + directoryRevision);
        const ids = Array.from({length: hostCount()}, (_, i) => 'host-' + i)
          .sort((a, b) => (directoryRanks.get(a) ?? 0) - (directoryRanks.get(b) ?? 0)).filter(id => id !== payload.id);
        ids.splice(ids.indexOf(payload.anchor) + Number(payload.after), 0, payload.id);
        ids.forEach((id, rank) => directoryRanks.set(id, rank));
        directoryRevision++;
      }
      if (action === 'list' || action === 'move-host') return Array.from({length: fixtureHostCount ?? Math.min(50, count)}, (_, i) => ({
        id: 'host-' + i, name: i === 0 ? 'localhost · 运维值班与应急响应终端' : i === 1 ? '开发服务器' : i === 2 ? '上海研发中心 · 跨区域文件传输与备份归档服务器' : '生产应用服务器 ' + i, mode: i === 2 ? 'sftp' : 'ssh',
        address: i === 0 ? 'localhost' : 'application-worker-' + i + '.internal.example.test', port: 22, user: i === 0 ? 'admin' : 'deploy', platform: 'linux',
        displayRank: directoryRanks.get('host-' + i) ?? i, layoutRevision: 'fixture-order-' + directoryRevision, fingerprint: i === 0 && count === 2 ? '' : 'fixture', auth: 'key', modules: {}, group: '', tags: [],
      }));
      if (action === 'test') {
        if (failNextConnection) { failNextConnection = false; throw Error('SSH 连接失败：目标端口拒绝连接'); }
        return { message: 'SSH 已连接。' };
      }
      if (action === 'file-open') return { id: 'fixture-files', workbench: { preview: true } };
      if (action === 'file-status') return { closed: false };
      if (action === 'file-list' || action === 'local-list') return { directory: '/', parent: '/', entries: fixtures(i => ({
        name: 'file-' + i, path: '/file-' + i, kind: 'file', size: i,
      })) };
      if (action === 'terminal-open') return { id: 'fixture-session-' + ++terminalOpens };
      if (action === 'clipboard-read') return 'paste test';
      if (action === 'terminal-input') pastedText = payload.text;
      if (action === 'terminal-read') return { data: '', closed: false };
    });
    window.show(); window.focus(); contents.focus();
    window.setMinimumSize(360, 600);
    for (fixtureHostCount of [0, 1, 1000]) {
      await resize(1340);
      await openWorkspace('远程主机与终端');
      await wait('document.querySelector(".lan-connections") && document.querySelectorAll(".lan-host-list [data-host-id]").length === ' + fixtureHostCount);
      for (const width of [1340, 390]) {
        await resize(width);
        assert.equal(await js('!!document.querySelector(".lan-terminal-area")'), false, 'No empty terminal');
        assert.equal(await js('!!document.querySelector(".lan-search")'), !!fixtureHostCount);
        assert.ok(await js('document.querySelector(".lan-layout").scrollWidth <= document.querySelector(".lan-layout").clientWidth + 1'));
        if (!fixtureHostCount) {
          await wait(visible('.lan-welcome .run-button'));
          assert.equal(await js('document.querySelectorAll(".lan-center .lan-heading-actions").length'), 1);
          await js(`Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime < 1000).map(a => Promise.race([a.finished, new Promise(resolve => setTimeout(resolve, 1000))])))`);
          await painted();
          await fs.writeFile(path.join(output, 'lan-welcome-' + width + '.png'), (await contents.capturePage()).toPNG());
          await click('.lan-welcome .run-button');
          await wait(visible('.lan-host-dialog[open] .lan-host-name input'));
          await click('.lan-host-dialog [aria-label="关闭主机设置"]');
        } else {
          for (const id of new Set([0, fixtureHostCount - 1])) {
            const row = '[data-host-id="host-' + id + '"]';
            await js(element(row) + '.scrollIntoView({block:"nearest",behavior:"instant"})');
            await painted();
            await wait(visible(row + ' .lan-connect-selected'));
          }
        }
      }
      await openWorkspace('Nginx 配置');
      await wait('document.querySelector(".ng-center h1")?.textContent.trim() === "Nginx 配置"');
    }
    fixtureHostCount = undefined;
    for (count of [2, 100]) {
      await resize(1340);
      await openWorkspace('服务管理');
      await wait('document.querySelector(".jar-state-filter button[value=all]")?.textContent === "全部 ' + count + '"');
      for (const width of [1340, 390]) {
        await resize(width);
        const tabs = element('.workspace-tabs-group .task-tabs');
        assert.equal(await js(`${tabs}.offsetHeight - ${tabs}.clientHeight`), 0,
          'The moving tab highlight must not allocate a horizontal scrollbar during resize');
        await checkHostProgress('.jar-center');
        await click('.config-storage-trigger');
        await wait(visible('.config-storage-dialog .config-path-actions button'));
        assert.equal(await js(element('.config-storage-dialog select')), null);
        await click('.config-storage-dialog footer button');
        if (count === 100 && width === 1340) {
          const next = '[aria-label=服务列表分页] [aria-label=下一页]';
          for (let page = 1; page < 5; page++) { await click(next); await painted(); }
        }
        assert.equal(await js('document.querySelectorAll(".jar-instance").length'), Math.min(20, count));
        await click('.jar-group-toggle');
        await wait('!document.querySelector(".jar-instance") && document.querySelector(".jar-group-toggle").getAttribute("aria-expanded")==="false"');
        await click('.jar-group-toggle');
        await wait('document.querySelectorAll(".jar-instance").length === ' + Math.min(20,count));
        const list = element('.jar-directory');
        if (count > 2) {
          const before = await js(element('.jar-filters') + '.getBoundingClientRect().top');
          assert.ok(await js(`${list}.scrollHeight > ${list}.clientHeight + 1`));
          await js(`${list}.scrollTop = ${list}.scrollHeight`);
          assert.equal(await js(element('.jar-filters') + '.getBoundingClientRect().top'), before);
        }
        for (const index of [Math.max(0, count - 20), count - 1]) {
          const trigger = '[data-service-config="service-' + index + '"]';
          const summary = '[data-service-id="service-' + index + '"] .jar-advanced summary';
          await click(summary);
          await wait(element(trigger) + '.checkVisibility()');
          await click(trigger);
          await wait(element('.jar-config-directory code') + '?.textContent === "/fixture/service-' + index + '"');
          await click('.jar-config-dialog header button');
          await wait('document.activeElement === ' + element(summary));
        }
        await serviceOutput(count - 2);
        await serviceOutput(count - 1);
      }
      if (count === 100) {
        await js("location.hash = '#jar/service-21'");
        await wait(element('[aria-label=服务列表分页]') + '?.textContent.includes("2 / 5") && ' + visible('[data-service-output=service-21]'));
      }
      await resize(1340);
      await openWorkspace('日志中心');
      const sources = count === 2 ? 2 : 300;
      await wait(visible('.log-sources') + ' || ' + visible('.log-stream-nav > button'));
      if (!(await js(visible('.log-sources')))) await click('.log-stream-nav > button');
      await wait('document.querySelectorAll(".log-source-item").length === ' + sources);
      const source = '[data-source-id="log-' + (sources - 1) + '"]';
      await click(source);
      for (const width of [1340, 390]) {
        await resize(width);
        await checkDisclosure('.log-sources .notice-list', 'ol', hostCount());
        const pathDetails = '.log-source-item:has(' + source + ') .path-summary';
        await click(pathDetails + ' summary');
        await wait(element(pathDetails) + '.open && document.activeElement === ' + element(pathDetails + ' summary'));
        assert.equal(await js(element(pathDetails + ' > code') + '.innerText'), '/fixture/' + (sources - 1) + '.log');
        assert.equal(await js(element(pathDetails + ' [popover]') + ' === null'), true);
        await click(pathDetails + ' summary');
        await click('.log-show-output');
        await wait('document.activeElement.matches(".log-pane[data-focused=true] pre") && document.activeElement.textContent.includes("log-' + (sources - 1) + '")');
        await wait(visible('.log-pane[data-focused=true] pre'));
        await click('.log-stream-nav > button');
        await wait('document.activeElement === ' + element(source) + ' && ' + visible(source));
      }
      await js("location.hash = '#logs/instance%3Aservice-0'");
      await wait('document.activeElement.matches(".log-pane[data-focused=true] pre") && document.activeElement.textContent.includes("log-0")');
      await resize(1340);
      await openWorkspace('Nginx 配置');
      await wait('!!document.querySelector(".ng-instance-select") && !document.querySelector(".ng-busy")');
      await click('.ng-more > button');
      await js("[...document.querySelectorAll('.ng-heading button')].find(b => b.textContent.trim() === '刷新实例列表').click()");
      const target = '[data-instance-id="ng-' + (count - 1) + '"] .ng-instance-select';
      for (const width of [1340, 390]) {
        await resize(width);
        await checkHostProgress('.ng-center');
        if (width === 390) await click('.ng-browse-instances');
        if (width === 1340 && count === 2) await delayedSelection(target, true);
        const selectedTitle = 'document.activeElement.matches(".ng-instance-heading h2") && ' +
          'document.activeElement.textContent.includes("网关 ' + (count - 1) + '") && ' + visible('.ng-instance-heading h2');
        await click(target);
        await wait(selectedTitle);
        await painted();
        assert.equal(await js(selectedTitle), true, 'The selected instance title must keep focus after commit');
        if (width === 1340 && count === 2) {
          await delayedSelection('[data-instance-id="ng-0"] .ng-instance-select', false);
          await click(target);
          await wait(selectedTitle);
        }
        if (width===390) {
          await click('.ng-mode button[aria-label=全文编辑]');
          await wait('!!document.querySelector(".ng-source:not([hidden]) .cm-content")');
          await click('.ng-browse-files');
          await wait(visible('dialog[open] .ng-file-picker button'));
          await click('dialog[open] .ng-file-picker button');
          await wait('!document.querySelector(".ng-file-picker") && document.activeElement.matches(".ng-source .cm-content")');
          await click('.ng-browse-instances');
          await wait('document.activeElement === ' + element(target) + ' && ' + visible(target));
          await click('.ng-directory-dialog [aria-label=返回配置]');
          await wait('!document.querySelector(".ng-directory-dialog[open]")');
        } else {
          await wait('document.querySelector(".ng-file-tabs").getClientRects().length>0');
          await click('.ng-file-tabs button:nth-of-type(2)');
          await wait('document.querySelector(".ng-file-title").textContent.includes("common.conf")');
          await js(element(target) + '.focus()');
          await wait('document.activeElement === ' + element(target) + ' && ' + visible(target));
        }
      }
      await js("location.hash = '#nginx/ng-0'");
      await wait('document.activeElement.matches(".ng-instance-heading h2") && document.activeElement.textContent.includes("网关 0")');
      await resize(1340);
      async function showHosts() {
        if (await js('!document.querySelector(".lan-connections")?.checkVisibility()')) {
          await click('.lan-session-controls [aria-label=主机与会话]');
        }
        await wait(visible('.lan-search input'));
      }
      async function closeSession(selector) {
        const n = await js('document.querySelectorAll("[data-session-panel]").length');
        await click(selector);
        await wait(visible('.confirm-dialog[open] .confirm-discard'));
        await click('.confirm-dialog[open] .confirm-discard');
        await wait('!document.querySelector(".confirm-dialog[open]") && document.querySelectorAll("[data-session-panel]").length === ' + (n - 1));
      }
      await openWorkspace('远程主机与终端');
      await wait('document.querySelectorAll(".lan-host-list [data-host-id]").length === ' + hostCount());
      for (const width of [1340, 390]) {
        await resize(width);
        const list = element('.lan-host-list');
        if (count > 2) {
          const gap = await js(`innerHeight - ${list}.getBoundingClientRect().bottom`);
          assert.ok(gap < 75 && gap >= 0, 'Long host directory uses the remaining height: ' + gap);
        }
        assert.equal(await js(list + '.scrollHeight > ' + list + '.clientHeight'), count > 2);
        const rowAddress = element('.lan-connection-select small');
        assert.equal(await js(`getComputedStyle(${rowAddress}).whiteSpace`), 'nowrap');
        assert.ok(await js(`${rowAddress}.clientWidth >= ${rowAddress}.scrollWidth`), 'A localhost SSH address fits on one line');
        await js("document.documentElement.dataset.theme = " + JSON.stringify(count === 2 ? 'light' : 'dark'));
        await js(`Promise.allSettled(document.querySelector('.lan-layout').getAnimations({ subtree: true })
          .filter(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime < 1000)
          .map(animation => Promise.race([animation.finished, new Promise(resolve => setTimeout(resolve, 1000))])))`);
        await painted();
        const {x, y, width: w, height: h} = await js('document.querySelector(".lan-layout").getBoundingClientRect().toJSON()');
        if (x >= 0 && y >= 0 && h > 0) {
          const image = await contents.capturePage({ x: Math.floor(x), y: Math.floor(y), width: Math.floor(w), height: Math.floor(h) });
          await fs.writeFile(path.join(output, 'lan-hosts-' + hostCount() + '-' + width + '.png'), image.toPNG());
        }
        for (const id of [0, hostCount() - 1]) {
          const host = '[data-host-id="host-' + id + '"]', summary = host + ' .lan-connection-select';
          const point = await hoverHost(summary);
          const press = (button, clickCount = 1) => {
            for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({ type, button, clickCount, ...point });
          };
          const beforeOpen = terminalOpens;
          press('left');
          await wait(element(summary) + '.getAttribute("aria-current") === "true"');
          assert.equal(terminalOpens, beforeOpen);
          press('right');
          await wait(element(host + ' .lan-host-menu') + '?.matches(":popover-open")');
          assert.ok(await js(element(summary + ' small') + '.title.startsWith(' + element(host + ' .lan-detail-endpoint') + '.textContent)'));
          assert.ok(await js(element(host + ' [aria-label^="编辑 "]') + '.checkVisibility()'));
          for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
          await wait('!document.querySelector(".lan-host-menu") && document.activeElement === ' + element(summary));
          if (id === hostCount() - 1) {
            for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'F10', modifiers: ['shift'] });
            await wait(element(host + ' .lan-host-menu') + '?.matches(":popover-open")');
            await click(host + ' [aria-label^="编辑 "]');
            await wait(element('.lan-host-dialog[open] .lan-host-name input') + '?.value === ' + element(summary + ' strong') + '.textContent');
            await click('.lan-host-dialog [aria-label="关闭主机设置"]');
            await wait('document.activeElement === ' + element(summary));
          }
          press('left'); press('left', 2);
          if (count === 2 && width === 1340 && id === 0) {
            await wait('document.querySelector(".notice-stack")?.textContent.includes("目标端口拒绝连接")');
            assert.equal(await js('!!document.querySelector(".lan-center > .pc-error")'), false);
            await click('.notice-stack button[aria-label="关闭通知"]');
            await wait('!document.querySelector(".notice-stack")');
            await js(element(summary) + '.focus()');
            contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
            contents.sendInputEvent({ type: 'char', keyCode: '\r' });
            contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
            await wait('document.querySelector(".notice-stack")?.textContent.includes("SSH 已连接")');
            await wait(`(() => {
              const viewport = document.querySelector('.lan-xterm-viewport');
              const screen = viewport?.querySelector('.xterm-screen')?.getBoundingClientRect();
              if (!screen?.width) return false;
              const inner = viewport.getBoundingClientRect();
              return screen.right <= inner.right + 1 && screen.bottom <= inner.bottom + 1;
            })()`);
            // Notifications pause under the pointer; leave the stack before checking auto-dismiss.
            contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
            await new Promise(resolve => setTimeout(resolve, 1800));
            await wait('!document.querySelector(".notice-stack")');
          }
          await wait(visible('.lan-terminal-area [data-session-panel]:not([hidden])'));
          assert.equal(await js('!!document.querySelector(".lan-terminal-tabs")'), false);
          await wait('document.querySelector(".lan-ssh-session [role=status]")?.textContent === "已连接"');
          assert.equal(terminalOpens, beforeOpen + 1, 'One activation opens one session');
          const opened = terminalOpens;
          await showHosts();
          await click('.lan-directory-heading [aria-label=定位活动会话]');
          const child = '.lan-child-select[aria-current=true]';
          await wait('document.activeElement === ' + element(child) + ' && ' + visible(child));
          for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({type, keyCode: 'F2'});
          await wait('document.activeElement === ' + element('.lan-rename input'));
          await contents.insertText('会话回归');
          await click('.lan-rename button[type=submit]');
          await wait('!' + element('.lan-rename') + ' && ' + element(child) + '.textContent.includes("会话回归")');
          await click(child);
          assert.equal(terminalOpens, opened, 'Returning to the same session must not reconnect');
          if (await js('document.querySelector(".lan-connections").checkVisibility()')) await click('[aria-label=收起列表]');
          await wait('!document.querySelector(".lan-connections").checkVisibility() && document.querySelector(".lan-xterm")?.clientHeight > innerHeight / 3');
          await click('.lan-session-controls [aria-label=会话全屏]');
          await wait('document.fullscreenElement === document.querySelector(".lan-terminal-area") && document.querySelector(".lan-dock-exits [aria-label=退出全屏]")');
          const dock = element('.lan-session-dock[data-floating=true]');
          const screen = element('.lan-xterm');
          await wait(dock + '?.querySelector(".lan-dock-panel").inert');
          assert.ok(await js(screen + '.clientHeight >= innerHeight - 1'), 'Terminal reaches the screen edges');
          contents.sendInputEvent({type: 'mouseMove', x: await js('Math.round(innerWidth / 2)'), y: 2});
          await wait(visible('.lan-dock-button[aria-controls$=tools]'));
          assert.equal(await js(element('.lan-dock-tools') + '.checkVisibility()'), false);
          await click('.lan-dock-button[aria-controls$=tools]');
          await wait(visible('.lan-dock-panel .lan-terminal-message button'));
          assert.ok(await js(screen + '.clientHeight >= innerHeight - 1'), 'Opening the dock does not resize the session');
          const toolPoint = await js(`(() => {
            const r = document.querySelector('.lan-dock-tools button').getBoundingClientRect();
            return {x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)};
          })()`);
          contents.sendInputEvent({type: 'mouseMove', ...toolPoint});
          await wait(element('.lan-dock-tools button') + '.matches(":hover")');
          if (count === 2 && id === 0) await fs.writeFile(path.join(output, 'lan-fullscreen-dock-' + width + '.png'), (await contents.capturePage()).toPNG());
          contents.sendInputEvent({type: 'mouseMove', x: 4, y: 420});
          await wait(dock + '.querySelector(".lan-dock-panel").inert');
          await js("window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyM', altKey:true, shiftKey:true}))");
          await wait('document.activeElement === ' + element('.lan-dock-handle') + ' && !' + dock + '.querySelector(".lan-dock-panel").inert');
          await click('.lan-dock-exits [aria-label=退出全屏]');
          await wait('!document.fullscreenElement && document.querySelector(".lan-session-controls [aria-label=会话全屏]")');
          await painted();
          pastedText = '';
          await js('[...document.querySelectorAll(".lan-ssh-session button")].find(b => b.textContent === "粘贴").click()');
          for (let i = 0; i < 40 && !pastedText; i++) await new Promise(resolve => setTimeout(resolve, 25));
          assert.equal(pastedText, 'paste test');
          assert.equal(terminalOpens, opened);
          await showHosts();
          await closeSession('.lan-child[data-active=true] .lan-child-close');
          await wait('document.activeElement === ' + element(summary) + ' && ' + visible(summary));
          // Closing a session restores the focus row on the next layout pass.
          // Check its settled position before scrolling to another host.
          await painted();
          await wait('document.activeElement === ' + element(summary) + ' && ' + visible(summary));
        }
      }
      await resize(1340);
      if (count > 2) {
        async function revealDock() {
          await painted();
          await js("window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyM', altKey:true, shiftKey:true}))");
          await wait(visible('.lan-quick-switch [aria-label=主机与会话]'));
        }
        const beforeMove = terminalOpens;
        await js('document.querySelector("[data-host-id=host-0] .lan-grip").focus()');
        for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({type, keyCode: 'Down', modifiers: ['alt']});
        await wait('document.querySelector(".lan-host-list [data-host-id]").dataset.hostId === "host-1"');
        await click('.notice-stack button:not([aria-label])');
        await wait('document.querySelector(".lan-host-list [data-host-id]").dataset.hostId === "host-0"');
        assert.equal(terminalOpens, beforeMove, 'A move and its undo must not open a connection');
        assert.equal(directoryRevision, 2);
        await click('[data-host-id="host-0"] .lan-connection-select');
        await wait('document.querySelector(".lan-ssh-session .xterm")');
        await showHosts();
        await click('[data-host-id="host-2"] .lan-connection-select');
        await wait('document.querySelector(".sftp-entry")');
        await js('document.querySelector(".sftp-entry").dispatchEvent(new KeyboardEvent("keydown",{key:"ContextMenu",bubbles:true}))');
        await click('.sftp-menu [role=menuitem]:nth-child(2)');
        await wait('document.querySelector(".sftp-jobs [data-state=held]")');
        await click('.lan-child[data-active=true] .lan-child-close');
        await wait('document.querySelector(".confirm-dialog[open]")?.textContent.includes("1 项暂存")');
        await click('.confirm-dialog .confirm-cancel');
        await wait('!document.querySelector(".confirm-dialog") && document.querySelector(".sftp-jobs [data-state=held]")');
        await click('.sftp-jobs [data-state=held] button');
        await wait('!document.querySelector(".sftp-jobs [data-state=held]")');
        await click('.lan-session-controls [aria-label=会话全屏]');
        await wait('document.fullscreenElement && document.querySelector(".lan-dock-tools")?.textContent.includes("SFTP 已连接")');
        await wait('document.querySelector(".sftp-entries").clientHeight > 360');
        assert.ok(await js('document.querySelector(".sftp-queue > header").getBoundingClientRect().bottom <= innerHeight'));
        const active = '.lan-full-current', rows = '.lan-child-select';
        async function openFullDirectory() {
          await revealDock();
          await click('.lan-quick-switch [aria-label=主机与会话]');
          await wait('document.activeElement === ' + element('.lan-search input'));
        }
        await openFullDirectory();
        await click('[data-host-id="host-0"] .lan-child-select');
        await wait('document.querySelector(".lan-dock-tools")?.textContent.includes("复制选区")');
        await revealDock();
        await click('.lan-dock-exits [aria-label=退出全屏]');
        await wait('!document.fullscreenElement');
        await showHosts();
        await click('[data-host-id="host-0"] .lan-host-more');
        await click('.lan-menu-actions > [role=menuitem]:first-child');
        await wait('document.querySelectorAll("[data-host-id=host-0] .lan-child-select").length === 2');
        for (let host = 3; host <= 15; host++) await click('[data-host-id="host-' + host + '"] .lan-connection-select');
        await wait('document.querySelectorAll(".lan-child-select").length === 16');
        await wait('document.querySelectorAll(".lan-child[data-state=connected]").length === 16');
        const connections = terminalOpens;
        await click('[data-host-id="host-16"] .lan-connection-select');
        await wait('document.querySelector(".notice-stack")?.textContent.includes("16 个终端")');
        await click('.lan-session-controls [aria-label=会话全屏]');
        await wait('document.fullscreenElement && document.querySelector(".lan-dock-handle")');
        contents.debugger.attach('1.3');
        try {
          for (const width of [1340, 390]) {
            await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {width, height: 844, deviceScaleFactor: 1, mobile: false});
            await wait('innerWidth === ' + width);
            await openFullDirectory();
            if (await js('!!document.querySelector("[aria-label=重置主机筛选]")')) await click('[aria-label=重置主机筛选]');
            await wait('document.querySelectorAll("' + rows + '").length === 16');
            const list = element('.lan-host-list');
            assert.ok(await js(list + '.scrollHeight > ' + list + '.clientHeight'));
            const last = '[data-host-id="host-15"] .lan-child-select';
            await js(element(last) + '.scrollIntoView({block:"center"})');
            await wait(visible(last));
            await painted();
            await fs.writeFile(path.join(output, 'lan-session-directory-' + width + '.png'), (await contents.capturePage()).toPNG());
            await click(last);
            await wait(element(active) + '?.textContent.includes("15")');
            await revealDock();
            await click('[aria-label=下一个会话]');
            await wait(element(active) + '?.textContent.includes("localhost")');
            await openFullDirectory();
            await contents.insertText('application-worker-2.internal');
            await wait('document.querySelectorAll("' + rows + '").length === 1 && ' + element(rows) + '.textContent.includes("SFTP")');
            await click(rows);
            await revealDock();
            await wait(element(active) + '?.textContent.includes("SFTP") && ' + visible(active));
            await click('.lan-dock-button[aria-controls$=tools]');
            await wait(visible('.lan-dock-tools .lan-tool-label'));
            assert.ok(await js(element('.lan-dock-tools') + '.textContent.includes("SFTP 已连接")'));
            await click('.lan-dock-button[aria-controls$=tools]');
          }
        } finally {
          await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
          contents.debugger.detach();
        }
        await openFullDirectory();
        await click('[aria-label=重置主机筛选]');
        await closeSession('[data-host-id="host-15"] .lan-child-close');
        assert.ok(await js(element(active) + '.textContent.includes("SFTP")'));
        await closeSession('.lan-child[data-active=true] .lan-child-close');
        await wait('document.querySelectorAll("' + rows + '").length === 14 && !' + element(active) + '.textContent.includes("SFTP")');
        assert.equal(terminalOpens, connections);
        await click('[aria-label=收起列表]');
        await revealDock();
        await click('.lan-dock-exits [aria-label=退出全屏]');
        await wait('!document.fullscreenElement');
        await showHosts();
        while (await js('!!document.querySelector(".lan-child-close")')) await closeSession('.lan-child-close');
      }
      await require('./plugin-test-suite.cjs').desktop('catalog-samples').inventory({
        count, openWorkspace, wait, js, hostCount, resize, checkDisclosure, visible, click, element
      });
    }
    console.log('Desktop and narrow list/detail navigation passed with 2 entries and 100 services, 300 log sources, 100 Nginx instances and 50 hosts.');
  } finally {
    for (const channel of channels) contents.ipc.removeHandler(channel);
    await js(previousTheme ? 'document.documentElement.dataset.theme=' + JSON.stringify(previousTheme) : 'document.documentElement.removeAttribute("data-theme")');
    window.setSize(...size); window.setMinimumSize(...minimum);
  }
};
