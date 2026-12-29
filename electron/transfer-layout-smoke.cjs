const { BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// Verify the standalone entry, including its own stylesheet order, without
// opening a port, granting file access or transferring fixture files.
module.exports = async function checkTransferLayout(dist) {
  const isolated = session.fromPartition('transfer-layout');
  const page = new BrowserWindow({
    show: false, frame: false, width: 320, height: 680, useContentSize: true,
    webPreferences: { session: isolated, backgroundThrottling: false, sandbox: true },
  });
  const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const direct = {
    id: 'sample', kind: 'file', name: 'sample.txt', size: 32, sender: '测试设备',
    locked: true, direct: true, expires: Date.now() + 600000,
  };
  let claims = 0;
  isolated.protocol.handle('https', async request => {
    const { host, pathname } = new URL(request.url);
    if (host !== 'transfer.invalid') return new Response(null, { status: 403 });
    if (pathname === '/api/transfer/list') return Response.json({ version: '1', items: [direct] });
    if (pathname === '/api/transfer/unlock') return Response.json({ ticket: 'sample' });
    if (pathname === '/api/transfer/claim') claims++;
    if (pathname === '/api/transfer/themes') return Response.json([]);
    if (!/^\/(?:transfer\.html|assets\/[\w.-]+\.(?:js|css))$/.test(pathname)) return new Response(null, { status: 404 });
    return new Response(await fs.readFile(path.join(dist, pathname.slice(1))), {
      headers: { 'Content-Type': mime[path.extname(pathname)] },
    });
  });
  try {
    await page.loadURL('https://transfer.invalid/transfer.html');
    const focus = await page.webContents.executeJavaScript(`(async () => {
      const one = selector => document.querySelector(selector);
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      const ready = async test => {
        for (let i = 0; i < 120; i++) {
          if (test()) return;
          await tick();
        }
        throw Error('等待快传界面超时 ' + test);
      };
      const action = () => one('.collab-actions button');
      await ready(action);
      const results = [];
      for (const move of [false, true]) {
        action().focus();
        action().click();
        await ready(() => one('.transfer-unlock input'));
        const field = one('.transfer-unlock input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'example');
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
        field.form.requestSubmit();
        await ready(() => action().textContent.includes('保存直传文件') && !action().disabled);
        await tick();
        let cancel;
        window.showSaveFilePicker = () => new Promise((_, reject) => {
          cancel = () => reject(new DOMException('取消', 'AbortError'));
        });
        action().focus();
        action().click();
        await ready(() => cancel && action().disabled);
        const search = one('[aria-label="搜索收件内容"]');
        if (move) search.focus();
        cancel();
        await ready(() => one('.transfer-outcome')?.textContent.includes('已取消取件'));
        await tick();
        results.push(document.activeElement === (move ? search : action()));
      }
      return results;
    })()`);
    assert.deepEqual(focus, [true, true], '取消后焦点回到原条目，已转到搜索时不抢焦点');
    assert.equal(claims, 0, '取消另存时不能开始接收');
    const result = await page.webContents.executeJavaScript(`(async () => {
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      const one = selector => document.querySelector(selector);
      await document.fonts.ready;
      for (let i=0; i<60 && !one('.transfer-switch'); i++) await tick();
      one('.transfer-switch button:nth-child(2)').click();
      await tick();
      const send = one('.transfer-submit button');
      const top = send.getBoundingClientRect().top;
      const data = new DataTransfer();
      for (let i=0; i<95; i++) data.items.add(new File(['x'], '本机交付文件'.repeat(12)+i+'.zip'));
      const input = one('.collab-compose input[type=file]');
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles:true }));
      await tick();
      const box = send.getBoundingClientRect();
      return {
        host: one('.transfer-link-host bdi')?.textContent,
        storage: /主机暂存.*在线直传.*当前设备/.test(one('.transfer-link-storage')?.textContent),
        onScreen: box.top >= 0 && box.bottom <= innerHeight && box.height >= 40,
        stable: Math.abs(box.top-top) < 1,
        hit: send.contains(document.elementFromPoint(box.left+box.width/2, box.top+box.height/2)),
        range: one('.send-summary').textContent.includes('一次发送所有页'),
        count: document.querySelectorAll('.collab-pending > div').length,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
    assert.deepEqual(result, { host: 'transfer.invalid', storage: true, onScreen: true, stable: true, hit: true, range: true, count: 30, fits: true });
  } finally {
    page.destroy();
    isolated.protocol.unhandle('https');
  }
};
