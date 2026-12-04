const assert = require('node:assert/strict');
const { clipboard } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function geographySmoke(window, output) {
  window.show(); window.focus(); window.webContents.focus();
  const pane = '.task-pane:not([hidden])', js = code => window.webContents.executeJavaScript(code, true);
  const wait = async expression => { for (let n = 0; n < 100; n++) { if (await js(expression)) return; await new Promise(resolve => setTimeout(resolve, 40)); } await fs.writeFile(path.join(output, 'geography-failure.png'), (await window.webContents.capturePage()).toPNG()); throw new Error(`Geo condition not met: ${expression}; toast: ${await js('document.querySelector(".app-toast")?.textContent')}`); };
  const click = async label => { await js(`document.querySelector('${pane} [aria-label=${JSON.stringify(label)}]').click()`); };
  const set = async (label, value) => { await js(`{ const el = document.querySelector('${pane} [aria-label=${JSON.stringify(label)}]'); if (el.getAttribute('role') === 'group') { [...el.querySelectorAll('button')].find(button => button.value === ${JSON.stringify(value)}).click(); } else { const proto = el.tagName === 'SELECT' ? HTMLSelectElement : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true})); } }`); };
  const run = async () => { await js(`document.querySelector('${pane} .run-button').click()`); await wait(`!!document.querySelector('${pane} .status-success')`); };
  const copy = async (label, expected, prefix = false) => {
    window.focus(); window.webContents.focus();
    await wait('document.hasFocus()');
    await clipboard.clear();
    await click(label);
    await wait(`document.querySelector('.app-toast')?.textContent.includes('已复制坐标')`);
    let text = '';
    for (let n = 0; n < 100; n++) {
      text = (await clipboard.readText()).replace(/\r\n/g, '\n');
      if (prefix ? text.startsWith(expected) : text === expected) return text;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(label + ' clipboard mismatch: ' + JSON.stringify(text));
  };
  assert.match(await js(`document.querySelector('${pane} .geo-output').textContent`), /116°23′28.68″E/);
  await copy('复制全部坐标', '116.391300,39.907500');
  await copy('复制经度十进制度', '116.391300');
  await js("document.querySelector('.task-pane:not([hidden]) .geo-output .geo-format > summary').click()");
  await wait("!!document.querySelector('.task-pane:not([hidden]) .geo-output .geo-format[open]')");
  await set('复制格式', 'dms');
  await copy('复制纬度度分秒', '39°54′27.00″N');
  await copy('复制纬度十进制度', '39.907500');
  await set('粘贴坐标对', 'N39°54′27″ E116°23′28.68″');
  await js(`[...document.querySelectorAll('${pane} button')].find(b=>b.textContent==='填入经纬字段').click()`);
  assert.equal(await js(`document.querySelector('${pane} input[aria-label="经度"]').value`), 'E116°23′28.68″');
  assert.equal(await js(`document.querySelector('${pane} input[aria-label="纬度"]').value`), 'N39°54′27″');
  await run();
  await click('圆周点计算');
  await js(`[...document.querySelectorAll('${pane} .editor-footer button')].find(b=>b.textContent.includes('示例')).click()`);
  await set('方向', 'all'); await run();
  assert.equal(await js(`document.querySelectorAll('${pane} .geo-point').length`), 4);
  await set('方向', 'east'); await run();
  const ellipsoid = await js(`document.querySelector('${pane} .geo-point').textContent`);
  await set('圆周算法', 'sphere');
  assert.equal(await js(`document.querySelector('${pane} [aria-label="复制全部坐标"]').disabled`), true);
  await run();
  assert.notEqual(await js(`document.querySelector('${pane} .geo-point').textContent`), ellipsoid);
  await click('格式转换');
  assert.equal(await js(`document.querySelector('${pane} [aria-label="复制全部坐标"]').disabled`), false, 'cached conversion survives tab switches');
  await set('经度', '-116E'); await runError();
  assert.equal(await js(`document.querySelector('${pane} [aria-label="复制全部坐标"]').disabled`), true);
  await set('经度', '116.3913'); await run();
  await click('文本提取');
  await js(`[...document.querySelectorAll('${pane} .editor-footer button')].find(b=>b.textContent.includes('示例')).click()`);
  await run();
  assert.equal(await js(`document.querySelectorAll('${pane} .geo-table tbody tr').length`), 3);
  await set('复制格式', 'decimal');
  await copy('复制纬度列', '39.907500\n31.230500\n39.907500');
  await copy('复制经度列', '116.391300\n121.473667\n116.391300');
  await set('复制顺序', 'lat-lon'); await set('分隔符', 'tab'); await set('表头', 'on');
  const all = await copy('复制全部坐标', '纬度\t经度\n', true);
  assert.ok(all.startsWith('纬度\t经度\n39.907500\t116.391300'));
  assert.equal(all.includes('点位'), false);
  assert.match(await js(`document.querySelector('${pane} .geo-issues').textContent`), /180/);
  await checkIssueDisclosure();
  await set('重复点', 'on'); await run();
  assert.equal(await js(`document.querySelectorAll('${pane} .geo-table tbody tr').length`), 2);
  // Use the repeating-fraction coordinate from row two; do not overwrite the transferred center with a sample.
  await js(`document.querySelectorAll('${pane} .geo-table tbody tr')[1].querySelectorAll('button')[1].click()`);
  await wait(`!!document.querySelector('${pane} input[aria-label="圆心经度"]')`);
  const transferred = await js(`document.querySelector('${pane} input[aria-label="圆心经度"]').value`);
  assert.equal(transferred, '121°28\'25.2"E', 'extracted coordinates retain the original DMS input');
  for (const algorithm of ['ellipsoid', 'sphere']) {
    await set('圆周算法', algorithm); await run();
    assert.equal(await js(`document.querySelectorAll('${pane} .geo-point').length`), 1);
  }
  await js(`[...document.querySelectorAll('${pane} .geo-point button')].find(b=>b.textContent==='送到格式转换').click()`);
  await run();
  assert.equal(await js(`document.querySelector('${pane} [aria-label="复制全部坐标"]').disabled`), false);
  // Empty visible conversion fields must not borrow a valid pair from the hidden extraction page.
  await set('经度', ''); await set('纬度', '');
  await click('文本提取');
  await set('包含度分秒坐标的文本', '116°0′0″E,39°0′0″N'); await run();
  await click('格式转换'); await runError();
  assert.match(await js(`document.querySelector('${pane} .task-error').textContent`), /请输入经度和纬度/);
  await set('粘贴坐标对', 'N39°54′27″ E116°23′28.68″');
  await js(`[...document.querySelectorAll('${pane} button')].find(b=>b.textContent==='填入经纬字段').click()`); await run();
  for (const tab of ['格式转换', '圆周点计算', '文本提取']) {
    await click(tab);
    for (const theme of ['light', 'dark']) {
      await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      window.setSize(1440, 1000);
      await js('new Promise(resolve=>setTimeout(resolve,200))');
      await fs.writeFile(path.join(output, `geography-${tab}-${theme}.png`), (await window.webContents.capturePage()).toPNG());
      await js(`document.querySelector('${pane} .geo-output').scrollIntoView({block:'start'})`);
      await js('new Promise(resolve=>setTimeout(resolve,100))');
      await fs.writeFile(path.join(output, `geography-${tab}-${theme}-result.png`), (await window.webContents.capturePage()).toPNG());
      await js(`document.querySelector('${pane} .geo-workbench').scrollIntoView({block:'start'})`);
      for (const width of [1440, 768, 375]) {
        window.setSize(width, 1000);
        await js('new Promise(resolve=>setTimeout(resolve,100))');
        assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, `${tab} ${theme} ${width}`);
        assert.equal(await js(`(()=>{const group=document.querySelector('${pane} [aria-label="经纬度功能"]'),r=group.getBoundingClientRect();return [...group.querySelectorAll('button')].every(button=>{const b=button.getBoundingClientRect();return b.height>=30&&b.top>=r.top&&b.bottom<=r.bottom;});})()`), true, `${tab} ${theme} ${width}: mode buttons must not be clipped`);
      }
      await fs.writeFile(path.join(output, `geography-${tab}-${theme}-narrow.png`), (await window.webContents.capturePage()).toPNG());
    }
  }
  window.setSize(1440, 1000);
  await fs.writeFile(path.join(output, 'geography-report.json'), JSON.stringify({ conversion: true, pastePair: true, pastePreservesDms: true, extractedCenterPreservesSource: true, singleCopyMatchesVisibleFormat: true, hiddenExtractionNotUsedForEmptyConversion: true, ellipsoidAndSphere: true, fourDirections: true, extraction: true, extractedCenterCalculatedWithoutReplacing: true, calculatedPointConverted: true, actualClipboard: true, columnAndTsv: true, rejectedCoordinates: true, tabCache: true, dedupe: true, responsiveThemes: true }, null, 2));
  async function checkIssueDisclosure() {
    const input = '包含度分秒坐标的文本';
    const saved = await js(`document.querySelector('${pane} [aria-label="${input}"]').value`);
    const details = `document.querySelector('${pane} .geo-issues')`;
    const summary = details + '.querySelector("summary")';
    await js('document.querySelector(\'button[aria-label="关闭通知"]\')?.click()');
    const key = keyCode => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    for (const width of [1340, 390]) {
      window.setContentSize(width, 844);
      await wait(width < 500 ? 'innerWidth < 450' : 'innerWidth > 1200');
      assert.equal(await js(`(() => {
        const groups = [...document.querySelectorAll('${pane} .geo-output .geo-format .segmented-control')];
        return groups.length === 4 && groups.every(group => {
          const buttons = [...group.querySelectorAll('button')];
          const first = buttons[0].getBoundingClientRect();
          return first.width > 0 && buttons.every(button =>
            button.getBoundingClientRect().top === first.top && button.scrollWidth <= button.clientWidth + 1);
        });
      })()`), true, 'Inline export settings keep every choice visible on a single line');
      for (const count of [1, 200]) {
        await set(input, ['东经116度0分0秒，北纬39度0分0秒', ...Array(count).fill('东经181度0分0秒，北纬39度0分0秒')].join('\n'));
        await run();
        await wait(summary + '.textContent.includes("待核对 ' + count + ' 项")');
        window.focus(); window.webContents.focus();
        await js(summary + '.scrollIntoView({block:"center",behavior:"instant"});' + summary + '.focus({preventScroll:true})');
        await wait('document.hasFocus() && document.activeElement === ' + summary);
        const height = await js(details + '.offsetHeight');
        key('Space');
        await wait(details + '.open');
        if (count === 1) {
          await wait(`${details}.offsetHeight > ${height} && document.activeElement === ${summary}`);
          assert.equal(await js(details + '.querySelector("[popover]") === null'), true);
          assert.equal(await js(details + '.querySelector("code").innerText.includes("181")'), true);
        } else {
          const body = details + '.querySelector(".floating-details-body")';
          await wait(details + '.querySelector("[popover]").matches(":popover-open") && ' + body + '.scrollHeight > ' + body + '.clientHeight');
          assert.equal(await js(details + '.offsetHeight'), height, 'Opening long results leaves the underlying layout in place');
          await js(body + '.scrollTop = ' + body + '.scrollHeight');
        }
        if (width === 390) {
          await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          await fs.writeFile(path.join(output, 'geo-issues-' + count + '-narrow.png'), (await window.webContents.capturePage()).toPNG());
        }
        key(count === 1 ? 'Space' : 'Escape');
        await wait(`!${details}.open && document.activeElement === ${summary}`);
      }
    }
    window.setContentSize(1440, 1000);
    await set(input, saved);
    await run();
  }
  async function runError() { await js(`document.querySelector('${pane} .run-button').click()`); await wait(`!!document.querySelector('${pane} .status-error')`); }
};
