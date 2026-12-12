const assert = require('node:assert/strict');
const { rootCertificates } = require('node:tls');
const { nativeImage } = require('electron');
async function fixture(id) {
  if (id === 'sqlite-inspect') {
    const { DatabaseSync } = require('node:sqlite');
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'devkit-ui-sqlite-'));
    const file = path.join(dir, 'sample.sqlite');
    try {
      const db = new DatabaseSync(file);
      try {
        db.exec(`CREATE TABLE inventory(id INTEGER PRIMARY KEY, price INTEGER,
          gross INTEGER AS (price * 2) VIRTUAL, name TEXT);
          INSERT INTO inventory(price,name) VALUES(42,'widget');
          ALTER TABLE inventory ADD COLUMN flag INTEGER DEFAULT 3;`);
      }
      finally { db.close(); }
      return ['sample.sqlite', await fs.readFile(file), 'inventory'];
    } finally { await fs.unlink(file); await fs.rmdir(dir); }
  }
  if (id === 'font-inspect') {
    const path = require('node:path');
    const [font, family] = process.platform === 'win32'
      ? [path.join(process.env.SystemRoot, 'Fonts', 'arial.ttf'), 'Arial']
      : process.platform === 'darwin' ? ['/System/Library/Fonts/Supplemental/Arial.ttf', 'Arial']
      : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'DejaVu Sans'];
    return ['sample.ttf', await require('node:fs/promises').readFile(font), family];
  }
  if (id === 'cert-inspect') return ['issuer.pem', Buffer.from(rootCertificates[0]), 'SHA-256'];
  if (id === 'parquet-view' || id === 'excel-inspect') {
    const name = id === 'excel-inspect' ? 'orders.xlsx' : 'orders.parquet';
    const file = require('node:path').join(__dirname,'fixtures', name);
    return [name, await require('node:fs/promises').readFile(file), id === 'excel-inspect' ? 'A2*B2' : '2 行'];
  }
  if (['jar-inspect', 'zip-inventory'].includes(id)) {
    const Zip = require('jszip'),
      zip = new Zip();
    zip.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\r\nMain-Class: demo.Main\r\n');
    zip.file('lib/a.jar', '');
    zip.file('a/main.txt', 'left');
    zip.file('b/main.txt', 'right');
    return [
      'demo.' + (id === 'jar-inspect' ? 'jar' : 'zip'),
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
      'vision-sim': '仿真视图 · ',
      'file-signature': 'image/png',
      'pixel-diff': '0 个不同像素',
      'image-compress': 'quality-',
      'favicon-kit': 'site-icons.zip',
    }[id],
  ];
}
module.exports = async (window, pane, id, beforeRun) => {
  const [name, bytes, expected] = await fixture(id),
    selector = pane + ' > [data-file-tool]';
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
        if (id === 'pixel-diff') {
          const compare = new DataTransfer();
          compare.items.add(new File([bytes], 'second.png', { type: 'image/png' }));
          inputs[1].closest('label').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: compare }));
        }
      }).toString() +
      ')(' +
      [selector, Buffer.from(bytes).toString('base64'), name, id].map(JSON.stringify).join(',') +
      ')',
    true,
  );
  const js = (code) => window.webContents.executeJavaScript(code, true),
    root = 'document.querySelector(' + JSON.stringify(selector) + ')';
  if (id === 'pixel-diff') {
    const files = await js('[...' + root + '.querySelectorAll(".file-source .file-name")].map(el => el.title)');
    assert.deepEqual(files, [name, 'second.png']);
  }
  await beforeRun?.();
  await js(root + ".querySelector('.file-run-actions .run-button').click()");
  for (let i = 0; i < 220; i++) {
    const text = await js(root + '.innerText');
    if (text.includes(expected)) {
      // Released viewers predate logical column support. Exercise the
      // regression against the selected development package in the real worker.
      if (id === 'sqlite-inspect' && process.env.DEVKIT_DEV_SESSION) {
        const rows = await js('[...' + root + '.querySelectorAll("section[aria-label=行数据] tr")].map(row=>[...row.cells].map(cell=>cell.textContent))');
        assert.deepEqual(rows, [['id', 'price', 'gross', 'name', 'flag'], ['1', '42', '84', 'widget', '3']]);
        const file = await require('./smoke-ipc.cjs').saveCase(window, 'sqlite', () =>
          js('[...' + root + '.querySelectorAll("button")].find(b=>b.textContent==="下载结果").click()'));
        const csv = await require('node:fs/promises').readFile(file, 'utf8');
        assert.equal(csv.trim().replace(/\r\n/g, '\n'), 'id,price,gross,name,flag\n1,42,84,widget,3');
      }
      if (id === 'font-inspect' && !await js(root + '.querySelector(".font-preview-waterfall") !== null')) {
        await new Promise(resolve => setTimeout(resolve, 60));
        continue;
      }
      if (['favicon-kit', 'pixel-diff', 'image-compress'].includes(id)) {
        const { dialog } = require('electron');
        const fs = require('node:fs/promises'), path = require('node:path');
        const folder = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'devkit-image-export-'));
        const filePath = path.join(folder, 'export');
        const previous = dialog.showSaveDialog;
        let name, bytes;
        try {
          dialog.showSaveDialog = async (_, options) => {
            name = options.defaultPath;
            return { canceled: false, filePath };
          };
          await js('[...' + root + '.querySelectorAll("button")].find(b=>b.textContent==="下载结果" || b.textContent==="下载图标 ZIP").click()');
          for (let retry = 0; retry < 100; retry++) {
            try { bytes = await fs.readFile(filePath); break; }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          assert.ok(bytes?.length, id + ' did not write an image');
        } finally {
          dialog.showSaveDialog = previous;
          await fs.rm(filePath, { force:true });
          await fs.rmdir(folder);
        }
        if (id === 'favicon-kit') {
          const archive = await require('jszip').loadAsync(bytes),
            icon = await archive.file('favicon.ico').async('nodebuffer');
          assert.equal(icon.readUInt16LE(2), 1);
          assert.equal(icon.readUInt16LE(4), 3);
          for (const [i, size] of [16, 32, 48].entries()) {
            assert.equal(icon[6 + i * 16], size);
            assert.equal(icon.readUInt32BE(icon.readUInt32LE(18 + i * 16)), 0x89504e47);
          }
          const manifest = JSON.parse(await archive.file('site.webmanifest').async('string'));
          for (const entry of manifest.icons) assert.ok(archive.file(entry.src));
        } else if (id === 'pixel-diff') assert.equal(bytes.readUInt32BE(0), 0x89504e47);
        else {
          assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
          assert.equal(name, 'quality-80.webp');
        }
      }
      return;
    }
    const error = await js(root + ".querySelector('[role=alert]')?.innerText");
    if (error) throw Error(id + ': ' + error);
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.fail(id + ' 未得到预期产物 ' + expected);
};
