const assert = require('node:assert/strict');

// Local fixtures for the fresh --inventory-only window. No hosts, files or
// transfer service are contacted. Gate the slow reads instead of using sleeps.
module.exports = async function checkPerformance(window, { openWorkspace, js, resize, wait, click, painted, nginxReadActions }) {
  const contents = window.webContents;
  const local = Promise.withResolvers(), remote = Promise.withResolvers(), part = Promise.withResolvers(), resume = Promise.withResolvers();
  const started = Promise.withResolvers();
  const group = (id, phase, edit = true) => ({ id, name: id || '本机', platform: 'linux', edit, control: false, phase, revision: 1 });
  const row = (id, hostId = '') => ({ id, hostId, name: '实例 ' + id, main: '/fixture/' + id + '/conf/nginx.conf', files: [], prefix: '/fixture', platform: 'any' });
  const source = 'worker_processes auto;\nworker_rlimit_nofile 100;\n' + 'include conf/*.conf;\n'.repeat(99);
  let localReads = 0, fastReads = 0, slowReads = 0, documents = 0;
  contents.ipc.handle('devkit:nginx', async (_event, action, payload) => {
    if (action === nginxReadActions.statuses) return { data: [] };
    if (action === nginxReadActions.review) {
      const instance = row(payload.id);
      return { data: { files: [{ path: instance.main, content: source, hash: 'original' }], warnings: [],
        impacts: [{ id: instance.id, name: instance.name, files: [instance.main], references: [] }] } };
    }
    if (action === nginxReadActions.configFiles) {
      documents++;
      const content = source + (payload.id === 'ng-0' ? '#' + 'x'.repeat(33000) : '');
      return { data: { files: [{ path: row(payload.id).main, content, hash: 'original' }], warnings: [] } };
    }
    if (action !== nginxReadActions.inventory) throw Error(action);
    if (payload.scope === 'inventory-progress') return { data: [] };
    if (payload.scope === 'inventory-local') {
      if (++localReads === 1) await local.promise;
      return { data: { directory: '/fixture', revision: 1, platform: 'linux', instances: [row('ng-0'), row('ng-1')],
        groups: [group('', 'ready'), group('fast', 'connecting'), group('slow', 'connecting')] } };
    }
    const id = payload.hostId;
    if (id === 'fast') fastReads++;
    if (id === 'slow') {
      const attempt = ++slowReads;
      if (attempt === 1) {
        await remote.promise;
        return { data: { groups: [group(id, 'ready')], instances: [row('slow:old', id)] } };
      }
      if (attempt === 2) return { data: { groups: [{ ...group(id, 'failed', false), error: '测试连接失败' }], instances: [] } };
    }
    return { data: { groups: [group(id, 'ready', false)], instances: [row(id + ':new', id)] } };
  });
  const expires = Date.now() + 3600000;
  const entries = Array.from({ length: 249 }, (_, i) => ({ id: 'row-' + i, kind: 'text', text: '条目 ' + i, sender: '测试', size: 6, expires: expires + i }));
  let offset = 0, size = 0;
  const uploads = [], reports = [];
  contents.ipc.handle('devkit:save-text', async (_event, payload) => {
    reports.push(payload);
    return { data: '已取消保存' };
  });
  contents.ipc.handle('devkit:collab', async (_event, module, action, payload) => {
    if (module !== 'transfer') throw Error(module);
    if (action === 'list') return { data: { version: String(entries.length), items: payload.version === String(entries.length) ? undefined : entries } };
    if (action === 'begin' && payload.name !== 'report.bin') {
      uploads.push(payload.name);
      if (uploads.length === 2) return { error: '模拟断线' };
      return { data: { id: 'complete-' + uploads.length, complete: true, expires } };
    }
    if (action === 'send') {
      uploads.push(payload.text);
      return { data: { id: 'text', expires } };
    }
    if (action === 'begin') { size = payload.size; return { data: { id: 'upload', binary: true, offset } }; }
    if (action === 'part') {
      assert.equal(payload.offset, offset);
      offset += payload.data.byteLength;
      if (!payload.offset) { started.resolve(); await part.promise; }
      else if (payload.offset === 3 * 1048576) await resume.promise;
      else await new Promise(resolve => setTimeout(resolve, 115));
      return { data: { offset } };
    }
    if (action === 'finish') {
      assert.equal(offset, size);
      entries.push({ id: 'upload', kind: 'file', name: 'report.bin', size, sender: '测试', expires });
      return { data: { id: 'upload', expires } };
    }
    throw Error(action);
  });

  const fields = 'document.querySelectorAll(".ng-fields .ng-argument input")';
  async function setField(index, value) {
    await js('{const input = ' + fields + '[' + index + ']; input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,' + JSON.stringify(value) + ');input.dispatchEvent(new Event("input",{bubbles:true}))}');
    await js(fields + '[' + index + '].dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
    await painted();
  }
  async function more() {
    await wait(fields + '.length === 100');
    await click('.ng-fields > fieldset > .ng-tree > button');
    await wait(fields + '.length === 101');
  }
  try {
    await resize(1340);
    await openWorkspace('Nginx 配置');
    await wait('!!document.querySelector(".ng-busy")');
    await openWorkspace('局域网快传');
    await wait('document.querySelector(".collab-inbox .collab-count")?.textContent === "249" && document.querySelectorAll(".collab-inbox article").length === 10');
    await js('{ const select = document.querySelector(".collab-inbox nav select"); select.value = "24"; select.dispatchEvent(new Event("change", { bubbles:true })); }');
    await wait('document.querySelectorAll(".collab-inbox article").length === 9 && document.querySelector(".collab-inbox").textContent.includes("条目 248")');
    await js('{ const select = document.querySelector(".collab-inbox nav select"); select.value = "0"; select.dispatchEvent(new Event("change", { bubbles:true })); }');
    await wait('document.querySelectorAll(".collab-inbox article").length === 10 && document.querySelector(".collab-inbox").textContent.includes("条目 0")');
    local.resolve();
    await wait('!document.querySelector(".ng-busy")');
    await openWorkspace('Nginx 配置');
    await wait('!!document.querySelector("[data-instance-id=\\"fast:new\\"]") && !document.querySelector(".ng-busy")');
    assert.equal(localReads, 2);
    assert.match(await js('document.querySelector("[data-instance-id=ng-0] .ng-instance-select").title'), /ng-0\/conf\/nginx.conf/);
    await click('.ng-mode button[aria-label=字段配置]');
    await more();
    await setField(0, 'auto;');
    await wait(fields + '[0].matches("[aria-invalid=true]")');
    await openWorkspace('局域网快传');
    await painted();
    remote.resolve();
    await openWorkspace('Nginx 配置');
    await wait('document.querySelector(".ng-center .host-progress summary")?.textContent.includes("失败 1")');
    await click('.ng-center .host-progress summary');
    await click('.ng-center .host-progress button');
    await wait('!!document.querySelector("[data-instance-id=\\"slow:new\\"] .ng-instance-select")');
    await click('.ng-center .host-progress summary');
    await wait('!document.querySelector(".ng-center .host-progress").open');
    assert.deepEqual([localReads, fastReads, slowReads, documents], [2, 1, 3, 1]);
    assert.equal(await js('!!document.querySelector("[data-instance-id=\\"slow:old\\"]")'), false);
    assert.equal(await js(fields + '[0].value'), 'auto;');

    // Hold real parser replies and deliver the newer result first.
    await js('window.originalWorker=window.Worker; window.replies=[]; window.Worker=class extends window.originalWorker {set onmessage(cb){super.onmessage=event=>{if (event.data?.nodes) window.replies.push(()=>cb(event));else cb(event)}}};void 0');
    await setField(1, '2500');
    await wait('window.replies.length === 1');
    await setField(100, 'extra/*.conf');
    await wait('window.replies.length === 2');
    await js('window.replies.pop()();window.replies.pop()();window.Worker=window.originalWorker;void 0');
    await wait('document.querySelector(".ng-fields").getAttribute("aria-busy") === "false"');
    assert.equal(await js(fields + '.length'), 101);
    assert.ok(await js('document.activeElement === ' + fields + '[100]'));
    assert.deepEqual(await js('[0,1,100].map(i=>' + fields + '[i].value)'), ['auto;', '2500', 'extra/*.conf']);
    assert.ok(await js(fields + '[0].matches("[aria-invalid=true]") && document.querySelector(".ng-mode button[aria-label=全文编辑]").disabled'));
    await setField(0, 'auto');
    await setField(1, '100');
    await setField(100, 'conf/*.conf');
    await wait('!document.querySelector(".ng-scope[data-dirty=true]")');
    await resize(390);
    await click('.ng-browse-instances');
    await click('[data-instance-id="ng-1"] .ng-instance-select');
    await wait('document.querySelector(".ng-instance-heading h2")?.textContent.includes("ng-1") && !document.querySelector(".ng-busy")');
    await click('.ng-mode button[aria-label=字段配置]');
    await more();
    await setField(0, 'auto;');
    await setField(1, '250');
    assert.ok(await js(fields + '.length === 101 && ' + fields + '[0].matches("[aria-invalid=true]")'));
    await setField(0, 'auto');
    await setField(1, '100');
    await wait('!document.querySelector(".ng-scope[data-dirty=true]")');
    await click('.ng-preview');
    await click('.ng-review-modal[open] footer .text-button');
    await wait('document.querySelector(".ng-review-export[open] input[value=summary]")?.checked');
    assert.ok(await js('document.querySelector(".ng-review-export input[value=diff]").disabled'));
    await click('.ng-review-export input[value=full]');
    assert.ok(await js('document.querySelector(".ng-review-export footer .run-button").disabled'));
    await click('.ng-review-export input[value=summary]');
    assert.ok(await js('document.querySelector(".ng-review-export .pc-modal-body").scrollWidth <= document.querySelector(".ng-review-export .pc-modal-body").clientWidth + 1'));
    await click('.ng-review-export footer .run-button');
    await wait('document.querySelector(".ng-review-modal[open] .ng-export")?.textContent === "已取消保存"');
    assert.equal(reports.length, 1);
    assert.equal(JSON.parse(reports[0].text).范围, '影响摘要');
    assert.doesNotMatch(reports[0].text, /worker_processes|fixture|original/);
    await click('.ng-review-modal footer .secondary-button');
    await wait('!document.querySelector(".ng-review-modal")');

    await resize(1340);
    await click('[data-instance-id="ng-0"] .ng-instance-select');
    await wait('document.querySelector(".ng-instance-heading h2")?.textContent.includes("ng-0") && !document.querySelector(".ng-busy")');
    await click('[data-instance-id="slow:new"] .ng-instance-select');
    await wait('document.querySelector(".ng-instance-heading .ng-instance-delete")?.disabled && document.querySelector(".ng-instance-heading h2")?.textContent.includes("slow:new")');
    await openWorkspace('局域网快传');
    await js('{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(5*1048576)],"report.bin"));const input=document.querySelector(".collab-compose input[type=file]");input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}))}');
    await click('.collab-compose .primary-button');
    await Promise.race([started.promise, new Promise((_, reject) => {
      setTimeout(() => reject(new Error('首个快传分块未收到')), 5000).unref();
    })]);
    await wait('document.querySelector(".transfer-queue [role=status]")?.textContent.includes("report.bin · 0 B / 5.0 MiB")');
    await click('.transfer-queue [role=status] button');
    await wait('document.querySelector(".transfer-queue [role=status]")?.textContent.includes("正在暂停")');
    part.resolve();
    await wait('!document.querySelector(".collab-compose .primary-button").disabled');
    assert.equal(offset, 1048576);
    await click('.collab-compose .primary-button');
    await wait('document.querySelector(".transfer-queue [role=status]")?.textContent.includes("MiB /")');
    await js('window.originalIso=Date.prototype.toISOString; window.rowRenders=0; Date.prototype.toISOString=function(){if(+this===' + expires + ') window.rowRenders++;return window.originalIso.call(this)};void 0');
    await wait('document.querySelector(".transfer-queue [role=status]")?.textContent.includes("3.0 MiB /")');
    assert.equal(await js('window.rowRenders'), 0, 'Chunk progress must not render the inbox');
    resume.resolve();
    await wait('document.querySelector(".collab-inbox .collab-count")?.textContent === "250" && document.querySelectorAll(".collab-inbox article").length === 10 && !document.querySelector(".transfer-queue [role=status]")');
    await resize(390);
    assert.ok(await js('document.querySelector(".collab-inbox").scrollWidth <= document.querySelector(".collab-inbox").clientWidth+1'));
    await click('.transfer-switch button:nth-child(2)');
    await js(`{
      const dt = new DataTransfer();
      for (const name of ['a.zip','b.zip','c.zip']) dt.items.add(new File([name],name));
      const input = document.querySelector(".collab-compose input[type=file]");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", {bubbles:true}));
      const note = document.querySelector(".collab-compose textarea");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(note, "验收说明");
      note.dispatchEvent(new Event("input",{bubbles:true}));
    }`);
    await click('.collab-compose .primary-button');
    await wait('document.querySelector(".collab-pending small button")?.textContent === "仅重试此文件"');
    assert.deepEqual(uploads, ['a.zip', 'b.zip']);
    await click('.collab-pending small button');
    await wait('document.querySelector(".collab-compose .primary-button")?.textContent.includes("继续剩余 2 项")');
    assert.deepEqual(uploads, ['a.zip', 'b.zip', 'b.zip']);
    assert.equal(await js('document.querySelector(".collab-compose textarea").value'), '验收说明');
    await click('.collab-compose .primary-button');
    await wait('!document.querySelector(".collab-pending") && !document.querySelector(".collab-compose textarea").value');
    assert.deepEqual(uploads, ['a.zip', 'b.zip', 'b.zip', 'c.zip', '验收说明']);
    await require('./navigation-helpers.cjs')(window).openSettings();
    console.log('Resumed Nginx inventory, preserved 101 fields and transferred into a 249-entry inbox.');
  } finally {
    local.resolve(); remote.resolve(); part.resolve(); resume.resolve();
    await js('if(window.originalWorker)window.Worker=window.originalWorker;if(window.originalIso)Date.prototype.toISOString=window.originalIso;delete window.originalWorker;delete window.originalIso;delete window.rowRenders;delete window.replies');
    contents.ipc.removeHandler('devkit:nginx');
    contents.ipc.removeHandler('devkit:collab');
    contents.ipc.removeHandler('devkit:save-text');
  }
};
