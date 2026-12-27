const assert = require('node:assert/strict');
const navigation = require('./navigation-helpers.cjs');
const jsonTreeAudit = require('./json-tree-audit.cjs');

module.exports = async function workbenchLayoutSmoke(window, wait) {
  const js = async code => {
    try { return await window.webContents.executeJavaScript(code, true); }
    catch (cause) { throw new Error('Workbench layout interaction failed', { cause }); }
  };
  const { openSettings, openTool, openWorkspace } = navigation(window);
  const minimum = window.getMinimumSize(), original = window.getContentSize();
  const resize = async (width = 1360) => {
    window.setContentSize(width, width < 500 ? 844 : 820);
    await wait(`Math.abs(innerWidth - ${width}) <= 1`);
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  };
  const click = async selector => {
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const pane = '.task-pane:not([hidden])';
  try {
    window.setMinimumSize(300, 380);
    await resize();
    await openSettings();
    await click('.settings-index button[aria-controls=preference-performance]');
    await wait('document.querySelector(".settings-page").dataset.section === "performance"');
    await click('#preference-performance button[value=performance]');
    await wait('document.documentElement.dataset.displayMode === "performance"');
    await openTool('JSON 格式化');
    for (const width of [1360, 390]) {
      await resize();
      const id = await js(`document.querySelector('${pane}').id`);
      await click(pane + ' .task-heading-menu > button');
      await wait(`document.querySelector('${pane} [title=新建同类独立任务]')?.checkVisibility()`);
      await click(pane + ' [title=新建同类独立任务]');
      await wait(`document.querySelector('${pane}')?.id !== ${JSON.stringify(id)} && !!document.querySelector('${pane} .run-button')`);
      await resize(width);
      await jsonTreeAudit({ js, wait });
    }

    const menu = '.top-actions .workspace-menu > button';
    for (const width of [1081, 1080, 800]) {
      await resize(width);
      await click(menu);
      await wait('!!document.querySelector(".workspace-menu .action-popover:popover-open")');
      assert.deepEqual(await js('[...document.querySelectorAll(".workspace-menu .action-popover button")].map(b => b.innerText.trim())'), ['恢复工作区…', '保存工作区…']);
      await click(menu);
    }
    for (const width of [320, 390, 1360]) {
      await resize(width);
      assert.ok(await js(`(() => {
        const context = document.querySelector('.status-context').getBoundingClientRect();
        const badge = document.querySelector('.status-perf-badge').getBoundingClientRect();
        return badge.width > 0 && badge.left >= context.left - 1 && badge.right <= context.right + 1;
      })()`), 'Performance button at ' + width);
      await js('document.querySelector(".status-perf-badge").focus()');
      await click('.status-perf-badge');
      await wait(`document.querySelector('.settings-page').dataset.section === "performance"`);
      await wait(`document.querySelector('.settings-page').dataset.single === "${width < 900}"`);
      await wait('document.activeElement?.id === "preference-performance"');
      await wait('document.activeElement.getBoundingClientRect().top >= 0 && document.activeElement.getBoundingClientRect().top < innerHeight / 2');
    }
    // Fractional scaling can round clientWidth up to 900 before the panel reaches 900 CSS pixels.
    await js('document.querySelector(".settings-page").style.width = "899.75px"');
    await wait('!!document.querySelector(".settings-picker select")');
    await click('.status-perf-badge');
    await wait('document.querySelector(".settings-picker select").value === "performance"');
    await js(`{
      const pick = document.querySelector('.settings-picker select');
      pick.focus();
      pick.value = 'appearance';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    await wait('document.activeElement?.id === "preference-group" && document.querySelector("#preference-appearance").getClientRects().length > 0');
    await js('document.querySelector(".settings-page").style.removeProperty("width")');
    await js('document.querySelector(\'.topbar button[aria-label="展开导航"]\')?.click()');
    await click('.sidebar [title=工作台]');
    await wait('!!document.querySelector(".overview-library-entry")');
    await click('.overview-library-entry');
    await wait('!!document.querySelector(".home-catalog [aria-label=列表视图]")');
    await click('.home-catalog [aria-label=列表视图]');
    await wait('!!document.querySelector(".tool-list .tool-card-title")');
    for (const width of [1360, 800, 390]) {
      await resize(width);
      const left = await js('[...document.querySelectorAll(".tool-list .tool-card-title")].map(el => el.getBoundingClientRect().left)');
      assert.ok(left.length > 1 && Math.max(...left) - Math.min(...left) <= 1, 'Tool titles aligned at ' + width);
    }

    await resize();
    await openTool('渐变生成器');
    await wait(`!!document.querySelector('${pane} .color-gradient-preview .color-secondary-button')`);
    for (let i = 1; i <= 5; i++) {
      await js(`[...document.querySelectorAll('${pane} .color-secondary-button')].find(b => b.textContent.includes('添加色标')).click()`);
      await wait(`document.querySelectorAll('.color-extra-stop').length === ${i}`);
    }
    await wait(`document.querySelectorAll('${pane} .color-stop-handle').length === 7`);
    for (const width of [1340, 900, 390, 320]) {
      await resize(width);
      if (width <= 900) {
        await wait(`(() => {
          const desk = document.querySelector('${pane} .color-gradient-desk');
          const rail = desk.querySelector('.color-gradient-preview').getBoundingClientRect();
          const rows = desk.querySelector('.color-gradient-inspector').getBoundingClientRect();
          return rows.top >= rail.bottom - 1;
        })()`);
      }
      assert.ok(await js(`[...document.querySelectorAll('.color-extra-stop .color-value-input')].every(el =>
        el.clientWidth >= el.scrollWidth && el.clientWidth > 70 && el.getBoundingClientRect().right <= innerWidth)`), 'Full hex value at ' + width);
    }

    const origins = new Map();
    // Some centers place their title in the shell and start with task controls.
    // Compare the visible content roots, including pages without a repeated heading.
    for (const [name, center] of [['日志中心', '.log-center'], ['监控中心', '.monitor-center'], ['Nginx 配置', '.ng-center'], ['服务管理', '.jar-center']]) {
      await resize();
      await openWorkspace(name);
      const surface = `document.querySelector('.workspace:not([hidden]) > ${center}')`;
      await wait(`${surface}?.getClientRects().length > 0`);
      for (const width of [1360, 390]) {
        await resize(width);
        const origin = await js(`(() => {
          const { x, y } = ${surface}.getBoundingClientRect();
          return [Math.round(x), Math.round(y)];
        })()`);
        if (!origins.has(width)) origins.set(width, origin);
        assert.deepEqual(origin, origins.get(width), name + ' at ' + width);
      }
    }
  } finally {
    window.setMinimumSize(...minimum);
    window.setContentSize(...original);
  }
};
