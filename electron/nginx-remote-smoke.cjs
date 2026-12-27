const { BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs/promises');

module.exports = async function remoteNginx(window, output) {
  const { emptySharingServices } = await import('../shared/sharing.mjs');
  const services = emptySharingServices();
  services.nginx = { enabled: true, edit: true, control: false };
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const desktop = (code) => window.webContents.executeJavaScript(code, true);
  const started = await desktop(
    `window.devkitProjects.request('start',${JSON.stringify({ host: '127.0.0.1', port, services, password: 'local-nginx-smoke' })})`,
  );
  assert.ok(!started.error, started.error);
  const open = () => desktop(`window.devkitDesktop.openLanHost('${origin}','nginx')`);
  const targets = () => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL() === origin + '/#nginx');
  let remote;
  try {
    assert.deepEqual(await open(), {});
    remote = targets()[0];
    assert.ok(remote);
    assert.ok(remote.getTitle().startsWith('远程 · 127.0.0.1 · Nginx 配置') && remote.getTitle().endsWith(String(port)));
    const js = (code) => remote.webContents.executeJavaScript(code, true);
    const wait = async (expression) => {
      for (let i = 0; i < 150; i++) {
        if (await js(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      throw new Error('Remote Nginx condition failed ' + expression + ' · ' + (await js('document.body.innerText.slice(0,280)')));
    };
    remote.webContents.setBackgroundThrottling(false);
    assert.equal(await js('typeof window.devkitDesktop'), 'undefined');
    await wait('!!document.querySelector(".portal-login input[type=password]")');
    await js(`{const p=document.querySelector(".portal-login input[type=password]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(p,'local-nginx-smoke');
      p.dispatchEvent(new Event('input',{bubbles:true}))}`);
    await wait('!!document.querySelector(".portal-login .run-button:enabled")');
    await js('document.querySelector(".portal-login .run-button").click()');
    await wait('!!document.querySelector(".ng-source .cm-content[contenteditable=true]")');
    assert.ok(await js('document.querySelector(".ng-toolbar .run-button").disabled'));
    await js('document.querySelector(".ng-source .cm-content").focus()');
    await remote.webContents.insertText('# gateway-only ');
    await wait('!!document.querySelector(".ng-draft-chip")');
    assert.ok(
      await js('[...document.querySelectorAll(".ng-toolbar button")].find(b=>b.textContent.includes("检查配置")).disabled'),
    );
    const selection = () => js('getSelection()?.anchorOffset');
    const before = await selection();
    assert.deepEqual(await open(), {});
    assert.deepEqual(
      targets().map((w) => w.id),
      [remote.id],
    );
    assert.equal(await selection(), before);
    assert.equal(await js('document.querySelector(".ng-source").innerText.includes("gateway-only")'), true);
    assert.equal(await desktop('!!document.querySelector(".ng-draft-chip")'), false);
    for (const width of [1240, 480]) {
      remote.setSize(width, 820);
      await wait(
        width < 500
          ? 'innerWidth < 500 && !!document.querySelector(".ng-browse-instances")'
          : 'innerWidth > 1100 && !!document.querySelector(".ng-instances")',
      );
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      assert.ok(
        await js(
          'document.documentElement.scrollWidth <= innerWidth && document.querySelector(".ng-detail").getBoundingClientRect().right <= innerWidth+1',
        ),
      );
      await fs.writeFile(path.join(output, 'nginx-remote-' + width + '.png'), (await remote.webContents.capturePage()).toPNG());
    }
    console.log(
      'Remote Nginx title, port, window reuse, cursor, independent draft, edit-only grant and narrow directory passed.',
    );
  } finally {
    remote?.destroy();
    await desktop("window.devkitProjects.request('stop')");
  }
};
