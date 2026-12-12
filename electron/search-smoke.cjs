const assert = require('node:assert/strict');

module.exports = async function searchSmoke(win) {
  const web = expression => win.webContents.executeJavaScript(expression, true);
  const wait = async expression => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await web("Boolean(" + expression + ")")) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('未达到预期搜索状态 ' + expression + ' ' + await web('document.querySelector(".smart-open")?.innerText'));
  };
  const enter = async (selector, value) => {
    await web(`{
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    }`);
  };
  const click = selector => web(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const home = '.breadcrumb button:nth-child(2)';
  const intake = '.smart-open textarea';
  const result = '.smart-open .smart-suggestion';
  const withoutSemanticSearch = async () => {
    await wait('document.querySelector(".smart-open-status")?.textContent.includes("没有找到明确匹配")');
    assert.equal(await web('document.querySelector(".smart-open-status button") !== null'), false);
    assert.equal(await web('document.querySelector(".smart-open-results[aria-label=共享栏目]") !== null'), false);
  };
  const filter = '.workspace:not([hidden]) .ops-search input';
  const assertPort = async port => {
    await wait(`document.querySelector(${JSON.stringify(filter)})?.value === ${JSON.stringify(port)}`);
    const rows = await web('Array.from(document.querySelectorAll(".workspace:not([hidden]) .ops-table tbody tr"), row => row.cells[0].textContent)');
    assert.ok(rows.every(value => value === port));
  };
  const originalSize = win.getSize(), originalMinimum = win.getMinimumSize();
  try {
    win.setMinimumSize(360, 600);
    for (const width of [1360, 390]) {
      win.setContentSize(width, 844);
      const catalog = await web('window.devkitPlugins.request("list")');
      const query = '想让手机收到电脑里的这份文件';
      await click('.top-search');
      await enter('.command-search input', query);
      await wait('document.querySelector(".command-empty")?.textContent.includes("暂时没有匹配结果")');
      assert.equal(await web('document.querySelector(".command-empty button") !== null'), false);
      await click('.command-search [aria-label="关闭搜索"]');
      await enter(intake, query);
      await withoutSemanticSearch();
      await web('document.querySelector(".topbar button[aria-label=展开导航]")?.click()');
      await wait('!document.querySelector(".sidebar").inert');
      await click('.sidebar-workspace [title=官方插件]');
      const manager = '.official-plugin-page:not([hidden])';
      await wait(`document.querySelector('${manager} [data-plugin-id="task-search"] [data-plugin-action=install]')`);
      assert.equal(await web('document.querySelector("dialog[open]") !== null'), false);
      assert.ok(await web(`document.querySelector('${manager} .official-plugin-list').clientWidth > document.querySelector('${manager}').clientWidth * .9`));
      assert.equal(await web(`document.querySelectorAll('${manager} .official-plugin-group').length`), new Set(catalog.map(p=>p.category)).size);
      await enter(manager + ' input[type=search]', 'arm64');
      await wait(`document.querySelectorAll('${manager} [data-plugin-id]').length === 1`);
      assert.equal(await web(`document.querySelector('${manager} [data-plugin-id]').dataset.pluginId`), 'ssh-node-linux-arm64');
      await enter(manager + ' input[type=search]', '');
      await wait(`document.querySelectorAll('${manager} [data-plugin-id]').length === ${catalog.length}`);
      assert.ok(await web(`document.querySelector('${manager} .official-plugin-list').scrollWidth <= document.querySelector('${manager} .official-plugin-list').clientWidth + 1`));
      // Exercise the same virtual desktop bridge with a nearly full catalog, without installing test IDs.
      const { pathToFileURL } = require('node:url');
      const { officialPlugins } = await import(pathToFileURL(require('node:path').join(process.env.DEVKIT_TEST_APP, 'server/official-plugins.mjs')).href);
      const snapshot = officialPlugins.snapshot;
      const template = snapshot().plugins.find(p => p.id === 'mermaid');
      try {
        officialPlugins.snapshot = () => ({ ...snapshot(), plugins: [...snapshot().plugins, ...Array.from({ length: 320 }, (_, i) => ({
          ...template, id: 'layout-' + i, name: '版面测试工具' + i, filename: 'layout-' + i + '-1.0.0.devkit-plugin',
        }))] });
        win.webContents.send('devkit:plugins-changed');
        await wait(`document.querySelector('${manager} [data-plugin-id="layout-319"]')`);
        await enter(manager + ' input[type=search]', 'layout-');
        await wait(`document.querySelectorAll('${manager} [data-plugin-id]').length === 320`);
        for (const i of [0,319]) {
          const row = manager + ' [data-plugin-id="layout-' + i + '"]';
          assert.ok(await web(`(() => {
            const item = document.querySelector('${row}');
            const detail = item.querySelector('summary');
            detail.focus(); detail.click();
            const button = item.querySelector('button');
            button.focus(); button.scrollIntoView({block:'nearest', behavior:'instant'});
            const rect = button.getBoundingClientRect(), box = item.closest('.official-plugin-list').getBoundingClientRect();
            return detail.parentElement.open && document.activeElement === button && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.right <= box.right + 1;
          })()`));
        }
        await enter(manager + ' input[type=search]', '');
      } finally {
        officialPlugins.snapshot = snapshot;
        win.webContents.send('devkit:plugins-changed');
      }
      await wait(`!document.querySelector('${manager} [data-plugin-id="layout-0"]')`);
      const { dialog } = require('electron');
      const path = require('node:path');
      const pick = dialog.showOpenDialog;
      try {
        const filename = await web('window.devkitPlugins.request("list").then(items => items.find(p=>p.id==="task-search").filename)');
        dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[path.join(__dirname,'..','artifacts','test-plugins',filename)] });
        await web('window.devkitPlugins.request("preview-import").then(item => window.devkitPlugins.request("import", { ...item, confirmSchedule: true }))');
      } finally { dialog.showOpenDialog = pick; }
      await click(manager + ' header button');
      await wait(`document.querySelector('${result}')?.textContent.includes("快传")`);
      assert.equal(await web(`document.querySelector('${intake}').value`), query);
      await web('window.devkitPlugins.request("disable","task-search")');
      await withoutSemanticSearch();
      await enter(intake, '9020端口是谁在用');
      await wait(`document.querySelector('${result}')?.textContent.includes('9020')`);
      await web(`document.querySelector('${intake}').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }))`);
      assert.ok(await web(`document.activeElement.matches('${result}')`));
      await click(result);
      await assertPort('9020');
      await click(home);

      await click('.overview-library-entry');
      await enter('.library-search input', '谁占用了 9031 端口？报错码 48');
      await wait('document.querySelector(".library-shared-action")?.textContent.includes("9031")');
      await click('.library-shared-action');
      await assertPort('9031');
      await click(home);

      await click('.top-search');
      await enter('.command-search input', '哪个程序在监听 9017 端口');
      await wait('document.querySelector(".command-result.selected")?.textContent.includes("9017")');
      await web('document.querySelector(".command-search input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
      await assertPort('9017');
      await click(home);

      await enter(intake, 'JSNO');
      await wait(`document.querySelector('${result} strong')?.textContent === 'JSON 格式化'`);
      await enter(intake, '不要生成二维码，我想读图里的码');
      await wait(`document.querySelector('${result}')?.textContent.includes('识别截图里的二维码')`);
      await enter(intake, 'localhost:9020 连不上');
      await wait(`document.querySelector('${result}')?.textContent.includes('TCP')`);
      await click(result);
      await wait('document.querySelector("dialog[open] input[name=host]")?.value === "localhost"');
      assert.equal(await web('document.querySelector("dialog[open] input[name=port]").value'), '9020');
      await click('button[aria-label="关闭监控编辑"]');
      await wait('!document.querySelector("dialog[open] input[name=host]")');
      await click(home);
      await web('window.devkitPlugins.request("enable","task-search")');
      await enter(intake, query);
      await wait(`document.querySelector('${result}')?.textContent.includes('局域网快传')`);
      await web('window.devkitPlugins.request("uninstall","task-search")');
      await withoutSemanticSearch();
      assert.ok(await web('document.documentElement.scrollWidth <= window.innerWidth'));
    }
  } finally {
    await web('document.querySelector(".smart-open-actions .text-button")?.click()');
    win.setMinimumSize(...originalMinimum);
    win.setSize(...originalSize);
  }
  console.log('通过桌面和窄屏的总览、工具库与全局搜索，端口精确筛选、否定和拼写纠正。');
};
