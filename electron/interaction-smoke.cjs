const assert = require('node:assert/strict');
const navigation = require('./navigation-helpers.cjs');

// Use an isolated desktop window with the built-in tools enabled.
module.exports = async function interactionSmoke(window) {
  const contents = window.webContents;
  const js = async code => {
    try { return await contents.executeJavaScript(code); }
    catch (cause) { throw new Error('Interaction could not run in the renderer', { cause }); }
  };
  const { openSettings, openTool } = navigation(window);
  const size = window.getContentSize(), minimum = window.getMinimumSize();
  function enter(modifiers = []) {
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter', modifiers });
    if (!modifiers.length) contents.sendInputEvent({ type: 'char', keyCode: '\r' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter', modifiers });
  }
  const previousMode = await js('document.documentElement.dataset.displayMode') || 'normal';
  const pane = 'document.querySelector(".task-pane:not([hidden])")';
  const control = selector => `${pane}.querySelector(${JSON.stringify(selector)})`;
  async function wait(condition) {
    for (let n = 0; n < 120; n++) {
      if (await js(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Interaction condition not met: ' + condition);
  }
  async function setMode(mode) {
    await openSettings();
    // The narrow picker and the desktop index coexist during the resize.
    // Drive the visible, focused trigger, just as a keyboard user would.
    const performance = 'document.querySelector(".settings-index:not([hidden]) button[aria-controls=preference-performance]")';
    await wait(`${performance}?.checkVisibility()`);
    await js(`${performance}.focus()`);
    await wait(`document.activeElement === ${performance}`);
    enter();
    await wait('document.querySelector(".settings-page").dataset.section === "performance" && document.activeElement.id === "preference-performance"');
    await js(`document.querySelector('.settings-page button[value="${mode}"]').click()`);
    await wait(`document.documentElement.dataset.displayMode === "${mode}"`);
  }
  let failure;
  try {
    window.setMinimumSize(300, 380);
    window.setContentSize(1360, 820);
    await setMode('performance');
    await openTool('UUID 生成');
    const run = control('.run-actions .run-button');
    await wait(`${control('.identifier-settings')}?.getBoundingClientRect().width > 0`);
    const bounds = `(() => {
      const { x, y, width, height } = ${run}.getBoundingClientRect();
      return [x, y, width, height];
    })()`;
    const initial = await js(bounds);
    for (let pass = 0; pass < 2; pass++) {
      // Observe the real worker's pending state even if it completes between IPC calls.
      const pending = await js(`new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { observer.disconnect(); reject(Error('UUID did not start')); }, 5000);
        const observer = new MutationObserver(() => {
          const status = ${control('.status-running')};
          if (!status) return;
          observer.disconnect();
          clearTimeout(timeout);
          const cancel = ${control('.cancel-run')};
          resolve({ bounds: ${bounds}, text: status.textContent, cancel: !cancel.disabled && cancel.checkVisibility({ visibilityProperty: true }) });
        });
        observer.observe(${pane}, { attributes: true, subtree: true });
        ${run}.click();
      })`);
      assert.deepEqual(pending.bounds, initial, 'Generating UUIDs must not displace the main action');
      assert.equal(pending.cancel, true);
      assert.doesNotMatch(pending.text, /ms/);
      await wait(`!!${control('.status-success')}`);
      assert.match(await js(`${control('.status-success')}.textContent`), /ms/);
      assert.deepEqual(await js(bounds), initial);
    }

    await openTool('屏幕截图');
    const mode = control('.capture-actions button[value=scroll]');
    await wait(`${mode}?.getBoundingClientRect().width > 0`);
    const { x, y, width } = await js(`(() => {
      const r = ${mode}.getBoundingClientRect();
      return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2), width: r.width};
    })()`);
    contents.sendInputEvent({ type: 'mouseMove', x, y });
    contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    try {
      await wait(`${mode}.matches(':active')`);
      assert.equal(await js(`${mode}.getBoundingClientRect().width`), width);
      assert.notEqual(await js(`getComputedStyle(${mode}).boxShadow`), 'none');
    } finally {
      contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    }
    await wait(`${mode}.ariaPressed === 'true'`);

    await require('./capture-release-smoke.cjs')(window, js, wait);
    await openTool('JSON 格式化');
    await wait(`${control('.input-card .cm-content')}?.checkVisibility()`);
    assert.equal(await js(`${run}.querySelectorAll('.motion-text-current > span').length`), 0);
    assert.equal(await js(`!!${control('.document-tabs .motion-pill')}`), false);
    await js(`[...${control('.rp-commands')}.querySelectorAll('button')].find(el => el.checkVisibility() && el.textContent.trim() === '填入示例').click()`);
    const expandInput = control('[aria-label="最大化输入区"]');
    await js(`${expandInput}.focus()`);
    enter();
    await wait(`!!${control('[data-focus=input]')}`);
    await wait(`document.activeElement === ${control('.input-card .cm-content')}`);
    const inputMenu = control('.rp-input-menu > button');
    const inputPanel = control('.rp-input-menu .action-popover');
    await js(`${inputMenu}.focus(); ${inputMenu}.click()`);
    await wait(`${inputPanel}.contains(document.activeElement)`);
    // Reproduce Escape before the native toggle handler transfers focus to the menu.
    await js(`${inputMenu}.focus()`);
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
    await wait(`!${inputPanel}.matches(':popover-open') && document.activeElement === ${inputMenu}`);
    assert.equal(await js(`!!${control('[data-focus=input]')}`), true);
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
    await wait(`!${control('[data-focus=input]')} && document.activeElement === ${expandInput}`);
    await js(`${expandInput}.click()`);
    await wait(`document.activeElement === ${control('.input-card .cm-content')}`);
    enter(['control']);
    await wait(`!!${control('.status-success')} && ${control('.output-card .document-tabs button[value=output]')}?.ariaPressed === 'true'`);
    assert.equal(await js(`${control('.output-card')}.checkVisibility() && !${control('.output-card')}.inert`), true);
    assert.equal(await js(`${control('.input-card')}.checkVisibility()`), false);

    window.setContentSize(800, 610);
    const documentArea = control('.text-workbench[data-narrow] > .tool-document');
    await wait(`${documentArea}?.scrollHeight > ${documentArea}?.clientHeight`);
    const anchor = control('.json-editor-settings > button');
    const menu = control('.json-editor-settings .action-popover');
    for (const close of ['keyboard', 'scroll']) {
      await js(`${anchor}.focus({preventScroll:true}); ${anchor}.click()`);
      await wait(`${anchor}.ariaExpanded === 'true' && ${menu}.contains(document.activeElement)`);
      if (close === 'keyboard') {
        for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
      } else {
        await js(`${menu}.dispatchEvent(new Event('scroll'))`);
        assert.equal(await js(`${menu}.matches(':popover-open')`), true);
        await js(`${documentArea}.scrollTop = ${documentArea}.scrollTop ? 0 : 100`);
      }
      await wait(`${anchor}.ariaExpanded === 'false' && !${menu}.matches(':popover-open')`);
      if (close === 'keyboard') assert.equal(await js(`document.activeElement === ${anchor}`), true);
    }
    // Changing the live output can also scroll its container. Keep the
    // settings anchored until the trigger leaves view or the user dismisses it.
    window.setContentSize(1360, 820);
    await openTool('JSON 转类型');
    await wait(`${control('.input-card .cm-content')}?.checkVisibility()`);
    await js(`[...${control('.rp-commands')}.querySelectorAll('button')].find(el => el.checkVisibility() && el.textContent.trim() === '填入示例').click()`);
    await js(`${run}.click()`);
    await wait(`!!${control('.status-success')}`);
    window.setContentSize(900, 720);
    const typeSettings = control('.type-settings > button');
    const language = control('.type-settings select[aria-label=目标语言]');
    await wait(`${typeSettings}?.checkVisibility()`);
    await js(`${documentArea}.scrollTop = 0; ${typeSettings}.focus(); ${typeSettings}.click()`);
    await wait(`${typeSettings}.ariaExpanded === 'true' && document.activeElement === ${language}`);
    await js(`${language}.value = "java"; ${language}.dispatchEvent(new Event("change", { bubbles: true }))`);
    await wait(`${control('.output-card .cm-content')}?.textContent.includes('public class Root')`);
    await js(`${documentArea}.dispatchEvent(new Event('scroll'))`);
    const record = control('.type-settings button[value=record]');
    await wait(`${record}?.checkVisibility() && !${record}.disabled`);
    await js(`${record}.focus(); ${record}.click()`);
    await wait(`${control('.output-card .cm-content')}?.textContent.includes('public record Root')`);
    assert.equal(await js(`${typeSettings}.ariaExpanded`), 'true');
    await wait(`document.activeElement === ${record}`);
    await js(`${language}.focus(); ${language}.value = "ts"; ${language}.dispatchEvent(new Event("change", { bubbles: true }))`);
    await wait(`${control('.output-card .cm-content')}?.textContent.includes('export interface Root') && document.activeElement === ${language}`);
    assert.equal(await js(`${control('.type-settings button[value=interface]')}.ariaPressed`), 'true');
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
    await wait(`${typeSettings}.ariaExpanded === 'false' && document.activeElement === ${typeSettings}`);

    window.setContentSize(1360, 820);
    await checkDocumentResume(contents, js, wait, control);
    await openTool('类型转 JSON');
    const sampleInput = control('.input-card .cm-content');
    await wait(`${sampleInput}?.checkVisibility()`);
    await js(`${sampleInput}.focus()`);
    await contents.insertText('interface Root { id: number; name: string; age: number; }');
    await wait(`${sampleInput}.textContent.includes('age') && !${run}.disabled`);
    await js(`${run}.click()`);
    await wait(`${control('.output-card .cm-content')}?.textContent.includes('age')`);
    const expandResult = control('[data-maximize-side=output]');
    await js(`${expandResult}.focus(); ${expandResult}.click()`);
    const preview = label => `[...${control('.output-card header')}.querySelectorAll('button')].find(el => el.textContent.trim() === "${label}")`;
    const nameRow = control('.sample-tree .json-field-key[title="$.name"]');
    const selectedName = `${nameRow}?.closest('[role=treeitem]')?.ariaSelected === 'true'`;
    for (let pass = 0; pass < 3; pass++) {
      await wait(`!!${preview('字段树')}`);
      await js(`${preview('字段树')}.click()`);
      if (!pass) {
        await wait(`${nameRow}?.checkVisibility()`);
        await js(`${nameRow}.click()`);
      }
      await wait(selectedName);
      if (pass < 2) {
        await js(`${preview('JSON 原文')}.click()`);
        await wait(`${control('.output-card .cm-content')}?.textContent.includes('name')`);
      }
    }
    await js(`${expandResult}.click()`);
    await wait(`!${control('[data-full]')} && ${selectedName} && document.activeElement === ${expandResult}`);

    for (const name of ['CSV 数据体检', 'TOTP / HOTP 动态口令调试']) {
      window.setContentSize(1360, 820);
      await openTool(name);
      window.setContentSize(390, 844);
      const dock = control('.rp-shortcuts');
      const area = control('.report-desk[data-compact] > .rp-scroll');
      const input = control('.rp-input-menu > button');
      await wait(`${area}?.clientHeight > 0 && ${dock}?.offsetHeight > 0 && ${input}?.checkVisibility()`);
      const hits = await js(`(async () => {
        const hit = el => {
          const box = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));
        };
        const results = [];
        const controls = [...${area}.querySelectorAll('.rp-input-menu > button, .rp-commands > button, .run-button, .input-card button, .input-card input, .input-card select')]
          .filter(button => button.checkVisibility() && !button.disabled);
        for (const button of controls) {
          button.focus();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          results.push({control: button.getAttribute('aria-label') || button.tagName, hit: hit(button), dock: hit(${dock}.lastElementChild)});
        }
        return results;
      })()`);
      assert.ok(hits.length >= 5 && hits.every(item => item.hit && item.dock), name + ' controls and quick actions must both be reachable ' + JSON.stringify(hits));
      await js(`${input}.focus(); ${input}.click()`);
      await wait(`${control('.rp-input-menu .action-popover')}?.matches(':popover-open')`);
      for (const action of ['导入文本文件', '粘贴输入内容', '清空输入']) {
        const button = control(`.rp-input-menu button[aria-label="${action}"]`);
        assert.ok(await js(`(() => {
          const target = ${button}, r = target.getBoundingClientRect();
          return target.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        })()`), name + ' ' + action);
      }
      for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
      await wait(`document.activeElement === ${input} && ${input}.ariaExpanded === 'false'`);
      if (name === 'CSV 数据体检') {
        await js(`{
          const field = ${control('[aria-label="选择输入文件"]')}, transfer = new DataTransfer();
          transfer.items.add(new File(['编号,名称,价格\\n001,苹果,9\\n002,,8\\n001,苹果,9\\n003,梨'], 'orders.csv'));
          field.files = transfer.files;
          field.dispatchEvent(new Event('change', { bubbles: true }));
        }`);
        await wait(`${area}.textContent.includes('orders.csv') && !${run}.disabled`);
        enter(['control']);
        const row = control('[data-result-focus]');
        await wait(`!!${row} && document.activeElement === ${row}`);
        assert.ok(await js(`${control('.status-success')}.checkVisibility()`), 'Completion stays visible on narrow reports');
        const issue = await js(`${row}.ariaLabel`);
        await js(`${dock}.firstElementChild.focus()`);
        enter();
        await wait(`document.activeElement === ${control('.input-card .cm-content')}`);
        await js(`${dock}.lastElementChild.focus()`);
        enter();
        await wait(`document.activeElement === ${row}`);
        assert.equal(await js(`${row}.ariaLabel`), issue, 'Keyboard return must keep the selected source row');
      } else {
        assert.ok(await js(`!!${control('.otp-key input[type=password]')} && !${control('.otp-binding')}`));
      }
    }

    window.setContentSize(1360, 820);
    for (const [tool, side] of [['CSV 转 JSON', 'input'], ['JSON 转 CSV', 'output']]) {
      await openTool(tool);
      await wait(`${control('.doc-code.input-card .cm-content')}?.checkVisibility()`);
      await js(`[...${control('.rp-commands')}.querySelectorAll('button')].find(el => el.checkVisibility() && el.textContent.trim() === '填入示例').click()`);
      await wait(`!${run}.disabled`);
      await js(`${run}.click()`);
      const preview = control('.sheet-preview');
      const cell = control('.sheet-preview tr:nth-child(2) .sheet-cell');
      const expand = control('[data-maximize-side=' + side + ']');
      await wait(`${cell}?.checkVisibility() && ${expand}?.checkVisibility()`);
      await js(`${cell}.click(); ${expand}.focus()`);
      enter();
      await wait(`${control('[data-expanded=true] .cm-content')} === document.activeElement`);
      assert.equal(await js(`${preview}.checkVisibility()`), false, tool);
      assert.equal(await js(`${cell}.focus(); document.activeElement === ${cell}`), false, tool);
      for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
      await wait(`${cell}.checkVisibility() && document.activeElement === ${expand}`);
      assert.equal(await js(`${cell}.dataset.current`), 'true', tool);
    }

    await openTool('Base64 编解码');
    await wait(`${control('.input-card .cm-content')}?.checkVisibility()`);
    await js(`[...${control('.rp-commands')}.querySelectorAll('button')].find(el => el.checkVisibility() && el.textContent.trim() === '填入示例').click()`);
    await wait(`!${run}.disabled`);
    await js(`${run}.click()`);
    const encoded = control('.output-card .cm-content');
    const selectedBlock = `${control('.output-card footer')}?.textContent.includes("复制选中编码块")`;
    await wait(`${encoded}?.checkVisibility()`);
    await js(`${encoded}.focus()`);
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Right', modifiers: ['shift'] });
    await wait(`${selectedBlock} && getSelection().toString().length === 1`);
    const selectedText = await js('getSelection().toString()');
    await js(`${expandResult}.focus()`);
    enter();
    await wait(`${control('.output-card[data-expanded=true]')} && document.activeElement === ${encoded} && ${selectedBlock}`);
    await js(`${expandResult}.focus()`);
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' });
    await wait(`${control('.output-card[data-expanded=false]')} && document.activeElement === ${expandResult}`);
    await js(`${encoded}.focus()`);
    await wait(`${selectedBlock} && getSelection().toString() === ${JSON.stringify(selectedText)}`);

    await openTool('HTTP 状态码速查');
    window.setContentSize(390, 844);
    const search = control('.status-search input');
    const actions = control('.rp-shortcuts');
    const detail = control('.status-detail');
    await wait(`${search}?.checkVisibility() && ${actions}?.offsetHeight > 0`);
    await js(`{
      const field = ${search};
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '404');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    enter();
    await wait(`${detail}?.textContent.includes('Not Found') && document.activeElement === ${detail}`);
    assert.ok(await js(`${control('.status-success')}.checkVisibility()`), 'Narrow documents must expose completion');
    await js(`${actions}.firstElementChild.focus()`);
    enter();
    await wait(`document.activeElement === ${search}`);
    assert.equal(await js(`${search}.value`), '404');
    await js(`${actions}.lastElementChild.focus()`);
    enter();
    await wait(`document.activeElement === ${detail}`);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      window.setContentSize(1360, 820);
      await wait('innerWidth >= 900');
      await setMode(previousMode);
    } catch (error) {
      if (failure) throw new AggregateError([failure, error], 'Interaction and display mode restoration both failed');
      throw error;
    } finally {
      window.setMinimumSize(...minimum);
      window.setContentSize(...size);
    }
  }
};

// Returning from the tab search must not let Chromium's temporary DOM
// caret overwrite a real selection in a virtualized CodeMirror document.
async function checkDocumentResume(contents, js, wait, control) {
  const press = (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode, modifiers });
  };
  const editor = control('.input-card .cm-content');
  const scroll = control('.input-card .cm-scroller');
  const expand = control('[data-maximize-side=input]');
  const last = 'FinalValue"]';
  const selected = 'getSelection().toString() === ' + JSON.stringify(last);
  const atEnd = `((e) => e && e.scrollTop > 0 && e.scrollHeight - e.clientHeight - e.scrollTop < 2)(${scroll})`;
  await wait(`${expand}?.checkVisibility()`);
  await js(`${editor}.focus()`);
  contents.selectAll();
  await contents.insertText('[' + '0,\n'.repeat(250) + '"' + last);
  await wait(`${editor}.textContent.includes("FinalValue") && ${atEnd}`);
  for (let i = 0; i < last.length; i++) press('Left', ['shift']);
  await wait(selected);
  await js(`${expand}.focus(); ${expand}.click()`);
  await wait(`document.activeElement === ${editor} && ${selected} && ${atEnd}`);
  const button = 'document.querySelector(".open-tabs-menu > button")';
  await wait(`${button}?.checkVisibility()`);
  await js(`${button}.focus(); ${button}.click()`);
  const filter = 'document.querySelector(".open-tabs-menu input")';
  await wait(`${filter}?.checkVisibility()`);
  await js(`${filter}.focus()`);
  await contents.insertText('JSON 转类型');
  await wait('document.querySelectorAll(".open-tabs-menu .action-popover button").length === 1');
  press('Enter');
  const onTab = 'document.activeElement.matches(".task-tab.selected [role=tab]")';
  await wait(onTab);
  const task = JSON.stringify(await js('document.activeElement.id'));
  // After the filter clears the browser selection, hide the task and
  // return through keyboard navigation rather than focusing the editor by script.
  press('Home');
  await wait(`${onTab} && document.activeElement.id !== ${task}`);
  press('End');
  await wait(`${onTab} && document.activeElement.id === ${task} && ${atEnd}`);
  await js(`${expand}.focus()`);
  press('Tab');
  await wait(`document.activeElement === ${editor} && ${selected} && ${atEnd}`);
  await js(`${expand}.focus(); ${expand}.click()`);
  await wait(`!${control('[data-full]')} && document.activeElement === ${expand} && ${atEnd}`);
  await js(`${editor}.focus()`);
  await wait(`document.activeElement === ${editor} && ${selected} && ${atEnd}`);
}
