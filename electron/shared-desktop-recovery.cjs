const assert = require('node:assert/strict');

// Override only the current window's IPC endpoint. Removing the handler reconnects
// the renderer to the real manager registered on ipcMain by the desktop application.
module.exports = async function desktopRecovery(window, ids, results, wait) {
  const ops = ['db-workbench','containers','cron-jobs','env-vault','runbooks','audit-release','net-diag'];
  const collaboration = ['mock','transfer','whiteboard','relay'];
  const contents = window.webContents;
  contents.setBackgroundThrottling(false);
  window.showInactive();
  const js = script => contents.executeJavaScript(script, true);
  const pane = '.workspace-stage > .workspace:not([hidden])';
  window.setMinimumSize(360,580);
  for (const width of [1340,390]) {
    await require('./shared-viewport.cjs')(window,width);
    const home = new URL(contents.getURL());
    home.hash = '';
    home.search = '?desktop-check=' + width;
    await window.loadURL(home.href);
    await wait(window,'document.querySelector(".shared-sidebar-trigger")');
    for (const id of ids) {
      const channel = 'devkit:' + (ops.includes(id) ? 'ops' : collaboration.includes(id) ? 'collab' : id);
      const message = '本机数据读取中断 ' + id;
      const failed = [];
      const open = () => js('location.hash=' + JSON.stringify(id === 'relay' ? 'relay/services' : id));
      const reported = 'document.querySelector(' + JSON.stringify(pane) + ')?.innerText.includes(' + JSON.stringify(message) + ')';
      contents.ipc.handle(channel, (_event, module, action) => {
        failed.push(ops.includes(id) || collaboration.includes(id) ? action : module);
        return {error:message};
      });
      try {
        await open();
        await wait(window,reported);
      } catch (error) {
        const state = await js('({page:location.hash,hidden:document.hidden,text:document.querySelector(' + JSON.stringify(pane) + ')?.innerText.slice(0,700)})');
        throw new Error(id + ' IPC ' + JSON.stringify({failed,...state}), {cause:error});
      } finally {
        contents.ipc.removeHandler(channel);
      }
      const refresh = await js(`(() => {
        const buttons = document.querySelectorAll(${JSON.stringify(pane + ' button')});
        const retry = [...buttons].find(b => b.checkVisibility() && !b.disabled &&
          /刷新|重试|重新读取|重新加载/.test([b.textContent,b.title,b.getAttribute('aria-label')].join(' ')));
        retry?.click();
        return Boolean(retry);
      })()`);
      if (!refresh) {
        await js('location.hash=' + JSON.stringify(id === 'git' ? 'projects' : 'git'));
        await wait(window,'!(' + reported + ')');
        await open();
      }
      await wait(window,'!(' + reported + ') && document.querySelector(' + JSON.stringify(pane + ' h1') + ')');
      await wait(window,'![...document.querySelectorAll(' + JSON.stringify(pane + ' .loading-skeleton') + ')].some(e=>e.checkVisibility())');
      assert.ok(failed.length, 'IPC read missing for ' + id);
      results.push({role:'桌面主机',id,width,actions:[...new Set(failed)],recovery:refresh ? '刷新或重试' : '重新打开'});
    }
    console.log('桌面主机',width,'px',ids.length,'个栏目中断与恢复');
  }
};
