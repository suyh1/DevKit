const assert = require('node:assert/strict');
const navigation = require('./navigation-helpers.cjs');

// Use an isolated desktop window with the built-in tools enabled.
module.exports = async function interactionSmoke(window) {
  const contents = window.webContents;
  const js = code => contents.executeJavaScript(code);
  const { openSettings, openTool } = navigation(window);
  const size = window.getContentSize();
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
    await js(`document.querySelector('.settings-page button[value="${mode}"]').click()`);
    await wait(`document.documentElement.dataset.displayMode === "${mode}"`);
  }
  try {
    window.setContentSize(1360, 820);
    await setMode('performance');
    await openTool('UUID 生成');
    const run = control('.run-actions .run-button');
    await wait(`${control('.generator-config')}.getBoundingClientRect().width > 0`);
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

    await openTool('JSON 格式化');
    assert.equal(await js(`${run}.querySelectorAll('.motion-text-current > span').length`), 0);
    assert.equal(await js(`!!${control('.document-tabs .motion-pill')}`), false);
    await js(`[...${control('.input-card .editor-footer')}.querySelectorAll('button')].find(el => el.textContent === '示例').click()`);
    await js(`${control('[aria-label="最大化输入区"]')}.click()`);
    await wait(`!!${control('[data-focus=input]')}`);
    await js(`${run}.click()`);
    await wait(`!!${control('.status-success')} && ${control('.document-tabs button[value=output]')}.ariaPressed === 'true'`);
    assert.equal(await js(`${control('.output-card')}.checkVisibility() && !${control('.output-card')}.inert`), true);
    assert.equal(await js(`${control('.input-card')}.checkVisibility()`), false);

    window.setContentSize(800, 610);
    await wait(`${pane}.scrollHeight > ${pane}.clientHeight`);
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
        await js(`${pane}.scrollTop = ${pane}.scrollTop ? 0 : 100`);
      }
      await wait(`${anchor}.ariaExpanded === 'false' && !${menu}.matches(':popover-open')`);
      if (close === 'keyboard') assert.equal(await js(`document.activeElement === ${anchor}`), true);
    }
  } finally {
    window.setContentSize(...size);
    await setMode(previousMode);
  }
};
