const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { clipboard } = require('electron');
const { saveCase } = require('./smoke-ipc.cjs');

// Start from the feature suite's 12 steps and 30 final-output cases.
exports.bindings = async ({ js, wait, click, panel, current, snap }) => {
  const change = async (selector, value) => {
    await wait(`!!${current(selector)}`);
    await js(`{const select=${current(selector)};select.value=${JSON.stringify(value)};select.dispatchEvent(new Event('change',{bubbles:true}));}`);
  };
  const target = '.recipe-samples .recipe-step select';
  await js(`${current('[data-scene=samples]')}.click()`);
  await change('.recipe-switch', '0');
  await change(target, '2');
  await change('.recipe-switch', '1');
  await change(target, '3');
  await click('返回流程', panel);
  async function removeFirst() {
    await change('.recipe-switch', '0');
    await wait(`!!${current('[aria-label="移除步骤 1"]')}`);
    await click('移除此步', panel);
    await click('移除并检查样例', '.confirm-dialog[open]');
  }
  await removeFirst();
  await wait(`${current(target)}?.value==='1'`);
  await change('.recipe-switch', '1');
  await wait(`${current(target)}?.value==='2'`);
  await change('.recipe-switch', '29');
  await wait(`${current(target)}?.value==='0'`);
  await click('返回流程', panel);
  await removeFirst();
  await wait(`${current(target)}?.value==='-1' && ${current('footer .run-button')}.disabled`);
  await snap('recipe-unbound');
  await change(target, '0');
  await wait(`!${current('footer .run-button')}.disabled`);
  await click('返回流程', panel);
  await click('保存流程', panel);
  const saved = await js("JSON.parse(localStorage.getItem('devkit:recipe:冒烟测试流程'))");
  assert.equal(saved.cases[0].stepId, undefined);
  assert.equal(saved.cases[1].stepId, saved.steps[0].id);
  assert.equal(saved.cases[29].stepId, undefined);
};

exports.workspace = async ({ window, js, wait, click, pane, snap }) => {
  const current = selector => `document.querySelector('${pane} ${selector}')`;
  async function restore(task) {
    const raw = JSON.stringify({ format: 'devkit-workspace', version: 1, active: 0, tasks: [task] });
    await js(`{const input=document.querySelector('[aria-label="恢复工作区文件"]'), files=new DataTransfer();
      files.items.add(new File([${JSON.stringify(raw)}],'devkit-workspace.json'));
      input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));}`);
  }
  const input = '[{"id":"A1","note":"内部"},{"id":"B2","note":"保密"}]';
  const task = { toolId: 'json-csv', input, fileName: 'orders.json', output: 'old', options: { columns: 'id' } };
  await restore(task);
  await click('按 1 列重新生成', pane + ' .doc-settings');
  await wait(`!!${current('.sheet-preview [aria-label="按 id 排序"]')}`);
  assert.equal(await js(`${current('.sheet-preview')}.querySelectorAll('thead th button').length`), 1);
  const expected = 'id\r\nA1\r\nB2';
  await js(`${current('[data-copy-document=output]')}.click()`);
  await wait(`[...document.querySelectorAll('.app-toast')].some(el=>el.textContent.includes('已复制到剪贴板'))`);
  assert.equal((await clipboard.readText()).replaceAll('\r', ''), expected.replaceAll('\r', ''));
  const file = await saveCase(window, 'restored-csv', () => click('另存 CSV', pane + ' .sheet-caption'));
  assert.equal(path.basename(file), 'orders.csv');
  assert.equal(await fs.readFile(file, 'utf8'), expected);
  await restore({ ...task, options: {} });
  await click('追加任务', '.confirm-dialog[open]');
  await wait(`!!${current('.sheet-order [role=alert]')} && ${current('.doc-settings .run-button')}.disabled`);
  await snap('restore-missing-columns');
  await js(`${current('[aria-label="选择导出列"]')}.click()`);
  await wait(`!!${current('.sheet-choices input')}`);
  await js(`${current('.sheet-choices input')}.click()`);
  await wait(`!${current('.doc-settings .run-button')}.disabled && ${current('.sheet-grip')}?.textContent==='id'`);
  await restore({ toolId: 'changelog', input: 'dbaf490 fix: 修复导出', output: '# 本地手稿', options: {} });
  await wait(`${current('.output-card')}?.textContent.includes('本地手稿')`);
  await js(`${current('.doc-settings .run-button')}.click()`);
  await wait(`${current('.output-card')}?.textContent.includes('本地手稿') && !!${current('.status-success')}`);
  await click('对比生成原稿', pane);
  await wait(`${current('.patch-documents')}?.textContent.includes('修复导出')`);
  await click('用生成原稿替换编辑稿', pane + ' .doc-patch');
  await wait(`${current('.output-card')}?.textContent.includes('修复导出')`);
};
