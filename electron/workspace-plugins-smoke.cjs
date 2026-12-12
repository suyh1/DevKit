const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async (window, ids, install, wait) => {
  const js = code => window.webContents.executeJavaScript(code, true);
  window.webContents.setBackgroundThrottling(false);
  window.setMinimumSize(360, 600);
  window.setContentSize(1360, 900);
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const action = (name,id) => js('window.devkitPlugins.request(' + JSON.stringify(name) + ',' + JSON.stringify(id) + ')');
  await openWorkspace('团队知识库');
  await wait('!!document.querySelector("#panel-knowledge [data-missing-plugin=documents]")');
  for (const id of ids) await install(id);
  const pages = [
    ['documents','团队知识库'], ['documents','开发文档管理'], ['git','Git 仓库管理'], ['db-workbench','数据库与缓存工作台'],
    ['containers','容器与 Compose 管理'], ['cron-jobs','定时任务调度中心'], ['runbooks','运维脚本库与参数化手册'],
    ['traffic-proxy','HTTP 代理与故障注入'], ['protocol-lab','网络与串口协议调试'], ['fleet-radar','多机环境基线比对'],
    ['incident-blackbox','故障快照与复盘'], ['audit-release','发布单与操作审计中心'], ['env-vault','团队环境配置与密钥中心'],
    ['whiteboard','截图协作白板'], ['relay','跨网路由与隧道'], ['mock-data','接口模拟服务'],
  ];
  const pane = '.workspace-stage > .workspace:not([hidden])';
  for (const [id, name] of pages) {
    await openWorkspace(name);
    const view = pane + (id === 'mock-data' ? ' .mock-layout' : ' [data-plugin-pane="' + id + '"]');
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
  await action('disable', 'documents');
  await wait('!!document.querySelector("#panel-knowledge [data-missing-plugin=documents]")');
  await action('enable', 'documents');
  await wait('!document.querySelector("#panel-knowledge [data-missing-plugin=documents]")');
  assert.equal(await js(title + '.value'), '保留未保存标题');
  await action('uninstall', 'documents');
  await wait('!!document.querySelector("#panel-knowledge [data-missing-plugin=documents]")');
  await install('documents');
  await wait('!document.querySelector("#panel-knowledge [data-missing-plugin=documents]")');
  assert.equal(await js(title + '.value'), '保留未保存标题');
  console.log('Verified workspace installation, responsive layout and draft recovery.');
};
