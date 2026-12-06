const assert = require('node:assert/strict');

module.exports = async function resize(window, width) {
  const contents = window.webContents;
  if (contents.debugger.isAttached()) {
    await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    contents.debugger.detach();
  }
  window.setContentSize(width,844);
  const measure = () => contents.executeJavaScript('innerWidth');
  if (Math.abs(await measure() - width) > 1) {
    // Some CI window managers cap native windows below the desktop test width.
    contents.debugger.attach();
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width, height:844, deviceScaleFactor:1, mobile:false,
    });
  }
  assert.ok(Math.abs(await measure() - width) <= 1, 'viewport must match ' + width);
};
