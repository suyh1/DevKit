const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const copyControl = 'button:is(.generated-copy,[aria-label="复制结果"],[title="复制结果"],[aria-label="复制合并后的全文"])';
const exportControl = 'button:is([aria-label="导出结果文件"],[title="导出结果文件"])';

// A renderer receipt and a native clipboard read need not become visible together.
// Only the pre-click marker may be written by the test. Never log clipboard contents.
async function verifyResultCopy({ clipboard, js, wait, pane }, id, expected, selector = copyControl) {
  async function waitForText(text, phase) {
    const target = text.replace(/\r\n/g, '\n');
    const deadline = Date.now() + 5000;
    do {
      if ((await clipboard.readText()).replace(/\r\n/g, '\n') === target) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    throw new Error(`${id}: ${phase} did not match within 5000 ms`);
  }
  await js(`document.querySelectorAll('.app-toast [aria-label="关闭通知"]').forEach(b => b.click())`);
  await wait('!document.querySelector(".app-toast")');
  const marker = randomUUID();
  await clipboard.writeText(marker);
  await waitForText(marker, 'clipboard test marker');
  await js(`document.querySelector('${pane} ${selector}').click()`);
  const receipt = id === 'password' ? '已复制全部 ' + expected.split('\n').length + ' 条密码' : '已复制到剪贴板';
  await wait(`document.querySelector('.app-toast')?.textContent.includes(${JSON.stringify(receipt)})`);
  await waitForText(expected, 'whole result clipboard');
}

// Use real UI actions, the native save bridge and OS clipboard; no React-state injection.
module.exports = function interactionAudit(window, output) {
  const { clipboard } = require('electron');
  const pane = '.task-pane:not([hidden])';
  const js = code => window.webContents.executeJavaScript(code, true).catch(error => {
    const selector = code.match(/querySelector\((['"])(.*?)\1\)/u)?.[2];
    throw new Error(`Interaction audit failed at ${selector ?? 'renderer operation'}`, { cause: error });
  });
  let checkedSaveFailures = false;
  const wait = async expression => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await js(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(`Interaction audit condition not met: ${expression}`);
  };
  const snapshot = async () => {
    await js(`document.querySelector('button[aria-label="关闭通知"]')?.click()`);
    await js(`document.querySelector('.top-actions .workspace-menu > button')?.click()`);
    await js(`document.querySelector('.top-actions button[title="保存工作区"]').click()`);
    await wait(`document.querySelector('.save-dialog').open`);
    assert.equal(await js('document.querySelector(".save-dialog .run-button").disabled'), await js('document.querySelector(".snapshot-summary strong").textContent === "0"'));
    await js(`document.querySelectorAll('.save-dialog .sensitive-toggle input:enabled:not(:checked)').forEach(box => box.click())`);
    assert.equal(await js('document.querySelector(".save-dialog .run-button").disabled'), false);
    const save = () => js(`{ const button = document.querySelector('.save-dialog .run-button'); button.focus(); button.click(); }`);
    const { saveCase } = require('./smoke-ipc.cjs');
    if (!checkedSaveFailures) {
      for (const outcome of ['cancel', 'denied']) {
        await saveCase(window, 'snapshot-' + outcome, save, outcome);
        await wait(`document.activeElement === document.querySelector('.save-dialog[open] .run-button:enabled')`);
        if (outcome === 'denied') await wait(`!!document.querySelector('.save-dialog [role=alert]')`);
      }
      checkedSaveFailures = true;
    }
    const file = await saveCase(window, 'snapshot', save);
    await wait(`!document.querySelector('.save-dialog').open && document.querySelector('.app-toast')?.textContent.includes('已保存')`);
    return JSON.parse(await fs.readFile(file, 'utf8'));
  };
  const clearInput = async () => {
    await js(`document.querySelector('${pane} .document-tabs button[aria-label="编辑原文"]')?.click()`);
    const inputMenu = `document.querySelector('${pane} .rp-input-menu > button')`;
    if (await js(`!!${inputMenu}`)) {
      // Revealing source can scroll the trigger under the toolbar. Let any
      // ancestor scroll settle before opening the menu, which dismisses on scroll.
      await wait(`new Promise(resolve => requestAnimationFrame(() => {
        const trigger = ${inputMenu};
        if (!trigger?.checkVisibility()) return resolve(false);
        const hit = rect => trigger.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        if (!hit(trigger.getBoundingClientRect())) {
          trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
        const first = trigger.getBoundingClientRect();
        requestAnimationFrame(() => {
          const rect = trigger.getBoundingClientRect();
          resolve(trigger.checkVisibility() && rect.top === first.top && rect.left === first.left && hit(rect));
        });
      }))`);
      await js(`${inputMenu}.click()`);
    }
    await wait(`document.querySelector('${pane} button[aria-label="清空输入"]')?.checkVisibility()`);
    await js(`document.querySelector('${pane} button[aria-label="清空输入"]').click()`);
  };
  const undo = async () => {
    await js(`{
      const area = document.querySelector('${pane}');
      const find = () => [...area.querySelectorAll(':is(.editor-footer, .rp-commands, .doc-edit-tools) button')]
        .find(button => button.textContent.trim() === '撤销' && button.checkVisibility());
      if (!find()) area.querySelector('.rp-input-menu > button')?.click();
      const button = find();
      if (!button) throw Error('No visible undo control after clearing the input');
      button.click();
    }`);
  };
  const revealAction = async selector => {
    await js(`{
      const action = document.querySelector('${pane} ${selector}');
      const group = action?.closest('details:not([open])');
      group?.querySelector('summary').click();
    }`);
    await wait(`document.querySelector('${pane} ${selector}:enabled')?.checkVisibility()`);
  };
  const assertStaleBlocked = async (copySelector, exportSelector) => {
    for (const control of [copySelector, exportSelector, '.result-routing button']) {
      assert.equal(await js(`!!document.querySelector('${pane} ${control}:enabled')`), false, control);
    }
  };
  const run = async () => {
    await js(`document.querySelector('${pane} .run-button').click()`);
    await wait(`!!document.querySelector('${pane} .status-success')`);
  };
  return async (id, {
    copySelector = copyControl, exportSelector = exportControl,
    copiedText = output => output, beforeCopy, beforeExport, verifyExtraExport,
  } = {}) => {
    window.show(); window.focus(); window.webContents.focus();
    const initial = await snapshot(), index = initial.active;
    const before = initial.tasks[index];
    assert.ok(before, 'current task saved in snapshot');
    assert.equal(before.toolId, id);
    assert.notEqual(before.output, '', `${id}: sample output`);
    if (beforeCopy) await beforeCopy();
    await revealAction(copySelector);
    await verifyResultCopy({ clipboard, js, wait, pane }, id, copiedText(before.output), copySelector);
    if (beforeExport) await beforeExport();
    await revealAction(exportSelector);
    const file = await require('./smoke-ipc.cjs').saveCase(window, 'result', () =>
      js(`document.querySelector('${pane} ${exportSelector}').click()`));
    await js(`document.querySelector('${pane} details[open]:has(${exportSelector}) .floating-details-close')?.click()`);
    const exported = await fs.readFile(file, 'utf8');
    assert.equal(exported, before.output, `${id}: exact exported result`);
    if (verifyExtraExport) await verifyExtraExport(before.output);
    const clear = await js(`!!document.querySelector('${pane} button[aria-label="清空输入"]')`);
    if (clear) {
      await clearInput();
      await assertStaleBlocked(copySelector, exportSelector);
      await undo();
      const restored = (await snapshot()).tasks[index];
      assert.equal(restored.input, before.input, `${id}: undo restores original input`);
      assert.deepEqual(restored.options, before.options, `${id}: undo restores configuration`);
      await run();
    } else {
      // Generation-only workspaces have configuration controls instead of a clear button.
      const selector = id === 'password' ? `${pane} .field-length input` : `${pane} .identifier-size input[type="number"]`;
      const original = await js(`document.querySelector(${JSON.stringify(selector)}).value`);
      const set = value => js(`{const el=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true}));}`);
      await set(String(Number(original) + 1));
      await assertStaleBlocked(copySelector, exportSelector);
      await set(original); await run();
    }
    const current = (await snapshot()).tasks[index];
    await revealAction('button[aria-label="发送到其他工具"]');
    await js(`document.querySelector('${pane} button[aria-label="发送到其他工具"]').click()`);
    await wait(`document.querySelector('${pane} select[aria-label="结果发送目标"]')?.checkVisibility()`);
    await js(`{const el=document.querySelector('${pane} select[aria-label="结果发送目标"]'); el.value='base64'; el.dispatchEvent(new Event('change',{bubbles:true}));}`);
    await js(`document.querySelector('${pane} .result-routing button').click()`);
    await wait(`document.querySelectorAll('.task-tab').length===2 && document.querySelector('${pane} [data-tool]')?.dataset.tool==='base64'`);
    const routed = await snapshot(), target = routed.tasks[routed.active];
    assert.equal(routed.tasks.length,initial.tasks.length+1);
    assert.notEqual(routed.active,index);
    for (const [i,draft] of initial.tasks.entries()) {
      if(i!==index)assert.deepEqual(routed.tasks[i],draft,'untouched draft must survive routing');
    }
    assert.equal(target.input, current.output, `${id}: exact result transfer`);
    assert.equal(routed.tasks[index].input, current.input, `${id}: source input remains intact`);
    assert.deepEqual(routed.tasks[index].options, current.options);
    await run();
    const completed = (await snapshot()).tasks[routed.active];
    assert.equal(completed.output, id === 'base64' ? current.input : Buffer.from(current.output, 'utf8').toString('base64'));
    await js(`document.querySelector('.task-tab.selected .tab-close').click()`);
    await wait(`document.querySelectorAll('.task-tab').length===1`);
    if (id === 'base64') {
      await clearInput(); await run();
      assert.ok(await js(`document.querySelector('${pane} .empty-state').textContent.includes('处理完成，结果为空')`));
      assert.equal(await js(`document.querySelector('${pane} ${copyControl}').disabled`), false);
      await verifyResultCopy({ clipboard, js, wait, pane }, id, '');
      await undo(); await run();
    }
    return { clipboard: true, exactExport: true, exactTransfer: true, sourcePreserved: true, staleBlocked: true, clearUndo: clear, successfulEmpty: id === 'base64' };
  };
};

module.exports.verifyResultCopy = verifyResultCopy;
