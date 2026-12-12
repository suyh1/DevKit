const assert = require('node:assert/strict');

module.exports = async function toolPlugins(window, tools, install, waitFor) {
  const js = code => window.webContents.executeJavaScript(code,true);
  const {openTool,catalog} = require('./navigation-helpers.cjs')(window);
  const pane = '.task-pane:not([hidden])';
  const find = selector => 'document.querySelector(' + JSON.stringify(pane + ' ' + selector) + ')';
  const sample = () => js('[...' + find('.editor-footer') + '.querySelectorAll("button")].find(b=>b.textContent.includes("示例")).click()');
  const change = (action, id) => js('window.devkitPlugins.request(' + JSON.stringify(action) + ',' + JSON.stringify(id) + ')');
  const currentTab = () => js('document.querySelector(".task-tab.selected [role=tab]").id');
  const tab = id => 'document.getElementById(' + JSON.stringify(id) + ')';
  async function checkEntries(ids, visible) {
    const cards = ids.map(id => `.home-catalog .tool-card[data-motion-key="${id}"]`);
    await waitFor(`${JSON.stringify(cards)}.every(selector => !!document.querySelector(selector) === ${visible})`);
    const entries = await catalog(true);
    for (const id of ids) assert.equal(entries.some(entry => entry.id === id), visible, 'Sidebar entry ' + id);
    assert.ok(entries.some(entry => entry.id === 'json'));
    return entries;
  }
  async function checkHidden(plugin, taskId) {
    await waitFor('!' + tab(taskId) + ' && !!document.querySelector(".overview-workspace:not([hidden])")');
    await checkEntries(plugin.tools, false);
    if (plugin.id === 'code-format') {
      assert.equal(await js('[...document.querySelectorAll(".smart-open .smart-suggestion")].some(b => b.textContent.includes("前端代码格式化"))'), false);
      await js('document.querySelector(".top-search").click()');
      await waitFor('!!document.querySelector(".command-dialog[open]")');
      await js(`{
        const input = document.querySelector('.command-search input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'前端代码格式化');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }`);
      assert.equal(await js('[...document.querySelectorAll(".command-result")].some(b => b.textContent.includes("前端代码格式化"))'), false);
      await js('document.querySelector(".command-search [aria-label=关闭搜索]").click()');
    }
  }
  async function resume(plugin, taskId) {
    await checkEntries(plugin.tools, true);
    await waitFor('!!' + tab(taskId));
    await js(tab(taskId) + '.click()');
    await waitFor(tab(taskId) + '?.getAttribute("aria-selected") === "true" && !!' + find('h1'));
  }
  async function checkFormatter(beforeRun) {
    const language = find('.field-language select');
    const choose = async value => {
      await js(`{ const el = ${language}; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', {bubbles:true})); }`);
      await waitFor(language + '.value === ' + JSON.stringify(value));
    };
    const source = "const welcome=(name:string)=>{return 'Hello '+name}";
    const input = find('.input-card .cm-content');
    const run = async (button, expected) => {
      await js(button + '.click()');
      await waitFor('!!' + find('.status-success'));
      await waitFor(find('.output-card .cm-content') + '?.textContent.includes(' + JSON.stringify(expected) + ')');
    };
    const formatted = '    return "Hello " + name;';
    await js(`{
      const el = document.querySelector('.smart-open input[type=file]'), transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(source)}], 'welcome.ts'));
      el.files = transfer.files;
      el.dispatchEvent(new Event('change', {bubbles:true}));
    }`);
    const match = '[...document.querySelectorAll(".smart-suggestion")].find(b => b.querySelector("strong")?.textContent === "前端代码格式化")';
    await waitFor('!!' + match);
    await js(match + '.click()');
    await waitFor(input + '?.textContent === ' + JSON.stringify(source));
    assert.equal(await js(language + '.value'), 'typescript');
    await js(find('button[aria-label="编辑器设置"]') + '.click()');
    await waitFor('!!' + find('.json-editor-settings :popover-open'));
    await js(find('.field-indent button[value="4"]') + '.click()');
    await js(find('.field-quotes button[value="double"]') + '.click()');
    await js(find('button[aria-label="编辑器设置"]') + '.click()');
    await beforeRun();
    assert.equal(await js(input + '.textContent'), source);
    assert.equal(await js(language + '.value'), 'typescript');
    await run(find('.run-button'), formatted);
    await require('./interaction-audit-smoke.cjs')(window, process.env.DEVKIT_TEST_OUTPUT)('code-format');

    const size = window.getSize();
    window.setContentSize(390, 844);
    const mobile = find('.mobile-task-actions button:last-child');
    await waitFor('innerWidth < 600 && ' + mobile + '?.checkVisibility()');
    await choose('babel');
    await js(mobile + '.click()');
    await waitFor('!!' + find('.status-error'));
    await js(find('.document-tabs button[value=input]') + '.click()');
    await waitFor(input + '?.textContent === ' + JSON.stringify(source));
    assert.ok(await js(find('button[aria-label="导出结果文件"]') + '.disabled'));
    await choose('typescript');
    await run(mobile, formatted);
    for (const [mode, expected] of [['babel', 'const users ='], ['css', 'display: flex;'], ['scss', 'opacity: 0.8;'], ['html', '    <h1>DevKit</h1>']]) {
      await js(find('.document-tabs button[value=input]') + '.click()');
      await choose(mode);
      await sample();
      await run(mobile, expected);
      assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), mode + ': narrow layout');
    }
    window.setSize(...size);
  }
  window.webContents.setBackgroundThrottling(false);
  window.setMinimumSize(360,600);
  window.setSize(1440,1000);
  await checkEntries(tools.flatMap(plugin => plugin.tools), false);
  for (const plugin of tools) {
    await install(plugin, true);
    if (plugin.id === 'excel') {
      // Corrupt the extracted worker only in this run's disposable profile.
      const fs = require('node:fs/promises'), path = require('node:path');
      const profile = require('electron').app.getPath('userData');
      const worker = path.join(profile, 'official-plugins', plugin.id, plugin.sha256, 'tool.js');
      assert.ok(worker.startsWith(path.resolve(process.env.DEVKIT_TEST_OUTPUT) + path.sep));
      const expected = await fs.readFile(worker);
      await fs.writeFile(worker, 'x');
      await waitFor('window.devkitPlugins.request("list").then(list => list.find(p => p.id === "excel").status === "incompatible")');
      await install(plugin);
      assert.deepEqual(await fs.readFile(worker), expected);
    }
    const entries = await checkEntries(plugin.tools, true);
    for (const [index,id] of plugin.tools.entries()) {
      const fileTool = ['jar-inspect','excel-inspect','parquet-view','sqlite-inspect','font-inspect','pixel-diff','image-compress','favicon-kit'].includes(id);
      const button = find(fileTool ? '.file-run-actions .run-button' : '.run-button');
      await js('[...document.querySelectorAll(".tab-close")].reverse().forEach(b=>b.click())');
      if (id === 'code-format') {
        await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
        await waitFor('!!document.querySelector(".overview-workspace:not([hidden]) .smart-open input[type=file]")');
      } else {
        await openTool(entries.find(e=>e.id===id).name);
        await waitFor('!!' + button);
      }
      const beforeRun = async () => {
        if (index === 0) {
          const taskId = await currentTab();
          await change('disable', plugin.id);
          await checkHidden(plugin, taskId);
          await change('enable', plugin.id);
          await resume(plugin, taskId);
        }
        await waitFor(button + ' && !' + button + '.disabled && !/安装|启用/.test(' + button + '.textContent)');
      };
      if (fileTool) {
        await require('./analysis-file-smoke.cjs')(window,pane,id,beforeRun);
      } else if (id === 'code-format') {
        await checkFormatter(beforeRun);
      } else {
        await waitFor('!!' + find('.editor-footer button'));
        await sample();
        await beforeRun();
        await js(button + '.click()');
        await waitFor('!!' + find('.status-success'));
      }
      assert.equal(await js(find('h1') + '.textContent'),entries.find(e=>e.id===id).name);
      console.log('Validated plugin tool',id);
    }
    const taskId = await currentTab();
    await change('uninstall', plugin.id);
    await checkHidden(plugin, taskId);
    if (plugin.id === 'code-format') {
      await install(plugin, true);
      await resume(plugin, taskId);
      assert.equal(await js(find('.field-language select') + '.value'), 'html');
      assert.ok(await js(find('.output-card .cm-content') + '.textContent.includes("<h1>DevKit</h1>")'));
      await change('uninstall', plugin.id);
      await checkHidden(plugin, taskId);
    }
  }
};
