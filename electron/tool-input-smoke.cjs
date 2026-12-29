const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { clipboard, dialog } = require('electron');

module.exports = async function toolInputSmoke(window, output, { pane, run, click, fill, text, wait, open, close }) {
  const dropped = (selector, files) => run((selector, files) => {
    const transfer = new DataTransfer();
    for (const [name, content] of files) {
      transfer.items.add(new File([typeof content === 'string' ? content : new Uint8Array(content)], name));
    }
    const panel = document.querySelector(selector);
    (panel.querySelector('.cm-content') ?? panel).dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer,
    }));
  }, pane + selector, files);
  const choose = async label => {
    await wait('文件分配 · ' + label, () => run(label => {
      const dialog = document.querySelector('.confirm-dialog[open]:not([inert])');
      const button = [...(dialog?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === label);
      if (!button) return false;
      button.click();
      return true;
    }, label));
    await wait('文件分配已关闭', () => run(() => !document.querySelector('.confirm-dialog[open]')));
  };
  const undo = async () => {
    await run(s => [...document.querySelectorAll(s)].find(b => b.textContent.trim() === '撤销').click(), pane + '.rp-commands button');
  };
  const screenshot = async id => {
    await fs.writeFile(path.join(output, id + '.png'), (await window.webContents.capturePage()).toPNG());
  };
  const settle = () => run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  await open('diff');
  const pair = [['left.txt', 'A'], ['right.txt', [255, 254, 66, 0]]];
  await dropped('.input-card', pair);
  await wait('双输入预览', () => run(() => !!document.querySelector('.tool-file-assignment button')));
  await run(() => document.querySelector('.tool-file-assignment button').click());
  await choose('按此顺序导入');
  await wait('左右两份均已导入', async () => (await text('.input-card')).includes('right.txt') &&
    (await text('.target-card')).includes('left.txt') && (await text('.input-card .cm-content')) === 'B');
  assert.ok((await text('.input-card')).includes('UTF-16LE'));
  await dropped('.input-card', [['changed.txt', 'C'], ['invalid.bin', [0, 0, 1]]]);
  await choose('按此顺序导入');
  await wait('读取失败保留两侧及撤销位置', () => run(() => [...document.querySelectorAll('.app-toast')]
    .some(item => item.textContent.includes('invalid.bin'))));
  assert.equal(await text('.input-card .cm-content'), 'B');
  assert.equal(await text('.target-card .cm-content'), 'A');
  await undo();
  await wait('一次撤销同时移除两份文件', () => run(s => !document.querySelector(s), pane + '.doc-filename'));
  await close();

  await open('xml');
  await dropped('.input-card', [['a.xml', '<a/>'], ['b.xml', '<b/>']]);
  await wait('单输入选择文件', () => run(() => !!document.querySelector('.tool-file-assignment select')));
  await run(() => {
    const select = document.querySelector('.tool-file-assignment select');
    select.value = '1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await choose('导入所选文件');
  await wait('单输入仅导入选择项', async () => (await text('.input-card')).includes('b.xml'));
  await clipboard.writeText('<pasted/>');
  await click('button[aria-label="粘贴输入内容"]');
  await wait('整份粘贴不沿用原文件', async () => (await text('.input-card')).includes('剪贴板') &&
    !(await text('.input-card')).includes('b.xml'));
  await undo();
  await wait('撤销后恢复文件和编码', async () => (await text('.input-card')).includes('b.xml') &&
    (await text('.input-card')).includes('UTF-8'));
  await run(s => document.querySelector(s).focus(), pane + '.input-card .cm-content');
  await window.webContents.insertText(' ');
  await wait('局部编辑保留文件来源', async () => (await text('.input-card')).includes('源自 b.xml · 已修改'));
  await close();

  await open('csv-health');
  await dropped('.input-card', [['orders.csv', 'id,note\r\n001,"first\nsecond"\r\n002,']]);
  await wait('导入带换行的记录', async () => (await text('.rp-files')).includes('orders.csv'));
  await click('.run-button');
  await wait('第 3 条记录定位原文第 4 行', async () => (await text('.rp-correction')).includes('第 4 行'));
  await fill('.rp-correction label:nth-child(2) input', 'fixed');
  await click('.rp-correction button[type=submit]');
  await wait('零问题可继续另存', async () => (await text('.rp-pass')).includes('通过') &&
    (await text('.rp-health')).includes('另存修正版 CSV'));
  const original = dialog.showSaveDialog;
  try {
    const dest = path.join(output, 'checked.csv');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: dest });
    await run(s => [...document.querySelectorAll(s)].find(button => button.textContent.includes('另存修正版')).click(), pane + '.rp-health button');
    await wait('修正版保留原记录内换行', async () => (await fs.readFile(dest, 'utf8').catch(() => '')) === 'id,note\r\n001,"first\nsecond"\r\n002,fixed');
  } finally { dialog.showSaveDialog = original; }
  await close();

  const size = window.getContentSize(), minimum = window.getMinimumSize();
  try {
    window.setMinimumSize(300, 600);
    for (const width of [390, 320]) {
      window.setContentSize(width, 844);
      await wait('调整窄屏宽度', () => run(width => Math.abs(innerWidth - width) < 3, width));
      await open('cookie-context');
      await settle();
      assert.equal(await run(s => document.querySelector(s).value, pane + '[aria-label="请求地址"]'), '');
      assert.ok(await run(s => {
        const rect = document.querySelector(s).getBoundingClientRect();
        return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      }, pane + '.rp-shortcuts button:last-child'));
      await screenshot('cookie-' + width);
      await close();
      await open('color-mix');
      await settle();
      await click('.color-mix-band button:nth-child(3)');
      const current = await text('.color-mixed[data-current=true] code');
      await click('[aria-label="交换并保持混合结果"]');
      await wait('20% 交换为 80%', () => run(s => document.querySelector(s).value === '80', pane + '[aria-label="混色比例"]'));
      assert.equal(await text('.color-mixed[data-current=true] code'), current);
      await click('[aria-label="交换并保持比例"]');
      assert.equal(await run(s => document.querySelector(s).value, pane + '[aria-label="混色比例"]'), '80');
      assert.ok(await run(s => {
        const axis = document.querySelector(s);
        return axis.scrollWidth <= axis.clientWidth + 1 && [...axis.querySelectorAll('button,input[type=range]')].every(el => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.width > 0;
        });
      }, pane + '.color-axis'));
      await screenshot('color-mix-' + width);
      await close();
    }
  } finally {
    window.setMinimumSize(...minimum);
    window.setContentSize(...size);
    await settle();
  }
  console.log('Tool input provenance, atomic file assignment, multiline CSV correction, narrow Cookie and color steps passed.');
};
