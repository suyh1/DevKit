const assert = require('node:assert/strict');

// Exercise the same entry points in the desktop shell and the four-platform layout run.
module.exports = async function taskChain(win, capture) {
  const js = code => win.webContents.executeJavaScript(code, true).catch(error => {
    throw new Error('任务链操作失败 ' + code.slice(0,200), {cause:error});
  });
  const wait = async expression => {
    for (let i = 0; i < 150; i++) {
      if (await js('Boolean(' + expression + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    await capture?.('task-chain-failure');
    console.error(await js('({className:document.activeElement.className,selected:getSelection()?.toString().length})'));
    throw Error('任务链检查失败 ' + expression);
  };
  const pane = 'document.querySelector(".task-pane:not([hidden])")';
  const title = name => wait(pane + '?.querySelector("h1")?.textContent === ' + JSON.stringify(name));
  const run = async () => {
    await js(pane + '.querySelector(".run-button").click()');
    await wait(pane + '.querySelector(".task-status.status-success")');
  };
  const closeChain = async () => {
    for (let remaining = 2; remaining >= 0; remaining--) {
      await js('document.querySelector(".task-tab.selected .tab-close").click()');
      await wait('document.querySelectorAll(".task-tab").length === ' + remaining);
    }
  };
  for (const width of [1340, 375]) {
    win.setContentSize(width, 844);
    await wait('!!document.querySelector(".smart-open input[type=file]")');
    await capture?.('workbench-' + width);
    await js(`{
      const data = new DataTransfer();
      data.items.add(new File(['{"count":3}'], 'valid.json'));
      data.items.add(new File([], 'empty.txt'));
      document.querySelector('.smart-open').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));
    }`);
    await wait('document.querySelectorAll(".intake-selection .intake-file").length===2');
    await js('document.querySelector(\'[aria-label="识别文件 empty.txt"]\').click()');
    await wait('document.querySelector(".intake-file[data-current] [role=alert]")?.textContent.includes("没有可识别")');
    await capture?.('file-selection-' + width);
    await js('document.querySelector(\'[aria-label="识别文件 valid.json"]\').click()');
    await wait('document.querySelector(".smart-open textarea").value.includes("count") && !document.querySelector(".smart-open [role=alert]")');
    await js('[...document.querySelectorAll(".smart-open button")].find(b=>b.textContent==="清空").click()');
    await wait('document.activeElement.matches(".smart-open textarea") && !document.querySelector(".intake-selection")');
    await js('document.querySelector(".directory-index button:last-child").click()');
    await wait('!!document.querySelector(".home-catalog:not([inert]) .tool-card") && [...document.querySelectorAll(".home-catalog .tool-card")].every(e=>e.classList.contains("category-color"))');
    await js('document.querySelector(".overview-back").click()');
    await wait('document.activeElement === document.querySelector(".directory-index button:last-child")');
    await js(`{
      const data = new DataTransfer();
      data.items.add(new File(['{"items":[{"name":"one","count":3},{"name":"two","count":8}]}'], 'report.json'));
      document.querySelector('.smart-open').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));
    }`);
    await wait('document.querySelector(".intake-file")?.textContent.includes("report.json")');
    await wait('[...document.querySelectorAll(".smart-suggestion strong")].some(e=>e.textContent==="JSON 格式化")');
    await js('[...document.querySelectorAll(".smart-suggestion")].find(b=>b.querySelector("strong").textContent==="JSON 格式化").click()');
    await title('JSON 格式化');
    const editor = pane + '.querySelector(".input-card .cm-content")';
    await wait(editor);
    await js(editor + '.focus()');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Right',modifiers:['shift']});
    win.webContents.sendInputEvent({type:'keyUp',keyCode:'Right',modifiers:['shift']});
    await wait('getSelection().toString() === "{"');
    await js('document.querySelector(".home-tab").focus();document.querySelector(".home-tab").click()');
    await wait('document.querySelector(".home-draft")?.checkVisibility()');
    await js('document.querySelector(".home-draft").focus();document.querySelector(".home-draft").click()');
    await wait('document.activeElement === ' + editor + ' && getSelection().toString() === "{"');
    await run();
    await js(pane + '.querySelector(".result-next").click()');
    await title('JSON 路径提取');
    await run();
    await js(pane + '.querySelector(".result-next").click()');
    await title('JSON 转 CSV');
    await run();
    assert.ok(await js(pane + '.querySelector(".task-trail").textContent.includes("report.json")'));
    assert.equal(await js(pane + '.querySelectorAll(".trail-step").length'), 3);
    assert.ok(await js(pane + '.scrollWidth <= ' + pane + '.clientWidth + 1'));
    await capture?.('task-chain-' + width);
    await js(pane + '.querySelector(".trail-step button").click()');
    await title('JSON 格式化');
    await js(pane + '.querySelector(".rp-input-menu > button").click()');
    const sample = '[...'+pane+'.querySelectorAll(".rp-input-menu :popover-open button")].find(b=>b.textContent.trim()==="填入示例")';
    await wait(sample);
    await js(sample + '.click()');
    await wait('!' + pane + '.querySelector(".task-status.status-success")');
    await js('document.querySelector(".top-search").click()');
    await wait('!!document.querySelector(".command-dialog[open] input")');
    await js(`{
      const input = document.querySelector('.command-search input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'report.json CSV');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }`);
    await wait('document.querySelector(".command-result.selected")?.textContent.includes("继续任务")');
    await js('document.querySelector(".command-search input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
    await title('JSON 转 CSV');
    await wait('!!' + pane + '.querySelector(".trail-changed")');
    // The browser fixture captures the download chosen by the user, then imports those exact bytes.
    const browser = await js('!window.devkitDesktop');
    if (browser) {
      await js(`{ window.savedWorkspace = undefined;
        const create = URL.createObjectURL;
        URL.createObjectURL = function(blob) { URL.createObjectURL = create; window.savedWorkspace = blob; return create.call(URL, blob); };
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function() {
          if (this.download !== 'devkit-workspace.json') return click.call(this);
          HTMLAnchorElement.prototype.click = click;
        };
        document.querySelector('.workspace-menu button').click(); }`);
      await js(`document.querySelector('button[aria-label="保存工作区"]').click()`);
      await wait('document.querySelector(".save-dialog[open] .run-button")');
      await js('document.querySelector(".save-dialog .run-button").click()');
      await wait('!!window.savedWorkspace');
    }
    await closeChain();
    if (browser) {
      await js(`(async()=> {
        const input = document.querySelector('input[aria-label="恢复工作区文件"]');
        const data = new DataTransfer();
        data.items.add(new File([window.savedWorkspace], 'restored.json'));
        input.files = data.files;
        input.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      await title('JSON 转 CSV');
      assert.equal(await js(pane + '.querySelectorAll(".trail-step").length'), 3);
      assert.equal(await js(pane + '.querySelector(".task-status")?.classList.contains("status-stale")'), true);
      await closeChain();
    }
    await js('document.querySelector(".smart-open-actions .text-button")?.click()');
    await js(`document.querySelectorAll('button[aria-label="关闭通知"]').forEach(button => button.click())`);
  }
  console.log('通过文件导入、JSON 记录提取、CSV、来源变化与任务搜索。');
};
