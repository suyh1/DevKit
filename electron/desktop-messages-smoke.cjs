const assert = require('node:assert/strict');
const { BrowserWindow, dialog } = require('electron');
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

async function verifyRestore(window, installation, output) {
  const folder = path.join(installation, 'restore-dialog-source');
  const zip = path.join(installation, 'DevKit-configs.zip');
  const { saveConfigArchive } = await import('../server/config-archive.mjs');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'example.txt'), '配置恢复确认用例');
  await saveConfigArchive(folder, zip);
  const badZip = path.join(installation, 'invalid-configs.zip');
  await fs.writeFile(badZip, '不是 ZIP');
  const originalOpen = dialog.showOpenDialog;
  const size = window.getSize(), minimum = window.getMinimumSize();
  const panel = '.config-storage-dialog[open]', confirmation = '.confirm-dialog[open]';
  try {
    window.setMinimumSize(360, 520);
    await run(window, 'document.querySelector("button.config-storage-trigger").click()');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [badZip] });
    await click(window, panel, '恢复 configs ZIP');
    await wait(() => run(window, `!!document.querySelector('${panel} .pc-inline-feedback')?.textContent.trim()`));
    assert.equal(await run(window, `!!document.querySelector('${confirmation}')`), false);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [zip] });
    for (const [width, theme] of [[1340, 'light'], [390, 'dark']]) {
      window.setContentSize(width, 780);
      await wait(() => run(window, `Math.abs(innerWidth - ${width}) <= 25`));
      await run(window, `document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      await click(window, panel, '恢复 configs ZIP');
      await wait(() => run(window, `document.querySelector('${confirmation} h2')?.textContent === '下次启动时恢复配置？'`));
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
        await wait(() => run(window, `document.activeElement === ${button(panel, '恢复 configs ZIP')}`));
        assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending, undefined);
      } else {
        await click(window, confirmation, '安排恢复');
        await wait(() => run(window, `document.querySelector('${panel}')?.innerText.includes('等待恢复 DevKit-configs.zip')`));
        assert.equal((await run(window, 'window.devkitProjects.request("storage")')).data.pending.filename, 'DevKit-configs.zip');
        await click(window, panel, '取消待恢复备份');
        await wait(async () => !(await run(window, 'window.devkitProjects.request("storage")')).data.pending);
      }
    }
    const staging = path.join(installation, 'configs', '.devkit-restore');
    assert.equal((await fs.readdir(staging)).some(name => name.startsWith('stage-')), false);
    await click(window, panel, '知道了');
    console.log('Configuration restore uses the themed confirmation at desktop and narrow widths, preserves paths and focus, and queues only after approval.');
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
      await wait(() => run(popup, '!!document.querySelector(".confirm-dialog[open] footer")'));
      assert.equal(await run(popup, 'typeof window.devkitDesktop'), 'undefined');
      assert.equal(await run(popup, 'document.documentElement.dataset.theme'), 'dark');
      try { await click(popup, '.confirm-dialog[open]', label); }
      catch (error) { if (!popup.isDestroyed()) throw error; }
      await wait(() => popup.isDestroyed());
    };
    assert.equal(await run(remote, 'typeof window.devkitDesktop'), 'undefined');
    await edit();
    remote.webContents.reload();
    const popup = await note();
    await wait(() => run(popup, '!!document.querySelector(".confirm-dialog[open] footer")'));
    await fs.writeFile(path.join(output, 'remote-confirmation.png'), (await popup.webContents.capturePage()).toPNG());
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    await run(remote, 'document.querySelector("a").click()');
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    await run(remote, 'document.querySelector("a").click()');
    await choose('放弃并继续');
    await wait(() => !remote.isDestroyed() && remote.webContents.getURL() === url + '/next').catch(error => {
      throw new Error(`远程页面未继续跳转，实际地址为 ${remote.isDestroyed() ? '窗口已关闭' : remote.webContents.getURL()}`, { cause: error });
    });
    await wait(() => run(remote, '!!document.querySelector("input")'));
    await edit();
    await run(remote, 'location.replace("/replaced")');
    await choose('放弃并继续');
    await wait(() => remote.webContents.getURL() === url + '/replaced');
    assert.equal(remote.webContents.navigationHistory.getAllEntries().length, 2);
    await wait(() => run(remote, '!!document.querySelector("input")'));
    await edit();
    remote.webContents.reload();
    await choose('放弃并继续');
    await wait(() => run(remote, 'document.querySelector("input")?.value === ""'));
    await edit();
    remote.close();
    await choose('继续编辑');
    assert.equal(await run(remote, 'document.querySelector("input").value'), '保留草稿');
    remote.close();
    await choose('放弃并继续');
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
