const assert = require('node:assert/strict');
const { clipboard } = require('electron');

// Runs in the JSON workspace opened by the feature suite.
module.exports = async function resultDetails({ window, js, wait, fill, click, pane }) {
  const inPane = selector => `document.querySelector(${JSON.stringify(pane + ' ' + selector)})`;
  const filter = pane + ' .preview-toolbar input';
  async function importJson(source, name) {
    await js(`{ const input = ${inPane('[aria-label="选择输入文件"]')};
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(source)}], ${JSON.stringify(name)}));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    await wait(`${inPane('.input-card')}.textContent.includes(${JSON.stringify(name)})`);
  }
  async function preview(source, name) {
    await importJson(source, name);
    await js(`${inPane('.doc-settings .run-button')}.click()`);
    await wait(`!!${inPane('.status-success')} && !!${inPane('[role=tree]')}`);
  }

  await preview('{"data":{"orderId":6432738691796608475,"total":9007199254740993},"items":[null]}', 'order.json');
  const tree = pane + ' [role=tree]';
  await js(`${inPane('.json-field-key[title="$.data"]')}.click()`);
  await wait(`document.querySelector(${JSON.stringify(tree)})?.textContent.includes("6432738691796608475")`);
  const fields = await js(`[...document.querySelectorAll(${JSON.stringify(tree + ' .json-field-value')})]
    .map(el => ({ x: el.getBoundingClientRect().left, height: el.getBoundingClientRect().height }))`);
  assert.ok(fields.length >= 5 && fields.every(field => field.x === fields[0].x && field.height === fields[0].height && field.height >= 24));
  async function copyRaw(value, path, mode = 'normal') {
    // A receipt must belong to this click, even when identical copies follow one another.
    await js(`document.querySelectorAll('.app-toast [aria-label="关闭通知"]').forEach(b=>b.click())`);
    await wait('!document.querySelector(".app-toast")');
    const marker = require('node:crypto').randomUUID();
    await clipboard.writeText(marker);
    // macOS suppresses focus events on inactive renderer windows.
    window.focus(); window.webContents.focus();
    await wait('document.hasFocus()');
    await js(`document.querySelector(${JSON.stringify(tree + ' .json-field-key[title="' + path + '"]')}).parentElement.focus()`);
    await wait(`${inPane('.json-path')}.textContent.includes(${JSON.stringify(path)})`);
    await js(`${inPane('.json-more')}.click()`);
    try {
      if (mode === 'slow') await js(`{
        const write = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = async text => {
          await new Promise(resolve=>setTimeout(resolve,150));
          return write(text);
        };
        void 0;
      }`);
      if (mode === 'reject') await js(`{
        navigator.clipboard.writeText = async () => { throw Error('denied'); };
        document.execCommand = () => false;
        void 0;
      }`);
      await click('复制原值', tree + ' .action-popover');
      if (mode === 'reject') {
        await wait('document.querySelector(".manual-copy-dialog[open] textarea")?.value === ' + JSON.stringify(value));
        assert.ok(await clipboard.readText() === marker, '复制失败后剪贴板被更改');
        await js('document.querySelector(".manual-copy-dialog [aria-label=关闭手动复制]").click()');
        return;
      }
      await wait('document.querySelector(".app-toast")?.textContent.includes("已复制到剪贴板")');
      const deadline = Date.now() + 5000;
      do {
        if ((await clipboard.readText()).replace(/\r\n/g, '\n') === value) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      } while (Date.now() < deadline);
      throw new Error('已收到复制回执，但系统剪贴板未收到本次原值 ' + path);
    } finally {
      await js('delete navigator.clipboard.writeText; delete document.execCommand');
    }
  }
  await copyRaw('6432738691796608475', '$.data.orderId');
  await copyRaw('9007199254740993', '$.data.total', 'slow');
  await copyRaw('6432738691796608475', '$.data.orderId', 'reject');
  await copyRaw('6432738691796608475', '$.data.orderId', 'slow');
  await preview('{"items":[1,2]}', 'multiline.json');
  await wait(`${inPane('.json-field-key[title="$.items"]')}`);
  await copyRaw(JSON.stringify({ items: [1,2] }, null, 2), '$');
  await preview('[{"a":1,"a":2},{"name":"Alice"},{"name":"Bob"}]', 'duplicate.json');
  await click('表格视图', pane + ' .preview-toolbar');
  await wait(`${inPane('.structured-preview')}.textContent.includes('同名字段')`);
  await fill(filter, 'bOB');
  await wait(`${inPane('.table-preview tbody')}?.innerText.includes('Bob')`);
  assert.equal(await js(`${inPane('.table-preview tbody th')}.textContent`), '2');
  assert.doesNotMatch(await js(`${inPane('.preview-toolbar')}.textContent`), /复制路径/);
  await fill(filter, 'missing');
  await wait(`${inPane('.structured-preview')}.textContent.includes('没有匹配的行')`);
  await click('结构视图', pane + ' .preview-toolbar');
  await wait(`${inPane('.structured-preview')}.textContent.includes('没有匹配的节点')`);
  await fill(filter, '');
  await wait(`!!${inPane('[role=tree]')}`);

  const firstPage = Array(100).fill('{"n":0}').join(',');
  await preview('[' + firstPage + ',{"n":9007199254740993}]', 'pages.json');
  await click('表格视图', pane + ' .preview-toolbar');
  await js(`${inPane('.analysis-pagination [aria-label="下一页"]')}.click()`);
  await wait(`${inPane('.table-preview tbody')}?.textContent.includes('9007199254740993')`);
  assert.equal(await js(`${inPane('.table-preview tbody th')}.textContent`), '100');
  await fill(filter, '9007199254740993');
  await wait(`!${inPane('.analysis-pagination')}`);
  assert.equal(await js(`${inPane('.table-preview tbody th')}.textContent`), '100');
  await fill(filter, '');
  await click('结构视图', pane + ' .preview-toolbar');

  await preview(JSON.stringify(Array.from({ length: 200 }, (_, i) => 'row-' + i)), 'rows.json');
  await wait(`!!${inPane('.json-field-value.string')}`);
  await js(`{
    const value = ${inPane('.json-field-value.string')};
    value.scrollIntoView({block: 'center'});
    getSelection().selectAllChildren(value);
  }`);
  await wait('!!document.querySelector(".selection-copy")');
  await js(`${inPane('.json-field:last-child')}.scrollIntoView({block:'center'})`);
  await wait('!document.querySelector(".selection-copy") && !getSelection().isCollapsed');
  await js(`${inPane('.json-field-value.string')}.scrollIntoView({block:'center'})`);
  await wait('!!document.querySelector(".selection-copy")');
  await js('getSelection().removeAllRanges()');

  const content = 'x'.repeat(9000);
  await importJson(JSON.stringify(content), 'long.json');
  await click('工具处理流程',pane);
  await click('用当前原文运行', pane + ' .recipe-panel');
  await wait(`!!${inPane('.recipe-result summary')}`);
  await js(`${inPane('.recipe-result summary')}.click()`);
  await wait(`${inPane('.recipe-result[open] figcaption')}?.textContent.includes((9002).toLocaleString())`);
  const lengths = await js(`[...${inPane('.recipe-result')}.querySelectorAll('pre')].map(el=>el.textContent.length)`);
  assert.deepEqual(lengths, [8192, 8192]);
  await js(`${inPane('.recipe-result button[aria-label="复制完整输出"]')}.click()`);
  await wait(`${inPane('.recipe-panel')}.textContent.includes('已复制完整结果')`);
  assert.equal(await clipboard.readText(), JSON.stringify(content));
  await js(`${inPane('[data-scene=batch]')}.click()`);
  await wait(`!!${inPane('.recipe-exchange')}`);
  await js(`(() => {
    const panel = ${inPane('.recipe-exchange')};
    const input = panel.querySelector('input[multiple]'), dt = new DataTransfer();
    for (let i = 0; i < 10; i++) dt.items.add(new File([i === 4 ? '{' : '{}'], 'same.json'));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(`${inPane('.recipe-exchange')}.textContent.includes('010-same.json.txt')`);
  await click('运行所选 10 份', pane + ' .recipe-panel');
  await wait(`${inPane('.recipe-panel')}.textContent.includes('已处理 10 份，失败 1 份')`);
  await click('仅重试此文件', pane + ' .recipe-panel');
  await wait(`${inPane('.recipe-panel')}.textContent.includes('已处理 10 份，失败 1 份') && !${inPane('.recipe-panel .recipe-body')}.disabled`);
  assert.equal(await js(`${inPane('.recipe-exchange')}.querySelectorAll(':scope > ol > li').length`), 10);
};
