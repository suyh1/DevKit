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
      await verify(window);
      clearTimeout(timeout);
      if (!interactive) return app.exit(0);
      window.show = show;
      window.setTitle('DevKit · 插件联调 · 临时配置');
      show();
      console.log('已打开插件联调窗口。关闭窗口后结束本次联调。');
    } catch (error) { abort(error); }
  });
});

async function verify(window) {
  const js = code => window.webContents.executeJavaScript(code, true);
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
  async function checkLayout(id, selector) {
    const size = window.getSize(), minimum = window.getMinimumSize();
    const resize = require('./shared-viewport.cjs');
    try {
      window.setMinimumSize(360, 600);
      for (const width of [390, 1360]) {
        await resize(window, width);
        // Let the hidden window paint the new viewport before checking transition opacity.
        await js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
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
        const slot = value.id ?? value;
        // SSH Node packages are picked by remote target, while the registry
        // exposes a single shared feature across all target platforms.
        if (group === 'features' && slot === 'ssh-node-v1' && plugin.kind === 'runtime') {
          const provider = registry.features[slot];
          assert.ok(plugins.some(item => item.id === provider && item.kind === 'runtime'
            && item.contributes.features.includes(slot) && revisions[provider]), id + ' 未注册 SSH Node 运行时。');
          console.log(id + ' · 已启用目标平台运行时，未连接远程主机。');
          continue;
        }
        assert.equal(registry[group]?.[slot], id, id + ' 未注册 ' + group + '/' + slot
          + '，请检查 shared/workspace-plugins.mjs、shared/sharing.mjs 和清单中的贡献项。');
        if (group === 'tools') tools.push(slot);
        else if (group === 'workspaces') pages.push({ id, slot, added: newWorkspaces.includes(slot) });
        else if (slot !== 'task-search-v1' && !['themes','ui'].includes(group)) console.log(id + ' · ' + group + '/' + slot + ' 已注册，未执行该扩展的功能测试。');
      }
    }
    console.log(id + ' · 已导入并核对 SHA-256 ' + sha256);
  }

  if (!interactive && extensions.length) {
    const click = selector => js(query(selector)+'.click()');
    const settings = '.sidebar button[title="设置"]';
    await click(settings);
    await wait(query('.extension-options')+'?.checkVisibility()', '设置未打开');
    const themes=extensions.filter(e=>e.tokensVersion);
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
          if(tokens.finish==='translucent') assert.match(await js('getComputedStyle(document.querySelector(".settings-section")).backdropFilter'),/blur\(24px\)/);
          if(tokens.finish==='blend') assert.match(await js('getComputedStyle(document.querySelector(".home-launch .smart-open")).backgroundImage'),/linear-gradient/);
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
    if(themes.some(e=>e.surfaces.includes('portal'))){
      await click('.web-theme-access summary');
      const target='.web-theme-access [data-visibility=portal]';
      await wait(query(target),'缺少共享主题授权');
      await click(target);
      await wait(query('.confirm-dialog[open] .confirm-cancel'),'缺少开放确认');
      await click('.confirm-cancel');
      assert.equal(await js(query(target)+'.checked'),false);
      await click(target);
      await wait(query('.confirm-dialog[open] .confirm-discard'),'缺少授权入口');
      await click('.confirm-discard');
      await wait(query(target)+'.matches(":checked:enabled")','授权未保存');
      if(await js('!!'+query('.web-theme-access [data-visibility=transfer]')))
        assert.equal(await js(query('.web-theme-access [data-visibility=transfer]')+'.checked'),false);
      await click(target);
      await wait('!'+query(target)+'.checked','无法撤销开放');
      await click('.web-theme-access summary');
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
      await click('.extension-options > .text-button');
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
  const search = registry.features['task-search-v1'];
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

  // Check actual React state after the last plugins-changed IPC notification.
  const card = id => '.home-catalog .tool-card[data-motion-key="' + id + '"]';
  for (const id of tools) {
    await wait(query(card(id)), id + ' 未出现在总览，请检查插件的 tools 和 contributes.tools', 2500);
  }
  for (const { id, slot } of pages) {
    await wait(query('#panel-' + slot + '[data-plugin-pane="' + id + '"]'),
      slot + ' 未挂载，请检查插件的 contributes.workspaces 和 desktop', 2500);
  }
  const nav = require('./navigation-helpers.cjs')(window);
  const entries = tools.length ? await nav.catalog(true).catch(cause => {
    throw new Error('工具导航与注册数量不一致，请核对插件声明和安装状态。', { cause });
  }) : [];
  const missing = tools.filter(id => !entries.some(item => item.id === id));
  assert.ok(!missing.length, '缺少工具入口 ' + missing.join('、')
    + '。请检查插件声明的工具入口。');
  for (const { id, slot, added } of pages) {
    const pane = '#panel-' + slot + '[data-plugin-pane="' + id + '"]:not([hidden])';
    await js('location.hash = ' + JSON.stringify('#' + slot));
    await wait(query(pane), slot + ' 无法打开，请检查插件声明的栏目入口', 1500);
    const content = { mock: '.mock-layout', whiteboard: '.board-layout', relay: '.relay-workspace',
      'project-todos': '.td-shell', 'project-archive': '.project-archive' }[slot];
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

  // Only the disposable cross-repository fixture declares this throw button.
  if (await js('!!document.querySelector("#panel-demo-panel [data-fail-panel]")')) {
    const click = selector => js(query(selector) + '.click()');
    const fill = (selector, text) => js(`{
      const input = ${query(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    }`);
    const cron = '#panel-cron-jobs', dialog = cron + ' dialog[open]', name = dialog + ' input[name=name]';
    const remount = async () => {
      await js('window.devkitPlugins.request("disable","cron-jobs")');
      await wait('!' + query(cron), '停用后栏目仍在');
      await js('window.devkitPlugins.request("enable","cron-jobs")');
      await wait(query(cron), '重新启用后未挂载栏目');
      await js("location.hash = '#cron-jobs'");
      await wait(query(cron + ':not([hidden]) .ops-header-actions .run-button'), '未能返回定时任务');
    };
    await click('.breadcrumb button:nth-child(2)');
    await wait(query('.overview-workspace:not([hidden]) .smart-open textarea'), '未打开总览');
    const sample = '检查参数 /Home/Case Folder';
    const panelAction = '[...document.querySelectorAll(".smart-open .smart-suggestion")].find(b => b.textContent.includes("参数联调面板"))';
    await fill('.smart-open textarea', sample);
    await wait(panelAction, '总览未加载插件声明的命令');
    await js(panelAction + '.click()');
    await wait(query('#panel-demo-panel:not([hidden]) output') + '?.textContent === ' + JSON.stringify(sample), '工作区未收到原始参数');
    await click('.breadcrumb button:nth-child(2)');
    await wait(query('.overview-workspace:not([hidden]) .smart-open textarea'), '未返回总览');
    await js('window.devkitPlugins.request("disable","demo-panel")');
    await wait('!' + query('#panel-demo-panel') + ' && !(' + panelAction + ')', '停用后仍显示插件命令或面板');
    await js('window.devkitPlugins.request("enable","demo-panel")');
    await wait(query('#panel-demo-panel'), '重新启用后未恢复插件面板');
    console.log('动态命令带入和停用清理通过');
    await fill('.smart-open textarea', '0 9 * * *');
    const suggestion = '[...document.querySelectorAll(".smart-open .smart-suggestion")].find(b => b.textContent.includes("定时任务调度中心"))';
    await wait(suggestion, '无法从总览选择定时任务');
    await js(suggestion + '.click()');
    await wait(query(dialog + ' input[name=schedule]') + '?.value === "0 9 * * *"', '未带入总览输入');
    await click(dialog + ' button[aria-label=关闭]');
    await wait('!' + query(dialog), '无法取消表单');
    await remount();
    await js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    assert.equal(await js('!!' + query(dialog)), false, '取消后的输入被重新播放');
    await click(cron + ' .ops-header-actions .run-button');
    await wait(query(name), '未打开新建任务表单');
    await fill(name, 'unsaved-review');
    await wait(query(dialog + ' .pc-draft-state'), '未标记未保存编辑');
    await js("location.hash = '#demo-panel'");
    const probe = '#panel-demo-panel:not([hidden]) [data-fail-panel]';
    await wait(query(probe), '未返回测试栏目');
    await click(probe);
    const retry = '#panel-demo-panel [role=alert] button';
    await wait(query(retry), '插件未独立捕获渲染故障');
    assert.equal(await js(query(cron + ' input[name=name]') + '?.value'), 'unsaved-review');
    await click(retry);
    await wait(query(probe), '插件面板重试失败');
    assert.equal(await js(`window.dispatchEvent(new CustomEvent('devkit-plugin-before-remove', {
      cancelable:true, detail:{ id:'cron-jobs' }
    }))`), false, '忽略了未保存的编辑');
    await remount();
    await wait(query(name) + '?.value === "unsaved-review"', '外部停用后未恢复草稿');
    await click(dialog + ' button[aria-label=关闭]');
    await wait('!' + query(dialog), '未关闭恢复的编辑器');
    console.log('插件渲染隔离、重试、草稿恢复及一次性总览输入通过');
  }

  const pane = '.task-pane:not([hidden])';
  const find = selector => query(pane + ' ' + selector);
  for (const id of tools) {
    const entry = entries.find(item => item.id === id);
    if (entries.filter(item => item.name === entry.name).length > 1) {
      await js(query(card(id) + ' .card-star[title="新建独立任务"]') + '.click()');
      await wait(find('h1') + '?.textContent === ' + JSON.stringify(entry.name), id + ' 打开工具失败');
    } else await nav.openTool(entry.name);
    if (interactive) return;
    await wait(find('.run-button'), id + ' 未加载运行入口');
    const added = packages.some(item => item.newTools?.includes(id));
    if (await js('!!' + find('> [data-file-tool]'))) {
      if (added) {
        await checkLayout(id, pane);
        console.log(id + ' · 已加载文件工具，缺少对应的文件样例，未执行。');
        continue;
      }
      await require('./analysis-file-smoke.cjs')(window, pane, id);
    } else {
      const sample = '[...' + query(pane) + '.querySelectorAll(".editor-footer button")].find(button => button.textContent.trim() === "示例")';
      await wait(sample, id + ' 缺少可执行的工具示例');
      await js(sample + '.click()');
      await wait(find('.run-button:enabled'), id + ' 未启用运行按钮');
      await js(find('.run-button') + '.click()');
      await wait(find('.status-success, ' + pane + ' .status-error'), id + ' 示例执行超时', 22_000);
      assert.ok(await js('!!' + find('.status-success')), id + ' 示例失败。' + await js(query(pane) + '.innerText.slice(-380)'));
      await require('./plugin-test-suite.cjs')('tool-sample')(id,find,wait);
    }
    console.log(id + ' · 已运行「' + entry.name + '」示例');
    await checkLayout(id, pane);
    await js('document.querySelector(".task-tab.selected .tab-close")?.click()');
  }
}

require(path.join(staging, 'main.cjs'));
