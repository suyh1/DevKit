const assert = require('node:assert/strict');

const catalogs = new WeakMap();
module.exports = function navigationHelpers(window) {
  const js = code => window.webContents.executeJavaScript(code);
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`Navigation condition not met: ${expression}`);
  }
  async function expand() {
    await js('document.querySelector(\'.topbar button[aria-label="展开导航"]\')?.click()');
    await wait('!!document.querySelector(\'.topbar button[aria-label="收起导航"]\') && !document.querySelector(".sidebar").inert');
  }
  async function catalog(refresh = false) {
    if (!refresh && catalogs.has(window)) return catalogs.get(window);
    await expand();
    const keys = await js('[...document.querySelectorAll(".category-trigger")].map(button => button.dataset.category)');
    const entries = [];
    for (const key of keys) {
      await js(`{ const trigger = document.querySelector('.category-trigger[data-category="${key}"]'); if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click(); }`);
      await wait(`document.querySelector('.category-trigger[data-category="${key}"]')?.getAttribute('aria-expanded') === 'true'`);
      const group = await js('[...document.querySelectorAll(".category-tool")].map(button => ({name:button.title, id:button.dataset.toolId}))');
      entries.push(...group.map(tool => ({ ...tool, category: key })));
    }
    await js('document.querySelector(\'button[aria-label="关闭分类工具面板"]\')?.click()');
    await wait('!document.querySelector(".category-panel")');
    const expected = Number(await js('document.querySelector(".sidebar-workspace .nav-item small").textContent'));
    assert.ok(expected > 0);
    assert.equal(entries.length, expected);
    assert.equal(new Set(entries.map(tool => tool.id)).size, expected);
    catalogs.set(window, entries);
    return entries;
  }
  async function openTool(name) {
    const entry = (await catalog()).find(tool => tool.name === name);
    assert.ok(entry, `Tool registered: ${name}`);
    await expand();
    await js(`{ const trigger = document.querySelector('.category-trigger[data-category="${entry.category}"]'); if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click(); }`);
    await wait(`!!document.querySelector('.category-tool[data-tool-id="${entry.id}"]')`);
    await js(`document.querySelector('.category-tool[data-tool-id="${entry.id}"]').click()`);
    await wait(`document.querySelector('.task-pane:not([hidden]) h1')?.textContent === ${JSON.stringify(name)}`);
    await wait('!document.querySelector(".category-panel")');
  }
  async function visitLibrary() {
    await wait('!!document.querySelector(".overview-workspace:not([hidden]) .overview-library-entry")');
    await js('document.querySelector(".overview-library-entry").click()');
    await wait('!!document.querySelector(".home-catalog:not([inert]) .tool-card")');
    await js('document.querySelector(".overview-back").click()');
    await wait('!!document.querySelector(".home-launch:not([inert])")');
  }
  async function openSettings() {
    await expand();
    await js('document.querySelector(".sidebar [title=设置]").click()');
    await wait('!!document.querySelector(".workspace:not([hidden]) .settings-page")');
  }
  async function openSharedPanel() {
    await expand();
    await js('{ const trigger = document.querySelector(".shared-sidebar-trigger"); if (trigger.getAttribute("aria-expanded") !== "true") trigger.click(); }');
    await wait('!!document.querySelector("#shared-sidebar-panel .category-tool")');
  }
  async function openWorkspace(name) {
    await openSharedPanel();
    const selector = `#shared-sidebar-panel [title="${name}"]`;
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await wait('!document.querySelector("#shared-sidebar-panel")');
    await wait('!document.querySelector(".workspace:not([hidden]) > .loading-skeleton")');
  }
  return { catalog, openTool, openSharedPanel, openWorkspace, visitLibrary, openSettings };
};
