const assert = require('node:assert/strict');

module.exports = async function toolPlugins(window, tools, install, waitFor) {
  const js = code => window.webContents.executeJavaScript(code,true);
  const {openTool,catalog} = require('./navigation-helpers.cjs')(window);
  const entries = await catalog();
  const pane = '.task-pane:not([hidden])';
  const find = selector => 'document.querySelector(' + JSON.stringify(pane + ' ' + selector) + ')';
  window.webContents.setBackgroundThrottling(false);
  window.setMinimumSize(360,600);
  window.setSize(1440,1000);
  for (const plugin of tools) {
    for (const [index,id] of plugin.tools.entries()) {
      const fileTool = ['excel-inspect','parquet-view','sqlite-inspect','font-inspect','pixel-diff','image-compress','favicon-kit'].includes(id);
      const button = find(fileTool ? '.file-run-actions .run-button' : '.run-button');
      const open = async () => {
        await js('[...document.querySelectorAll(".tab-close")].reverse().forEach(b=>b.click())');
        await openTool(entries.find(e=>e.id===id).name);
        await waitFor('!!' + button);
      };
      await open();
      const beforeRun = async () => {
        if (index === 0) {
          await waitFor(button + '?.textContent.includes("安装")');
          await js(button + '.click()');
          await waitFor('!!document.querySelector(\'.official-plugin-page:not([hidden]) [data-plugin-id="' + plugin.id + '"][data-selected=true]\')');
          await install(plugin, true);
        }
        await waitFor(button + ' && !' + button + '.disabled && !' + button + '.textContent.includes("安装")');
      };
      if (fileTool) {
        await require('./analysis-file-smoke.cjs')(window,pane,id,beforeRun);
      } else {
        if (id === 'geo-coordinates') await beforeRun();
        await waitFor('!!' + find('.editor-footer button'));
        await js('[...' + find('.editor-footer') + '.querySelectorAll("button")].find(b=>b.textContent.includes("示例")).click()');
        if (id !== 'geo-coordinates') await beforeRun();
        await js(button + '.click()');
        await waitFor('!!' + find('.status-success'));
      }
      if (index === 0) {
        await js('window.devkitPlugins.request("disable","' + plugin.id + '")');
        await waitFor(button + '?.textContent.includes("启用")');
        await js('window.devkitPlugins.request("enable","' + plugin.id + '")');
        await waitFor(button + ' && !' + button + '.disabled && !' + button + '.textContent.includes("启用")');
        assert.equal(await js(find('h1') + '.textContent'),entries.find(e=>e.id===id).name);
      }
      console.log('Validated plugin tool',id);
    }
    await js('window.devkitPlugins.request("uninstall","' + plugin.id + '")');
    await waitFor(find('.run-button') + '?.textContent.includes("安装")');
  }
};
