const { dialog } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async function fileSharePickerSmoke(window, output, { js, wait, key }) {
  await require('./navigation-helpers.cjs')(window).openWorkspace('本机文件共享管理');
  const button = name => `[...document.querySelectorAll('.fs-manager button, .planning-editor-dialog[open] button')]
    .find(el => el.checkVisibility() && el.textContent.trim() === ${JSON.stringify(name)})`;
  await wait('!!' + button('新建共享'));
  await js(`{const el = ${button('新建共享')}; el.focus(); el.click()}`);
  const rows = 'document.querySelectorAll(".planning-editor-dialog[open] .pl-edit-rows summary")';
  const name = 'document.querySelector(".planning-editor-dialog[open] input")';
  await wait(name + ' && document.activeElement === ' + name);
  await js(`{
    const el = ${name};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '尚未保存的共享');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  const original = dialog.showOpenDialog;
  try {
    const item = path.join(output, '文件选择验证.txt');
    // Keep the picker open until the form is actually locked. An immediate
    // response can coalesce both updates and hide a lost-focus regression.
    for (const [directory, files, count] of [
      [false, [], 0], [true, [], 0], [false, [item], 1], [false, [item], 1], [true, [output], 2], [false, [], 2],
    ]) {
      const opener = button(directory ? '添加文件夹' : '添加文件');
      const before = await js(rows + '.length');
      const chosen = Promise.withResolvers();
      let actual;
      dialog.showOpenDialog = async (_parent, options) => {
        actual = options.properties;
        return chosen.promise;
      };
      try {
        await js(`{const el = ${opener}; el.focus(); el.click()}`);
        await wait(opener + '?.matches(":disabled")');
      } finally {
        chosen.resolve({ canceled: files.length === 0, filePaths: files });
      }
      await wait(opener + '?.matches(":enabled")');
      assert.deepEqual(actual, directory ? ['openDirectory'] : ['openFile', 'multiSelections']);
      await wait(rows + '.length === ' + count);
      await wait('document.activeElement === ' + (before === count ? opener : rows + '[' + before + ']'));
      assert.equal(await js(name + '.value'), '尚未保存的共享');
    }
    await key('Escape');
    await wait('!!document.querySelector(".planning-editor-dialog[open] .pc-discard .pc-danger-button")');
    await js('document.querySelector(".planning-editor-dialog[open] .pc-discard .pc-danger-button").click()');
    await wait('!document.querySelector(".planning-editor-dialog[open]")');
    await wait('document.activeElement === ' + button('新建共享'));
  } finally {
    dialog.showOpenDialog = original;
  }
  console.log('File sharing picker passed: cancel, duplicate, files, folder, draft and focus.');
};
