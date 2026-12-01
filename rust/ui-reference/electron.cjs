const {app,BrowserWindow,nativeTheme} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const snapshot = require('./page.cjs');
const stage=process.env.DEVKIT_REFERENCE_STAGE;
const name=process.env.DEVKIT_REFERENCE_CASE;
const [widthName,theme]=name.split('-'), width=Number(widthName), height=720;
const prefix=path.join(process.env.DEVKIT_REFERENCE_OUT,'original-'+name);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const timeout=setTimeout(()=>{console.error('Original Electron timed out');app.exit(2);},65000);
app.commandLine.appendSwitch('force-device-scale-factor','1');
nativeTheme.themeSource=theme;

async function ready(wc,expression) {
  for(let i=0;i<200;i++){
    if(await wc.executeJavaScript(expression)) return;
    await wait(50);
  }
  throw Error('Reference page failed to settle: '+expression);
}

async function platformFonts(wc,rows) {
  const cdp=wc.debugger;
  cdp.attach('1.3');
  try {
    await cdp.sendCommand('DOM.enable');
    await cdp.sendCommand('CSS.enable');
    const {root}=await cdp.sendCommand('DOM.getDocument');
    for(const row of rows){
      const {nodeIds}=await cdp.sendCommand('DOM.querySelectorAll',{nodeId:root.nodeId,selector:row.selector});
      const {fonts}=await cdp.sendCommand('CSS.getPlatformFontsForNode',{nodeId:nodeIds[row.index]});
      row.fonts=fonts;
    }
  } finally {cdp.detach();}
}

async function capture(win) {
  // The production BrowserWindow establishes its desktop minimum after construction.
  // Resize only the reference window to exercise the production responsive media queries.
  win.setMinimumSize(260,300);
  win.setContentSize(width,height);
  const wc=win.webContents;
  if(width<800) {
    // Cold-mount the responsive renderer at the target width. The product constructor
    // starts at 1360px and may otherwise initialize its drawer from that first frame.
    const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve));
    wc.reload();
    await loaded;
  }
  await ready(wc, `innerWidth === ${width} && innerHeight === ${height} && document.querySelector(".home-overview[data-screen=launch] .overview-library-entry") && document.fonts.status === "loaded"`);
  await wait(1100);
  const shot=await wc.capturePage();
  const {html,report} = await wc.executeJavaScript('('+snapshot.toString()+')()');
  if(!report.desktop||report.viewport.width!==width||report.viewport.height!==height||report.viewport.devicePixelRatio!==1||report.theme!==theme||(width<800&&!report.drawer.includes('drawer-closed'))) {
    throw Error('Unexpected desktop state: '+JSON.stringify([report.desktop,report.viewport,report.theme]));
  }
  await platformFonts(wc,report.elements);
  report.versions={electron:process.versions.electron,chromium:process.versions.chrome,platform:process.platform,arch:process.arch};
  report.distIndexSha256=crypto.createHash('sha256').update(await fs.readFile(path.join(stage,'dist','index.html'))).digest('hex');
  await Promise.all([fs.writeFile(prefix+'.png',shot.toPNG()),fs.writeFile(prefix+'.html',html)]);

  const offline=new BrowserWindow({width,height,useContentSize:true,show:false,webPreferences:{partition:'reference-offline',offscreen:true,backgroundThrottling:false}});
  const remote=[];
  offline.webContents.session.webRequest.onBeforeRequest((req,callback)=>{
    const allow=/^(file:|data:|about:)/.test(req.url);
    if(!allow)remote.push(req.url);
    callback({cancel:!allow});
  });
  try {
    await offline.loadFile(prefix+'.html');
    await ready(offline.webContents,'document.fonts.status === "loaded" && !!document.querySelector("[data-reference-id]")');
    await wait(1100);
    const rects=await offline.webContents.executeJavaScript('Object.fromEntries([...document.querySelectorAll("[data-reference-id]")].map(e=>[e.dataset.referenceId,e.getBoundingClientRect().toJSON()]))');
    const clone=await offline.webContents.capturePage(), a=shot.toBitmap(), b=clone.toBitmap();
    if(a.length!==b.length||remote.length)throw Error('Offline size or resources differ: '+JSON.stringify(remote));
    let changed=0,above8=0,maxDelta=0,sum=0;
    for(let i=0;i<a.length;i+=4){
      const delta=Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])));
      changed+=delta>0; above8+=delta>8;maxDelta=Math.max(maxDelta,delta);sum+=delta;
    }
    const geometry=report.elements.map(({id,rect})=>({id,delta:Math.max(...['x','y','width','height'].map(k=>Math.abs(rect[k]-rects[id][k])))}));
    report.offline={externalRequests:remote,changedPixels:changed,pixelsAbove8:above8,pixels:a.length/4,maxChannelDelta:maxDelta,
      meanMaxChannelDelta:sum/(a.length/4),maxRectDelta:Math.max(...geometry.map(g=>g.delta)),changedRects:geometry.filter(g=>g.delta>0.01)};
    await fs.writeFile(prefix+'.json',JSON.stringify(report,null,2)+'\n');
    if(above8 || report.offline.maxRectDelta>0.01) await fs.writeFile(prefix+'-offline.png',clone.toPNG());
    console.log(name,JSON.stringify(report.offline));
  } finally {offline.destroy();}
}

app.once('browser-window-created',(_event,win)=>{
  win.setMinimumSize(260,300);
  win.setContentSize(width,height);
  win.webContents.once('did-finish-load',()=>{
    capture(win).then(()=>{clearTimeout(timeout);app.exit(0);},err=>{console.error(err);app.exit(1);});
  });
});
// The same desktop main, preload, IPC, devkit:// origin and app bundle used by the source preview.
require(path.join(stage,'main.cjs'));
