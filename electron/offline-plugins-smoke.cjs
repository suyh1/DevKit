const assert = require('node:assert/strict');
const { dialog } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function offlinePluginsSmoke(win, output, allowDownloads) {
  const web = source => win.webContents.executeJavaScript(source, true);
  const page = '.official-plugin-page:not([hidden])';
  const row = id => `[data-plugin-id="${id}"]`;
  const action = (id, verb) => `${row(id)} [data-plugin-action="${verb}"]`;
  const source = value => `.official-plugin-toolbar [value="${value}"]`;
  const all = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(el => el.checkVisibility())`;
  const first = selector => all(selector) + '[0]';
  const field = selector => first(page + ' ' + selector);
  const count = n => all(page + ' [data-plugin-id]') + '.length === ' + n;
  const wait = async expression => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await web('Boolean(' + expression + ')')) return;
      await delay(60);
    }
    const status = await web(first(page) + '?.innerText.slice(0, 800)');
    throw new Error('离线安装未达到预期状态 ' + expression + ' ' + status);
  };
  async function click(selector) {
    await wait(first(selector) + '?.matches(":not(:disabled)")');
    await web(first(selector) + '.click()');
  }
  const press = selector => click(page + ' ' + selector);
  const switchTo = async view => {
    await press(source(view));
    await wait(field(source(view)) + '?.getAttribute("aria-pressed") === "true"');
  };
  const input = async (selector, text) => {
    await wait(first(selector));
    await web(`{
      const input = ${first(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles:true }));
    }`);
  };
  async function uninstall(id) {
    await press(action(id, 'uninstall'));
    await click('.confirm-dialog[open] .confirm-discard');
    await wait('!document.querySelector(".confirm-dialog[open]") && ' + field(action(id, 'install')));
  }
  const assertFit = async width => {
    assert.ok(await web(`[${first(page)}, ${field('.official-plugin-list')}, document.documentElement]
      .every(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1)`), '离线插件列表超宽 ' + width);
  };

  async function shareLibrary(width, folder, grouped) {
    const socket = require('node:net').createServer();
    await new Promise((resolve, reject) => socket.on('error', reject).listen(0, '127.0.0.1', resolve));
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    const address = 'http://127.0.0.1:' + port;
    await press('[data-share=open]');
    await wait(field('[data-share=host]') + '?.matches(":enabled")');
    await input(page + ' [data-share=host]', '127.0.0.1');
    await input(page + ' [data-share=port]', '65536');
    await press('[data-share=start]');
    await wait(field('[data-share=port]') + '?.getAttribute("aria-invalid") === "true"');
    assert.equal((await web('window.devkitPlugins.request("share-status")')).running, false);
    await input(page + ' [data-share=port]', String(port));
    await wait(field('[data-share=host]') + '?.value === "127.0.0.1"');
    await assertFit(width);
    await press('[data-share=start]');
    await wait(field('[data-share=address]') + '?.textContent === ' + JSON.stringify(address));
    assert.ok(await web(field('[data-offline=clear]') + '?.disabled'));
    assert.equal((await web('window.devkitPlugins.request("share-status")')).count, signed.length);
    await press('[data-share=refresh]');
    await wait(field('[data-share=refresh]') + '?.matches(":enabled")');
    await switchTo('lan');
    await wait(field('[data-lan=address]') + ' && ' + count(0));
    await input(page + ' [data-lan=address]', 'http://example.invalid:80');
    await press('[data-lan=connect]');
    await wait(field('[data-lan=retry]'));
    await input(page + ' [data-lan=address]', '127.0.0.1:' + port);
    await press('[data-lan=connect]');
    await wait(field('[data-lan=connected]') + '?.textContent === ' + JSON.stringify(address) + ' && ' + count(catalog.length) + ' && ' + grouped);
    assert.ok(!await web(first(page) + '.textContent.includes("任意文件名.devkit-plugin")'));
    await delay(280);
    await assertFit(width);
    await fs.writeFile(path.join(output, 'lan-library-' + width + '.png'), (await win.webContents.capturePage()).resize({ width }).toPNG());
    for (const index of [0, catalog.length - 1]) {
      assert.ok(await web(`(() => {
        const card = ${all(page + ' [data-plugin-id]')}[${index}];
        const b = card.querySelector('button[data-plugin-action]');
        b.focus(); b.scrollIntoView({ block:'nearest', behavior:'instant' });
        const r = b.getBoundingClientRect();
        return document.activeElement === b && r.top >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
      })()`), '局域网库的首末项操作不可见 ' + width + ' ' + index);
    }
    await press(action('code-format', 'install'));
    await wait(field(action('code-format', 'disable')));
    await input(page + ' select[aria-label=插件分类]', packages[0].category);
    await press(row('excel') + ' input[type=checkbox]');
    await press(row('geography') + ' input[type=checkbox]');
    await press('[data-lan=batch]');
    for (const p of packages) {
      if (p.id !== 'code-format') await wait(field(action(p.id, 'disable')));
    }
    await input(page + ' select[aria-label=插件分类]', '');
    await press('[data-lan=disconnect]');
    await wait(field('[data-lan=address]') + ' && ' + count(0));
    await press('[data-lan=connect]');
    await wait(count(catalog.length));
    await press('[data-share=stop]');
    await wait('!' + field('[data-share=address]'));
    await press('[data-lan=refresh]');
    await wait(field('[data-lan=retry]') + ' && ' + count(0));
    await press('[data-lan=retry]');
    await wait(field('[data-lan=retry]') + ' && ' + count(0));
    assert.equal((await web('window.devkitPlugins.request("share-status")')).running, false);
    assert.equal(await web('window.devkitPlugins.request("offline-folder")'), folder);
    await switchTo('offline');
    await wait(count(catalog.length));
    for (const p of packages) {
      await wait(field(action(p.id, 'disable')));
      await uninstall(p.id);
    }
  }

  const signed = JSON.parse(await fs.readFile(process.env.DEVKIT_DEV_CATALOG || path.join(__dirname, '../test/fixtures/v1-signed.json'))).plugins;
  const catalog = await web('window.devkitPlugins.request("list")');
  const packages = ['excel', 'geography', 'code-format'].map(id => catalog.find(plugin => plugin.id === id));
  const fixture = p => path.join(__dirname, '..', 'artifacts', 'test-plugins', p.filename);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'devkit-offline-ui-'));
  const originalPicker = dialog.showOpenDialog, size = win.getSize(), minimum = win.getMinimumSize();
  const throttle = win.webContents.getBackgroundThrottling();
  try {
    win.webContents.setBackgroundThrottling(false);
    win.setMinimumSize(360, 600);
    for (const width of [1360, 390]) {
      win.setContentSize(width, 844);
      const folder = path.join(temporary, '我的 DevKit 插件安装包与离线备份 ' + width);
      await fs.mkdir(folder);
      dialog.showOpenDialog = async (_, options) => {
        assert.ok(options.properties.includes('openDirectory'));
        return { canceled: false, filePaths: [folder] };
      };
      await input('.smart-open textarea', '离线安装插件');
      await click('.smart-open .smart-suggestion');
      await wait(field(source('offline')) + '?.getAttribute("aria-pressed") === "true"');
      await press('[data-offline=choose]');
      const saved = await fs.realpath(folder);
      await wait(field('.offline-source') + '?.textContent.includes(' + JSON.stringify(saved) + ')');
      await wait(field('[data-offline=scan]') + '?.matches(":enabled")');
      assert.ok(await web(count(0)));
      assert.equal(await web('window.devkitPlugins.request("offline-folder")'), saved);

      // No package here depends on an online listing or on a selected library.
      const chooseFolder = dialog.showOpenDialog;
      const cron = catalog.find(p => p.id === 'cron-jobs');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture(cron)] });
      try {
        const selectFile = '[title*="devkit-plugin"]';
        await press(selectFile);
        await click('.confirm-dialog[open] .confirm-cancel');
        await wait('!document.querySelector(".confirm-dialog[open]")');
        await wait(field(selectFile) + '?.matches(":enabled")');
        assert.equal(await web('window.devkitPlugins.request("list").then(rows => rows.find(p => p.id === "cron-jobs").status)'), 'available');
        await press(selectFile);
        await click('.confirm-dialog[open] .confirm-discard');
        await wait('!document.querySelector(".confirm-dialog[open]")');
        await wait(field(source('local')) + '?.getAttribute("aria-pressed") === "true" && ' + field(action(cron.id, 'disable')));
        await wait('document.activeElement.dataset.pluginId === "cron-jobs"');
        await assertFit(width);
        await press(action(cron.id, 'disable'));
        await click('.confirm-dialog[open] .confirm-discard');
        await wait('!document.querySelector(".confirm-dialog[open]")');
        await wait(field(action(cron.id, 'enable')) + '?.matches(":enabled")');
        await press(selectFile);
        await wait(field('footer') + '?.textContent.includes("仍为停用状态")');
        assert.ok(await web(field(action(cron.id, 'enable')) + '?.matches(":enabled")'));
        // A missing catalog entry must stay visible without inventing a version
        // or offering an executable action. Only touch this run's profile.
        const id = 'removed-package';
        const marker = path.join(require('electron').app.getPath('userData'), 'official-plugins', id + '.json');
        assert.ok(marker.startsWith(path.resolve(output) + path.sep));
        await fs.writeFile(marker, JSON.stringify({ status: 'disabled' }), { flag: 'wx' });
        await wait(field(action(id, 'repair')));
        const text = await web(field(row(id)) + '.textContent');
        for (const expected of ['本机版本未知', '原选择为停用', '暂无在线版本可核对']) assert.ok(text.includes(expected), text);
        assert.ok(!await web(field(action(id, 'enable'))));
        await assertFit(width);
        await press(action(id, 'uninstall'));
        await click('.confirm-dialog[open] .confirm-discard');
        await wait('!document.querySelector(".confirm-dialog[open]") && ' + count(1));
        await press(action(cron.id, 'uninstall'));
        await click('.confirm-dialog[open] .confirm-discard');
        await wait('!document.querySelector(".confirm-dialog[open]")');
        await wait(count(0));
        await switchTo('offline');
      } finally { dialog.showOpenDialog = chooseFolder; }
      for (const [index, plugin] of packages.entries()) {
        await fs.copyFile(fixture(plugin), path.join(folder, plugin.filename));
        await press('[data-offline=scan]');
        await wait(count(index + 1));
        await wait(field(row(plugin.id)) + '?.textContent.includes(' + JSON.stringify(plugin.description) + ')');
      }
      await switchTo('catalog');
      await wait(count(catalog.length));
      await switchTo('offline');
      await wait(count(packages.length));
      const search = page + ' input[type=search]', category = page + ' select[aria-label=插件分类]';
      await input(category, 'development');
      await wait(count(1) + ' && ' + field(row('code-format')));
      await input(category, packages[0].category);
      await wait(first(category) + '.value === ' + JSON.stringify(packages[0].category));
      await input(search, 'excel');
      await wait(count(1) + ' && ' + field(row('excel')));
      await press(row('excel') + ' input[type=checkbox]');
      await wait(field('[data-offline=batch]') + '?.matches(":enabled")');
      await input(search, '');
      await wait(count(2));
      await wait(field('[data-offline=batch]') + '?.disabled');
      await input(category, '');
      await wait(count(packages.length));
      await delay(350);
      await assertFit(width);
      await fs.writeFile(path.join(output, 'offline-' + width + '.png'), (await win.webContents.capturePage()).resize({ width }).toPNG());
      for (const plugin of packages) {
        const button = field(action(plugin.id, 'install'));
        assert.ok(await web(`(() => {
          const b = ${button};
          b.focus(); b.scrollIntoView({ block:'nearest', behavior:'instant' });
          const r = b.getBoundingClientRect(), list = b.closest('.official-plugin-list').getBoundingClientRect();
          return document.activeElement === b && r.top >= list.top - 1 && r.bottom <= list.bottom + 1 && r.right <= list.right + 1;
        })()`), '键盘焦点未落在可见的安装操作 ' + plugin.id);
      }

      // Revisit via the regular entry. Neither the folder nor the chosen source needs reselecting.
      await press('[aria-label="返回上一页"]');
      await wait('!' + first(page));
      if (width < 760) await click('.breadcrumb .icon-button');
      await click('.sidebar-workspace [title="官方插件"]');
      await wait(field(source('offline')) + '?.getAttribute("aria-pressed") === "true" && ' + count(packages.length));
      await wait(field('.offline-source') + '?.textContent.includes(' + JSON.stringify(saved) + ')');

      // Replace a package after the scan. The stale card must fail without falling back online.
      const excelPath = path.join(folder, packages[0].filename);
      await fs.writeFile(excelPath, 'partial');
      await press(action('excel', 'install'));
      await wait(field(row('excel') + ' [role=alert]'));
      assert.equal(await web('window.devkitPlugins.request("list").then(rows=>rows.find(p=>p.id==="excel").status)'), 'available');
      await fs.copyFile(fixture(packages[0]), excelPath);
      await press('[data-offline=scan]');
      await wait(count(packages.length) + ' && !' + field(row('excel') + ' [role=alert]'));
      await press(action('excel', 'install'));
      await press(action('excel', 'disable'));
      await press(action('excel', 'enable'));
      await wait(field(action('excel', 'disable')));
      await uninstall('excel');
      await press('[data-offline=all]');
      await wait(all(page + ' [data-plugin-id] input[type=checkbox]:checked') + '.length === ' + packages.length);
      // Hold the first or last IPC call until the user has left this view.
      const { pathToFileURL } = require('node:url');
      const { officialPlugins } = await import(pathToFileURL(path.join(process.env.DEVKIT_TEST_APP, 'server/official-plugins.mjs')).href);
      const originalInstall = officialPlugins.installOffline;
      const gate = Promise.withResolvers();
      const hold = width === 1360 ? 1 : packages.length;
      let started = 0;
      officialPlugins.installOffline = async (...args) => {
        if (++started === hold) await gate.promise;
        return originalInstall(...args);
      };
      try {
        await press('[data-offline=batch]');
        await wait(field('.plugin-batch summary') + '?.textContent.includes("' + hold + ' / ' + packages.length + '")');
        await press('[aria-label="返回上一页"]');
        await wait('!' + first(page));
        gate.resolve();
        if (width < 760) await click('.breadcrumb .icon-button');
        await click('.sidebar-workspace [title="官方插件"]');
        await wait(field('.plugin-batch summary') + '?.textContent.includes("成功 3 项，失败 0 项")');
        assert.equal(started, packages.length);
        for (const p of packages) await wait(field(action(p.id, 'disable')));
      } finally {
        gate.resolve();
        officialPlugins.installOffline = originalInstall;
      }

      // Simulate unplugging the removable drive. Restore its path before retrying.
      await wait(field('[data-offline=scan]') + '?.matches(":enabled")');
      const removed = path.join(temporary, 'removed-' + width);
      await fs.rename(folder, removed);
      await press('[data-offline=scan]');
      await wait(field('[role=alert] button'));
      await fs.rename(removed, folder);
      await press('[role=alert] button');
      await wait(count(packages.length) + ' && !' + field('[role=alert]'));

      // Include more files than the old top-level scan limit.
      const broken = 520;
      for (let start = 0; start < broken; start += 30) {
        await Promise.all(Array.from({ length: Math.min(30, broken - start) }, (_, i) =>
          fs.writeFile(path.join(folder, 'broken-' + String(start + i).padStart(3, '0') + '.devkit-plugin'), 'bad')));
      }
      await press('[data-offline=scan]');
      await wait(field('.offline-problems summary') + '?.textContent.includes("' + broken + '")');
      await press('.offline-problems summary');
      await wait(field('.offline-problems[open]'));
      assert.equal(await web(all(page + ' .offline-problems li') + '.length'), broken);
      for (const index of [0, broken - 1]) {
        assert.ok(await web(`(() => {
          const item = ${all(page + ' .offline-problems li')}[${index}];
          item.scrollIntoView({ block:'nearest', behavior:'instant' });
          const r = item.getBoundingClientRect(), box = item.parentElement.getBoundingClientRect();
          return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.right <= box.right + 1;
        })()`), '问题包首末项应能在明细中查看 ' + index);
      }
      await assertFit(width);
      assert.ok(await web(count(packages.length)));
      await press('[data-offline=clear]');
      await wait('!' + field('[data-offline=scan]') + ' && ' + count(0));
      assert.equal(await web('window.devkitPlugins.request("offline-folder")'), '');
      await switchTo('catalog');
      for (const p of packages) {
        assert.deepEqual(await fs.readFile(path.join(folder, p.filename)), await fs.readFile(fixture(p)));
        await wait(field(action(p.id, 'disable')));
        await uninstall(p.id);
      }
      const requests = [];
      const categories = new Set(catalog.map(p => p.category));
      const grouped = all(page + ' [data-plugin-category] > .plugin-category-title') + '.length === ' + categories.size;
      await wait(grouped);
      await assertFit(width);
      allowDownloads(requests);
      await press('[data-plugin-download=all]');
      await wait(field('[data-plugin-download=retry]'));
      await assertFit(width);
      assert.equal(requests.length, signed.length);
      assert.ok(await web(field('.plugin-download-result') + '.textContent.includes("失败 1 个")'));
      await press('[data-plugin-download=retry]');
      await wait(field('[data-plugin-download=all]') + ' && ' + field('[data-plugin-download=use]'));
      allowDownloads(undefined);
      assert.equal(requests.length, signed.length + 1);
      assert.equal(requests.at(-1), packages[0].filename);
      const downloaded = path.join(saved, 'DevKit-Plugins');
      assert.ok(await web(field('.plugin-download-result') + '.textContent.includes(' + JSON.stringify(downloaded) + ')'));
      assert.equal(await web('window.devkitPlugins.request("offline-folder")'), '');
      await assertFit(width);
      for (const item of signed) assert.equal((await fs.stat(path.join(downloaded,item.categoryName,item.filename))).size,item.size);
      await press('[data-plugin-download=use]');
      await wait(field(source('offline')) + '?.getAttribute("aria-pressed") === "true" && ' + count(catalog.length) + ' && ' + grouped);
      assert.equal(await web('window.devkitPlugins.request("offline-folder")'), downloaded);
      assert.deepEqual(await web(all(page + ' [data-plugin-category]') + '.map(el => el.dataset.pluginCategory)'), [...categories]);
      const nested = path.join(downloaded, '混合存放', '随意命名', '多层目录');
      await fs.mkdir(nested,{recursive:true});
      await fs.rename(path.join(downloaded, packages[0].categoryName, packages[0].filename),path.join(nested,'任意文件名.devkit-plugin'));
      await press('[data-offline=scan]');
      await wait(field(row('excel')) + '?.textContent.includes("任意文件名.devkit-plugin")');
      assert.ok(await web(field('[data-plugin-category="' + packages[0].category + '"] ' + row('excel')) + ' != null'));
      assert.ok(await web(count(catalog.length)));
      await assertFit(width);
      await fs.writeFile(path.join(output, 'offline-library-' + width + '.png'), (await win.webContents.capturePage()).resize({ width }).toPNG());
      await press(action('excel', 'install'));
      await wait(field(action('excel','disable')));
      await uninstall('excel');
      await shareLibrary(width, downloaded, grouped);
      await press('[data-offline=clear]');
      await wait('!' + field('[data-offline=scan]') + ' && ' + count(0));
      await press('[aria-label="返回上一页"]');
      await wait(first('.smart-open textarea') + '?.value === "离线安装插件"');
    }
  } finally {
    await web('window.devkitPlugins.request("share-stop")').catch(() => {});
    dialog.showOpenDialog = originalPicker;
    win.webContents.setBackgroundThrottling(throttle);
    win.setMinimumSize(...minimum);
    win.setSize(...size);
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('通过只读 HTTP 共享、局域网安装和离线插件文件夹的宽窄屏选择、筛选、安装、批量、重试与忘记文件夹检查。');
};
