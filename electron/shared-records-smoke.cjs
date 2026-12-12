const assert = require('node:assert/strict');
const path = require('node:path');
const { mkdir, readFile, rename, rmdir } = require('node:fs/promises');
const { DatabaseSync } = require('node:sqlite');
const { BrowserWindow } = require('electron');
const { randomUUID } = require('node:crypto');

// The desktop owns the files. All portal reads and mutations go through its real HTTP service.
module.exports = async function records(desktop, url, visitors, results, wait) {
  const directory = process.env.DEVKIT_DEV_ROOT;
  const database = path.join(directory,'flow.sqlite');
  const sqlite = new DatabaseSync(database);
  try { sqlite.exec("CREATE TABLE sample(name TEXT); INSERT INTO sample VALUES('shared-flow-ok')"); }
  finally { sqlite.close(); }
  const ops = async (module,action,data) => {
    const result = await desktop.webContents.executeJavaScript('window.devkitOps.request(' +
      [module,action,data].map(v=>JSON.stringify(v)).join(',') + ')');
    assert.equal(result.error,undefined);
    return result.data;
  };
  const name = '双端验收';
  await ops('db-workbench','save-connection',{name,engine:'sqlite',filePath:database});
  const stack = await ops('containers','save-project',{name,directory:path.join(directory,'compose'),file:'compose.yml'});
  await ops('containers','save-compose',{id:stack.projects[0].id,content:'services: {}\n'});
  await ops('cron-jobs','upsert',{name,schedule:'0 * * * *',command:'echo shared-flow-ok',enabled:false});
  await ops('env-vault','upsert',{name,entries:[{key:'EXAMPLE',value:'shared-flow-ok',secret:true}]});
  await ops('runbooks','upsert',{name,category:'验收',risk:'low',template:'echo shared-flow-ok',params:[]});
  await ops('audit-release','upsert',{title:name,version:'v1',status:'draft',checklist:[]});
  await ops('net-diag','save-profile',{name,enabled:false,content:'127.0.0.1 example.test'});
  const initialCount = results.length;
  const ids = ['db-workbench','containers','cron-jobs','env-vault','runbooks','audit-release','net-diag'];
  desktop.setMinimumSize(360,580);
  assert.deepEqual(visitors.map(v => v.name).sort(), ['editor', 'operator', 'reader']);
  // Keep the expected actions independent of the accounts supplied to the service.
  // A missing grant or an accidental extra grant must not change both sides of the check.
  const operatorActions = { 'db-workbench': 'query', 'cron-jobs': 'control', runbooks: 'run' };
  for (const visitor of [null,...visitors]) {
    const win = visitor ? new BrowserWindow({show:false,useContentSize:true,webPreferences:{
      partition:'records-' + randomUUID(),offscreen:true,backgroundThrottling:false,sandbox:true}}) : desktop;
    const role = visitor?.name || '桌面主机';
    const js = code => win.webContents.executeJavaScript(code,true);
    try {
      if (visitor) {
        await win.loadURL(url);
        const status = await js(`fetch('/api/sharing/login',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify(${JSON.stringify({visitor:visitor.name,password:visitor.password})})}).then(r=>r.status)`);
        assert.equal(status,200);
        await win.loadURL(url);
      }
      for (const width of [1340,390]) {
        await require('./shared-viewport.cjs')(win,width);
        for (const id of ids) {
          const granted = flag => !visitor || role === 'editor' || (role === 'operator' && operatorActions[id] === flag);
          const editable = granted('edit');
          const scope = visitor ? '.portal-page:not([hidden]) .ops-workspace' : '.workspace:not([hidden]) .ops-workspace';
          const q = selector => 'document.querySelector(' + JSON.stringify(scope + ' ' + selector) + ')';
          const buttons = selector => '[...document.querySelectorAll(' + JSON.stringify(scope + ' ' + selector) + ')]';
          const button = (label, selector='button') => buttons(selector) + '.find(b => b.checkVisibility() && !b.disabled && (b.textContent.trim().includes(' + JSON.stringify(label) + ') || b.getAttribute("aria-label")===' + JSON.stringify(label) + '))';
          const click = async expr => { await wait(win,expr); await js(expr + '.click()'); };
          const title = {'db-workbench':'数据库与缓存工作台',containers:'容器与 Compose 管理','cron-jobs':'定时任务调度中心',
            'env-vault':'团队环境配置与密钥中心',runbooks:'运维脚本库与参数化手册','audit-release':'发布单与操作审计中心','net-diag':'Hosts 与端口进程管理'}[id];
          const composeFile = path.join(directory,'compose','compose.yml');
          const failRead = id === 'containers' && width === 1340;
          if (failRead) {
            await rename(composeFile,composeFile + '.held');
            await mkdir(composeFile);
          }
          await js('location.hash=' + JSON.stringify(id));
          await wait(win,q('h1') + '?.textContent===' + JSON.stringify(title));
          if (id === 'cron-jobs') {
            // A previous visit may have left execution history selected.
            await click(button('调度任务 ('));
            await wait(win,q('tbody') + '?.textContent.includes("双端验收")');
          } else {
            const back = q('button.ops-directory-back');
            await wait(win,back + '?.checkVisibility() || Boolean(' + button(name,'aside button') + ')');
            if (await js(back + '?.checkVisibility()')) await js(back + '.click()');
            await click(button(name,'aside button'));
          }
          if (id === 'db-workbench') {
            if (granted('query')) {
              await click(button('测试连通'));
              await wait(win,q('[role=status]') + '?.textContent.includes("SQLite")');
              await click(button('SQL 查询台'));
              const field = q('textarea');
              await js(`{const el=${field};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'SELECT name FROM sample');el.dispatchEvent(new Event('input',{bubbles:true}));}`);
              await click(button('执行'));
              await wait(win,q('.ops-table tbody') + '?.textContent.includes("shared-flow-ok")');
            } else assert.ok(!await js('Boolean(' + button('测试连通') + ')'));
          } else if (id === 'containers') {
            if (failRead) {
              await wait(win,button('重新读取编排文件'));
              assert.equal(await js(q('textarea') + '.readOnly'),true);
              assert.ok(!await js('Boolean(' + button('备份并保存文件') + ')'));
              await rmdir(composeFile);
              await rename(composeFile + '.held',composeFile);
              await click(button('重新读取编排文件'));
            }
            await wait(win,q('textarea') + '?.value.includes("services:")');
            assert.equal(await js(q('textarea') + '.readOnly'),!editable);
            if (editable) {
              const project = { id: stack.projects[0].id };
              const original = await readFile(composeFile, 'utf8');
              const previous = (await ops('containers','read-compose',project)).backupPath;
              const saved = () => q('.ops-banner-note[role=status]') + '?.textContent.includes("已保存")';
              await click(button('备份并保存文件'));
              await wait(win,saved());
              assert.equal(await readFile(composeFile, 'utf8'), original);
              assert.equal((await ops('containers','read-compose',project)).backupPath, previous);
              const changed = original + '# ' + randomUUID() + '\n';
              await js(`{const el=${q('textarea')};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(changed)});el.dispatchEvent(new Event('input',{bubbles:true}));}`);
              await click(button('备份并保存文件'));
              await wait(win,saved() + ' && ' + button('恢复上次备份'));
              assert.equal(await readFile(composeFile, 'utf8'), changed);
              const { backupPath } = await ops('containers','read-compose',project);
              assert.equal(await readFile(backupPath, 'utf8'), original);
              await click(button('恢复上次备份'));
              await click('[...document.querySelectorAll(".confirm-dialog button")].find(b=>b.textContent.trim()==="恢复备份")');
              await wait(win,q('.ops-banner-note[role=status]') + '?.textContent.includes("已恢复")');
              assert.equal(await readFile(composeFile, 'utf8'), original);
              assert.equal(await js(q('textarea') + '.value'), original);
            } else assert.ok(!await js('Boolean(' + button('备份并保存文件') + ')'));
          } else if (id === 'cron-jobs') {
            const run = button('立即执行');
            const before = (await ops('cron-jobs','get')).history;
            if (granted('control')) {
              await click(run);
              await wait(win,button('执行历史 (' + (before.length + 1) + ')'));
            } else assert.ok(!await js('Boolean(' + run + ')'));
            await click(button('执行历史 ('));
            if (granted('control')) {
              await wait(win,q('.ops-list summary') + '?.textContent.includes("退出码 0")');
              const latest = (await ops('cron-jobs','get')).history[0];
              assert.ok(!before.some(record => record.id === latest.id));
              assert.equal(latest.jobName, name);
              assert.equal(latest.trigger, 'manual');
              assert.equal(latest.exitCode, 0);
              assert.match(await js(q('.ops-list details') + '.textContent'), /双端验收.*shared-flow-ok/s);
            }
          } else if (id === 'env-vault') {
            const field = q('input[aria-label="EXAMPLE 的值"]');
            await wait(win,field);
            assert.notEqual(await js(field + '.value'),'shared-flow-ok');
            if (granted('reveal')) {
              await click(button('显示或隐藏 EXAMPLE'));
              await wait(win,field + '.value==="shared-flow-ok"');
              await click(button('显示或隐藏 EXAMPLE'));
              await wait(win,field + '.value!=="shared-flow-ok"');
            } else assert.ok(!await js('Boolean(' + button('显示或隐藏 EXAMPLE') + ')'));
          } else if (id === 'runbooks') {
            await wait(win,q('pre') + '?.textContent.includes("echo shared-flow-ok")');
            const run = button('在主机执行');
            if (granted('run')) {
              await click(run);
              await wait(win,q('[role=status]') + '?.textContent.includes("退出码 0")');
              await wait(win,buttons('.ops-card .ops-badge') + '.some(b=>b.textContent.includes("exit 0") && b.closest(".ops-card").querySelector("pre")?.textContent.trim()==="shared-flow-ok")');
            } else assert.ok(!await js('Boolean(' + run + ')'));
          } else if (id === 'audit-release') {
            if (editable) {
              await click(button('编辑'));
              await wait(win,'document.querySelector("dialog[open] input")?.value==="双端验收"');
              const save = '[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent.trim()==="保存发布单").click()';
              const draft = '验收草稿 ' + role + '-' + width;
              await js(`{const el=document.querySelector('dialog[open] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(draft)});el.dispatchEvent(new Event('input',{bubbles:true}));}`);
              let restore;
              if (visitor) win.webContents.session.webRequest.onBeforeRequest({urls:[url + '/api/audit-release/upsert']}, (_request,done)=>done({cancel:true}));
              else restore = require('./smoke-ipc.cjs').interruptWorkspace(win.webContents, id, '保存中断，请重试', [], 'upsert');
              try {
                await js(save);
                await wait(win,'document.querySelector("dialog[open] .pc-inline-feedback[role=status]")?.textContent.includes(' +
                  JSON.stringify(visitor ? '与共享主机的连接已中断' : '保存中断，请重试') + ')');
                assert.equal(await js('document.querySelector("dialog[open] textarea").value'),draft);
              } finally {
                if (visitor) win.webContents.session.webRequest.onBeforeRequest(null);
                else restore();
              }
              await js(save);
              await wait(win,'!document.querySelector("dialog[open]")');
              await wait(win,q('.ops-card pre') + '?.textContent.includes(' + JSON.stringify(draft) + ') || ' +
                q('.ops-split') + '?.innerText.includes(' + JSON.stringify(draft) + ')');
            } else assert.ok(!await js('Boolean(' + button('编辑') + ')'));
            await click(button('操作审计日志 ('));
            await wait(win,q('input[placeholder*="操作人"]'));
            await click(button('发布单 ('));
          } else {
            await wait(win,q('textarea') + '?.value.includes("example.test")');
            assert.equal(await js(q('textarea') + '.readOnly'),!editable);
            if (editable) { await click(button('保存方案')); await wait(win,q('[role=status]') + '?.textContent.includes("已保存")'); }
            await click(button('端口占用排查 ('));
            await wait(win,q('input[placeholder]'));
            await click(button('Hosts 方案管理 ('));
          }
          results.push({role,id,width,flow:'已有记录的读取与授权操作'});
        }
      }
    } finally { if (visitor) win.destroy(); }
  }
  const records = results.slice(initialCount);
  assert.equal(new Set(records.map(r => JSON.stringify([r.role,r.id,r.width]))).size, ids.length * 2 * (visitors.length + 1));
  console.log('已有记录读写与权限', records.length, '项');
};
