const assert = require('node:assert/strict');
const { rootCertificates } = require('node:tls');
const { nativeImage } = require('electron');
async function fixture(id) {
  if (id === 'cert-inspect') return ['issuer.pem', Buffer.from(rootCertificates[0]), 'SHA-256'];
  if (id === 'zip-inventory') {
    const Zip = require('jszip'),
      zip = new Zip();
    zip.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\r\nMain-Class: demo.Main\r\n');
    zip.file('lib/a.jar', '');
    zip.file('a/main.txt', 'left');
    zip.file('b/main.txt', 'right');
    return [
      'demo.zip',
      await zip.generateAsync({ type: 'nodebuffer' }),
      'main.txt',
    ];
  }
  if (id === 'encoding-repair') return ['chinese.txt', Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), '中文'];
  const png = nativeImage
    .createFromBitmap(Buffer.from([0x10, 0x20, 0x40, 0xff]), { width: 1, height: 1 })
    .toPNG();
  return [
    'image.png',
    png,
    {
      'binary-struct': 'PNG 图像 (1×1)',
      'vision-sim': '导出仿真图 PNG',
      'file-signature': 'image/png',
    }[id],
  ];
}
module.exports = async (window, pane, id, beforeRun) => {
  const [name, bytes, expected] = await fixture(id);
  if (!expected) return require('./plugin-test-suite.cjs')('analysis-file-smoke')(window,pane,id,beforeRun,require('./smoke-ipc.cjs').saveCase);
  const selector = pane + ' > [data-file-tool]';
  assert.ok(expected, id + ' 缺少文件回归用例');
  await window.webContents.executeJavaScript(
    '(' +
      ((selector, b64, name, id) => {
        const root = document.querySelector(selector),
          inputs = root.querySelectorAll('input[type=file]');
        const dt = new DataTransfer();
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        dt.items.add(new File([bytes], name, { type: name.endsWith('.png') ? 'image/png' : '' }));
        inputs[0].files = dt.files;
        inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
      }).toString() +
      ')(' +
      [selector, Buffer.from(bytes).toString('base64'), name, id].map(JSON.stringify).join(',') +
      ')',
    true,
  );
  const js = (code) => window.webContents.executeJavaScript(code, true),
    root = 'document.querySelector(' + JSON.stringify(selector) + ')';
  await beforeRun?.();
  await js(root + ".querySelector('.file-run-actions .run-button').click()");
  for (let i = 0; i < 220; i++) {
    const text = await js(root + '.innerText');
    if (text.includes(expected)) {
      if (id === 'vision-sim') {
        const stage = root + ".querySelector('.vision-boundary')";
        if (!await js('!!' + stage)) {
          await new Promise((resolve) => setTimeout(resolve, 60));
          continue;
        }
        await js(stage + ".dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight',bubbles:true}))");
        assert.equal(await js(stage + ".getAttribute('aria-valuenow')"), '51');
        await js(root + ".querySelector('button[value=heatmap]').click()");
        for (let n = 0; n < 200; n++) {
          if (await js(stage + " && " + root + ".innerText.includes('导出热图 PNG')")) break;
          await new Promise((r) => setTimeout(r, 60));
        }
        assert.ok(await js(root + ".innerText.includes('vision-heatmap.png')"));
        assert.equal(await js(stage + ".getAttribute('aria-valuenow')"), '51');
      }
      return;
    }
    const error = await js(root + ".querySelector('[role=alert]')?.innerText");
    if (error) throw Error(id + ': ' + error);
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.fail(id + ' 未得到预期产物 ' + expected);
};
