const assert = require('node:assert/strict');

module.exports = async function checkDiagramRecovery(window) {
  const js = code => window.webContents.executeJavaScript(code, true);
  const runButton = 'document.querySelector(".task-pane:not([hidden]) .run-button")';
  const sourceEditor = 'document.querySelector(".task-pane:not([hidden]) .input-card .cm-content")';
  const manager = 'document.querySelector(\'.official-plugin-page:not([hidden])\')';
  async function waitFor(condition) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await js('Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    const status = await js(manager + '?.querySelector("footer")?.textContent || ' + runButton + '?.textContent');
    throw new Error('Mermaid plugin condition timed out: ' + condition + ' · ' + status);
  }
  const card = 'document.querySelector(".home-catalog .tool-card[data-motion-key=mermaid-diagram]")';
  await waitFor(runButton + '?.textContent.includes("绘制图表") && ' + sourceEditor + '?.textContent');
  const originalInput = await js(sourceEditor + '.textContent');
  const taskId = await js('document.querySelector(".task-tab.selected [role=tab]").id');
  const tab = 'document.getElementById(' + JSON.stringify(taskId) + ')';
  for (const action of ['disable','enable']) {
    await js(`document.querySelector('.sidebar-workspace [title="官方插件"]').click()`);
    await waitFor(manager);
    const button = manager + '.querySelector(\'[data-plugin-id="mermaid"] [data-plugin-action="' + action + '"]\')';
    await waitFor(button + ' && !' + button + '.disabled');
    await js(button + '.click()');
    await waitFor('!' + button);
    await js(manager + '?.querySelector(\'[aria-label="返回上一页"]\')?.click()');
    await waitFor('!' + manager);
    await waitFor('document.querySelector(".overview-workspace:not([hidden])")');
    await waitFor(action === 'disable' ? '!' + tab + ' && !' + card : tab + ' && ' + card);
  }
  await js(tab + '.click()');
  await waitFor(runButton + '?.textContent.includes("绘制图表") && ' + sourceEditor);
  assert.equal(await js(sourceEditor + '.textContent'), originalInput);
};
