const assert = require('node:assert/strict');
const { app, BrowserWindow, dialog } = require('electron');
const { createServer } = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

async function wait(read) {
  for (let i = 0; i < 160; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('未出现预期的 DevKit 确认界面');
}

const run = (window, script) => window.webContents.executeJavaScript(script, true);
const button = (selector, label) => `[...document.querySelectorAll(${JSON.stringify(selector + ' button')})].find(button=>!button.disabled && button.textContent.trim()===${JSON.stringify(label)})`;
async function click(window, selector, label) {
  const match = button(selector, label);
  await wait(() => run(window, '!!' + match));
  await run(window, `{const button = ${match}; button.focus(); button.click();}`);
}

async function verifyConfigDownload(window, installation, output, panel) {
  const destination = await fs.mkdtemp(path.join(installation, '配置备份 '));
  const directory = path.join(destination, '桌面文件夹');
  await fs.mkdir(directory);
  const feedback = `document.querySelector('${panel}[aria-busy=false] .pc-inline-feedback[role=status]')`;
  const message = text => wait(() => run(window, `${feedback}?.textContent.includes(${JSON.stringify(text)})`));
  const download = () => click(window, panel, '下载 configs ZIP');
  const capture = async name => {
    await run(window, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await fs.writeFile(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
  };
  const saveAs = async filePath => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    await download();
  };
  async function saved(file) {
    await message('已保存到');
    await message(file);
    const bytes = await fs.readFile(file);
    const zip = await require('jszip').loadAsync(bytes, { checkCRC32: true });
    assert.deepEqual(await zip.file('configs/README.txt').async('nodebuffer'),
      await fs.readFile(path.join(installation, 'configs', 'README.txt')));
    return bytes;
  }

  const picker = Promise.withResolvers();
  dialog.showOpenDialog = async () => { throw new Error('下载 configs ZIP 应使用文件另存为对话框'); };
  dialog.showSaveDialog = () => picker.promise;
  try {
    await download();
    await wait(() => run(window, `!!document.querySelector('${panel}[aria-busy=true] header button:disabled')`));
    await run(window, `document.querySelector('${panel}').dispatchEvent(new Event('cancel', {cancelable:true}))`);
    assert.ok(await run(window, `!!document.querySelector('${panel} footer button:disabled')`));
  } finally { picker.resolve({ canceled: true, filePath: '' }); }
  await message('已取消');
  await saveAs('');
  await message('保存位置');
  await saveAs(path.join(destination, '工作台副本'));
  await saved(path.join(destination, '工作台副本.zip'));
  await saveAs(destination);
  await saved(path.join(destination, 'DevKit-configs.zip'));

  let options;
  dialog.showOpenDialog = async (...args) => {
    options = args.at(-1);
    return { canceled: false, filePaths: [directory] };
  };
  const first = path.join(directory, 'DevKit-configs.zip');
  await click(window, panel, '保存到文件夹');
  const original = await saved(first);
  assert.ok(options.properties.includes('openDirectory'));
  await capture('configs-saved');
  window.setContentSize(390, 780);
  await wait(() => run(window, 'Math.abs(innerWidth - 390) <= 25'));
  await click(window, panel, '保存到文件夹');
  await wait(() => run(window, `${feedback}?.textContent.includes('已保存到') && !${feedback}.textContent.includes(${JSON.stringify(first)})`));
  const other = (await fs.readdir(directory)).filter(name => name !== path.basename(first));
  assert.equal(other.length, 1);
  assert.match(other[0], /^DevKit-configs.*\d+.*\.zip$/);
  await saved(path.join(directory, other[0]));
  assert.deepEqual(await fs.readFile(first), original, '保存到同一文件夹时原备份应保持不变');
  await wait(() => run(window, `(() => {
    const el = ${feedback}, box = el.getBoundingClientRect();
    return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
      && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
  })()`));
  await capture('configs-saved-narrow');
}

async function verifyRestore(window, installation, output) {
  const folder = path.join(installation, 'restore-dialog-source');
  const zip = path.join(installation, 'DevKit-configs.zip');
  const { saveConfigArchive } = await import('../server/config-archive.mjs');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'example.txt'), '配置恢复确认用例');
  const catalog = await run(window, 'window.devkitPlugins.request("list")');
  // A core-only host has no catalog. Model a backup from another installation
  // so the difference list still exercises scrolling, first/last rows and focus.
  const installed = catalog.length
    ? catalog.map(({ id, version, status }) => ({ id, installedVersion: version, status: status === 'enabled' ? 'disabled' : 'enabled' }))
    : Array.from({ length: 48 }, (_, i) => ({ id: 'restore-fixture-' + i, installedVersion: '1.0.0', status: i % 2 ? 'disabled' : 'enabled' }));
  await saveConfigArchive(folder, zip, { list: () => installed });
  const badZip = path.join(installation, 'invalid-configs.zip');
  await fs.writeFile(badZip, '不是 ZIP');
  const originalOpen = dialog.showOpenDialog;
  const size = window.getSize(), minimum = window.getMinimumSize();
  const panel = '.config-storage-dialog[open]', confirmation = '.confirm-dialog[open]';
  try {
    window.setMinimumSize(360, 520);
    await run(window, 'document.querySelector("button.config-storage-trigger").click()');
    const encrypted = path.join(installation, '备份 1.dkcfg');
    const originalSave = dialog.showSaveDialog;
    const toggle = () => run(window, `document.querySelector('${panel} .backup-protection input').click()`);
    const fillPasswords = (value = 'local-test-dkcfg-123') => run(window, `document.querySelectorAll('${panel} .config-secrets input[type=password]').forEach(el => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })`);
    try {
      await verifyConfigDownload(window, installation, output, panel);
      window.setSize(...size);
      await toggle();
      await wait(() => run(window, `document.querySelectorAll('${panel} .config-secrets input[type=password]').length === 2`));
      await fillPasswords();
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: encrypted });
      await click(window, panel, '另存加密备份');
      await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('备份 1.dkcfg')`));
      assert.equal((await fs.readFile(encrypted)).subarray(0,5).toString(), 'DKCFG');
      assert.equal(await run(window, `document.querySelector('${panel} input[type=password]').value`), '');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [encrypted] });
      await toggle();
      await click(window, panel, '选择备份文件');
      await wait(() => run(window, `!!document.querySelector('.restore-secret input:focus')`));
      dialog.showOpenDialog = async () => { throw new Error('重输口令不应再次选文件'); };
      await fillPasswords('incorrect-test-key');
      await click(window, panel, '核对加密备份');
      await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('口令错误') && document.activeElement === document.querySelector('${panel} input[type=password]')`));
      assert.ok(await run(window, `[...document.querySelectorAll('${panel} input[type=password]')].every(input => !input.value)`));
      assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending, undefined);
      await fillPasswords();
      await click(window, panel, '核对加密备份');
      await wait(() => run(window, `document.querySelector('${confirmation} h2')?.textContent === '恢复配置并重启 DevKit？'`));
      // Simulate a background window that hasn't delivered the close event
      // and a looping theme decoration unrelated to the exit transition.
      await run(window, `{
        const modal = document.querySelector('${confirmation}');
        modal.addEventListener('close', event => event.stopImmediatePropagation(), { once: true });
        const decoration = modal.animate([{ '--test-phase': '0' }, { '--test-phase': '1' }], { duration: 500, iterations: Infinity });
        document.querySelector('${panel}').addEventListener('close', () => decoration.cancel(), { once: true });
      }`);
      await run(window, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}))`);
      await wait(() => run(window, `document.activeElement === ${button(panel, '选择备份文件')}`));
      assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending, undefined);
    } finally { dialog.showSaveDialog = originalSave; }
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [badZip] });
    await click(window, panel, '选择备份文件');
    await wait(() => run(window, `!!document.querySelector('${panel} .pc-inline-feedback')?.textContent.trim()`));
    assert.equal(await run(window, `!!document.querySelector('${confirmation}')`), false);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [zip] });
    for (const [width, theme] of [[1340, 'light'], [390, 'dark']]) {
      window.setContentSize(width, 780);
      await wait(() => run(window, `Math.abs(innerWidth - ${width}) <= 25`));
      await run(window, `document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      await click(window, panel, '选择备份文件');
      await wait(() => run(window, `document.querySelector('${confirmation} h2')?.textContent === '恢复配置并重启 DevKit？'`));
      const review = confirmation + ' .config-plugin-review';
      await wait(() => run(window, `!!document.querySelector('${review} .config-plugin-toggle')`));
      await run(window, `document.querySelector('${review} .config-plugin-toggle').click()`);
      await wait(() => run(window, `document.querySelectorAll('${review} [data-restore-plugin]').length === ${installed.length}`));
      assert.equal(await run(window, `document.querySelectorAll('${review} [data-plugin-source]').length`),0);
      for (const index of [0, installed.length - 1]) {
        assert.ok(await run(window, `(() => {
          const row = document.querySelectorAll('${review} [data-restore-plugin]')[${index}];
          row.scrollIntoView({ block:'nearest', behavior:'instant' });
          const r = row.getBoundingClientRect(), box = row.parentElement.getBoundingClientRect();
          const b = document.querySelector('${confirmation} .confirm-discard')?.getBoundingClientRect();
          return r.top >= box.top - 2 && r.bottom <= box.bottom + 2 && b?.bottom <= innerHeight;
        })()`), '恢复清单首末项及操作应可见 ' + width + '/' + index);
      }
      await run(window, `document.querySelector('${review} .config-plugin-toggle').click()`);
      const visible = await run(window, `(() => {
        const dialog = document.querySelector('${confirmation}'), rect = dialog.getBoundingClientRect();
        return {
          fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
          textFits: dialog.scrollWidth <= dialog.clientWidth + 1,
          paths: [...dialog.querySelectorAll('code')].map(item => item.textContent),
          cancelFocused: document.activeElement.textContent === '取消',
        };
      })()`);
      assert.ok(visible.fits && visible.textFits && visible.cancelFocused, JSON.stringify(visible));
      assert.deepEqual(visible.paths.slice(0, 1), [path.join(installation, 'configs')]);
      assert.ok(visible.paths[1].startsWith(visible.paths[0] + path.sep));
      await new Promise(resolve => setTimeout(resolve, 280));
      await fs.writeFile(path.join(output, `restore-confirmation-${theme}.png`), (await window.webContents.capturePage()).toPNG());
      if (theme === 'light') {
        await run(window, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}))`);
        await wait(() => run(window, `document.activeElement === ${button(panel, '选择备份文件')}`));
        assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending, undefined);
      } else {
        await run(window, `window.keepRestoreDraft = event => { event.preventDefault(); event.returnValue = ''; };
          window.addEventListener('beforeunload', window.keepRestoreDraft)`);
        try {
          await click(window, confirmation, '恢复并重启');
          await wait(() => run(window, `document.querySelector('${confirmation} h2')?.textContent === '有未保存的更改'`));
          await click(window, confirmation, '继续编辑');
          await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('已取消本次恢复操作')`));
          await wait(() => run(window, `document.activeElement === ${button(panel, '选择备份文件')}`));
          assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending, undefined);
        } finally {
          await run(window, "window.removeEventListener('beforeunload', window.keepRestoreDraft)");
        }
      }
    }
    const staging = path.join(installation, 'configs', '.devkit-restore');
    assert.equal((await fs.readdir(staging)).some(name => name.startsWith('stage-')), false);
    await click(window, panel, '完成');
    console.log('Configuration restore uses themed confirmation at desktop and narrow widths, preserves paths and focus, and cancels a restart when editing continues.');
  } finally {
    dialog.showOpenDialog = originalOpen;
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
}

async function verifyRemote(window, output) {
  const host = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><input aria-label="草稿"><a href="/next">下一页</a><script>
      window.addEventListener('beforeunload', event => {
        if (document.querySelector('input').value) { event.preventDefault(); event.returnValue = ''; }
      });
    </script>`);
  });
  await new Promise((resolve, reject) => host.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + host.address().port;
  const preferences = await run(window, 'localStorage.getItem("devkit:preferences")');
  let remote;
  try {
    await run(window, 'localStorage.setItem("devkit:preferences", JSON.stringify({theme:"dark"}))');
    await run(window, `window.devkitDesktop.openLanHost(${JSON.stringify(url)},'nginx')`);
    remote = await wait(() => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().startsWith(url)));
    const edit = () => run(remote, 'document.querySelector("input").value="保留草稿";document.querySelector("input").focus()');
    const note = () => wait(() => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getParentWindow() === remote && w.webContents.getURL().endsWith('/desktop-message.html')));
    const choose = async label => {
      const popup = await note();
      // macOS sheets cannot be dismissed while the first show is still pending.
      await wait(() => popup.isVisible());
      await wait(() => run(popup, '!!document.querySelector(".confirm-dialog[open] footer")'));
      assert.equal(await run(popup, 'typeof window.devkitDesktop'), 'undefined');
      assert.equal(await run(popup, 'document.documentElement.dataset.theme'), 'dark');
      if (label.startsWith('放弃更改并')) {
        const intent = label.slice(-2);
        assert.equal(await run(popup, 'document.querySelector(".confirm-dialog h2").textContent'), intent+'远程工作台？');
        assert.equal(BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.getParentWindow() === remote).length, 1);
        await run(popup, 'new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
        await fs.writeFile(path.join(output, 'remote-confirmation-'+intent+'.png'), (await popup.webContents.capturePage()).toPNG());
      }
      try { await click(popup, '.confirm-dialog[open]', label); }
      catch (error) { if (!popup.isDestroyed()) throw error; }
      await wait(() => popup.isDestroyed());
    };
    assert.equal(await run(remote, 'typeof window.devkitDesktop'), 'undefined');
    const originalUrl = remote.webContents.getURL();
    await edit();
    remote.webContents.reload();
    const popup = await note();
    await wait(() => run(popup, '!!document.querySelector(".confirm-dialog[open] footer")'));
    assert.equal(await run(popup, 'document.querySelector(".confirm-heading small").textContent'), new URL(url).host);
    assert.equal(await run(popup, 'document.querySelector(".confirm-dialog h2").textContent'), '刷新远程工作台？');
    assert.equal(await run(popup, 'document.activeElement.textContent'), '继续编辑');
    await fs.writeFile(path.join(output, 'remote-confirmation.png'), (await popup.webContents.capturePage()).toPNG());
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    assert.equal(await run(remote, 'document.activeElement === document.querySelector("input")'), true);
    await run(remote, 'document.querySelector("a").click()');
    const navigationPrompt = await note();
    await wait(() => navigationPrompt.isVisible());
    await wait(() => navigationPrompt.webContents.isFocused());
    app.quit();
    assert.equal(await run(navigationPrompt, 'document.querySelector(".confirm-dialog h2").textContent'), '离开远程工作台？');
    await wait(() => navigationPrompt.webContents.isFocused() && run(navigationPrompt, 'document.hasFocus()'));
    navigationPrompt.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(() => navigationPrompt.isDestroyed());
    assert.equal(remote.webContents.getURL(), originalUrl);
    assert.equal(await run(remote, 'document.activeElement === document.querySelector("input") && document.activeElement.value'), '保留草稿');
    await run(remote, 'document.querySelector("a").click()');
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    await run(remote, 'document.querySelector("a").click()');
    await choose('放弃更改并离开');
    await wait(() => !remote.isDestroyed() && remote.webContents.getURL() === url + '/next').catch(error => {
      throw new Error(`远程页面未继续跳转，实际地址为 ${remote.isDestroyed() ? '窗口已关闭' : remote.webContents.getURL()}`, { cause: error });
    });
    await wait(() => run(remote, '!!document.querySelector("input")'));
    await edit();
    await run(remote, 'location.replace("/replaced")');
    await choose('放弃更改并离开');
    await wait(() => remote.webContents.getURL() === url + '/replaced');
    assert.equal(remote.webContents.navigationHistory.getAllEntries().length, 2);
    await wait(() => run(remote, '!!document.querySelector("input")'));
    await edit();
    remote.webContents.reload();
    await note();
    app.quit();
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    await choose('放弃更改并刷新');
    await wait(() => run(remote, 'document.querySelector("input")?.value === ""'));
    // Quitting during a reload prompt must not close the window or keep
    // the next quit request waiting on the interrupted attempt.
    await edit();
    app.quit();
    const closingPrompt = await note();
    await wait(() => closingPrompt.isVisible());
    remote.webContents.reload();
    assert.equal(await run(closingPrompt, 'document.querySelector(".confirm-dialog h2").textContent'), '关闭远程工作台？');
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    assert.equal(await run(remote, 'document.activeElement === document.querySelector("input")'), true);
    console.log('Remote reload keeps the window open and permits a fresh quit with a new draft.');
    await run(remote, `window.attempts = 0;
      navigation.addEventListener('navigate', event => {
        if (event.destination.url.endsWith('/blocked') && ++window.attempts % 2 === 0) event.preventDefault();
      });
      location.replace('/blocked');`);
    await choose('放弃更改并离开');
    await wait(() => run(remote, 'window.attempts === 2'));
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    remote.webContents.reload();
    const afterCancel = await note();
    await wait(() => afterCancel.isVisible());
    assert.equal(await run(afterCancel, 'document.querySelector(".confirm-dialog h2").textContent'), '刷新远程工作台？');
    await choose('继续编辑');
    await run(remote, "location.replace('/blocked')");
    await choose('放弃更改并离开');
    await wait(() => run(remote, 'window.attempts === 4'));
    remote.close();
    const firstClose = await note();
    await wait(() => firstClose.isVisible() && firstClose.webContents.isFocused());
    remote.close();
    assert.equal(await note(), firstClose, '重复关闭时沿用当前确认窗口');
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    assert.equal(await run(remote, 'document.activeElement === document.querySelector("input")'), true);
    console.log('Blocked navigation cannot approve a later refresh or close. Escape and cancellation preserve the draft and focus.');
    remote.close();
    await choose('放弃更改并关闭');
    await wait(() => remote.isDestroyed());
    console.log('Remote reload, navigation and close preserve or discard drafts using the same trusted DevKit confirmation.');
  } finally {
    if (remote && !remote.isDestroyed()) remote.destroy();
    await new Promise(resolve => host.close(resolve));
    await run(window, preferences === null ? 'localStorage.removeItem("devkit:preferences")' :
      `localStorage.setItem("devkit:preferences", ${JSON.stringify(preferences)})`);
  }
}

module.exports = async function desktopMessages(window, installation, output) {
  const native = [dialog.showMessageBox, dialog.showMessageBoxSync, dialog.showErrorBox];
  const rejectNative = () => { throw new Error('业务确认使用了系统弹窗'); };
  dialog.showMessageBox = dialog.showMessageBoxSync = dialog.showErrorBox = rejectNative;
  try {
    await verifyRestore(window, installation, output);
    await verifyRemote(window, output);
  } finally {
    [dialog.showMessageBox, dialog.showMessageBoxSync, dialog.showErrorBox] = native;
  }
};

module.exports.verifyRestart = async function verifyRestart(window, installation) {
  const { restoreId } = require('./plugin-test-suite.cjs').desktop('catalog-samples');
  const configs = path.join(installation, 'configs');
  const panel = '.config-storage-dialog[open]', confirmation = '.confirm-dialog[open]';
  const previous = path.join(installation, 'process-before-restore');
  const source = path.join(installation, 'restore-source');
  const zip = path.join(installation, 'restart-configs.zip');
  const markerName = 'restore-smoke.txt';
  const previousId = await fs.readFile(previous, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const storage = async () => (await run(window, 'window.devkitProjects.request("storage")')).data;
  if (previousId) {
    assert.notEqual(String(process.pid), previousId);
    const { restoredConfig, pending, error } = await storage();
    assert.equal(error, '');
    assert.equal(pending, undefined);
    assert.equal(restoredConfig.filename, 'restart-configs.zip');
    assert.equal(await fs.readFile(path.join(configs, markerName), 'utf8'), 'restored configuration');
    assert.equal(await fs.readFile(path.join(restoredConfig.backup, markerName), 'utf8'), 'original configuration');
    await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('已恢复 restart-configs.zip')`));
    assert.ok((await run(window, `document.querySelector('${panel}').innerText`)).includes(restoredConfig.backup));
    assert.equal(await run(window, '!!document.querySelector(".close-choice[open]")'), false);
    assert.deepEqual(restoredConfig.pluginInventory.map(p=>p.id),[restoreId,'unknown-workspace']);
    assert.equal((await run(window, 'window.devkitPlugins.request("list")')).find(p => p.id === restoreId).status, 'available');
    await run(window, `document.querySelector('${panel} .config-plugin-toggle').click()`);
    const row = panel + ' [data-restore-plugin=' + restoreId + ']';
    await wait(() => run(window, `!!document.querySelector('${row} [data-plugin-source=offline]')`));
    assert.equal(await run(window, `!!document.querySelector('${panel} [data-issue=unknown] button')`),false);
    await run(window, `document.querySelector('${row} [data-plugin-source=catalog]').click()`);
    await wait(() => run(window, '!!document.querySelector(".official-plugin-page:not([hidden]) [data-plugin-id=' + restoreId + '][data-selected=true]")'));
    await run(window, 'document.querySelector("button.config-storage-trigger").click()');
    await wait(() => run(window, `!!document.querySelector('${panel} .config-plugin-toggle')`));
    await run(window, `document.querySelector('${panel} .config-plugin-toggle').click()`);
    await wait(() => run(window, `!!document.querySelector('${row} [data-plugin-source=offline]')`));
    await run(window, `document.querySelector('${row} [data-plugin-source=offline]').click()`);
    await wait(() => run(window, '!!document.querySelector(".official-plugin-page:not([hidden]) [data-offline=choose]")'));
    await run(window, 'document.querySelector("button.config-storage-trigger").click()');
    await wait(() => run(window, `!!document.querySelector('${panel} .config-plugin-toggle')`));
    await run(window, `document.querySelector('${panel} .config-plugin-toggle').click()`);
    await wait(() => run(window, `!!document.querySelector('${row} [data-plugin-source=lan]')`));
    await run(window, `document.querySelector('${row} [data-plugin-source=lan]').click()`);
    await wait(() => run(window, '!!document.querySelector(".official-plugin-page:not([hidden]) [data-lan=address]")'));
    assert.equal(await run(window, '!!document.querySelector("[data-lan=connected]")'), false);
    console.log('DevKit reopened automatically, displayed the restoration result and kept the original config.');
    return true;
  }

  const { saveConfigArchive } = await import('../server/config-archive.mjs');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, markerName), 'restored configuration');
  await fs.writeFile(path.join(configs, markerName), 'original configuration');
  await saveConfigArchive(source, zip, {list: () => [
    {id:restoreId,installedVersion:'1.0.0',status:'disabled'},
    {id:'unknown-workspace',installedVersion:'1.0.0',status:'enabled'},
  ]});
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [zip] });
  await run(window, 'window.devkitDesktop.closeSettings("set", "tray")');
  await run(window, 'document.querySelector(".overview-library-entry").click()');
  await wait(() => run(window, '!!document.querySelector(".home-catalog:not([inert]) .tool-card")'));
  await require('./navigation-helpers.cjs')(window).filterLibrary('离线二维码生成');
  await wait(() => run(window, '!!document.querySelector(".home-catalog .tool-card[data-motion-key=qr-code]")'));
  await run(window, "document.querySelector('button[aria-label=\"新建离线二维码生成任务\"]').click()");
  const editor = '.task-pane:not([hidden]) textarea';
  await wait(() => run(window, `!!document.querySelector('${editor}')`));
  await run(window, `document.querySelector('${editor}').focus()`);
  await window.webContents.insertText('保留的二维码草稿');
  const chooseRestore = async () => {
    await click(window, panel, '选择备份文件');
    await click(window, confirmation, '恢复并重启');
    await wait(() => run(window, `document.querySelector('${confirmation} h2')?.textContent === '有未保存的更改'`));
  };
  await run(window, 'document.querySelector(".config-storage-trigger").click()');
  await chooseRestore();
  await click(window, confirmation, '继续编辑');
  await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('已取消本次恢复操作')`));
  assert.equal((await storage()).pending, undefined);
  assert.equal(await run(window, `document.querySelector('${editor}').value`), '保留的二维码草稿');
  assert.equal(await fs.readFile(path.join(configs, markerName), 'utf8'), 'original configuration');

  await fs.writeFile(previous, String(process.pid));
  await chooseRestore();
  try { await click(window, confirmation, '放弃更改并恢复'); }
  catch (error) { if (!window.isDestroyed()) throw error; }
  return false;
};
