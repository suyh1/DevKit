// Development-only oracle. Both React components run under the same real Electron renderer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawn,execFileSync} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname,'../../..');
const baseline = '617a1cc00e2e55df90928993c3e7333c575fe8ce';
const fromGit = filename => execFileSync('git',['show',baseline+':'+filename],{cwd:root,maxBuffer:8*1024*1024});
const props = [undefined,'editor','projects','list'].flatMap(kind =>
  [undefined,null,'','导入 <img src=x> & "文本"','🙂\0\r\n\uD800 A \uDC00'].map(label => ({kind,label})));

async function browser() {
  const {app,BrowserWindow,nativeTheme} = require('electron');
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.setPath('userData',process.env.DEVKIT_SKELETON_PROFILE);
  app.on('window-all-closed',()=>{});
  await app.whenReady();
  let comparisons=0, shots=0, pixels=0;
  const compact = process.env.DEVKIT_UI_COMPACT_DISPLAY === '1';
  const height = compact ? 560 : 720;
  for(const width of [compact ? 960 : 1080,390]) for(const theme of ['light','dark']){
    nativeTheme.themeSource=theme;
    const win=new BrowserWindow({width,height,useContentSize:true,show:false,webPreferences:{offscreen:true,backgroundThrottling:false}});
    win.setContentSize(width,height);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{
      features:[{name:'prefers-reduced-motion',value:'no-preference'}],
    });
    const baselineStates=[], baselinePixels=[];
    for(const candidate of [false,true]){
      const web=win.webContents;
      await win.loadURL(process.env.DEVKIT_SKELETON_ORIGIN+'/fixture/'+(candidate?'candidate':'baseline')+'/'+theme);
      const run=code=>web.executeJavaScript(code);
      const inspect=async (value,time)=>run(`import('/rust/ui-home/dev/skeleton-fixture.mjs').then(m=>m.inspect(${candidate},${JSON.stringify(value)},${time}))`);
      for(const [i,value] of props.entries()){
        const state=await inspect(value,0);
        assert.equal(state.role,'status');
        assert.equal(state.busy,'true');
        const expected=value.label??(!value.kind||value.kind==='editor'?'正在准备编辑器…':'正在加载项目中心…');
        assert.deepEqual(state.textUnits,Array.from({length:expected.length},(_,j)=>expected.charCodeAt(j)));
        if(candidate){assert.deepEqual(state,baselineStates[i]);comparisons++;}
        else baselineStates.push(state);
      }
      for(const [k,kind] of ['editor','projects','list'].entries())for(const [p,time] of [0,640].entries()){
        const state=await inspect({kind},time);
        assert.equal(state.animations.length,kind==='editor'?7:kind==='list'?3:5);
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const image=await web.capturePage();
        assert.deepEqual(image.getSize(),{width,height});
        const bitmap=image.toBitmap();
        if(candidate) {
          assert.ok(bitmap.equals(baselinePixels[k*2+p]),`Window RGB differs for ${width} ${theme} ${kind} ${time}ms`);
          shots++;pixels+=width*height;
        } else {
          if (p) assert.ok(!bitmap.equals(baselinePixels[k*2]),`Original shimmer did not move for ${kind}`);
          baselinePixels.push(bitmap);
        }
      }
    }
    win.destroy();
  }
  console.log(JSON.stringify({baseline,domAndSemantics:comparisons,windowComparisons:shots,pixels,changedPixels:0}));
  app.exit(0);
}

async function drive() {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'devkit-skeleton-oracle-'));
  const {createServer}=await import('vite');
  const cache=new Map();
  let originalLoaded=false;
  const server=await createServer({root,cacheDir:path.join(tmp,'vite'),server:{host:'127.0.0.1',port:0,hmr:false},
    plugins:[{name:'skeleton-oracle',enforce:'pre',
      load(id){if(id.replaceAll('\\','/').endsWith('/src/Skeleton.tsx?skeleton-original')){originalLoaded=true;return fromGit('src/Skeleton.tsx').toString();}},
      configureServer(server) {server.middlewares.use((req,res,next)=>{
        const url=new URL(req.url,'http://localhost').pathname;
        const fixture=/^\/fixture\/(candidate|baseline)\/(light|dark)$/.exec(url);
        if(fixture){
          res.setHeader('Content-Type','text/html;charset=utf-8');
          return res.end(`<!doctype html><html data-theme="${fixture[2]}"><head><meta charset="utf-8"><link rel="stylesheet" href="/css-${fixture[1]}/src/theme.css"></head><body><div id="root"></div></body></html>`);
        }
        const asset=/^\/css-(candidate|baseline)\/((?:src|shared|public)\/[\w./-]+)$/.exec(url);
        if(!asset || asset[2].split('/').includes('..')) return next();
        if(!cache.has(url)) cache.set(url,asset[1]==='baseline'?fromGit(asset[2]):fs.readFileSync(path.join(root,asset[2])));
        res.setHeader('Content-Type',path.extname(asset[2])==='.css'?'text/css':'application/octet-stream');
        res.end(cache.get(url));
      });}
    }]});
  try {
    await server.listen();
    const env={...process.env,DEVKIT_SKELETON_PROFILE:tmp,DEVKIT_SKELETON_ORIGIN:server.resolvedUrls.local[0].replace(/\/$/,'')};
    delete env.ELECTRON_RUN_AS_NODE;
    const child=spawn(require('electron'),[__filename],{env,stdio:'inherit',windowsHide:true});
    const [status]=await once(child,'exit');
    assert.equal(status,0);
    assert.ok(originalLoaded,'immutable Skeleton source must be loaded');
  } finally {await server.close();fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
}
if(process.versions.electron) browser().catch(e=>{console.error(e);require('electron').app.exit(1);});
else drive().catch(e=>{console.error(e);process.exitCode=1;});
