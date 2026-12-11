const assert = require('node:assert/strict');

module.exports = async function searchSmoke(win) {
  const web = expression => win.webContents.executeJavaScript(expression, true);
  const wait = async expression => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await web(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('未达到预期搜索状态 ' + expression);
  };
  const enter = async (selector, value) => {
    await web(`{
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    }`);
  };
  const click = selector => web(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const home = '.breadcrumb button:nth-child(2)';
  const intake = '.smart-open textarea';
  const result = '.smart-open .smart-suggestion';
  const filter = '.workspace:not([hidden]) .ops-search input';
  const assertPort = async port => {
    await wait(`document.querySelector(${JSON.stringify(filter)})?.value === ${JSON.stringify(port)}`);
    const rows = await web('Array.from(document.querySelectorAll(".workspace:not([hidden]) .ops-table tbody tr"), row => row.cells[0].textContent)');
    assert.ok(rows.every(value => value === port));
  };
  const originalSize = win.getSize(), originalMinimum = win.getMinimumSize();
  try {
    win.setMinimumSize(360, 600);
    for (const width of [1360, 390]) {
      win.setContentSize(width, 844);
      await enter(intake, '9020端口是谁在用');
      await wait(`document.querySelector('${result}')?.textContent.includes('9020')`);
      await web(`document.querySelector('${intake}').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }))`);
      assert.ok(await web(`document.activeElement.matches('${result}')`));
      await click(result);
      await assertPort('9020');
      await click(home);

      await click('.overview-library-entry');
      await enter('.library-search input', '谁占用了 9031 端口？报错码 48');
      await wait('document.querySelector(".library-shared-action")?.textContent.includes("9031")');
      await click('.library-shared-action');
      await assertPort('9031');
      await click(home);

      await click('.top-search');
      await enter('.command-search input', '哪个程序在监听 9017 端口');
      await wait('document.querySelector(".command-result.selected")?.textContent.includes("9017")');
      await web('document.querySelector(".command-search input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
      await assertPort('9017');
      await click(home);

      await enter(intake, 'JSNO');
      await wait(`document.querySelector('${result} strong')?.textContent === 'JSON 格式化'`);
      await enter(intake, '不要生成二维码，我想读图里的码');
      await wait(`document.querySelector('${result}')?.textContent.includes('识别截图里的二维码')`);
      await enter(intake, 'localhost:9020 连不上');
      await wait(`document.querySelector('${result}')?.textContent.includes('TCP')`);
      await click(result);
      await wait('document.querySelector("dialog[open] input[name=host]")?.value === "localhost"');
      assert.equal(await web('document.querySelector("dialog[open] input[name=port]").value'), '9020');
      await click('button[aria-label="关闭监控编辑"]');
      await wait('!document.querySelector("dialog[open] input[name=host]")');
      await click(home);
      await enter(intake, '想让手机收到电脑里的这份文件');
      await wait(`document.querySelector('${result}')?.textContent.includes('局域网快传')`);
      assert.ok(await web('document.documentElement.scrollWidth <= window.innerWidth'));
    }
  } finally {
    await web('document.querySelector(".smart-open-actions .text-button")?.click()');
    win.setMinimumSize(...originalMinimum);
    win.setSize(...originalSize);
  }
  console.log('通过桌面和窄屏的总览、工具库与全局搜索，端口精确筛选、否定和拼写纠正。');
};
