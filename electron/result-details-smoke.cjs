const assert = require('node:assert/strict');
const { clipboard } = require('electron');

// Runs in the JSON workspace opened by the feature suite.
module.exports = async function resultDetails({ js, wait, fill, click, pane }) {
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
    await js(`${inPane('.run-actions .run-button')}.click()`);
    await wait(`!!${inPane('.status-success')} && !!${inPane('[role=tree]')}`);
  }

  await preview('{"data":{"orderId":6432738691796608475,"total":1e+09},"items":[null]}', 'order.json');
  const tree = pane + ' [role=tree]';
  await wait(`document.querySelector(${JSON.stringify(tree)})?.textContent.includes("6432738691796608475")`);
  const fields = await js(`[...document.querySelectorAll(${JSON.stringify(tree + ' .json-field-value')})]
    .map(el => ({ x: el.getBoundingClientRect().left, height: el.getBoundingClientRect().height }))`);
  assert.ok(fields.length >= 5 && fields.every(field => field.x === fields[0].x && field.height === 24));
  await js(`[...document.querySelectorAll(${JSON.stringify(tree + ' .json-field-value')})]
    .find(el => el.textContent === '6432738691796608475').click()`);
  await wait(`${inPane('.json-path')}.textContent.includes('$.data.orderId')`);
  await js(`${inPane('.json-more')}.click()`);
  await click('复制原值', tree + ' .action-popover');
  assert.equal(await clipboard.readText(), '6432738691796608475');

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
  await js(`${inPane('.json-field[aria-expanded=false]')}.click()`);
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
  await js(`${inPane('.recipe-panel')}.open=true`);
  await click('用当前原文运行', pane + ' .recipe-panel');
  await wait(`!!${inPane('.recipe-result summary')}`);
  await js(`${inPane('.recipe-result summary')}.click()`);
  await wait(`${inPane('.recipe-result[open] figcaption')}?.textContent.includes((9002).toLocaleString())`);
  const lengths = await js(`[...${inPane('.recipe-result')}.querySelectorAll('pre')].map(el=>el.textContent.length)`);
  assert.deepEqual(lengths, [8192, 8192]);
  await js(`${inPane('.recipe-result button[aria-label="复制完整输出"]')}.click()`);
  await wait(`${inPane('.recipe-panel')}.textContent.includes('已复制完整结果')`);
  assert.equal(await clipboard.readText(), JSON.stringify(content));
};
