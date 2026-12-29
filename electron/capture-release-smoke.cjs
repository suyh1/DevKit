const assert = require('node:assert/strict');
const { nativeImage } = require('electron');
const { saveCase } = require('./smoke-ipc.cjs');

// Use real imported pixels and the desktop save handler, without capturing the user's screen.
module.exports = async (window, js, wait) => {
  const insert = async () => js('(' + (async function () {
    const input = document.querySelector('.task-pane:not([hidden]) .capture-actions input[type=file]');
    const source = document.createElement('canvas');
    source.width = 512;
    source.height = 320;
    const transfer = new DataTransfer();
    transfer.items.add(new File([await new Promise(done => source.toBlob(done))], '示例原图.png', {type:'image/png'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  }).toString() + ')()');
  await insert();
  const studio = 'document.querySelector(".task-pane:not([hidden]) .capture-studio")';
  const canvas = studio + '.querySelector("canvas")';
  await wait(canvas + '?.width === 512 && !' + canvas + '.hidden');
  for (const key of ['Enter', 'ArrowDown', 'ArrowRight', 'Enter']) {
    await js(canvas + '.dispatchEvent(new KeyboardEvent("keydown", { key:' + JSON.stringify(key) + ', bubbles:true, shiftKey:true }))');
  }
  const drawn = studio + '.querySelector("button[aria-label=撤销]:enabled")';
  await wait('!!' + drawn);
  const dialog = 'document.querySelector(".confirm-dialog[open]")';
  const triggered = async () => {
    await wait('!!' + dialog + ' && document.activeElement.matches(".confirm-cancel")');
    assert.match(await js(dialog + '.textContent'), /示例原图.png/);
  };
  const retain = async () => {
    await wait('!' + dialog + ' && !!' + drawn);
    assert.equal(await js(canvas + '.width'), 512);
  };
  await insert();
  await triggered();
  await js(dialog + '.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}))');
  await retain();
  const close = async () => {
    await js('document.querySelector("button[aria-label^=关闭屏幕截图任务]").click()');
    await triggered();
  };
  const save = () => js(dialog + '.querySelector(".confirm-choices .run-button").click()');
  for (const outcome of ['cancel', 'denied']) {
    await close();
    await saveCase(window, 'annotation-' + outcome, save, outcome);
    await retain();
  }
  await close();
  const png = await saveCase(window, 'annotation-saved', save);
  await wait('!document.querySelector(".capture-studio")');
  assert.deepEqual(nativeImage.createFromPath(png).getSize(), { width:512, height:320 });
};
