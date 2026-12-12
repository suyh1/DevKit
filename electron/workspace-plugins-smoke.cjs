const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async (window, ids, install, wait) => {
  const js = code => window.webContents.executeJavaScript(code, true);
  window.webContents.setBackgroundThrottling(false);
  window.setMinimumSize(360, 600);
  window.setContentSize(1360, 900);
  const { openSharedPanel, openWorkspace } = require('./navigation-helpers.cjs')(window);
  const action = (name,id) => js('window.devkitPlugins.request(' + JSON.stringify(name) + ',' + JSON.stringify(id) + ')');
  const pages = [
    ['documents','团队知识库'], ['documents','开发文档管理'], ['git','Git 仓库管理'], ['db-workbench','数据库与缓存工作台'],
    ['containers','容器与 Compose 管理'], ['cron-jobs','定时任务调度中心'], ['runbooks','运维脚本库与参数化手册'],
    ['traffic-proxy','HTTP 代理与故障注入'], ['protocol-lab','网络与串口协议调试'], ['fleet-radar','多机环境基线比对'],
    ['incident-blackbox','故障快照与复盘'], ['audit-release','发布单与操作审计中心'], ['env-vault','团队环境配置与密钥中心'],
    ['whiteboard','截图协作白板'], ['relay','跨网路由与隧道'], ['mock-data','接口模拟服务'],
  ];
  const pane = '.workspace-stage > .workspace:not([hidden])';
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const paste = (selector, text) => js(`{
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  }`);
  async function checkDirectory(enabled) {
    await openSharedPanel();
    const names = await js('[...document.querySelectorAll("#shared-sidebar-panel .category-tool")].map(button => button.title)');
    assert.ok(names.includes('项目中心') && names.includes('远程主机与终端'));
    for (const [id, name] of [...pages, ['project-archive','代码项目打包'], ['project-todos','待办清单']]) {
      assert.equal(names.includes(name), enabled.includes(id), name + ' visibility');
    }
    const shortcuts = await js('[...document.querySelectorAll("#shared-sidebar-panel .shared-chip, #shared-sidebar-panel .shared-pinned-copy strong, .home-shared-shortcuts button")].map(button => button.title || button.textContent)');
    for (const name of shortcuts) assert.ok(names.includes(name), 'Unexpected shortcut: ' + name);
    await click('#shared-sidebar-panel .shared-sort-action');
    await wait('!!document.querySelector(".shared-order-dialog[open] .shared-order-name")');
    const sorted = await js('[...document.querySelectorAll(".shared-order-name strong")].map(item => item.textContent)');
    assert.deepEqual(sorted.sort(), names.sort());
    await click('[aria-label="关闭栏目排序"]');
    await wait('!document.querySelector(".shared-order-dialog, #shared-sidebar-panel")');
  }
  async function checkDocuments(enabled) {
    if (!enabled) {
      await wait('!document.querySelector("#tab-knowledge, #tab-dev-docs, #panel-knowledge, #panel-dev-docs, [data-plugin-pane=documents], .workspace:not([hidden]) [data-missing-plugin]")');
      assert.ok(await js(`!!document.querySelector('${pane}')`));
    }
    await click('.breadcrumb button:not(.icon-button)');
    await wait('!!document.querySelector(".overview-workspace:not([hidden]) .smart-open textarea")');
    await paste('.smart-open textarea', '团队知识库与开发文档');
    await wait('!!document.querySelector(".smart-open-actions .text-button")');
    const suggestions = '[...document.querySelectorAll(".smart-open [aria-label=共享栏目] .smart-suggestion strong")].map(el => el.textContent)';
    if (enabled) await wait(suggestions + '.includes("开发文档管理")');
    assert.deepEqual(await js(suggestions), enabled ? ['团队知识库', '开发文档管理'] : []);
    await click('.smart-open-actions .text-button');
    await click('.top-search');
    await wait('!!document.querySelector(".command-dialog[open] input")');
    await paste('.command-search input', '开发文档管理');
    await wait('document.querySelector(".command-section-label")?.textContent.includes("找到")');
    assert.equal(await js('[...document.querySelectorAll(".command-result")].some(el => el.textContent.includes("开发文档管理"))'), enabled);
    await click('.command-search [aria-label="关闭搜索"]');
    await wait('!document.querySelector(".command-dialog[open]")');
  }
  await checkDirectory([]);
  await js(`new Promise(resolve => {
    window.addEventListener('hashchange', () => requestAnimationFrame(() => resolve(true)), { once: true });
    location.hash = '#dev-docs/old-document';
  })`);
  await checkDocuments(false);
  for (const id of ids) await install(id);
  await checkDocuments(true);
  await checkDirectory(ids);
  await openSharedPanel();
  await click('#shared-sidebar-panel [aria-label="置顶开发文档管理"]');
  const pin = 'document.querySelector(".home-shared-shortcuts [title=开发文档管理]")';
  await wait('!!' + pin);
  for (const [id, name] of pages) {
    await openWorkspace(name);
    const content = { 'mock-data': ' .mock-layout', whiteboard: ' .board-layout', relay: ' .relay-workspace' };
    const view = pane + '[data-plugin-pane="' + id + '"]' + (content[id] || '');
    const loaded = '!!document.querySelector(' + JSON.stringify(view + ' button') + ')';
    try { await wait(loaded); }
    catch (error) { throw Error(name + ' ' + await js('document.querySelector(' + JSON.stringify(pane) + ')?.innerText.slice(0,300)') + ' ' + error); }
    for (const width of [390,1360]) {
      window.setContentSize(width, 850);
      await wait(width === 390 ? 'innerWidth < 430' : 'innerWidth > 1200');
      await delay(140);
      assert.ok(await js('document.documentElement.scrollWidth <= innerWidth + 1'), name + ' overflow at ' + width);
    }
    console.log('Verified workspace', name);
  }
  await openWorkspace('团队知识库');
  await js('[...document.querySelectorAll("#panel-knowledge button")].find(b => b.textContent.includes("新建文档")).click()');
  const title = 'document.querySelector(\'#panel-knowledge input[aria-label="文档标题"]\')';
  await wait('!!' + title);
  await js('{const input=' + title + '; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"保留未保存标题");input.dispatchEvent(new Event("input",{bubbles:true}));}');
  for (const operation of ['disable', 'uninstall']) {
    await action(operation, 'documents');
    await checkDocuments(false);
    await checkDirectory(ids.filter(id => id !== 'documents'));
    if (operation === 'disable') await action('enable', 'documents');
    else await install('documents');
    await openWorkspace('团队知识库');
    await wait(title + '?.checkVisibility()');
    assert.ok(await js('!!' + pin));
    assert.equal(await js(title + '.value'), '保留未保存标题');
  }
  console.log('Verified workspace visibility, search, responsive layout and draft recovery.');
};
