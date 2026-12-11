const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { dialog } = require('electron');

// Called after opening a diagram task, with a source already in the editor.
module.exports = async function installDiagramPlugin(window) {
  const js = code => window.webContents.executeJavaScript(code, true);
  const runButton = 'document.querySelector(".task-pane:not([hidden]) .run-button")';
  const sourceEditor = 'document.querySelector(".task-pane:not([hidden]) .input-card .cm-content")';
  const manager = 'document.querySelector(\'dialog[aria-label="官方插件"]\')';
  async function waitFor(condition) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await js('Boolean(' + condition + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    const status = await js(manager + '?.querySelector("footer")?.textContent || ' + runButton + '?.textContent');
    throw new Error('Mermaid plugin condition timed out: ' + condition + ' · ' + status);
  }
  await waitFor(runButton + ' && !' + runButton + '.disabled');
  if (await js(runButton + '.textContent.includes("绘制图表")')) return;
  assert.match(await js(runButton + '.textContent'), /安装 Mermaid 绘图插件/);
  const originalInput = await js(sourceEditor + '.textContent');
  assert.ok(originalInput);
  const staging = process.env.DEVKIT_TEST_APP;
  const catalog = JSON.parse(await readFile(path.join(staging, 'official-plugins.json'), 'utf8'));
  const version = JSON.parse(await readFile(path.join(staging, 'package.json'), 'utf8')).version;
  const filename = catalog.plugins.find(plugin => plugin.id === 'mermaid').filename;
  const archive = path.join(__dirname, '..', 'artifacts', 'release-' + version, filename);
  const selectFile = dialog.showOpenDialog;
  try {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] });
    await js(runButton + '.click()');
    await waitFor(manager + '?.open');
    const importButton = '[...' + manager + '.querySelectorAll("button")].find(button => button.textContent.includes("离线导入"))';
    await waitFor(importButton);
    await js(importButton + '.click()');
    await waitFor(runButton + '?.textContent.includes("绘制图表")');
    for (const [action, label] of [['disable', '启用 Mermaid 绘图插件'], ['enable', '绘制图表']]) {
      const button = manager + '.querySelector(\'[data-plugin-id="mermaid"] [data-plugin-action="' + action + '"]\')';
      await waitFor(button + ' && !' + button + '.disabled');
      await js(button + '.click()');
      await waitFor(runButton + '?.textContent.includes(' + JSON.stringify(label) + ')');
    }
    await js(manager + '?.querySelector(\'[aria-label="关闭插件管理"]\')?.click()');
    await waitFor('!' + manager + '?.open');
    assert.equal(await js(sourceEditor + '.textContent'), originalInput);
  } finally {
    dialog.showOpenDialog = selectFile;
  }
};
