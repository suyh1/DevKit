// A development-only bridge for the external provider's regression suite.
const assert = require('node:assert/strict');
const path = require('node:path');
module.exports = async window => {
  const repo = process.env.DEVKIT_PLUGINS_REPO || path.resolve(__dirname,'../../DevKit-Plugins');
  const suite = require(path.resolve(repo,'scripts/search-smoke.cjs'));
  await suite(window,require('electron').dialog,process.env.DEVKIT_TEST_PACKAGES || path.resolve(__dirname,'../artifacts/test-plugins'));

  const { wait, expand } = require('./navigation-helpers.cjs')(window);
  const js = expression => window.webContents.executeJavaScript(expression, true);
  const size = window.getSize(), minimum = window.getMinimumSize();
  try {
    window.setMinimumSize(300, 600);
    window.setContentSize(1340, 850);
    await wait('innerWidth > 1000');
    for (const name of ['morning', 'evening']) {
      await js('document.querySelector(".sidebar .brand").click()');
      await wait('document.querySelector(".smart-open textarea")?.checkVisibility()');
      await js(`{
        const input = document.querySelector(".smart-open textarea");
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "${name}");
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }`);
      await wait('!!document.querySelector(".manual-intake select option[value=json]")');
      await js(`{
        const select = document.querySelector(".manual-intake select");
        select.value = "json";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }`);
      await wait('!document.querySelector(".manual-intake button").disabled');
      await js('document.querySelector(".manual-intake button").click()');
      await wait(`document.querySelector(".task-pane:not([hidden]) .input-card .cm-content")?.textContent === "${name}"`);
    }
    await js('document.querySelector(".sidebar .brand").click()');
    await wait('document.querySelector(".smart-open textarea")?.value === "evening"');
    await expand();
    await js('document.querySelector(".category-trigger[data-category=data]").click()');
    await wait('!!document.querySelector(".category-tool[data-tool-id=json]")');
    await js('document.querySelector(".category-tool[data-tool-id=json]").click()');
    await wait('document.querySelectorAll(".resume-choice button").length >= 2');
    for (const width of [1340, 390, 320]) {
      window.setContentSize(width, 740);
      await wait(`Math.abs(innerWidth - ${width}) < 3`);
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      assert.ok(await js(`[...document.querySelectorAll(".resume-choice, .resume-choice button")]
        .every(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1)`), '任务列表不应横向滚动 ' + width);
    }
    await js('Array.from(document.querySelectorAll(".resume-choice button")).at(-2).click()');
    await wait('document.querySelector(".task-pane:not([hidden]) .input-card .cm-content")?.textContent === "morning"');
    console.log('Same-tool drafts stayed independent and resumed at 320px.');
  } finally {
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
};
