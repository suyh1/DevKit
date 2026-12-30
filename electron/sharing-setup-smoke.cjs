const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function sharingSetupSmoke(window) {
  const js = code => window.webContents.executeJavaScript(code, true);
  async function request(action, input) {
    const result = await js(`window.devkitProjects.request('${action}', ${JSON.stringify(input)})`);
    assert.equal(result.error, undefined, result.error);
    return result.data;
  }
  const ui = expression => js(`(() => {
    const panel = document.querySelector('.sharing-panel');
    const q = selector => panel?.querySelector(selector);
    const settings = q('.sharing-settings');
    const history = q('.sharing-history > summary');
    const source = q('.sharing-audit li:first-child details');
    const button = (text, area = panel) => [...(area?.querySelectorAll('button') || [])]
      .find(b => b.offsetWidth && b.textContent.trim() === text);
    const password = q('[data-default-password]');
    const passwordAdmin = q('.sharing-password-admin input');
    const quick = id => q('input[data-quick-service=' + id + ']');
    const filter = q('input[aria-label=筛选共享栏目]');
    const rows = [...(panel?.querySelectorAll('.sharing-directory [data-column]') || [])];
    const current = q('.sharing-service');
    const picker = q('.sharing-directory-select');
    const action = key => q('.sharing-service[data-service=http] input[data-permission=' + key + ']');
    const confirm = document.querySelector('dialog.confirm-dialog[open]');
    const change = (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const reachable = el => {
      if (!el?.offsetWidth) return false;
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    };
    return (${expression});
  })()`);
  async function wait(expression) {
    for (let i = 0; i < 160; i++) {
      if (await ui(expression)) return;
      await delay(50);
    }
    throw new Error('Sharing setup condition failed: ' + expression);
  }
  async function click(target) {
    await wait(`${target}?.offsetWidth && !${target}.matches(':disabled')`);
    await ui(`${target}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await wait(`reachable(${target})`);
    await ui(`${target}.click()`);
  }
  async function checkLayout(narrow) {
    window.setSize(...(narrow ? [390, 600] : [1280, 820]));
    await wait(narrow ? 'innerWidth <= 392' : 'innerWidth >= 1000');
    await wait('reachable(q("footer .run-button")) && !!button("选择栏目", settings)');
    assert.ok(await ui('[q("dialog"), q(".pc-modal-body"), settings].every(e => e.scrollWidth <= e.clientWidth + 1)'));
    await click('q("button[value=services]")');
    await wait('filter?.offsetWidth && rows.length > 1');
    for (const pos of ['0', 'rows.length - 1']) {
      if (narrow) {
        await wait('!!picker?.offsetWidth');
        await ui(`(picker.value = rows[${pos}].dataset.column, picker.dispatchEvent(new Event('change', { bubbles: true })))`);
      } else {
        await click(`rows[${pos}]`);
      }
      await wait(`current.dataset.service === rows[${pos}].dataset.column`);
      await ui('current.querySelector(".sharing-service-toggle input").scrollIntoView({ block: "center", behavior: "instant" })');
      await wait('reachable(current.querySelector(".sharing-service-toggle input")) && reachable(q("footer .run-button"))');
    }
    assert.ok(await ui('[q(".pc-modal-body"), current, ...rows].every(e => e.scrollWidth <= e.clientWidth + 1)'));
    await click('q("button[value=settings]")');
  }

  assert.equal((await request('sharing')).running, false);
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const size = window.getSize(), minimum = window.getMinimumSize();
  try {
    await request('save-sharing-stopped', {
      host: '127.0.0.1', port, autoStart: false, tls: null, allowDefault: true, visitors: [],
      password: randomBytes(16).toString('hex'),
      services: { projects: { enabled: true }, http: { enabled: false }, nginx: { enabled: false } },
    });
    window.setMinimumSize(360, 600);
    await js('document.querySelector(".global-sharing-button").click()');
    await checkLayout(true);
    await wait('passwordAdmin && !passwordAdmin.checked');
    await click('passwordAdmin');
    await wait('confirm?.innerText.includes("所有持有通用口令")');
    await click('button("取消", confirm)');
    await wait('!confirm && !passwordAdmin.checked');
    await click('passwordAdmin');
    await click('button("确认授予", confirm)');
    await wait('!confirm && passwordAdmin.checked');
    await checkLayout(false);
    await click('button("选择栏目", settings)');
    await click('quick("http")');
    await click('button("返回共享设置")');
    await click('button("生成口令", settings)');
    await wait('password.type === "password" && password.value.length >= 8');
    const secret = await ui('password.value');
    await click('q("button[value=named]")');
    await wait('!password?.offsetWidth');
    await click('q("button[value=shared]")');
    await wait('password?.offsetWidth');
    assert.ok(await ui('password.value') === secret);
    assert.equal(await ui('passwordAdmin.checked'), false);

    await click('q("button[value=services]")');
    await ui('change(filter, "HTTP")');
    await wait('rows.length >= 1 && action("send") && !action("send").checked && !action("edit").checked');
    console.log('Sharing workspaces matching HTTP:', await ui('rows.length'));
    await ui('change(filter, "HTTP 调试")');
    await wait('rows.length === 1 && action("send") && !action("send").checked && !action("edit").checked');
    await click('action("send")');
    await click('q("button[value=settings]")');
    await wait('settings.innerText.includes("HTTP 调试") && settings.innerText.includes("项目中心")');
    await click('q("button[value=services]")');
    await wait('filter.value === "HTTP 调试" && action("send").checked && !action("edit").checked');
    await click('button("批量设置")');
    await click('button("关闭栏目")');
    await wait('confirm?.querySelectorAll(".sharing-changes li").length === 1 && action("send").checked');
    await click('confirm.querySelector(".confirm-discard")');
    await wait('!confirm && !quick("http").checked');
    await ui('change(filter, "")');
    await wait('quick("projects")?.checked');
    await click('quick("http")');
    await click('quick("nginx")');
    await ui('change(filter, "HTTP 调试")');
    await click('button("还原栏目")');
    await wait('!quick("http").checked');
    await ui('change(filter, "")');
    await wait('quick("projects")?.checked && quick("nginx")?.checked');
    await click('quick("nginx")');
    await click('q("button[value=settings]")');
    await click('button("选择栏目", settings)');
    await click('q("button[data-column=http]")');
    await wait('!quick("http").checked && !!action("send")');
    await click('action("send")');
    await wait('confirm?.querySelectorAll(".sharing-changes li").length === 1 && !quick("http").checked');
    await click('confirm.querySelector(".confirm-discard")');
    await wait('quick("http").checked && action("send").checked && !action("edit").checked');
    await click('button("返回共享设置")');
    await wait('settings.offsetWidth && settings.innerText.includes("HTTP 调试")');
    await click('q("button[value=services]")');
    await click('quick("http")');
    await click('q("button[value=settings]")');
    assert.ok(await ui('password.value') === secret);
    await wait('q(".sharing-people")?.textContent.includes("添加访客")');
    await click('q(".sharing-people")');
    await wait('reachable(q("[data-visitor-field=name]")) && document.activeElement === q("[data-visitor-field=name]")');
    await click('button("移除访客")');
    await click('q("button[value=settings]")');
    await click('passwordAdmin');
    await click('button("确认授予", confirm)');
    await wait('!confirm && passwordAdmin.checked');
    await click('button("开启共享")');
    const address = JSON.stringify('http://127.0.0.1:' + port + '/');
    await wait(`settings.innerText.includes(${address}) && !q("dialog[aria-busy=true]")`);
    const live = await request('sharing');
    assert.ok(live.running && live.allowDefault && live.services.projects.enabled && !live.services.http.enabled);
    assert.equal(live.visitors.length, 0);
    assert.equal(live.passwordRemoteAdmin, true);
    const occupied = net.createServer();
    await new Promise((resolve, reject) => occupied.once('error', reject).listen(0, '127.0.0.1', resolve));
    const busyPort = occupied.address().port;
    try {
      await ui(`change(q('input[type=number]'), ${busyPort})`);
      await click('button("保存并应用")');
      await wait('q("footer .pc-error")?.textContent.includes("设置未应用")');
      assert.ok(await ui(`settings.innerText.includes(${address}) && +q('input[type=number]').value === ${busyPort}`));
      assert.equal((await request('sharing')).port, port);
    } finally { await new Promise(resolve => occupied.close(resolve)); }
    await click('button("保存并应用")');
    await wait(`settings.innerText.includes("http://127.0.0.1:${busyPort}/") && !q(".pc-draft-state")`);
    await ui(`change(q('input[type=number]'), ${port})`);
    await click('button("保存并应用")');
    await wait(`settings.innerText.includes(${address}) && !q(".pc-draft-state")`);
    const draftPort = port === 65535 ? port - 1 : port + 1;
    await ui(`change(q('input[type=number]'), ${draftPort})`);
    await wait(`!!q(".pc-draft-state") && settings.innerText.includes(${address})`);
    const origin = 'http://127.0.0.1:' + port;
    for (const [credential, status] of [[secret + 'x', 401], [secret, 200]]) {
      const response = await fetch(origin + '/api/sharing/login', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.77' },
        body: JSON.stringify({ password: credential }),
      });
      assert.equal(response.status, status);
      const data = await response.json();
      assert.equal(data.sourceAddress, undefined);
      assert.equal(data.remoteAdmin, status === 200 ? true : undefined);
    }
    await click('button("生成口令", settings)');
    await wait('password.type === "password" && password.value.length >= 8');
    const draftPassword = await ui('password.value');
    await click('history');
    await wait('source && !source.open && q(".sharing-audit li:nth-child(2) strong")?.textContent === "已拒绝"');
    await ui('source.querySelector("summary").focus()');
    const key = keyCode => {
      for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode });
    };
    key('Space');
    await wait('source.open && reachable(source.querySelector("code")) && source.querySelector("code").textContent === "127.0.0.1"');
    if (process.env.DEVKIT_TEST_OUTPUT) {
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      const file = require('node:path').join(process.env.DEVKIT_TEST_OUTPUT, 'sharing-access-history.png');
      await require('node:fs/promises').writeFile(file, (await window.webContents.capturePage()).toPNG());
    }
    key('Escape');
    await wait('!history.parentElement.open && document.activeElement === history');
    assert.ok(await ui('password.value') === draftPassword);
    assert.equal(await ui('q("input[type=number]").value'), String(draftPort));
    await ui('change(password, "")');
    console.log('Host-only access history, peer address, Escape focus and unsaved drafts passed.');
    await ui(`change(q('input[type=number]'), ${port})`);
    await wait('!q(".pc-draft-state")');
    await click('button("停止共享")');
    await wait(`!settings.innerText.includes(${address}) && !!button("开启共享")`);
    await click('q("button[aria-label=关闭共享设置]")');
    await wait('!panel');
    assert.equal((await request('sharing')).running, false);
    console.log('Sharing setup, filtered bulk changes, visitor handoff and live address passed.');
  } finally {
    window.setSize(...size);
    window.setMinimumSize(...minimum);
    await request('stop');
  }
};
