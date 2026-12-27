const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

// Run the complete write/check/retry flow against a private disposable file.
// The renderer cannot direct this fixture to a real system file or stop a process.
module.exports = async function networkSmoke(window, { openWorkspace, click, wait, js, snap, fill }) {
  const { createOpsHub } = await import('../server/ops-hub.mjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'devkit-network-'));
  const hostsPath = path.join(directory, 'hosts');
  const source = '127.0.0.1 localhost\n::1 localhost\n127.0.0.1 preview.example.invalid\n';
  const profile = { name: '本地开发', enabled: true, content: '127.0.0.1 orders.example.invalid\n127.0.0.1 stock.example.invalid' };
  const ports = [{ address:'127.0.0.1', port:3010, protocol:'TCP', process:'test-listener', pid:97441 }];
  const hub = await createOpsHub(directory, { hostsPath, readPorts:async()=>ports });
  const ipc = window.webContents.ipc;
  const operations = [];
  // Hold the first preview across a paint so the focused button is really disabled.
  let releasePreview;
  const previewReady = new Promise(resolve => { releasePreview = resolve; });
  const focused = selector => wait(`document.activeElement===document.querySelector(${JSON.stringify(selector)})`);
  async function activate(selector) {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    await wait(`${target}&&!${target}.disabled`);
    await js(target + '.focus()');
    await focused(selector);
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode:'Space' });
  }
  ipc.handle('devkit:ops', async (_event, id, action, input)=>{
    assert.equal(id, 'net-diag');
    operations.push(action);
    if (action === 'preview-hosts') await previewReady;
    if (action === 'kill-port') return {error:'This fixture cannot stop processes.'};
    try { return { data:await hub.request(id,action,input) }; }
    catch (e) { return {error:e.message,status:e.status}; }
  });
  try {
    await fs.writeFile(hostsPath,source);
    await hub.request('net-diag','save-profile',profile);
    await openWorkspace('Hosts 与端口进程管理');
    const root = '.network-operations', review = '.network-review';
    const preview = '.network-primary .run-button', recheck = '.network-review-bar > button', apply = '.network-review footer .run-button';
    await wait('document.querySelectorAll(".network-main .network-pair").length===5');
    assert.equal(await js('document.querySelectorAll(".network-main .network-alignment").length'),2);
    await snap('network-preview');
    await click('编辑',root);
    const area='.network-form textarea';
    await fill(area,profile.content.split('\n')[0]);
    await activate(preview);
    await wait('document.querySelector(".network-primary .run-button").disabled');
    releasePreview();
    await wait('document.querySelector(".network-review")?.innerText.includes("stock.example.invalid")');
    await click('取消',review);
    await wait('!document.querySelector(".network-review")');
    await focused(preview);
    assert.equal(await js('document.querySelector(".network-form textarea").value'),profile.content.split('\n')[0]);
    assert.equal(await fs.readFile(hostsPath,'utf8'),source);
    await click('保存方案',root);
    await wait('document.querySelector(".network-operations [role=status]")?.textContent.includes("已保存")');
    await activate(preview);
    await wait('!!document.querySelector(".network-review .network-lines")');
    const changed=source+'# changed during review\n';
    await fs.writeFile(hostsPath,changed);
    await activate(apply);
    await wait('document.querySelector(".network-review [role=alert]")?.textContent.includes("已变化")');
    await focused(apply);
    await snap('network-conflict');
    assert.equal(await fs.readFile(hostsPath,'utf8'),changed);
    await activate(recheck);
    await wait('document.querySelector(".network-review")?.innerText.includes("changed during review")');
    await focused(recheck);
    await activate(apply);
    await wait('!document.querySelector(".network-review")');
    await focused(preview);
    const after=await fs.readFile(hostsPath,'utf8');
    assert.match(after,/orders\.example\.invalid/);
    assert.doesNotMatch(after,/stock\.example\.invalid/);
    assert.equal(await fs.readFile(path.join(directory,'ops-hub','hosts.backup.txt'),'utf8'),changed);
    await js('document.querySelector(".network-bar button[value=ports]").click()');
    await wait('document.querySelector(".network-port-row")?.innerText.includes("97441")');
    await click('详情',root);
    await click('终止进程',root);
    await wait('document.querySelector(".confirm-dialog")?.innerText.includes("97441")');
    await snap('network-port-identity');
    await click('取消','.confirm-dialog');
    await wait('!document.querySelector(".confirm-dialog")');
    assert.ok(!operations.includes('kill-port'));
    await openWorkspace('项目中心');
    console.log('Hosts comparison, draft, conflict recovery, isolated backup/write and port identity cancellation passed.');
  } finally {
    releasePreview();
    ipc.removeHandler('devkit:ops');
    await hub.close();
    await fs.rm(directory,{force:true,recursive:true});
  }
};
