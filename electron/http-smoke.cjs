const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');

module.exports = async function httpSmoke(window, output) {
  window.webContents.setBackgroundThrottling(false);
  window.show();
  window.focus();
  window.webContents.focus();
  const js = async (code) => {
    try {
      return await window.webContents.executeJavaScript(code, true);
    } catch (error) {
      console.error('Failed HTTP test script:', code);
      throw error;
    }
  };
  async function wait(expression) {
    for (let i = 0; i < 150; i++) {
      if (await js(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await fs.writeFile(path.join(output, 'http-upgrade-failure.png'), (await window.webContents.capturePage()).toPNG());
    throw new Error('HTTP condition failed: ' + expression);
  }
  async function resize(width, height) {
    window.setContentSize(width, height);
    await js('new Promise(resolve=>setTimeout(resolve,100))');
    const actual = await js('innerWidth');
    if (actual !== width) window.setContentSize(width + (width - actual), height);
    await wait('innerWidth === ' + width);
  }
  const click = async (text, root = '.http-workbench') => {
    const target = `[...document.querySelectorAll(${JSON.stringify(root + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
    await wait(`!!${target}&&!${target}.disabled`);
    await js(`${target}.click()`);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
  };
  const fill = async (label, value) => {
    await js(
      `{const e=document.querySelector('input[aria-label=${JSON.stringify(label)}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));}`
    );
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
  };
  const chooseSegment = async (label, value) => {
    const selector = `[role="group"][aria-label=${JSON.stringify(label)}] button[value=${JSON.stringify(value)}]`;
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await js('new Promise(resolve => requestAnimationFrame(resolve))');
  };
  const select = async (label, value) => {
    await js(
      `{const e=document.querySelector('select[aria-label=${JSON.stringify(label)}]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));}`
    );
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
  };
  const edit = async (selector, text) => {
    window.show(); window.focus(); window.webContents.focus();
    const element = `document.querySelector(${JSON.stringify(selector)})`;
    if (selector.includes('.request-json') && !await js(element + '?.checkVisibility()')) {
      await js(`[...document.querySelectorAll('.http-request .request-input-tabs button')].find(button => button.textContent.includes('配置 JSON')).click()`);
    }
    await wait(element + '?.checkVisibility()');
    await js(element + '.scrollIntoView({block:"nearest"});' + element + '.focus()');
    await wait('document.activeElement === ' + element);
    const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers });
    await wait(`getSelection().toString().replace(/[\\r\\n]/g, '') === ${element}.textContent.replace(/[\\r\\n]/g, '')`);
    await window.webContents.insertText(text);
    await wait(`${element}.textContent.replace(/[\\r\\n]/g, '') === ${JSON.stringify(text.replace(/[\r\n]/g, ''))}`);
  };
  async function saveRequest(name) {
    await click('保存请求', '.http-quick-actions');
    await wait('!!document.querySelector(".http-save-dialog[open]")');
    if (name) await fill('请求名称', name);
    await js('document.querySelector(".http-save-dialog footer .run-button").click()');
    await wait('!document.querySelector(".http-save-dialog[open]")');
  }
  async function history() {
    await js('document.querySelector(".http-history-toggle").click()');
    await wait('!!document.querySelector(".http-library-dialog[open] .http-history")');
  }
  async function closeLibrary() {
    await js('document.querySelector(".http-library-dialog[open]>header button").click()');
    await wait('!document.querySelector(".http-library-dialog[open]")');
  }
  const requests = [], requestBodies = [];
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith('/slow')) return;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requestBodies.push(body);
    requests.push({ url: req.url, headers: req.headers, body: body.toString() });
    res.writeHead(201, { 'Content-Type': 'application/json', 'Set-Cookie': ['a=1', 'b=2'], 'X-Debug': 'yes' });
    res.end('{"id":9007199254740993,"ok":true,"echo":' + JSON.stringify(requests.at(-1)) + '}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await require('./navigation-helpers.cjs')(window).openWorkspace('HTTP 调试');
    await click('快速请求', '.http-product-tabs');
    await wait('!!document.querySelector(\'input[aria-label="请求 URL"]\')');
    const initialSize = window.getSize(), initialMinimum = window.getMinimumSize();
    window.setMinimumSize(360, 600);
    await saveRequest('布局验证请求');
    for (const width of [1440, 375, 390]) {
      await resize(width, 844);
      const toggle = 'document.querySelector(".http-collection-toggle")';
      const list = 'document.querySelector(".http-collection")';
      {
        assert.equal(await js(list), null);
        assert.ok(await js(`(() => {
          document.querySelector('.http-workspace').scrollTop=0;
          const r=document.querySelector('.http-main input[aria-label="请求 URL"]').getBoundingClientRect();
          return r.height>0 && r.top>=0 && r.bottom<innerHeight;
        })()`), 'URL is visible on entry at ' + width);
        await fs.writeFile(path.join(output, `http-quick-entry-${width}.png`), (await window.webContents.capturePage()).toPNG());
        await js(toggle + '.click()');
      }
      await wait(list + '.offsetWidth > 0');
      await fill('搜索请求集合', '布局验证');
      const row = 'document.querySelector(".http-collection [data-motion-key] button")';
      await wait(row + '?.textContent.includes("布局验证请求")');
      await js('document.querySelectorAll(".notice-stack button[aria-label=关闭通知]").forEach(b=>b.click())');
      await js(row + '.click()');
      await wait('!document.querySelector(".notice-stack")');
      await wait('!' + list);
      await saveRequest();
      await wait('document.querySelector(".notice-stack .app-toast")?.textContent.includes("请求已保存")');
      await js('document.querySelector(".notice-stack button[aria-label=关闭通知]").click()');
      await wait('!document.querySelector(".notice-stack")');
    }
    await js('document.querySelector(".http-collection-toggle").click()');
    await js(`(() => {
      const file=document.querySelector('input[aria-label="导入请求集合"]');
      const data=JSON.parse(localStorage.getItem('devkit:http-collection'));
      data.entries[0].name='导入验证请求';
      const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(data)],'collection.json'));
      file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await click('合并导入', '.confirm-dialog');
    await fill('搜索请求集合', '导入验证请求');
    await wait('document.querySelector(".http-collection [data-motion-key] button")?.textContent.includes("导入验证请求")');
    await closeLibrary();
    assert.equal(await js('document.querySelector(".http-draft-name span").title'), '布局验证请求');
    await click('新请求', '.http-quick-actions');
    window.setSize(...initialSize);
    window.setMinimumSize(...initialMinimum);
    await fill('请求 URL', base + '/?tag=a&tag=b');
    await select('HTTP 方法', 'POST');
    await wait('document.querySelectorAll(".http-kv-row").length===2');
    window.setMinimumSize(360, 600);
    for (const width of [1360, 390]) {
      await resize(width, 820);
      const layout = await js(`(() => {
        const row = document.querySelector('.http-kv-row');
        const center = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
        const name = center(row.querySelector('.kv-label input'));
        return {
          header: document.querySelector('.http-kv-heading').checkVisibility(),
          label: row.querySelector('.kv-label span').checkVisibility(),
          aligned: [...row.querySelectorAll('button, input[type=checkbox]')].every(el => Math.abs(center(el) - name) < 1)
        };
      })()`);
      assert.deepEqual(layout, { header: width > 420, label: width < 420, aligned: true }, 'HTTP parameter labels and actions at ' + width);
      await click('正文', '.http-edit-tabs');
      await js('document.querySelector(".http-multipart input[type=checkbox]").click()');
      for (let count = 1; count <= 20; count++) {
        if (count > 1) await click('添加表单字段', '.http-multipart');
        if (![1, 3, 20].includes(count)) continue;
        await wait('document.querySelectorAll(".http-multipart-row").length === ' + count);
        assert.ok(await js(`(() => {
          const request = document.querySelector('.http-request').getBoundingClientRect();
          const address = document.querySelector('.http-request .http-address').getBoundingClientRect();
          const fields = document.querySelector('.http-multipart-fields');
          const list = fields.getBoundingClientRect();
          const add = document.querySelector('.http-multipart > button');
          const last = fields.lastElementChild.querySelector('input');
          return address.height > 0 && address.top >= request.top && address.bottom <= request.bottom &&
            address.bottom <= list.top && list.bottom <= add.getBoundingClientRect().top &&
            last.getBoundingClientRect().height > 0 && list.height >= last.getBoundingClientRect().height &&
            fields.scrollWidth <= fields.clientWidth + 1 && add.disabled === ${count === 20} &&
            (${count} < 20 || fields.scrollHeight > fields.clientHeight) &&
            (${count} === 1 || document.activeElement === last && last.getBoundingClientRect().bottom <= list.bottom + 1);
        })()`), `HTTP address, upload list and add button at ${width} with ${count} fields`);
      }
      await js('document.querySelector(".http-multipart input[type=checkbox]").click()');
      await wait('!document.querySelector(".http-multipart-fields")');
      await click('参数 2', '.http-edit-tabs');
    }
    window.setSize(...initialSize);
    window.setMinimumSize(...initialMinimum);
    await js('document.querySelector(\'input[aria-label="参数 2 启用"]\').click()');
    await click('添加参数');
    await fill('参数 3 名称', '中文');
    await fill('参数 3 值', 'a+b & c');
    assert.equal(await js('document.querySelector(\'input[aria-label="参数 2 启用"]\').checked'), false);
    await click('请求头 0');
    await click('添加请求头');
    await fill('请求头 1 名称', 'X-Client');
    await fill('请求头 1 值', 'DevKit');
    await select('鉴权类型', 'bearer');
    await fill('Bearer Token', 'secret-for-session');
    await click('应用到请求头');
    await click('正文', '.http-edit-tabs');
    const body = '{"id":9007199254740993,"name":"中文"}';
    await edit('.http-body-editor .cm-content', body);
    await click('发送请求');
    await wait('document.querySelector(".http-response")?.textContent.includes("201")');
    assert.equal(requests[0].body, body);
    assert.equal(requests[0].headers.authorization, 'Bearer secret-for-session');
    assert.equal(requests[0].headers['x-client'], 'DevKit');
    const query = new URL(requests[0].url, base).searchParams;
    assert.deepEqual(query.getAll('tag'), ['a']);
    assert.equal(query.get('中文'), 'a+b & c');
    await click('结构视图', '.http-response');
    assert.ok(await js('document.querySelector(".http-response .json-data-scroll").textContent.includes("9007199254740993")'));
    await click('原始正文');
    await click('格式化');
    await click('响应头');
    await fill('筛选响应头', 'set-cookie');
    assert.equal(await js('document.querySelectorAll(".http-headers-table tr").length'), 2);
    await click('正文', '.http-response-tabs');
    await saveRequest('表单联调');
    assert.equal(await js('localStorage.getItem("devkit:http-collection").includes("secret-for-session")'), false);
    await click('请求头 3');
    await click('添加请求头');
    await fill('请求头 4 名称', 'x-client');
    await wait('document.querySelector(".http-main .run-button").disabled');
    await fill('请求 URL', base + '/?tag=a');
    assert.equal(
      await js('document.querySelector(".http-main .run-button").disabled'),
      true,
      'Changing URL cannot hide an invalid header draft'
    );
    await click('正文', '.http-edit-tabs');
    await chooseSegment('正文类型', 'text');
    assert.equal(
      await js('document.querySelector(".http-main .run-button").disabled'),
      true,
      'Changing Content-Type must retain unrelated invalid header rows'
    );
    await click('请求头 4');
    await js('document.querySelector(\'button[aria-label="删除请求头 4"]\').click()');
    await wait('!document.querySelector(".http-main .run-button").disabled');
    await click('正文', '.http-edit-tabs');
    await chooseSegment('正文类型', 'form');
    await click('添加表单字段');
    await fill('表单字段 1 名称', 'a');
    await fill('表单字段 1 值', '中文 +');
    await click('发送请求');
    await wait('document.querySelector(".http-history-toggle").textContent.includes("2")');
    await history();
    await wait('document.querySelectorAll(".http-history>button").length===2');
    await closeLibrary();
    assert.equal(requests[1].body, 'a=%E4%B8%AD%E6%96%87+%2B');
    assert.equal(requests[1].headers['content-type'], 'application/x-www-form-urlencoded');
    await saveRequest();
    const minimum = window.getMinimumSize(),
      size = window.getSize();
    window.setMinimumSize(360, 600);
    for (const theme of ['light', 'dark'])
      for (const width of [1440, 390]) {
        window.setSize(width, 1000);
        await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
        await js('new Promise(resolve=>setTimeout(resolve,250))');
        assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'), true, `${theme} ${width} overflow`);
        await fs.writeFile(path.join(output, `http-upgrade-${theme}-${width}.png`), (await window.webContents.capturePage()).toPNG());
      }
    window.setSize(...size);
    window.setMinimumSize(...minimum);
    await js('document.documentElement.dataset.theme="light"');
    await history();
    await js('document.querySelectorAll(".http-history>button")[1].click()');
    await wait('!document.querySelector(".confirm-dialog[open]")');
    await click('正文', '.http-edit-tabs');
    assert.equal(await js('document.querySelector(".http-body-editor .cm-content").textContent'), body);
    await click('配置 JSON');
    await edit('.http-request .request-json .cm-content', JSON.stringify({ url: base + '/slow' }));
    await click('发送请求');
    await wait(`(() => {
      const button = document.querySelector('.http-main .run-button');
      return !button.disabled && getComputedStyle(button).cursor === 'pointer' &&
        button.querySelector('.lucide-square')?.checkVisibility({ opacityProperty: true }) &&
        !button.querySelector('.motion-pending-glyph')?.checkVisibility({ opacityProperty: true });
    })()`);
    await click('取消请求');
    await wait('document.querySelector(".http-main .http-cancelled")?.textContent.includes("取消")');
    assert.equal(await js('document.querySelector(".http-main .run-button").dataset.motionFeedback'), 'idle');
    assert.equal(await js('!!document.querySelector(".http-main .task-error")'), false);
    await history();
    assert.ok(await js('document.querySelector(".http-history").textContent.includes("已取消")'));
    await closeLibrary();
    await saveRequest();
    await history();
    await click('清空历史', '.http-history');
    assert.equal(await js('document.querySelectorAll(".http-history>button").length'), 0);
    await closeLibrary();
    const uploadUrl = base + '/multipart';
    await edit('.http-request .request-json .cm-content', JSON.stringify({ url: uploadUrl, method: 'POST' }));
    await click('请求表单', '.http-request');
    await click('正文', '.http-edit-tabs');
    await js('document.querySelector(".http-multipart label input[type=checkbox]").click()');
    await fill('表单字段名称 1', 'marker');
    await fill('表单字段值 1', '上传测试');
    await click('添加表单字段', '.http-multipart');
    await fill('表单字段名称 2', 'attachment');
    await select('表单字段类型 2', 'file');
    await wait('document.querySelector(".http-upload-file label")?.getBoundingClientRect().height > 0');
    await js(`(() => {
      const input = document.querySelector('.http-multipart input[type=file]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.of(0, 255, 128, 13, 10)], 'fixture.bin'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await click('发送请求');
    await wait('document.querySelector(".http-response")?.textContent.includes("201")');
    const sent = requests.at(-1);
    assert.equal(sent.url, '/multipart');
    const parts = await new Response(requestBodies.at(-1), { headers: { 'content-type': sent.headers['content-type'] } }).formData();
    assert.equal(parts.get('marker'), '上传测试');
    assert.deepEqual(Buffer.from(await parts.get('attachment').arrayBuffer()), Buffer.from([0, 255, 128, 13, 10]));
    await js('document.querySelector(".http-multipart label input[type=checkbox]").click()');
    console.log(
      'HTTP upgrade passed: query/header rows, enable/disable, Bearer, lossless JSON, encoded form, response formatting/duplicate headers/filter, collection sanitization, session restore, cancellation, light/dark and narrow layouts.'
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};
