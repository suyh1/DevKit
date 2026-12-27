// Development entry only. The launcher stages a test host with an ephemeral
// signing key. Exercise its real preload, IPC, plugin store and devkit:// routes.
const { app, dialog } = require('electron');
require('./smoke-ipc.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const staging = process.env.DEVKIT_TEST_APP;
const installation = process.env.DEVKIT_DEV_SESSION;
const interactive = process.env.DEVKIT_DEV_INTERACTIVE === '1';
const packages = JSON.parse(process.env.DEVKIT_DEV_PACKAGES || '[]');
assert.ok(!app.isPackaged && path.isAbsolute(staging || '') && path.isAbsolute(installation || '')
  && Array.isArray(packages) && packages.length, '请通过插件联调命令启动。');
const profile = path.join(installation, 'profile');
fs.mkdirSync(installation, { recursive: true });
assert.ok(!fs.existsSync(path.join(installation, 'configs')), '联调需要空白的临时配置目录。');
fs.mkdirSync(profile);
fs.writeFileSync(path.join(profile, 'desktop-settings.json'), JSON.stringify({ closeAction: 'quit' }));
process.env.DEVKIT_DEV_ROOT = installation;
process.env.DEVKIT_PREVIEW_PROFILE = profile;
app.setPath('userData', profile);
app.setPath('sessionData', profile);

function abort(error) {
  console.error('插件联调失败', error);
  app.exit(1);
}

const timeout = setTimeout(() => abort('工作台未能完成启动和联调。'), 90_000 + packages.length * 30_000);
app.once('browser-window-created', (_event, window) => {
  // Keep the newly created window hidden until the file picker is restored.
  const show = window.show.bind(window);
  window.show = () => {};
  const contents = window.webContents;
  contents.setBackgroundThrottling(false);
  contents.once('render-process-gone', (_event, details) => abort(details.reason));
  contents.once('did-finish-load', async () => {
    try {
      assert.equal(contents.getURL(), 'devkit://app/index.html', '未进入 DevKit 工作台。');
      const checked = await verify(window);
      clearTimeout(timeout);
      if (!interactive) {
        // Only the final successful path records the actual installed revisions.
        fs.writeFileSync(path.join(installation, 'smoke-result.json'),
          JSON.stringify([process.env.DEVKIT_DEV_SMOKE_ID, checked]), { flag: 'wx', mode: 0o600 });
        return app.exit(0);
      }
      window.show = show;
      window.setTitle('DevKit · 插件联调 · 临时配置');
      show();
      console.log('已打开插件联调窗口。关闭窗口后结束本次联调。');
    } catch (error) { abort(error); }
  });
});

async function verify(window) {
  const { adapterTypes } = await import('../shared/plugin-contract-v2.mjs');
  const js = code => window.webContents.executeJavaScript(code, true);
  const afterPaint = () => js(`new Promise(done => requestAnimationFrame(() => {
    const width = innerWidth;
    requestAnimationFrame(() => done([width, innerWidth]));
  }))`);
  // Electron can discard the renderer stack. Report only the contract ID and
  // structural state, never the evaluated source, file contents or page text.
  async function checkStep(id, step, action) {
    try { await action(); }
    catch (cause) {
      const state = await js(`({
        width: innerWidth, drawer: !!document.querySelector('.app[data-drawer]'),
        expanded: !!document.querySelector('.category-trigger[aria-expanded=true]'),
        tools: document.querySelectorAll('.category-panel:not([inert]) .category-tool').length,
        tasks: document.querySelectorAll('.task-pane:not([hidden])').length,
        files: document.querySelectorAll('.task-pane:not([hidden]) input[type=file]').length
      })`).catch(() => null);
      throw new Error(id + ' · ' + step + '失败 ' + JSON.stringify(state), { cause });
    }
  }
  const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')';
  const wait = async (condition, label, milliseconds = 10_000) => {
    const until = Date.now() + milliseconds;
    do {
      if (await js('Boolean(' + condition + ')')) return;
      await delay(60);
    } while (Date.now() < until);
    const state = await js('document.querySelector(".workspace:not([hidden])")?.innerText.slice(0, 420) || document.body.innerText.slice(0, 220)');
    throw new Error(label + '。当前页面内容为 ' + state);
  };
  async function checkLayout(id, selector, inspect) {
    const size = window.getSize(), minimum = window.getMinimumSize();
    const resize = require('./shared-viewport.cjs');
    try {
      window.setMinimumSize(360, 600);
      for (const width of [390, 1360]) {
        await resize(window, width);
        // Let the hidden window paint the new viewport before checking transition opacity.
        await afterPaint();
        await wait(query(selector) + '?.checkVisibility({opacityProperty:true,visibilityProperty:true})',
          id + ' 在 ' + width + 'px 下不可见', 3000);
        const geometry = await js(`(() => {
          const panel = ${query(selector)};
          const rect = panel.getBoundingClientRect();
          return {
            visible: rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0,
            bounds: rect.toJSON(), panelClass:panel.className, children:[...panel.children].map(el=>[el.className,el.scrollWidth,el.clientWidth]),
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
            panelOverflow: panel.scrollWidth - panel.clientWidth,
            ...(panel.scrollWidth>panel.clientWidth+1 && {outside:[...panel.querySelectorAll('*')].flatMap(el=>{
              const box=el.getBoundingClientRect();
              if(!box.width || (box.right<=rect.right+1 && box.left>=rect.left-1 && el.scrollWidth<=el.clientWidth+1)) return [];
              return [[el.tagName,el.getAttribute('class'),Math.round(box.left),Math.round(box.width),el.scrollWidth,el.clientWidth,getComputedStyle(el).overflowX,getComputedStyle(el).whiteSpace]];
            }).slice(0,20)}),
            left: rect.left, right: rect.right - innerWidth,
          };
        })()`);
        const label = id + ' 在 ' + width + 'px 下';
        assert.ok(geometry.visible, label + '看不到当前面板。' + JSON.stringify(geometry.bounds));
        assert.ok(geometry.pageOverflow <= 1 && geometry.panelOverflow <= 1
          && geometry.left >= -1 && geometry.right <= 1, label + '出现横向溢出。' + JSON.stringify(geometry));
        await inspect?.(width);
      }
      console.log(id + ' · 390px 和 1360px 下均可见且无横向溢出');
    } finally {
      const debuggerSession = window.webContents.debugger;
      if (debuggerSession.isAttached()) {
        await debuggerSession.sendCommand('Emulation.clearDeviceMetricsOverride');
        debuggerSession.detach();
      }
      window.setSize(...size);
      window.setMinimumSize(...minimum);
    }
  }
  await wait(query('.smart-open textarea'), '工作台加载超时');
  if (process.env.DEVKIT_CAPTURE_CHECK === '1') {
    await require('./capture-workbench.check.cjs')({window,js,wait,checkLayout});
  }
  const select = dialog.showOpenDialog;
  try {
    for (const { id, file } of packages) {
      assert.ok(path.isAbsolute(file), id + ' 缺少联调包路径。');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      assert.equal(await js('window.devkitPlugins.request("preview-import").then(item => window.devkitPlugins.request("import", { ...item, confirmSchedule: true }))'), id, '导入的插件与所选包不一致。');
    }
  } finally { dialog.showOpenDialog = select; }

  const { plugins, revisions, registry, extensions=[] } = await js('window.devkitPlugins.request("snapshot")');
  assert.deepEqual(revisions, Object.fromEntries(packages.map(item => [item.id, item.sha256])),
    '实际加载的插件与本次构建不一致。');
  const tools = [], pages = [];
  for (const { id, sha256, newWorkspaces = [] } of packages) {
    const plugin = plugins.find(item => item.id === id);
    assert.ok(plugin && plugin.status === 'enabled', id + ' 未启用，请检查 server/plugin-catalog.mjs 的平台和扩展契约。');
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.equal(plugin.installedSha256, sha256, id + ' 安装摘要不匹配。');
    for (const [group, slots] of Object.entries(plugin.contributes)) {
      for (const value of slots) {
        const local = value.id ?? value;
        const key=[plugin.publisher,plugin.logicalId,group,local].join('/');
        const slot=registry.entries[key].route;
        // SSH Node packages are picked by remote target, while the registry
        // exposes a single shared feature across all target platforms.
        if (group === 'features' && slot === adapterTypes.nodeRuntime && plugin.kind === 'runtime') {
          const provider = registry.features[slot];
          assert.ok(plugins.some(item => item.id === provider && item.kind === 'runtime'
            && item.contributes.features.includes(slot) && revisions[provider]), id + ' 未注册 SSH Node 运行时。');
          console.log(id + ' · 已启用目标平台运行时，未连接远程主机。');
          continue;
        }
        assert.equal(registry[group]?.[slot], id, id + ' 未注册 ' + group + '/' + slot
          + '，请检查 shared/workspace-plugins.mjs、shared/sharing.mjs 和清单中的贡献项。');
        if (group === 'tools') tools.push(slot);
        else if (group === 'workspaces') pages.push({ id, slot, added: newWorkspaces.includes(local) });
        else if (slot !== adapterTypes.search && !['themes','ui'].includes(group)) console.log(id + ' · ' + group + '/' + slot + ' 已注册，未执行该扩展的功能测试。');
      }
    }
    console.log(id + ' · 已导入并核对 SHA-256 ' + sha256);
  }

  if (!interactive && extensions.length) {
    const click = async selector => {
      await wait(query(selector),'外观检查缺少操作控件 '+selector);
      await js(query(selector)+'.click()');
    };
    const settings = '.sidebar button[title="设置"]';
    await click(settings);
    await wait(query('.extension-options')+'?.checkVisibility()', '设置未打开');
    const surfaces=['portal','transfer'];
    const themes=extensions.filter(e=>e.tokensVersion && e.surfaces.includes('desktop'));
    const guests=extensions.filter(e=>e.tokensVersion && surfaces.some(s=>e.surfaces.includes(s)));
    const layouts=extensions.filter(e=>e.layout);
    if (themes.length) {
      await click('.setting-theme-library summary');
      await wait(query('.setting-theme-library [popover]')+'?.matches(":popover-open")','风格选择器未打开');
      for(const ext of themes) {
        const option='input[name=theme-style][value="'+ext.id+'"]';
        const saved='JSON.parse(localStorage.getItem("devkit:preferences")).themeStyle';
        const applied='document.documentElement.dataset.themeStyle';
        const before=await js(saved);
        await wait(query(option),'缺少已安装的主题');
        await click(option);
        await wait(applied+'==='+JSON.stringify(ext.id),'试用未生效');
        assert.equal(await js(saved),before);
        await click('.theme-picker .secondary-button');
        await wait(applied+'==='+JSON.stringify(before),'取消试用未恢复');
        await click(option);
        await wait(query('.theme-picker .primary-button'),'未提供应用操作');
        await click('.theme-picker .primary-button');
        await wait(saved+'==='+JSON.stringify(ext.id),'主题未保存');
        for (const mode of ['dark','light','system']) {
          await click('.settings-page [aria-label="明暗模式"] button[value="'+mode+'"]');
          await wait('JSON.parse(localStorage.getItem("devkit:preferences")).theme==='+JSON.stringify(mode),'明暗未更新');
          const actual=mode==='system'?await js('matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"'):mode;
          await wait('document.documentElement.dataset.theme==='+JSON.stringify(actual),'明暗模式未正确渲染');
          const tokens=ext[actual];
          assert.equal(await js('getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()'),tokens.bg);
          const panel=await js('getComputedStyle(document.querySelector(".settings-section")).borderRadius');
          if(tokens['panel-radius'])assert.equal(panel,tokens['panel-radius']);
          if(tokens.finish==='translucent') await require('./check-transparency.cjs')(window);
          if (tokens.finish === 'blend') {
            assert.match(await js('getComputedStyle(document.querySelector(".home-launch")).backgroundImage'), /linear-gradient/);
            assert.equal(await js('getComputedStyle(document.querySelector(".home-launch .smart-open")).backgroundImage'), 'none');
          }
          if(tokens.finish==='double') assert.equal(await js('getComputedStyle(document.querySelector(".home-launch .smart-open")).borderTopStyle'),'double');
          const output=process.env.DEVKIT_THEME_EVIDENCE;
          if(output && mode!=='system') {
            await js(query(option)+'.closest("label").scrollIntoView({block:"center"})');
            await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
            // A hidden window may return the last submitted frame on its first paint.
            await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
            await delay(200);
            assert.equal(await js('document.documentElement.dataset.theme'),mode);
            fs.mkdirSync(output,{recursive:true});
            fs.writeFileSync(path.join(output,ext.id+'-'+mode+'.png'),(await window.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).resize({width:1100}).toPNG());
          }
        }
        console.log(ext.provider+' · 已验证主题试用、取消、应用及三种明暗模式');
      }
      if(await js(query('.setting-theme-library')+'.open'))await click('.setting-theme-library summary');
    }
    if(guests.length) await click('.web-theme-access summary');
    if(layouts.length){
      await wait(query('.layout-settings'),'缺少布局设置');
      assert.equal(await js(query('.layout-settings')+'.open'),false,'布局设置应默认收起');
      await click('.layout-settings > summary');
    }
    await checkLayout('外观设置','#preference-appearance',async width=>{
      const problem=await js(`(() => {
        const pill=document.querySelector('.setting-theme-pill');
        const icon=document.querySelector('.setting-theme-library .floating-details-icon');
        const name=pill.lastElementChild, original=name.textContent;
        try {
          for(const value of [original,'WinterForest'.repeat(5)]){
            name.textContent=value;
            const box=pill.getBoundingClientRect(), mark=icon.getBoundingClientRect();
            if(!box.width || !mark.width || mark.left-box.right<8 || mark.right>innerWidth || pill.scrollWidth>pill.clientWidth+1)
              return '主题名称溢出或与弹窗图标间距不足';
          }
        } finally {name.textContent=original;}
        for(const row of document.querySelectorAll('.web-theme-access tr,.layout-choice')){
          const bounds=row.getBoundingClientRect();
          if(!bounds.width || bounds.left<0 || bounds.right>innerWidth+1 || row.scrollWidth>bounds.width+1)
            return '行不可见或溢出 '+row.textContent;
          if(innerWidth===1360 && row.matches('.layout-choice') && row.textContent.length<=60 && bounds.height>100)
            return '常规布局选项过高 '+bounds.height+' '+row.textContent;
          const boxes=[...row.querySelectorAll('input,button,.layout-choice label,.layout-choice small')].map(el=>el.getBoundingClientRect());
          for(const [i,a] of boxes.entries()){
            if(a.left<bounds.left-1 || a.right>bounds.right+1 || boxes.slice(i+1).some(b=>
              a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top))
              return '控件重叠或超出行宽 '+row.textContent;
          }
        }
        return '';
      })()`);
      assert.equal(problem,'',width+'px '+problem);
    });
    if(guests.length){
      const key=e=>e.provider+'/'+(e.localId??e.id);
      const cells=await js(`[...document.querySelectorAll('.web-theme-access tbody tr[data-theme]')].flatMap(row=>
        [...row.querySelectorAll('input[data-visibility]')].map(input=>row.dataset.theme+'/'+input.dataset.visibility)).sort()`);
      assert.deepEqual(cells,guests.flatMap(e=>surfaces.filter(s=>e.surfaces.includes(s)).map(s=>key(e)+'/'+s)).sort(),
        '每个主题都应直接展示所支持页面的授权选项');
      const confirmChange=async (selector,accept=true)=>{
        await click(selector);
        await click('.confirm-dialog[open] '+(accept?'.confirm-discard':'.confirm-cancel'));
        await wait('!'+query('.confirm-dialog[open]'),'授权确认未关闭');
      };
      const sample=guests.find(e=>surfaces.every(s=>e.surfaces.includes(s)))??guests[0];
      const supported=surfaces.filter(s=>sample.surfaces.includes(s));
      const targets=supported.map(s=>
        '.web-theme-access tr[data-theme="'+key(sample)+'"] [data-visibility='+s+']');
      await confirmChange(targets[0],false);
      for(const target of targets){
        assert.equal(await js(query(target)+'.checked'),false);
        await confirmChange(target);
        await wait(query(target)+'.matches(":checked:enabled")','授权未保存');
      }
      const mixed='.web-theme-access [data-all-visibility='+supported[0]+']';
      if(await js('!!'+query(mixed))){
        await confirmChange(mixed,false);
        assert.equal(await js(query(mixed)+'.indeterminate'),true,'取消全选后应保留半选状态');
      }
      for(const target of targets){
        assert.equal(await js(query(target)+'.checked'),true,'另一页面的授权不应被覆盖');
        await js(query(target)+'.focus({preventScroll:true})');
        await click(target);
        await wait(query(target)+'.matches(":not(:checked):enabled")','无法撤销开放');
        await wait('document.activeElement==='+query(target),'撤销后未恢复复选框焦点');
      }
      for(const surface of surfaces){
        const count=guests.filter(e=>e.surfaces.includes(surface)).length;
        const all='.web-theme-access [data-all-visibility='+surface+']';
        assert.equal(await js('!!'+query(all)),count>1);
        if(count<2)continue;
        for(const enable of [true,false]){
          await confirmChange(all);
          const cells='.web-theme-access [data-visibility='+surface+']:enabled'+(enable?':checked':':not(:checked)');
          await wait('document.querySelectorAll('+JSON.stringify(cells)+').length==='+count,'批量切换未生效 '+surface);
          assert.equal(await js('document.querySelectorAll(".web-theme-access [data-visibility]:checked").length'),enable?count:0);
        }
      }
      await click('.web-theme-access summary');
      console.log('外观 · 已核对访客主题列表、按页面授权、取消与撤销');
    }
    const selected=new Map();
    for(const ext of layouts) {
      const selector='.extension-options input[data-extension="'+ext.provider+'/'+ext.id+'"]';
      await wait(query(selector),'缺少布局选项');
      const previous=selected.get(ext.slot);
      const readSelection=()=>js('[...document.querySelectorAll(".layout-slot input:checked")].map(el=>el.dataset.extension)');
      const original=await readSelection();
      await js(query(selector)+'.closest(".layout-choice").querySelector("button").click()');
      await wait(query('.confirm-dialog[open] .confirm-discard'),'缺少试用确认');
      if(previous && ext.mode==='replace') {
        const warning=await js(query('.confirm-dialog[open]')+'.innerText');
        assert.ok(warning.includes(previous.name)&&warning.includes(ext.name),'未说明待替换项');
      }
      await click('.confirm-dialog[open] .confirm-discard');
      await wait(query('.layout-trial')+' && '+query(selector)+'.checked','试用未生效');
      await click('.layout-trial .secondary-button');
      await wait('!'+query('.layout-trial'),'无法取消试用');
      assert.deepEqual(await readSelection(),original,'取消后组合有变化');
      await click(selector);
      await wait(query('.confirm-dialog[open] .confirm-cancel'),'缺少授权确认');
      await click('.confirm-cancel');
      assert.equal(await js(query(selector)+'.checked'),false);
      await click(selector);
      await wait(query('.confirm-dialog[open] .confirm-discard'),'缺少再次授权入口');
      await click('.confirm-discard');
      await wait(query(selector)+'.checked','授权后未启用');
      selected.set(ext.slot,ext);
      if(ext.mode==='replace') {
        const area={'shell.navigation':'navigation','shell.layout':'frame','overview.layout':'overview','tool.card':'card'}[ext.slot];
        assert.ok(area);
        await wait(query('.app')+'.dataset.'+area+'==='+JSON.stringify(ext.layout.variant),'未切换 '+ext.slot);
      }
    }
    for(const slot of ['overview.widgets','shell.status']){
      const rows=layouts.filter(e=>e.slot===slot);
      if(rows.length<2)continue;
      const list='.layout-slot[data-slot="'+slot+'"]';
      const order=()=>js('[...document.querySelectorAll('+JSON.stringify(list+' input:checked')+')].map(el=>el.dataset.extension)');
      const start=await order();
      assert.equal(start.length,rows.length);
      await click(list+' .layout-order button:last-child');
      assert.deepEqual(await order(),[start[1],start[0],...start.slice(2)]);
      await click('.extension-options .layout-undo .text-button');
      assert.deepEqual(await order(),start);
    }
    if(layouts.length){
      await js('document.querySelector(".layout-slot input:checked").scrollIntoView({block:"center",behavior:"instant"})');
      await checkLayout('布局设置','.layout-slot:has(input:checked)');
      const original=await js('localStorage.getItem("devkit:layout:1")');
      await js('window.saveWrite=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==="devkit:layout:1")throw Error("simulated");return window.saveWrite.call(this,k,v)};true');
      try {
        await click('.layout-slot input:checked');
        await wait(query('.extension-options [role=alert]'),'保存失败时缺少提示');
        assert.equal(await js('localStorage.getItem("devkit:layout:1")'),original);
      } finally {await js('Storage.prototype.setItem=window.saveWrite;delete window.saveWrite');}
    }
    await click('.sidebar .brand');
    if(layouts.some(ext=>ext.slot==='overview.widgets')) await checkLayout('总览组件','.recent-extension');
    if(layouts.some(ext=>ext.slot==='shell.status')) {
      await checkLayout('状态菜单','.extension-status');
      await click('.extension-status button');
      await wait(query('.extension-status [popover]')+'?.matches(":popover-open")','状态菜单不可达');
      await click('.extension-status button');
    }
    await click(settings);
    await click('.extension-options > button');
    await wait('document.documentElement.dataset.themeStyle==="default" && !document.querySelector(".recent-extension,.app[data-navigation],.app[data-frame],.app[data-overview],.app[data-card],.extension-status")','恢复失败');
    await click('.sidebar .brand');
    console.log('外观 · 已核对组合与恢复默认界面');
  }
  const search = registry.features[adapterTypes.search];
  if (search && !interactive) {
    const url = '/official-plugins/assets/' + search + '/worker.js?v=' + revisions[search];
    const result = await js(`new Promise((resolve, reject) => {
      const url = new URL(${JSON.stringify(url)}, document.baseURI);
      const worker = new Worker(url, { type: 'module' });
      const timer = setTimeout(() => { worker.terminate(); reject(Error('智能搜索推理超时')); }, 45000);
      worker.onerror = event => { clearTimeout(timer); worker.terminate(); reject(Error(event.message)); };
      worker.onmessage = event => { clearTimeout(timer); worker.terminate(); resolve(event.data); };
      worker.postMessage({ type: 'catalog', actions: [{ id: 'sample', authored: false }],
        phrases: [['整理会议记录']], assets: new URL('./', url).href });
      worker.postMessage({ type: 'query', id: 1, query: '整理会议记录' });
    })`);
    assert.ok(result?.id === 1 && (result.selected === 0 || result.scores?.[0] > 0.8), '智能搜索未匹配新入口');
    console.log(search + ' · 已用本地模型匹配新入口');
  }

  // The tool catalog mounts only on the first visit.
  if (tools.length) {
    await js('document.querySelector(".sidebar [title=工作台]").click()');
    await wait(query('.overview-library-entry'), '未找到工具库入口');
    await js('document.querySelector(".overview-library-entry").click()');
  }
  // Check actual React state after the last plugins-changed IPC notification.
  const card = id => '.home-catalog .tool-card[data-motion-key="' + id + '"]';
  const nav = require('./navigation-helpers.cjs')(window);
  if (tools.length) {
    const mounted = new Set(await nav.libraryIds());
    for (const id of tools) assert.ok(mounted.has(id), id + ' 未出现在总览，请检查插件的 tools 和 contributes.tools');
  }
  for (const { id, slot } of pages) {
    await wait(query('[id="panel-' + slot + '"][data-plugin-pane="' + id + '"]'),
      slot + ' 未挂载，请检查插件的 contributes.workspaces 和 desktop', 2500);
  }
  const entries = tools.length ? await nav.catalog(true).catch(cause => {
    throw new Error('工具导航与注册数量不一致，请核对插件声明和安装状态。', { cause });
  }) : [];
  const missing = tools.filter(id => !entries.some(item => item.id === id));
  assert.ok(!missing.length, '缺少工具入口 ' + missing.join('、')
    + '。请检查插件声明的工具入口。');
  for (const { id, slot, added } of pages) {
    const pane = '[id="panel-' + slot + '"][data-plugin-pane="' + id + '"]:not([hidden])';
    await js('location.hash = ' + JSON.stringify('#' + slot));
    await wait(query(pane), slot + ' 无法打开，请检查插件声明的栏目入口', 1500);
    const content = require('./plugin-test-suite.cjs').desktop('workspace-contract').selector(slot);
    const heading = query(added ? pane : pane + ' h1');
    const error = query(pane + ' > [role=alert]');
    await wait(error + ' || (!' + query(pane + ' > .loading-skeleton') + ' && '
      + heading + '?.innerText.trim() && ' + query(content ? pane + ' ' + content : pane) + ')',
      slot + ' 未渲染，请检查插件入口、src/WorkspacePlugin.tsx 和 src/workspace-bindings.ts');
    const failure = await js(error + '?.innerText');
    assert.ok(!failure, slot + ' 加载失败。' + failure);
    const title = await js(heading + '.innerText.trim().split("\\n")[0].slice(0, 100)');
    console.log(id + ' · 已打开栏目「' + title + '」');
    if (interactive) return;
    await checkLayout(slot, pane);
  }

  // Restoring the native window after 1360px emulation can switch to drawer
  // navigation. Let resize handlers settle before opening the first category.
  if (pages.length && tools.length) {
    const widths = await afterPaint();
    const [nativeWidth] = window.getContentSize();
    assert.ok(!window.webContents.debugger.isAttached() && widths.every(width => Math.abs(width - nativeWidth) <= 1),
      '进入工具前应恢复原生窗口宽度 ' + nativeWidth + '，实测 ' + widths.join('、'));
  }
  await require('./plugin-test-suite.cjs').desktop('workspace-contract').checkDraft({ js, query, wait });

  const pane = '.task-pane:not([hidden])';
  const find = selector => query(pane + ' ' + selector);
  for (const id of tools) {
    const entry = entries.find(item => item.id === id);
    if (entries.filter(item => item.name === entry.name).length > 1) {
      await nav.filterLibrary(entry.name);
      await wait(query(card(id)), '未找到同名工具 ' + id);
      await js(query(card(id) + ' .card-star[title="新建独立任务"]') + '.click()');
      await wait(find('h1') + '?.textContent === ' + JSON.stringify(entry.name), id + ' 打开工具失败');
    } else await checkStep(id, '导航打开工具', () => nav.openTool(entry.name));
    if (interactive) return;
    await wait(find('.run-button'), id + ' 未加载运行入口');
    const added = packages.some(item => item.newTools?.includes(id.split('/').at(-1)));
    if (await js('!!' + find('> [data-file-tool]'))) {
      if (added) {
        await checkLayout(id, pane);
        console.log(id + ' · 已加载文件工具，缺少对应的文件样例，未执行。');
        continue;
      }
      await checkStep(id, '文件样例', () => require('./analysis-file-smoke.cjs')(window, pane, id));
    } else {
      // Workbenches expose examples in the editor footer, the document
      // command strip, or its input popover. Select only a visible control.
      const sample = '[...' + query(pane) + '.querySelectorAll("button")].find(button => /^(示例|载入示例数据|填入示例)$/.test(button.textContent.trim()) && button.checkVisibility() && !button.disabled)';
      if (!(await js('!!(' + sample + ')'))) await js(find('.rp-input-menu > button') + '?.click()');
      await wait(sample, id + ' 缺少可执行的工具示例');
      await js(sample + '.click()');
      await wait(find('.run-button:enabled'), id + ' 未启用运行按钮');
      await js(find('.run-button') + '.click()');
      await wait(find('.status-success, ' + pane + ' .status-error'), id + ' 示例执行超时', 22_000);
      assert.ok(await js('!!' + find('.status-success')), id + ' 示例失败。' + await js(query(pane) + '.innerText.slice(-380)'));
      await require('./plugin-test-suite.cjs')('tool-sample')(id,find,wait,{window,pane,js,saveCase:require('./smoke-ipc.cjs').saveCase});
    }
    console.log(id + ' · 已运行「' + entry.name + '」示例');
    await checkLayout(id, pane);
    await js('document.querySelector(".task-tab.selected .tab-close")?.click()');
  }
  return packages.map(({ id }) => [id, revisions[id]]);
}

require(path.join(staging, 'main.cjs'));
