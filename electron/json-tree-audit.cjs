const assert = require('node:assert/strict');

// Uses an isolated JSON format task. The same checks run at desktop or phone widths.
module.exports = async function jsonTreeAudit({ js, wait, pane = '.task-pane:not([hidden])' }) {
  const find = selector => `document.querySelector(${JSON.stringify(pane + ' ' + selector)})`;
  const tree = find('.json-viewer [role=tree]');
  const count = `${tree}?.querySelectorAll('[role=treeitem]').length`;
  const selected = find('.json-field[aria-selected=true]');
  const path = find('.json-path code');
  const pager = find('[aria-label="JSON 结构分页"]');
  const at = async target => {
    await wait(`${path}?.textContent === ${JSON.stringify(target)} && document.activeElement === ${selected}`);
    assert.ok(await js(`(() => {
      const item = ${selected}.getBoundingClientRect(), scroll = ${find('.json-data-scroll')}.getBoundingClientRect();
      return item.top >= ${find('.json-columns')}.getBoundingClientRect().bottom - 1 && item.bottom <= scroll.bottom + 1;
    })()`), 'The selected field should be visible below the column headings at ' + target);
  };
  const press = async key => {
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
  };
  const search = value => js(`{
    const field = ${find('.json-toolbar input')};
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await js(`{
    const input = ${find('[aria-label="选择输入文件"]')}, files = new DataTransfer();
    const rows = Array.from({ length: 6000 }, (_, index) => 'row-' + index);
    files.items.add(new File([JSON.stringify(rows)], 'tree-6000.json'));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  await wait(`${find('.input-card')}.textContent.includes('tree-6000.json')`);
  await js(`${find('.run-actions .run-button')}.click()`);
  await wait(`!!${find('.status-success')} && ${count} === 1`);
  await js(`${selected}.click()`);
  await wait(`${count} === 101 && ${pager}?.querySelector('select').options.length === 60`);
  await at('$');
  await js(`${pager}.querySelector('[aria-label="下一页"]').click()`);
  await at('$[100]');
  await press('ArrowUp');
  await at('$[99]');
  await press('ArrowDown');
  await at('$[100]');
  await press('Home');
  await at('$');
  await press('End');
  await at('$[5999]');
  assert.equal(await js(count), 100);
  assert.ok(await js(`${pager}.querySelector('[aria-label="下一页"]').disabled`));
  await js(`${find('.json-more')}.click()`);
  await wait(`!!${find('.json-field-actions .action-popover:popover-open')}`);
  const copied = await js(`(() => {
    let value;
    const original = Object.getOwnPropertyDescriptor(navigator.clipboard, 'writeText');
    navigator.clipboard.writeText = async text => { value = text; };
    try {
      ${find('.json-field-actions .action-popover button')}.click();
      return value;
    } finally {
      if (original) Object.defineProperty(navigator.clipboard, 'writeText', original);
      else delete navigator.clipboard.writeText;
    }
  })()`);
  assert.equal(copied, '"row-5999"');
  await js(`${find('.json-path button')}.click()`);
  await at('$');
  await press('ArrowLeft');
  await wait(`${count} === 1 && !${pager}`);
  await search('ROW-');
  await wait(`${count} === 101 && !!${pager}`);
  await js(`${selected}.focus()`);
  await press('End');
  await at('$[5999]');
  await press('ArrowLeft');
  await at('$');
  await search('row-5999');
  await wait(`${count} === 2 && !${pager} && ${tree}.textContent.includes('row-5999')`);
  await search('');
  await wait(`${count} === 1 && !${pager}`);
  await js(`${find('[aria-label="编辑原文"]')}.click()`);
};
