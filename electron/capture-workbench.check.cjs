const { nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ window, js, wait, checkLayout }) => {
  const nav = require('./navigation-helpers.cjs')(window);
  const view = window.webContents;
  const root = '.task-pane:not([hidden]) .capture-studio';
  const el = (selector) => 'document.querySelector(' + JSON.stringify(root + ' ' + selector) + ')';
  const fixture = nativeImage.createFromBitmap(Buffer.alloc(640 * 360 * 4, Buffer.from([226, 208, 100, 255])), {
    width: 640,
    height: 360,
  });
  const png = fixture.toPNG();
  let calls = 0;
  const modes = [];
  const native = require(path.join(process.env.DEVKIT_TEST_APP, 'xcap.node'));
  assert.equal(typeof native.Monitor.prototype.captureImage, 'function');
  view.ipc.handle('devkit:capture-region', (_, mode) => {
    modes.push(mode ?? 'region');
    return { data: ++calls === 1 ? png : null };
  });
  try {
    await nav.openTool('屏幕截图');
    await checkLayout('截图入口', root);
    await require('./basic-tools-smoke.cjs').live(window, 'screen-capture');
    assert.equal(calls, 0);
    await js(el('[aria-label="开始截图"]') + '.click()');
    await wait(el('canvas:not([hidden])') + '?.width===640', '截图导入失败');
    await wait('document.activeElement===' + el('canvas'), '截图后未聚焦画布');
    await checkLayout('截图画布', root);
    for (const width of [390, 1360]) {
      await require('./shared-viewport.cjs')(window, width);
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
      await new Promise((r) => setTimeout(r, 450));
      if (process.env.DEVKIT_CAPTURE_PREVIEW)
        fs.writeFileSync(
          path.join(process.env.DEVKIT_CAPTURE_PREVIEW, 'studio-' + width + '.png'),
          (await view.capturePage()).resize({ width }).toPNG(),
        );
    }
    if (view.debugger.isAttached()) {
      await view.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      view.debugger.detach();
    }
    const c = el('canvas');
    await js(c + '.scrollIntoView({block:"center",behavior:"instant"})');
    await new Promise((r) => setTimeout(r, 450));
    const box = await js(c + '.getBoundingClientRect().toJSON()');
    const mouse = (type, f) =>
      view.sendInputEvent({
        type,
        modifiers: type === 'mouseUp' ? [] : ['leftButtonDown'],
        x: Math.round(box.x + box.width * f),
        y: Math.round(box.y + box.height * f),
        button: 'left',
        clickCount: 1,
      });
    mouse('mouseMove', 0.3);
    mouse('mouseDown', 0.3);
    await new Promise((r) => setTimeout(r, 50));
    mouse('mouseMove', 0.6);
    await new Promise((r) => setTimeout(r, 50));
    mouse('mouseUp', 0.6);
    await wait(el('[aria-label="撤销"]:enabled'), '未记录画布操作');
    const hash = () => js(c + '.toDataURL()');
    const drawn = await hash();
    await js(el('[aria-label="撤销"]') + '.click()');
    await wait(el('[aria-label="重做"]:enabled'), '未能撤销');
    assert.ok(drawn !== (await hash()));
    await js(el('[aria-label="重做"]') + '.click()');
    await wait(el('[aria-label="撤销"]:enabled'), '未能重做');
    assert.ok(drawn === (await hash()));
    await js(el('.capture-actions button[value="scroll"]') + '.click()');
    await wait(el('.capture-actions button[value="scroll"][aria-pressed="true"]'), '滚动方式未切换');
    await js(el('[aria-label="开始截图"]') + '.click()');
    await wait(el('[aria-label="开始截图"]:enabled'), '取消后未恢复');
    assert.equal(calls, 2);
    assert.deepEqual(modes, ['region', 'scroll']);
    assert.ok(drawn === (await hash()));
    await js('document.querySelector(".task-tab.selected .tab-close")?.click()');
    console.log('Verified standalone screen capture, undo, redo and cancelled replacement');
  } finally {
    view.ipc.removeHandler('devkit:capture-region');
  }
};
