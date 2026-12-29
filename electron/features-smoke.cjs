const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');

module.exports = async function featuresSmoke(window, output) {
  window.webContents.setBackgroundThrottling(false); window.show(); window.focus(); window.webContents.focus();
  const js = async code => {
    try { return await window.webContents.executeJavaScript(code, true); }
    catch (error) { console.error('Failed feature test script:', code); throw error; }
  };
  const wait = async expression => {
    for (let i = 0; i < 150; i++) { if (await js('Boolean(' + expression + ')')) return; await new Promise(resolve => setTimeout(resolve, 50)); }
    await fs.writeFile(path.join(output, 'features-failure.png'), (await window.webContents.capturePage()).toPNG());
    throw new Error('Feature UI condition failed: ' + expression);
  };
  const click = async (text, root) => {
    const selector = `[...document.querySelectorAll(${JSON.stringify(root + ' button')})].find(button=>button.textContent.trim()===${JSON.stringify(text)}||(button.classList.contains('run-button')&&button.textContent.trim().startsWith(${JSON.stringify(text)})))`;
    await wait(`!!${selector}&&!${selector}.disabled&&!${selector}.closest('[inert]')`); await js(`${selector}.click()`);
  };
  const fill = async (selector, value) => {
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
  };
  const editor = async (selector, value) => {
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers });
    await wait(`getSelection()?.toString().replace(/\\r|\\n/g,'') === document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\r|\\n/g,'')`);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))'); await window.webContents.insertText(value);
    await wait(`document.querySelector(${JSON.stringify(selector)})?.textContent===${JSON.stringify(value)}`);
  };
  const snap = async name => { await js('new Promise(resolve=>setTimeout(resolve,240))'); await fs.writeFile(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG()); };
  await js('document.documentElement.dataset.theme="light"');
  const size = window.getSize(), minimum = window.getMinimumSize(); window.setMinimumSize(360, 600); window.setSize(1440, 1000);
  const { openTool, openWorkspace } = require('./navigation-helpers.cjs')(window);
  const pane = '.task-pane:not([hidden])';
  await openTool('文本与 JSON 差异');
  await js(`document.querySelector('${pane} .field-mode button[value=json]').click()`); await wait(`!!document.querySelector('${pane} .field-arrayKey')`);
  await click('填入示例', `${pane} .rp-commands`); await click('对比结构', pane);
  await wait(`document.querySelector('${pane} .dc-view')?.textContent.includes('9007199254740993')===false && document.querySelector('${pane} .status-success')`);
  assert.match(await js(`document.querySelector('${pane} .dc-view').textContent`), /name/);
  await snap('features-json-diff-light');
  await fill(pane + ' .field-ignorePaths input', '$.name');
  await click('对比结构', pane);
  await wait(`document.querySelector('${pane} .dc-nav')?.textContent.includes('已忽略 1 项')`);
  await js(`document.querySelector('${pane}').closest('.workspace-stage').querySelector('.task-tabs')?.click()`);
  await js('[...document.querySelectorAll(".tab-close")].forEach(button=>button.click())');
  await openTool('哈希计算');
  await click('文件与清单', pane);
  await click('文件校验与清单核对', pane);
  await wait(`document.querySelector('${pane} .checksum-panel[open]')`);
  await js(`{const panel=document.querySelector('${pane} .checksum-panel');const files=new DataTransfer();files.items.add(new File([Uint8Array.of(0,255,128)],'bytes.bin'));const input=panel.querySelector('input[type=file]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));}`);
  const hex = require('node:crypto').createHash('sha256').update(Buffer.from([0,255,128])).digest('hex');
  await wait(`document.querySelector('${pane} .checksum-panel')?.textContent.includes('${hex}')`);
  await js(`{const files=new DataTransfer();files.items.add(new File(['${hex}  bytes.bin\\n${hex}  missing.bin\\n'],'SHA256SUMS'));const el=document.querySelector('${pane} .checksum-panel input[aria-label="导入 SHA256SUMS"]');el.files=files.files;el.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await wait(`document.querySelector('${pane} .checksum-panel')?.textContent.includes('清单一致') && document.querySelector('${pane} .checksum-panel')?.textContent.includes('缺少文件 · missing.bin')`);
  await click('返回清单', pane+' .checksum-panel');
  await js('[...document.querySelectorAll(".tab-close")].forEach(button=>button.click())');
  await openTool('JSON 格式化');
  await require('./result-details-smoke.cjs')({ window, js, wait, fill, click, pane });
  await click('返回流程', pane);
  await js(`document.querySelector('${pane} .recipe-panel > header button').click()`);
  await js(`document.querySelector('${pane} .rp-input-menu button').click()`);
  await click('填入示例', pane+' .rp-input-menu');
  await click('工具处理流程', pane);
  await click('追加步骤', pane);
  await fill(pane + ' .recipe-panel .field-path input', '$');
  await fill(pane + ' .recipe-panel input[maxlength="80"]','冒烟测试流程');
  await click('保存流程', pane);
  await click('移除此步', pane);
  const loadSaved = () => js(`{const select=document.querySelector('${pane} .recipe-library select');select.value='冒烟测试流程';select.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await loadSaved();
  await wait(`document.querySelector('.confirm-dialog[open]')?.textContent.includes('9 份批量结果')`);
  await click('取消', '.confirm-dialog[open]');
  await wait('!document.querySelector(".confirm-dialog[open]")');
  assert.equal(await js(`document.querySelector('${pane} .recipe-steps').childElementCount`), 1);
  await loadSaved();
  await click('放弃并载入', '.confirm-dialog[open]');
  await wait(`document.querySelector('${pane} .recipe-steps').childElementCount === 2`);
  await click('用当前原文运行', pane);
  await wait(`document.querySelector('${pane} .recipe-panel')?.textContent.includes('JSON 路径提取 · 完成')`);
  await wait(`document.querySelector('${pane} .recipe-steps')?.textContent.includes('JSON 格式化 · 完成')`);
  const panel = pane + ' .recipe-panel';
  const current = selector => `document.querySelector('${panel} ${selector}')`;
  async function checkLayout(list, count, focused) {
    await wait(`document.activeElement === ${current(focused)}`);
    for (const width of [390, 1440]) {
      window.setSize(width, 1000);
      await wait(width < 400 ? 'innerWidth < 420' : 'innerWidth > 1200');
      await wait(`${current('.recipe-switch')}.options.length === ${count}`);
      assert.ok(await js(`(() => {
        const panel = document.querySelector('${panel}');
        const items = panel.querySelector('${list}');
        const picker = panel.querySelector('.recipe-switch');
        const r = panel.querySelector('footer .run-button').getBoundingClientRect();
        const body = panel.querySelector('.pc-modal-body');
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
          && r.top >= body.getBoundingClientRect().bottom - 1 && body.scrollWidth <= body.clientWidth + 1
          && items.childElementCount === ${count}
          && (innerWidth < 420 ? picker.offsetWidth > 0 && !items.offsetWidth
            : !picker.offsetWidth && (${count} < 12 || items.scrollHeight > items.clientHeight));
      })()`), `Recipe ${list} with ${count} items at ${width}px`);
    }
  }
  let previous = 0;
  for (const [steps, cases] of [[2, 1], [12, 30]]) {
    for (let i = await js(`${current('.recipe-steps')}.childElementCount`); i < steps; i++) await click('追加步骤', panel);
    if (steps === 2) await js(`${current('.recipe-step header select')}.focus()`);
    await checkLayout('.recipe-steps',steps,'.recipe-step header select');
    await js(`${current('[data-scene=samples]')}.click()`);
    for (let i=previous; i<cases; i++) await click('新增样例', panel);
    previous = cases;
    await checkLayout('.sample-index',cases,'.recipe-pair textarea');
    await snap('recipe-' + cases + '-samples');
    await click('返回流程',panel);
    await wait(`document.activeElement === ${current('[data-scene=samples]')}`);
  }
  await require('./recipe-restore-smoke.cjs').bindings({ js, wait, click, panel, current, snap });
  await js(`${current('header button')}.click()`);
  await js('[...document.querySelectorAll(".tab-close")].forEach(button=>button.click())');
  await require('./recipe-restore-smoke.cjs').workspace({ window, js, wait, click, pane, snap });
  await js('[...document.querySelectorAll(".tab-close")].forEach(button=>button.click())');
  await require('./plugin-test-suite.cjs').desktop('catalog-samples').features({ openTool, click, pane, fill, wait, js, snap });
  await js('[...document.querySelectorAll(".tab-close")].forEach(button=>button.click())');

  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith('/slow')) return;
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    res.writeHead(201, { 'content-type': 'application/json', 'x-devkit-test': 'yes' }); res.end(JSON.stringify({ raw: Buffer.concat(chunks).toString(), method: req.method, token: req.headers.authorization }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    await openWorkspace('HTTP 调试');
    await js('document.querySelector(".http-product-tabs [aria-selected=true]").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true}))');
    await wait('document.activeElement.textContent === "快速请求" && document.activeElement.tabIndex === 0');
    await wait('!!document.querySelector(\'.http-workspace:not([hidden])\')');
    await click('配置 JSON', '.http-request');
    const config = JSON.stringify({ method: 'POST', url: base + '/echo?token=secret-test', headers: { Authorization: 'Bearer secret-test' } }).slice(0, -1) + ',"body":{"id":9007199254740993,"name":"中文"}}';
    const saveRequest = async (sensitive, name) => {
      await click('保存请求', '.http-quick-actions');
      await wait('!!document.querySelector(".http-save-dialog[open]")');
      if (name) await fill('input[aria-label="请求名称"]', name);
      if (await js('document.querySelector(".http-sensitive input").checked') !== sensitive) {
        await js('document.querySelector(".http-sensitive input").click()');
      }
      await click(name ? '保存到集合' : '更新原请求', '.http-save-dialog');
      await wait('!document.querySelector(".http-save-dialog[open]")');
    };
    const openCollection = async () => {
      await js('document.querySelector(".http-collection-toggle").click()');
      await wait('!!document.querySelector(".http-library-dialog[open] .http-collection")');
    };
    const closeCollection = async () => {
      await js('document.querySelector(".http-library-dialog[open]>header button").click()');
      await wait('!document.querySelector(".http-library-dialog[open]")');
    };
    await editor('.http-request .cm-content', config);
    await click('发送请求', '.http-main'); await wait('document.querySelector(".http-response")?.textContent.includes("201")');
    await click('结构视图', '.http-response');
    await wait('!!document.querySelector(".http-response .json-data-scroll")');
    assert.ok(await js('document.querySelector(".http-response .json-data-scroll").textContent.includes("9007199254740993")'));
    await saveRequest(false, '本地回显'); await openCollection(); await wait('document.querySelectorAll(".http-collection [data-motion-key]").length===1');
    assert.ok(await js(`(() => {
      const panel = document.querySelector('.http-collection');
      return panel.querySelector('.feature-toolbar').getBoundingClientRect().bottom <= panel.querySelector('[data-motion-key]').getBoundingClientRect().top + 1;
    })()`));
    await fill('input[aria-label="搜索请求集合"]', 'no such request');
    await wait('document.querySelector(".http-collection").innerText.includes("没有匹配的请求")');
    await fill('input[aria-label="搜索请求集合"]', '');
    assert.equal(await js('localStorage.getItem("devkit:http-collection").includes("secret-test")'), false);
    assert.equal(await js('localStorage.getItem("devkit:http-collection").includes("9007199254740993")'), false);
    await snap('features-http-collection');
    await closeCollection();
    await snap('features-http-light');
    for (const theme of ['light', 'dark']) {
      await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      for (const width of [1440, 390]) {
        window.setSize(width, 1000); await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'), true, `HTTP ${theme} ${width} overflow`);
        await snap(`features-http-${theme}-${width}`);
      }
    }
    window.setSize(1440, 1000); await js('document.documentElement.dataset.theme="light"');
    await saveRequest(true);
    await openCollection();
    await js(`(() => {
      const input = document.querySelector('input[aria-label="导入请求集合"]');
      const data = JSON.parse(localStorage.getItem('devkit:http-collection'));
      data.entries = Array.from({ length: 100 - data.entries.length }, (_, i) => ({
        ...data.entries[0], id: 'record-' + i, name: '集合长列表 ' + i,
      }));
      const dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(data)], 'collection.json'));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await click('合并导入', '.confirm-dialog');
    for (const width of [1440, 390]) {
      window.setSize(width, 1000);
      await wait(width < 400 ? 'innerWidth < 420' : 'innerWidth > 1200');
      if (width === 390) await openCollection();
      await wait('document.querySelector(".http-collection").offsetWidth > 0 && document.querySelectorAll(".http-collection [data-motion-key]").length === 10');
      assert.ok(await js(`(() => {
        const panel = document.querySelector('.http-collection');
        const list = panel.querySelector('.http-collection-body'), toolbar = panel.querySelector('.feature-toolbar');
        const offset = toolbar.getBoundingClientRect().top;
        list.scrollTop = list.scrollHeight;
        return panel.textContent.includes('100/100') && list.scrollTop > 0 && toolbar.getBoundingClientRect().top === offset;
      })()`), 'Collection toolbar remains accessible at ' + width + 'px');
      await js('document.querySelector(\'[aria-label="请求集合分页"] [aria-label="下一页"]\').click()');
      await wait('document.querySelector(\'[aria-label="请求集合分页"]\').textContent.includes("2 / 10")');
      await fill('input[aria-label="搜索请求集合"]', '集合长列表 98');
      await wait('document.querySelectorAll(".http-collection [data-motion-key]").length === 1 && !document.querySelector(\'[aria-label="请求集合分页"]\')');
      await fill('input[aria-label="搜索请求集合"]', '');
      await closeCollection();
    }
    window.setSize(1440, 1000);
    await wait("innerWidth > 1100 && !document.querySelector('.http-request')?.closest('[inert],[hidden]')");
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    assert.equal(await js('localStorage.getItem("devkit:http-collection").includes("secret-test")'), true);
    await editor('.http-request .cm-content', JSON.stringify({ url: base + '/slow' }));
    await click('发送请求', '.http-main'); await click('取消请求', '.http-main'); await wait('document.querySelector(".http-main .http-cancelled")?.textContent.includes("取消")');
    await saveRequest(false);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }

  const project = await js('window.devkitProjects.request("get")'); assert.equal(project.error, undefined);
  const data = project.data;
  const a = { id: 'feature-dev', name: '功能测试开发', description: '', variables: [{ key: 'host', value: 'localhost' }], projects: [] };
  const b = { id: 'feature-prod', name: '功能测试生产', description: '', variables: [{ key: 'host', value: 'example.com' }], projects: [] };
  const updated = await js(`window.devkitProjects.request('save',${JSON.stringify({ revision: data.revision, data: { ...data, profiles: [...data.profiles, a, b] } })})`); assert.equal(updated.error, undefined);
  await openWorkspace('项目中心');
  await wait('!!document.querySelector(".project-workspace .pc-refresh:not(:disabled)")');
  await js('document.querySelector(".project-workspace .pc-refresh").click()');
  await click('对比方案', '.project-workspace');
  await wait('!!document.querySelector(".pc-comparison table")'); await snap('features-environment-comparison');
  await click('关闭', '.pc-dialog[open]');

  const root = await fs.realpath(await fs.mkdtemp(path.join(output, 'feature-nginx-'))), common = path.join(root, 'common.conf'), log = path.join(root, 'error.log');
  await fs.writeFile(common, 'location /api/ { proxy_pass http://localhost:9000; }');
  await fs.writeFile(log, '[notice] started\n[error] sample 502\n');
  const ipc = async (action, payload) => { const result = await js(`window.devkitNginx.request(${JSON.stringify(action)},${JSON.stringify(payload) || '{}'})`); assert.equal(result.error, undefined, result.error); return result.data; };
  let state = await ipc('get');
  for (const name of ['feature-a', 'feature-b']) {
    const main = path.join(root, name + '.conf'); await fs.writeFile(main, `error_log error.log; events {} http { server { listen 8080; server_name ${name}; include common.conf; } }`);
    state = await ipc('upsert', { revision: state.revision, instance: { name, main, files: [common], prefix: root, executable: '', platform: 'any' } });
  }
  await openWorkspace('Nginx 配置');
  async function refreshNginx() {
    await wait('!!document.querySelector(".ng-heading") && !document.querySelector(".ng-busy")');
    if (await js('!!document.querySelector(".ng-more")')) {
      await js('document.querySelector(".ng-more > button").click()');
      await click('刷新实例列表','.ng-heading');
    } else await click('刷新','.ng-heading');
    await wait('!document.querySelector(".ng-busy")');
  }
  await refreshNginx();
  const id = state.instances.find(item => item.name === 'feature-a').id;
  await wait(`!!document.querySelector('.ng-instance[data-instance-id="${id}"] .ng-instance-select')`);
  await js(`document.querySelector('.ng-instance[data-instance-id="${id}"] .ng-instance-select').click()`);
  await wait(`document.querySelector('.ng-instance[data-instance-id="${id}"] .ng-instance-select').getAttribute('aria-pressed')==='true'`);
  await click('查看日志', '.ng-center'); await wait('document.querySelector(".ng-log-view")?.textContent.includes("实例日志") && !!document.querySelector(".ng-log-editor .cm-content")');
  await fill('input[aria-label="日志关键词"]', '502'); await wait('document.querySelector(".ng-log-editor .cm-content")?.textContent==="[error] sample 502"');
  await click('跟随日志', '.ng-log-view'); await fs.rename(log, log + '.1'); await fs.writeFile(log, '[error] rotated 502\n');
  await wait('document.querySelector(".ng-log-editor .cm-content")?.textContent.includes("rotated")'); await click('暂停跟随', '.ng-log-view');
  await fs.appendFile(log, '[error] paused 502\n');
  await new Promise(resolve=>setTimeout(resolve,2200));
  assert.equal(await js('document.querySelector(".ng-log-editor .cm-content").textContent.includes("paused")'), false, 'Paused logs retain their exact content');
  await snap('features-nginx-log'); await js('document.querySelector(".ng-log-dialog [aria-label=关闭实例日志]").click()');await wait('!document.querySelector(".ng-log-dialog[open]")');
  await js(`[...document.querySelectorAll('.ng-file-tabs button')].find(button=>button.textContent.includes('common.conf')).click()`);
  await click('全文', '.ng-mode'); await editor('.ng-source .cm-content', 'location /api/ { proxy_pass http://localhost:9001; }');
  await click('预览差异', '.ng-editor-footer'); await wait('!!document.querySelector(".ng-review-modal[open] .change-preview")');
  assert.match(await js('document.querySelector(".impact-flow").textContent'), /feature-b/);
  assert.match(await js('document.querySelector(".impact-graph select").value'), /common\.conf$/);
  assert.match(await js('document.querySelector(".change-preview").textContent'), /9001/);
  await snap('features-nginx-change-preview'); await click('返回编辑', '.ng-review-modal');
  await wait('!document.querySelector(".ng-review-modal")');
  await click('保存文件 (1)', '.ng-center').catch(async () => { await js('[...document.querySelectorAll(".ng-center button")].find(button=>button.textContent.startsWith("保存文件")).click()'); });
  await wait('document.querySelector(".ng-notice")?.textContent.includes("已保存")');
  await click('备份', '.ng-center'); await click('对比当前', '.ng-backups'); await wait('!!document.querySelector(".ng-review-modal[open] .change-preview")'); await click('返回编辑', '.ng-review-modal');
  await wait('!document.querySelector(".ng-review-modal")');
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); window.setSize(390, 1000);
    await click('查看日志', '.ng-center'); await wait('!!document.querySelector(".ng-log-editor .cm-content")');
    assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'), true, `Nginx ${theme} overflow`); await snap(`features-nginx-${theme}-narrow`); await js('document.querySelector(".ng-log-dialog [aria-label=关闭实例日志]").click()');await wait('!document.querySelector(".ng-log-dialog[open]")');
  }
  // Restore fixture registrations so the following close/reload suite sees its
  // original empty Nginx state. Only IDs created by this test are removed.
  const fixtureIds = state.instances.filter(item => item.name === 'feature-a' || item.name === 'feature-b').map(item => item.id);
  for (const id of fixtureIds) {
    const latest = await ipc('get'); await ipc('remove', { id, revision: latest.revision, forgetOnly: true });
  }
  await refreshNginx();
  await wait('!document.querySelector(".ng-busy")');
  await js('document.documentElement.dataset.theme="light"'); window.setSize(...size); window.setMinimumSize(...minimum);
  await require('./network-smoke.cjs')(window, { openWorkspace, click, wait, js, snap, fill });
  console.log('Feature checks passed for JSON structure diff, plugin samples, HTTP real send/cancel/collections, environment comparison, Nginx filtered/rotated logs and shared config/backup review.');
};
