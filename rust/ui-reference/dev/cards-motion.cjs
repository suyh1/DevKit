// Run through capture.mjs --cards-motion to use the real desktop main, preload and Vite bundle.
const { app, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stage = process.env.DEVKIT_REFERENCE_STAGE;
const name = process.env.DEVKIT_REFERENCE_CASE;
const [widthText, theme] = name.split('-');
const width = Number(widthText);
const preference = process.env.DEVKIT_MOTION_PREFERENCE;
const reduced = preference === 'reduce';
const source = JSON.parse(process.env.DEVKIT_REFERENCE_SOURCE);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
nativeTheme.themeSource = theme;

// These helpers observe or seek animation objects created by the real application.
// They create no keyframes, styles, animations or ViewTransition objects.
function observeCards() {
  const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
  const cards = () => [...document.querySelectorAll('.tool-grid:not(.tool-list) > article.tool-card')];
  const current = () => cards()[0];
  const anims = card => card.getAnimations({subtree:true})
    .filter(a => a.effect.target === card);
  const timeline = a => {
    const {delay, duration, easing, fill, direction, iterations} = a.effect.getTiming();
    return {kind:a.constructor.name, name:a.animationName || a.transitionProperty || '', pseudo:a.effect.pseudoElement || '',
      delay, duration, easing, fill, direction, iterations:String(iterations)};
  };
  const sample = (animations, times, read) => {
    animations.forEach(a => a.pause());
    return times.map(ms => {
      animations.forEach(a => {a.currentTime = ms});
      return {ms, ...read()};
    });
  };
  const style = (el, pseudo, keys) => {
    const css = getComputedStyle(el, pseudo);
    return Object.fromEntries(keys.map(k => [k,css.getPropertyValue(k)]));
  };
  return {
    async enter() {
      document.querySelector('.overview-library-entry').click();
      for (let i=0;i<20 && document.querySelector('.home-overview').dataset.screen!=='library';i++) await raf();
      await raf();
      const listRows=[...document.querySelectorAll('.tool-list > .tool-card')];
      const listEntryCount=listRows.filter(card => anims(card).some(a => a.effect.getKeyframes().some(k => 'translate' in k))).length;
      if(listRows.length) {
        document.querySelector('.home-catalog button[aria-label="卡片视图"]').click();
        for(let i=0;i<20 && !cards().length;i++) await raf();
      }
      const list = cards().slice(0,8);
      const animate = list.map(card => anims(card).find(a => a.effect.getKeyframes().some(k => 'translate' in k)));
      const samples = sample(animate.filter(Boolean), [0,48,120,240,379], () => ({
        cards:list.map(card => style(card,null,['opacity','translate'])),
      }));
      animate.filter(Boolean).forEach(a => a.finish());
      return {initialListRows:listRows.length,listEntryCount,ids:list.map(c => c.dataset.motionKey),timings:animate.map(a => a ? timeline(a) : null),samples};
    },
    point(portion=0.25) {
      const footer = current().querySelector('footer');
      const r = footer.getBoundingClientRect();
      return {x:Math.round(r.x+r.width*portion), y:Math.round(r.y+r.height*0.5)};
    },
    pointerPose() {
      const card=current();
      return {lit:card.hasAttribute('data-lit'),...style(card,null,['--tilt-x','--tilt-y','--light-x','--light-y'])};
    },
    tilt() {
      const card = current();
      getComputedStyle(card).transform;
      const all = anims(card);
      const observed = all.filter(a => ['transform','card-rim','card-backlight'].includes(a.animationName || a.transitionProperty));
      const samples = sample(observed, [0,42.5,85,700,1400], () => ({
        face:style(card,null,['transform','box-shadow','--tilt-x','--tilt-y','--light-x','--light-y']),
        rim:style(card,'::after',['--card-angle','mask-composite','background-image']),
        sheen:style(card,'::before',['background-image']),
      }));
      observed.filter(a => a instanceof CSSTransition).forEach(a => a.finish());
      return {lit:card.hasAttribute('data-lit'),timings:observed.map(timeline),samples};
    },
    release() {
      const card = current();
      getComputedStyle(card).transform;
      const transitions = anims(card).filter(a => a.transitionProperty === 'transform');
      const samples = sample(transitions,[0,85,160,300,430], () => ({...style(card,null,['transform'])}));
      transitions.forEach(a => a.finish());
      return {lit:card.hasAttribute('data-lit'),timings:transitions.map(timeline),samples};
    },
    async detail() {
      const card = current();
      card.querySelector('.tool-card-open').click();
      const started = document.documentElement.hasAttribute('data-expanding-card');
      const result = {started,timings:[],samples:[]};
      if (started) {
        // Wait for the browser to produce its actual snapshots of both DOM states.
        const transition = document.activeViewTransition;
        if (transition) await transition.ready;
        for(let i=0;i<30;i++) {
          if(document.getAnimations().some(a => a.effect.pseudoElement?.includes('view-transition'))) break;
          await raf();
        }
        const all = document.getAnimations().filter(a => a.effect.pseudoElement?.includes('view-transition'));
        result.timings = all.map(timeline).sort((a,b) => (a.pseudo+a.name).localeCompare(b.pseudo+b.name));
        result.samples = sample(all,[0,95,190,285,379],() => ({
          group:style(document.documentElement,'::view-transition-group(tool-detail)',['width','height','transform']),
          backdrop:style(document.documentElement,'::view-transition-old(root)',['opacity','transform']),
        }));
        all.forEach(a => a.finish());
        if (transition) await transition.finished;
      }
      for(let i=0;i<30 && (!document.querySelector('.task-pane:not([hidden])') || document.documentElement.hasAttribute('data-expanding-card'));i++) await raf();
      result.detailVisible=Boolean(document.querySelector('.task-pane:not([hidden])'));
      result.flagCleared=!document.documentElement.hasAttribute('data-expanding-card');
      return result;
    },
    async back() {
      const button=document.querySelector('.task-tab .tab-close');
      if(!button?.getClientRects().length) throw Error('No visible close-task button');
      const result={control:button.getAttribute('aria-label'),activeViewTransition:false,cardFlag:false,pseudos:[]};
      const pseudos=new Set();
      const observe=()=>{
        result.activeViewTransition ||= Boolean(document.activeViewTransition);
        result.cardFlag ||= document.documentElement.hasAttribute('data-expanding-card');
        for(const a of document.getAnimations()) {
          if(a.effect.pseudoElement?.includes('view-transition')) pseudos.add(a.effect.pseudoElement);
        }
      };
      button.focus();
      button.click();
      observe();
      for(let i=0;i<36;i++) {await raf();observe();}
      result.pseudos=[...pseudos].sort();
      result.screen=document.querySelector('.home-overview')?.dataset.screen;
      result.focusedTool=document.activeElement?.closest('.tool-card')?.dataset.motionKey;
      result.sourceFocus=document.activeElement===current()?.querySelector('.tool-card-open');
      return result;
    }
  };
}

async function check(win) {
  const wc=win.webContents, cdp=wc.debugger;
  cdp.attach('1.3');
  await cdp.sendCommand('Emulation.setDeviceMetricsOverride',{
    width,height:720,deviceScaleFactor:1,mobile:false,screenWidth:width,screenHeight:720,
  });
  await cdp.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:preference}]});
  win.setMinimumSize(260,300);
  win.setContentSize(width,720);
  const run=code => wc.executeJavaScript(code);
  const waitForHome=async () => {
    for (let i=0;i<240;i++) {
      try {
        if(await run(`location.protocol==='devkit:' && innerWidth===${width} && innerHeight===720 && !!document.querySelector('.home-overview[data-screen=launch] .overview-library-entry') && document.fonts.status==='loaded'`)) return;
      } catch(error) {
        if(!String(error).includes('frame was disposed')) throw error;
      }
      await pause(50);
    }
    throw Error('Homepage did not become ready');
  };
  await waitForHome();
  if(width<800) {
    const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve));
    wc.reload();
    await loaded;
    await waitForHome();
  }
  assert.equal(await run("matchMedia('(prefers-reduced-motion: reduce)').matches"),reduced);
  await run('window.devkitCardObserver=('+observeCards.toString()+')(); true');
  await pause(600);
  const entry=await run('devkitCardObserver.enter()');
  assert.equal(entry.ids.length,8,'First eight catalog cards are mounted');
  await pause(650);
  const point=await run('devkitCardObserver.point()');
  const mouse=(type,extra={}) => cdp.sendCommand('Input.dispatchMouseEvent',{type,...point,...extra});
  // A single native pointer-down establishes the initial pose from the resting card.
  // A preceding hover followed by a later down would sample arbitrary compositor time
  // to recompute the tilted bounding rectangle, which makes the two inputs inequivalent.
  await mouse('mousePressed',{button:'left',buttons:1,clickCount:1});
  const tilt=await run('devkitCardObserver.tilt()');
  await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  await mouse('mouseReleased',{button:'left',buttons:0,clickCount:1});
  const release=await run('devkitCardObserver.release()');
  await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const otherPoint=await run('devkitCardObserver.point(0.65)');
  await mouse('mouseMoved',otherPoint);
  const followed=await run('devkitCardObserver.pointerPose()');
  assert.equal(followed.lit,!reduced);
  if(!reduced) assert.notEqual(followed['--tilt-y'],tilt.samples[0].face['--tilt-y']);
  await mouse('mouseMoved',{x:0,y:0});
  await pause(500);
  const detail=await run('devkitCardObserver.detail()');
  const back=await run('devkitCardObserver.back()');
  assert.equal(detail.detailVisible,true);
  assert.equal(detail.flagCleared,true);
  assert.equal(detail.started,!reduced);
  assert.equal(tilt.lit,!reduced);
  assert.equal(release.lit,false);
  assert.equal(back.screen,'library');
  assert.equal(back.sourceFocus,true);
  assert.equal(entry.timings.filter(Boolean).length,reduced ? 0 : 8,'Observed catalog card entry timelines: '+JSON.stringify(entry.timings));
  if(!reduced) {
    assert.ok(tilt.timings.some(a=>a.name==='card-rim'));
    assert.ok(tilt.timings.some(a=>a.name==='card-backlight'));
    assert.ok(release.timings.some(a=>a.name==='transform'));
    assert.ok(detail.timings.some(a=>a.pseudo==='::view-transition-group(tool-detail)'));
  }
  cdp.detach();
  const host={electron:process.versions.electron,chromium:process.versions.chrome,platform:process.platform,arch:process.arch};
  const evidence={name,preference,host,point,otherPoint,entry,tilt,release,followed,detail,back};
  const file='card-motion-'+name+'-'+preference+'.json';
  await fs.writeFile(path.join(process.env.DEVKIT_REFERENCE_OUT,file),JSON.stringify({source,evidence},null,2)+'\n');
  if(source.kind==='candidate') {
    const baseline=JSON.parse(await fs.readFile(path.join(process.env.DEVKIT_REFERENCE_BASE,file),'utf8'));
    assert.equal(baseline.source.revision,process.env.DEVKIT_REFERENCE_REVISION);
    assert.deepEqual(evidence,baseline.evidence);
  }
  console.log(name,preference,source.kind,'card entry, tilt, rim, backlight, release and tool detail checked');
}
const deadline=setTimeout(()=>{console.error('Card motion check timed out');app.exit(1)},60000);
app.once('browser-window-created',(_event,win)=>{
  win.setMinimumSize(260,300);
  win.setContentSize(width,720);
  win.webContents.once('did-finish-load',()=>check(win).then(()=>{
    clearTimeout(deadline);app.exit(0);
  },err=>{console.error(err);app.exit(1)}));
});
require(path.join(stage,'main.cjs'));
