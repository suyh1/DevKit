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
  async function catalog(refresh = false, retries = 2) {
    if (!refresh && catalogs.has(window)) return catalogs.get(window);
    await expand();
    const count = () => js('Number(document.querySelector(".sidebar-workspace [title=工具库] small").textContent)');
    const start = await count();
    const keys = await js('[...document.querySelectorAll(".category-trigger")].map(button => button.dataset.category)');
    const entries = [];
    for (const key of keys) {
      await js(`{ const trigger = document.querySelector('.category-trigger[data-category="${key}"]'); if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click(); }`);
      await wait(`document.querySelector('.category-trigger[data-category="${key}"]')?.getAttribute('aria-expanded') === 'true'`);
      const group = await js('[...document.querySelectorAll(".category-tool")].map(button => ({name:button.title, id:button.dataset.toolId}))');
      entries.push(...group.map(tool => ({ ...tool, category: key })));
    }
    await js('document.querySelector(\'button[aria-label="关闭分类工具面板"], button[aria-label="返回工具分类"]\')?.click()');
    await wait('!document.querySelector(".category-panel")');
    const expected = await count();
    // A plugin installation can complete between category clicks. Re-enumerate
    // the entire catalog when that happens, then check every ID and total.
    if (start !== expected && retries > 0) return catalog(true, retries - 1);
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
  async function filterLibrary(value) {
    await wait('!!document.querySelector(".home-catalog .library-search input")');
    await js(`{
      const input = document.querySelector(".home-catalog .library-search input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
  }
  async function libraryIds() {
    await filterLibrary('');
    const selector = '.home-catalog [aria-label="工具库分页"]';
    const read = '[...document.querySelectorAll(".home-catalog .tool-card")].map(el => el.dataset.motionKey)';
    await wait('!!document.querySelector(".home-catalog .tool-card")');
    const ids = [];
    const total = Number(await js('document.querySelector(".home-catalog h2 span").textContent'));
    for (;;) {
      const group = await js(read);
      assert.ok(group.length && group.length <= 24 && !ids.includes(group[0]), '工具分页应该有界且不能重复');
      ids.push(...group);
      const next = 'document.querySelector(' + JSON.stringify(selector + ' button[aria-label="下一页"]') + ')';
      if (!await js(next + ' && !' + next + '.disabled')) break;
      await js(next + '.click()');
      await wait(read + '[0] !== ' + JSON.stringify(group[0]));
    }
    assert.equal(new Set(ids).size, total);
    assert.equal(ids.length, total);
    const previous = 'document.querySelector(' + JSON.stringify(selector + ' button[aria-label="上一页"]') + ')';
    while (await js(previous + ' && !' + previous + '.disabled')) {
      const before = await js(read + '[0]');
      await js(previous + '.click()');
      await wait(read + '[0] !== ' + JSON.stringify(before));
    }
    return ids;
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
  return { wait, expand, catalog, filterLibrary, libraryIds, openTool, openSharedPanel, openWorkspace, visitLibrary, openSettings };
};
