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
  isolated.protocol.handle('https', async request => {
    const { host, pathname } = new URL(request.url);
    if (host !== 'transfer.invalid') return new Response(null, { status: 403 });
    if (pathname === '/api/transfer/list') return Response.json({ version: '1', items: [] });
    if (pathname === '/api/transfer/themes') return Response.json([]);
    if (!/^\/(?:transfer\.html|assets\/[\w.-]+\.(?:js|css))$/.test(pathname)) return new Response(null, { status: 404 });
    return new Response(await fs.readFile(path.join(dist, pathname.slice(1))), {
      headers: { 'Content-Type': mime[path.extname(pathname)] },
    });
  });
  try {
    await page.loadURL('https://transfer.invalid/transfer.html');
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
        onScreen: box.top >= 0 && box.bottom <= innerHeight && box.height >= 40,
        stable: Math.abs(box.top-top) < 1,
        hit: send.contains(document.elementFromPoint(box.left+box.width/2, box.top+box.height/2)),
        range: one('.send-summary').textContent.includes('一次发送所有页'),
        count: document.querySelectorAll('.collab-pending > div').length,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
    assert.deepEqual(result, { onScreen: true, stable: true, hit: true, range: true, count: 30, fits: true });
  } finally {
    page.destroy();
    isolated.protocol.unhandle('https');
  }
};
