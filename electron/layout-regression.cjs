const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const url = process.env.DEVKIT_LAYOUT_URL;
const output = process.env.DEVKIT_LAYOUT_OUTPUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-layout-')));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-prefers-reduced-motion');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function verify() {
  // Keep the compositor alive for capturePage across size changes. Offscreen
  // rendering with software compositing can reject a capture with UnknownVizError.
  const win = new BrowserWindow({ show:false, frame:false, useContentSize:true, width:1340, height:844,
    webPreferences:{ backgroundThrottling:false } });
  // CodeMirror only synchronizes the DOM selection for a focused document.
  win.show();
  win.focus();
  win.webContents.focus();
  const web = code => win.webContents.executeJavaScript(code, true);
  const wait = async condition => {
    for (let attempt=0; attempt<150; attempt++) {
      if (await web('Boolean('+condition+')')) return;
      await delay(80);
    }
    await capture('layout-failure');
    throw Error('等待失败 '+condition+' · '+await web("document.body.innerText.slice(-350)"));
  };
  const capture = async name => {
    if (!output) return;
    fs.mkdirSync(output, { recursive:true });
    await delay(150);
    fs.writeFileSync(path.join(output, name+'.png'), (await win.webContents.capturePage()).toPNG());
  };
  await require('./plugin-test-suite.cjs').desktop('layout')({win, url, web, wait, capture, delay});
  win.destroy();
}
app.whenReady().then(verify).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)});
