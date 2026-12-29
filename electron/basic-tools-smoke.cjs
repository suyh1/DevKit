const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { clipboard, dialog, nativeImage } = require('electron');
const jsQR = require('jsqr');

function controls(window) {
  const pane = '.task-pane:not([hidden]) ';
  const run = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true);
  const text = selector => run(s => document.querySelector(s)?.innerText ?? '', pane + selector);
  const click = selector => run(s => document.querySelector(s).click(), pane + selector);
  const fill = (selector, value) => run((s, value) => {
    const el = document.querySelector(s);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, pane + selector, value);
  async function wait(label, predicate) {
    for (let i = 0; i < 150; i++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(label + ' · ' + await text('h1') + ' · ' + await text('.task-error'));
  }
  return { pane, run, text, click, fill, wait };
}

async function live(window, id, output) {
  const { pane, run, click, fill, text, wait } = controls(window);
  const visualCss = () => run(s => [...document.querySelectorAll(s)].map(line => line.textContent).join('\n'), pane + '.visual-source .cm-line');
  const choose = (selector, value) => run((selector, value) => {
    const field = document.querySelector(selector);
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }, pane + selector, value);
  if (id === 'screen-capture') {
    // Switching modes must never initiate capture.
    for (const [mode, hint] of [['scroll', '截下一段'], ['region', '单击高亮窗口']]) {
      await click('.capture-actions button[value="' + mode + '"]');
      await wait('切换截图方式', async () => (await text('.capture-hint')).includes(hint));
    }
    assert.equal(await run(s => document.querySelector(s)?.hidden, pane + '.capture-stage canvas'), true);
  } else if (id === 'qr-code') {
    const payload = 'https://example.org/?名称=你好&emoji=😄';
    await fill('textarea', payload);
    await click('.field-level [value=H]');
    await click('.field-size [value="512"]');
    await wait('二维码像素尺寸', () => run(s => document.querySelector(s)?.width === 512, pane + 'canvas'));
    const pngPath = path.join(output, 'basic-tools-qr.png');
    await fs.promises.rm(pngPath, { force: true });
    const previous = dialog.showSaveDialog;
    let suggestedName;
    try {
      dialog.showSaveDialog = async (_, options) => {
        suggestedName = options.defaultPath;
        return { canceled: false, filePath: pngPath };
      };
      await click('button[aria-label="保存二维码 PNG"]');
      await wait('保存二维码 PNG', () => fs.existsSync(pngPath));
      assert.equal(suggestedName, 'devkit-qr.png');
    } finally {
      dialog.showSaveDialog = previous;
    }
    const png = nativeImage.createFromPath(pngPath);
    assert.deepEqual(png.getSize(), { width: 512, height: 512 });
    const decoded = jsQR(new Uint8ClampedArray(png.toBitmap()), 512, 512);
    assert.equal(decoded?.data, payload);
    await fill('textarea', '文'.repeat(3000));
    await wait('二维码容量提示', async () => (await text('.visual-preview')).includes('缩短文本'));
    assert.equal(await run(s => !!document.querySelector(s), pane + 'canvas'), false);
  } else if (id === 'css-motion-shadow') {
    await choose('select[aria-label="动效预设"]', '1');
    await wait('选择曲线', async () => (await visualCss()).includes('cubic-bezier(0.4, 0, 0.2, 1)'));
    await fill('.ms-point-fields input[aria-label="X1"]', '0.45');
    await wait('编辑控制点', async () => (await visualCss()).includes('cubic-bezier(0.45, 0, 0.2, 1)'));
    await click('.ms-toolbar button[value=shadow]');
    await choose('select[aria-label="阴影预设"]', '1');
    await wait('三层阴影', () => run(s => document.querySelectorAll(s).length === 3, pane + '.ms-layer-card'));
    await click('.ms-layer-card:last-child .ms-remove');
    await wait('删除阴影层', () => run(s => document.querySelectorAll(s).length === 2, pane + '.ms-layer-card'));
    for (let count = 3; count <= 6; count++) {
      await click('.ms-layers .ms-add');
      await wait('新增第 ' + count + ' 层', () => run(s => document.querySelectorAll(s).length, pane + '.ms-layer-card').then(total => total === count));
    }
    await click('button[aria-label="显示图层滑杆"]');
    const endLayer = '.ms-layer-card:last-child .ms-layer-fields input[type=range]';
    await fill(endLayer, '23');
    await wait('第六层可编辑', async () => (await visualCss()).includes('23px'));
    await click('.visual-copy');
    const displayed = await visualCss();
    assert.match(displayed, /box-shadow/);
    assert.equal(displayed.split('rgba(').length - 1, 6);
    await wait('复制当前阴影 CSS', async () => (await clipboard.readText()).replace(/\r\n/g, '\n') === displayed);
    await choose('select[aria-label="阴影预设"]', '4');
    await wait('四层阴影', async () => (await visualCss()).split('rgba(').length === 5);
    await click('.ms-layer-card:last-child .ms-remove');
    await wait('移除末层后合成与代码一致', async () => {
      const css = await visualCss();
      return css.split('rgba(').length === 4 && await run((selector, css) => {
        const card = document.querySelector(selector);
        const expected = card.cloneNode();
        expected.style.cssText = css;
        return expected.style.boxShadow === card.style.boxShadow;
      }, pane + '.ms-shadow-card', css);
    });
  } else {
    await fill('.field-width input', '190');
    await wait('容器实时换行', () => run(s => {
      const el = document.querySelector(s); return el.children[1].offsetTop > el.children[0].offsetTop;
    }, pane + '.flex-stage'));
    await wait('CSS 高亮容器宽度', () => run(s => document.querySelector(s)?.textContent.includes('width: 190px;'), pane + '.visual-source .cm-related-line'));
    await click('.visual-copy');
    await wait('复制 Flex CSS', async () => (await clipboard.readText()).replace(/\r\n/g, '\n') === await visualCss());
    const css = await clipboard.readText();
    assert.ok(css.includes('width: 190px;'));
    assert.equal(await run((s, css) => {
      const original = document.querySelector(s), other = original.cloneNode(true);
      other.removeAttribute('style');
      other.style.cssText = css.slice(css.indexOf('{') + 1, css.lastIndexOf('}'));
      original.after(other);
      const positions = box => {
        const bounds = box.getBoundingClientRect();
        return [...box.children].map(child => {
          const rect = child.getBoundingClientRect();
          return [rect.left - bounds.left, rect.top - bounds.top, rect.width, rect.height];
        });
      };
      const same = JSON.stringify(positions(original)) === JSON.stringify(positions(other));
      other.remove(); return same;
    }, pane + '.flex-stage', css), true);
    await choose('select[aria-label="主轴方向"]', 'row-reverse');
    await click('.flex-workbench button[value=compare]');
    await wait('三组容器', () => run(s => document.querySelectorAll(s).length === 3, pane + '.flex-frame'));
    await click('.flex-frame:nth-child(2) .flex-line-count button');
    await wait('反向两行排列', () => run(s => {
      const box = document.querySelector(s);
      const [a, b, c] = box.children;
      return box.offsetWidth === 224 && box.offsetHeight === 280 && b.offsetLeft < a.offsetLeft &&
        b.offsetTop + b.offsetHeight / 2 === a.offsetTop + a.offsetHeight / 2 && c.offsetTop > a.offsetTop + a.offsetHeight;
    }, pane + '.flex-frame[data-current=true] .flex-stage'));
    await click('.visual-copy');
    await wait('复制当前尺寸', async () => {
      const css = (await clipboard.readText()).replace(/\r\n/g, '\n');
      return css.includes('width: 224px;') && css.includes('height: 280px;') &&
        css.includes('flex-direction: row-reverse;') && css === await visualCss();
    });
  }
}

async function basicTools(window, output) {
  window.webContents.setBackgroundThrottling(false);
  window.show(); window.focus(); window.webContents.focus();
  const { catalog, openTool } = require('./navigation-helpers.cjs')(window);
  const entries = await catalog();
  const { pane, run, text, click, fill, wait } = controls(window);
  const open = async id => { await openTool(entries.find(entry => entry.id === id).name); };
  const close = () => run(() => document.querySelector('.task-tab.selected .tab-close').click());
  await require('./tool-input-smoke.cjs')(window, output, { pane, run, text, click, fill, wait, open, close });
  const mode = value => click('.field-mode button[value="' + value + '"]');
  async function drop(side, name, content) {
    await run((s, name, content) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], name));
      const panel = document.querySelector(s);
      (panel.querySelector('.cm-content') ?? panel).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, pane + side, name, content);
    await wait('导入文件 ' + name, async () => (await text(side)).includes(name));
  }
  async function result() {
    await click('.run-button');
    await wait('Worker 成功返回', () => run(s => !!document.querySelector(s), pane + '.status-success'));
    await clipboard.writeText('等待复制结果');
    await click('button[aria-label="复制结果"]');
    await wait('复制到剪贴板', async () => await clipboard.readText() !== '等待复制结果');
    return (await clipboard.readText()).replace(/\r\n/g, '\n');
  }
  await open('diff');
  await mode('json');
  await drop('.input-card', 'before.json', '{"a":1}');
  await drop('.target-card', 'after.json', '{"a":1,"b":2}');
  assert.ok((await result()).includes('added'));
  await click('.dc-head button[aria-label="编辑修改后文本"]');
  await drop('.target-card', 'revision.json', '{"a":1,"c":3}');
  assert.ok((await text('.input-card')).includes('before.json'));
  await run(s => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([0, 9, 8])], 'binary.bin'));
    document.querySelector(s + ' .cm-content').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, pane + '.target-card');
  await wait('无效文件提示', () => run(() => [...document.querySelectorAll('.app-toast')].some(el => el.textContent.includes('二进制'))));
  assert.ok((await text('.target-card')).includes('revision.json'));
  assert.equal(await text('.target-card .cm-content'), '{"a":1,"c":3}', 'rejected file must leave the previous text untouched');
  assert.equal(JSON.parse(await result())[0].path, '$["c"]');
  await run(s => [...document.querySelectorAll(s)].find(b => b.textContent.includes('交换')).click(), pane + '.rp-commands button');
  await wait('交换后原始文件成为修改后文本', async () => (await text('.dc-head header:last-child')).includes('before.json'));
  assert.ok((await result()).includes('removed'));
  await close();

  await open('json-schema');
  await drop('.input-card', 'sample.json', '[{"count":1},{"count":2}]');
  await result();
  await click('.doc-settings button[value=validate]');
  assert.equal(await result(), '校验通过');
  await drop('.input-card', 'invalid.json', '[{"count":1},{"count":"two"}]');
  assert.match(await result(), /1\/count/);
  await close();

  await open('regex');
  await mode('replace');
  await fill('.field-pattern input', '(?<姓>[^,]+),(.+)');
  await fill('.field-replacement input', '$2 $<姓>');
  await drop('.input-card', 'names.txt', '张,三');
  assert.equal(await result(), '三 张');
  assert.ok((await text('.output-card')).includes('1 个匹配'));
  await close();

  await open('env');
  await click('.doc-settings button[value=compare]');
  await drop('.input-card', 'dev.env', 'KEY=secret');
  await drop('.target-card', 'prod.env', 'REGION=cn');
  const envDiff = JSON.parse(await result());
  assert.deepEqual(envDiff['仅左侧'], ['KEY']);
  assert.deepEqual(envDiff['仅右侧'], ['REGION']);
  await click('.env-changes button[value="仅左侧"]');
  await click('.env-change summary');
  await wait('展开左侧 KEY', async () => (await text('.env-change')).includes('••••••••'));
  assert.ok(!(await text('.env-change')).includes('secret'));
  await click('.env-change button[aria-pressed=false]');
  await wait('显式显示左侧 KEY 的值', async () => (await text('.env-change')).includes('secret'));
  await close();

  await open('timestamp');
  await mode('batch');
  await fill('input[list]', 'America/New_York');
  await drop('.input-card', 'times.txt', '1735689600\nbad\n1751328000');
  const times = await result();
  assert.match(times, /05:00/); assert.match(times, /04:00/); assert.ok(times.includes('bad'));
  await close();

  for (const [id, expected] of [['json-lines','9007199254740993'], ['markdown-table','001'], ['semver','1.4.0']]) {
    await open(id);
    await run(s => [...document.querySelectorAll(s)].find(el => el.textContent.includes('示例')).click(), pane + '.rp-commands button');
    assert.ok((await result()).includes(expected)); await close();
  }
  for (const id of ['screen-capture', 'qr-code', 'css-flex', 'css-motion-shadow']) { await open(id); await live(window, id, output); await close(); }

  const originalSize = window.getContentSize();
  try {
    window.setContentSize(1600, 900);
    await open('radix');
    await fill('textarea[aria-label="待换算整数"]', '9007199254740993');
    assert.equal(await result(), '20000000000001');
    assert.equal(await text('.base-primary code'), '20 0000 0000 0001');
    assert.deepEqual(await run(s => [...document.querySelectorAll(s)].map(e => e.textContent), pane + '.base-lengths dd'),
      ['16 位', '14 位', '54 位', '18 位']);
    await click('button[aria-label="收起位数"]');
    await wait('收起位数后可直接展开', () => run(() => document.activeElement?.textContent.includes('展开位数')));
    await run(() => document.activeElement.click());
    await wait('展开后回到位数摘要', () => run(() => document.activeElement?.matches('.base-lengths')));
    await close();

    await open('css-grid');
    await drop('.input-card', 'grid.txt', 'head head\nside main');
    const grid = await result();
    assert.match(grid, /1fr 2fr/);
    const handle = pane + '.grid-divider';
    await run(s => {
      const line = document.querySelector(s);
      line.focus();
      line.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    }, handle);
    await wait('键盘调节列宽并保留焦点', () => run(s =>
      document.activeElement === document.querySelector(s + '.grid-divider') &&
      document.querySelector(s + '.status-success') &&
      document.querySelector(s + '.output-card .cm-content')?.innerText.includes('1.1fr 1.9fr'), pane));
    assert.equal(await run(s => {
      const line = document.querySelector(s);
      const grip = getComputedStyle(line, '::after');
      return line.getBoundingClientRect().width >= 24 && getComputedStyle(line).backgroundImage !== 'none' &&
        grip.backgroundImage !== 'none' && parseFloat(grip.height) >= 24;
    }, handle), true);
    window.setContentSize(900, 720);
    await wait('网格快捷操作', () => run(s => !!document.querySelector(s)?.offsetHeight, pane + '.rp-shortcuts'));
    for (const [position, card] of [['first', '.input-card'], ['last', '.output-card']]) {
      await run(s => {
        const button = document.querySelector(s);
        button.focus();
        button.click();
      }, pane + '.rp-shortcuts button:' + position + '-child');
      await wait('网格焦点移至 ' + card, () => run(s => document.activeElement?.matches(s), pane + card + ' .cm-content'));
    }
    await run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    assert.equal(await run(() => {
      const target = document.activeElement;
      const content = target.getBoundingClientRect();
      const panel = target.closest('.rp-scroll').getBoundingClientRect();
      const note = target.closest('.output-card').querySelector('.grid-note').getBoundingClientRect();
      return content.top >= panel.top && note.bottom <= panel.bottom + 1;
    }), true, '查看 CSS 后代码和选区说明应在快捷栏上方');
    window.setContentSize(1600, 900);
    await wait('恢复宽窗导航', () => run(() => !!document.querySelector('.app:not([data-drawer])')));
    await close();

    await open('query-string');
    window.setContentSize(900, 720);
    await wait('窄窗任务工具栏', () => run(s => !!document.querySelector(s)?.offsetHeight, pane + '.rp-shortcuts'));
    await drop('.input-card', 'search.txt', 'name=dev&tag=a&tag=b&empty=&q=hello+world');
    // Enter the task popover in the same turn as starting the real worker.
    await run(s => {
      document.querySelector(s + '.run-button').click();
      const button = document.querySelector(s + '.task-heading-menu button[popovertarget]');
      button.focus();
      button.click();
    }, pane);
    await wait('Query 归组与标记就绪', () => run(s => !!document.querySelector(s + '.output-card .cm-source-hit'), pane));
    await run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    assert.equal(await run(() => !!document.activeElement?.closest('.task-heading-menu .action-popover:popover-open')), true);
    await run(() => document.activeElement.closest('[popover]').hidePopover());
    await close();

    window.setContentSize(1600, 900);
    await wait('恢复宽窗导航', () => run(() => !!document.querySelector('.app:not([data-drawer])')));
    await open('secret-scan');
    window.setContentSize(900, 720);
    await wait('显示窄窗文档操作', () => run(s => !!document.querySelector(s)?.offsetHeight, pane + '.rp-shortcuts'));
    await run(s => [...document.querySelectorAll(s)].find(el => el.textContent.includes('填入示例')).click(), pane + '.rp-commands button');
    await click('.run-button');
    await wait('风险清单', () => run(s => !!document.querySelector(s), pane + '.risk-item'));
    for (const [position, target] of [['first', '.input-card .cm-content'], ['last', '.risk-results']]) {
      await run(s => {
        const button = document.querySelector(s);
        button.focus();
        button.click();
      }, pane + '.rp-shortcuts button:' + position + '-child');
      await wait('切换后焦点应移至 ' + target, () => run(s => document.activeElement?.matches(s), pane + target));
    }
    assert.equal(await run(s => !!document.querySelector(s), pane + '.input-card'), false);
    await close();
  } finally {
    window.setContentSize(...originalSize);
  }
  console.log('Verified 16 offline tools, clipboard, file imports, PNG decode, focus restoration and CSS layout.');
}
module.exports = { basicTools, live };
