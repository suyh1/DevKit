const {app,BrowserWindow,nativeImage,nativeTheme} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const snapshot = require('./page.cjs');
const stage=process.env.DEVKIT_REFERENCE_STAGE;
const name=process.env.DEVKIT_REFERENCE_CASE;
const [size,theme]=name.split('-');
const [width,height=720]=size.split('x').map(Number);
const source=JSON.parse(process.env.DEVKIT_REFERENCE_SOURCE);
const candidate=source.kind==='candidate';
const prefix=path.join(process.env.DEVKIT_REFERENCE_OUT,(candidate?'candidate-':'original-')+name);
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const timeout=setTimeout(()=>{console.error('Original Electron timed out');app.exit(2);},65000);
// Measure both applications with the same software raster and compositor. On
// macOS the same curved translucent border can differ across hardware paints.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.commandLine.appendSwitch('force-color-profile','srgb');
app.commandLine.appendSwitch('num-raster-threads','1');
nativeTheme.themeSource=theme;

function pixels(actual,expected) {
  if(actual.width!==expected.width||actual.height!==expected.height)throw Error(`Window sizes differ: ${actual.width}x${actual.height} vs ${expected.width}x${expected.height}`);
  const a=actual.image.toBitmap(), b=expected.image.toBitmap();
  if(!a.length||a.length!==b.length||a.length!==actual.width*actual.height*4)throw Error('Invalid framebuffer');
  let changed=0,above8=0,maxDelta=0,sum=0;
  const examples=[];
  for(let i=0;i<a.length;i+=4){
    const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]));
    if(delta && examples.length<8) examples.push({x:(i/4)%actual.width,y:Math.floor(i/4/actual.width),
      actualRGBA:[a[i+2],a[i+1],a[i],a[i+3]],expectedRGBA:[b[i+2],b[i+1],b[i],b[i+3]]});
    changed+=delta>0;above8+=delta>8;maxDelta=Math.max(maxDelta,delta);sum+=delta;
  }
  return {changedPixels:changed,pixelsAbove8:above8,pixels:a.length/4,maxChannelDelta:maxDelta,meanMaxChannelDelta:sum/(a.length/4),
    ...(changed ? {examples} : {})};
}

const frame=image=>({...image.getSize(),image});

function paintBackend() {
  const {rasterization, gpu_compositing} = app.getGPUFeatureStatus();
  return {rasterization, gpu_compositing};
}

// An Electron readback occasionally contains a transient pixel even on an idle page.
// Require two identical consecutive images of this window before comparing applications.
async function captureStill(web) {
  let previous = await web.capturePage();
  for (let i = 0; i < 8; i++) {
    await wait(50);
    const current = await web.capturePage();
    if (previous.toBitmap().equals(current.toBitmap())) return current;
    previous = current;
  }
  throw Error('Static homepage did not produce two identical consecutive framebuffers');
}

// Two ordinary capturePage calls can read the same cached raster. Repaint the whole
// visible page from the same layout on each side before comparing independent frames.
async function repaint(web) {
  await web.executeJavaScript(`(() => {
    const style = document.createElement('style');
    style.id = 'devkit-reference-repaint';
    style.textContent = ':root, :root * { visibility: hidden !important }';
    document.head.append(style);
  })()`);
  let hidden;
  try {
    if (!await web.executeJavaScript("getComputedStyle(document.querySelector('.home-launch')).visibility === 'hidden'")) throw Error('Capture stylesheet did not invalidate the homepage');
    hidden = (await captureStill(web)).toBitmap();
  } finally {
    await web.executeJavaScript("document.getElementById('devkit-reference-repaint').remove()");
  }
  if (!await web.executeJavaScript("getComputedStyle(document.querySelector('.home-launch')).visibility === 'visible'")) throw Error('Homepage visibility did not recover after invalidation');
  const image = await captureStill(web);
  if (hidden.equals(image.toBitmap())) throw Error('Capture did not repaint the visible page');
  return image;
}

async function capturePainted(web, label) {
  const initial = await captureStill(web);
  const first = await repaint(web);
  const second = await repaint(web);
  const repeat = pixels(frame(second),frame(first));
  if (repeat.changedPixels) {
    await Promise.all([fs.writeFile(label+'-paint-1.png',first.toPNG()),fs.writeFile(label+'-paint-2.png',second.toPNG()),
      fs.writeFile(label+'-paint.json',JSON.stringify({width,height,backend:paintBackend(),repeat},null,2)+'\n')]);
    throw Error('Independent full paints differ: '+JSON.stringify(repeat));
  }
  const initialDelta = pixels(frame(second),frame(initial));
  if (initialDelta.changedPixels) await fs.writeFile(label+'-initial.png',initial.toPNG());
  return {image:second,initialDelta};
}

async function compareBaseline(shot,report) {
  const base=path.join(process.env.DEVKIT_REFERENCE_BASE,'original-'+name);
  const [metadata,original]=await Promise.all([fs.readFile(base+'.json','utf8').then(JSON.parse),fs.readFile(base+'.png')]);
  if(metadata.source?.kind!=='baseline'||metadata.source.revision!==process.env.DEVKIT_REFERENCE_REVISION||metadata.pngSha256!==hash(original)){
    throw Error('Baseline provenance or PNG checksum differs; run the default capture command first');
  }
  if(Object.keys(report.versions).some(k=>report.versions[k]!==metadata.versions[k]))throw Error('Baseline and candidate host/renderer versions differ');
  if(Object.keys(report.paintBackend).some(k=>report.paintBackend[k]!==metadata.paintBackend?.[k]))throw Error('Baseline and candidate paint backends differ');
  if(metadata.source.displayVersion !== source.displayVersion) throw Error('Re-capture the baseline with the current release version');
  return {...pixels(frame(shot),frame(nativeImage.createFromBuffer(original))),baselinePngSha256:metadata.pngSha256,candidatePngSha256:report.pngSha256};
}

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
  wc.setBackgroundThrottling(false);
  if(width<800) {
    // Cold-mount the responsive renderer at the target width. The product constructor
    // starts at 1360px and may otherwise initialize its drawer from that first frame.
    const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve));
    wc.reload();
    await loaded;
  }
  await ready(wc, `innerWidth === ${width} && innerHeight === ${height} && document.querySelector(".home-overview[data-screen=launch] .overview-library-entry") && document.fonts.status === "loaded"`);
  await wait(1100);
  const versionLabels = await wc.executeJavaScript(`[
    document.querySelector('.sidebar-bottom button small')?.textContent,
    document.querySelector('.status-meta span:last-child')?.textContent
  ]`);
  if (versionLabels[0] !== 'v' + source.displayVersion || !versionLabels[1]?.endsWith(' · DevKit ' + source.displayVersion)) {
    throw Error('Unexpected application version labels: ' + JSON.stringify(versionLabels));
  }
  const painted=await capturePainted(wc,prefix);
  const shot=painted.image;
  const {html,report} = await wc.executeJavaScript('('+snapshot.toString()+')()');
  if(!report.desktop||report.viewport.width!==width||report.viewport.height!==height||report.viewport.devicePixelRatio!==1||report.theme!==theme||(width<800&&!report.drawer.includes('drawer-closed'))) {
    throw Error('Unexpected desktop state: '+JSON.stringify([report.desktop,report.viewport,report.theme]));
  }
  await platformFonts(wc,report.elements);
  report.versions={electron:process.versions.electron,chromium:process.versions.chrome,platform:process.platform,arch:process.arch};
  report.paintBackend=paintBackend();
  report.source=source;
  report.initialPaint=painted.initialDelta;
  report.distIndexSha256=hash(await fs.readFile(path.join(stage,'dist','index.html')));
  const png=shot.toPNG();
  report.pngSha256=hash(png);
  await Promise.all([fs.writeFile(prefix+'.png',png),fs.writeFile(prefix+'.html',html)]);
  if(candidate) report.baselineComparison=await compareBaseline(shot,report);

  const offline=new BrowserWindow({width,height,useContentSize:true,show:false,enableLargerThanScreen:true,webPreferences:{partition:'reference-offline',offscreen:true,backgroundThrottling:false}});
  offline.setContentSize(width,height);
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
    const clonePaint=await capturePainted(offline.webContents,prefix+'-offline');
    const clone=clonePaint.image;
    if(remote.length)throw Error('Offline resources differ: '+JSON.stringify(remote));
    const geometry=report.elements.map(({id,rect})=>({id,delta:Math.max(...['x','y','width','height'].map(k=>Math.abs(rect[k]-rects[id][k])))}));
    report.offline={externalRequests:remote,initialPaint:clonePaint.initialDelta,...pixels(frame(shot),frame(clone)),
      maxRectDelta:Math.max(...geometry.map(g=>g.delta)),changedRects:geometry.filter(g=>g.delta>0.01)};
    await fs.writeFile(prefix+'.json',JSON.stringify(report,null,2)+'\n');
    if(report.offline.changedPixels || report.offline.maxRectDelta>0.01) await fs.writeFile(prefix+'-offline.png',clone.toPNG());
    console.log(name,JSON.stringify({offline:report.offline,baselineComparison:report.baselineComparison}));
  } finally {offline.destroy();}
  const measureDeck = require('./deck-motion.cjs');
  const motion = await measureDeck(wc);
  await fs.writeFile(prefix+'-motion.json', JSON.stringify(motion, null, 2)+'\n');
  if(candidate) {
    const recorded = path.join(process.env.DEVKIT_REFERENCE_BASE, 'original-'+name+'-motion.json');
    measureDeck.compare(JSON.parse(await fs.readFile(recorded,'utf8')), motion);
  }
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
