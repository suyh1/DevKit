const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function visitorSettingsSmoke(window) {
  const js = code => window.webContents.executeJavaScript(code, true);
  const request = async (action, input) => {
    const result = await js(`window.devkitProjects.request('${action}', ${JSON.stringify(input)})`);
    assert.equal(result.error, undefined, result.error);
    return result.data;
  };
  const ui = expression => js(`(() => {
    const panel = document.querySelector('.sharing-panel');
    const q = selector => panel?.querySelector(selector);
    const visitors = q('button[value=visitors]');
    const section = q('.sharing-visitors');
    const list = section?.querySelector('select[aria-label=选择访客]');
    const row = index => section?.querySelector('.sharing-visitor-list button[data-visitor-index="' + index + '"]');
    const search = section?.querySelector('input[aria-label=搜索访客]');
    const card = section?.querySelector('.sharing-visitor');
    const name = card?.querySelector('input[data-visitor-field=name]');
    const password = card?.querySelector('input[data-visitor-field=password]');
    const grant = card?.querySelector('.sharing-visitor-service[data-service=projects] input');
    const projectEdit = card?.querySelector('.sharing-visitor-service[data-service=projects] input[data-permission=edit]');
    const scope = card?.querySelector('.sharing-visitor-service[data-service=projects] button[aria-label=项目范围]');
    const selected = card?.querySelector('.sharing-scope button[value=selected]');
    const http = card?.querySelector('.sharing-visitor-service[data-service=http] input');
    const send = card?.querySelector('.sharing-visitor-service[data-service=http] input[data-permission=send]');
    const edit = card?.querySelector('.sharing-visitor-service[data-service=http] input[data-permission=edit]');
    const action = text => [...section.querySelectorAll('button')].find(e => e.textContent.trim() === text);
    const confirmation = document.querySelector('dialog.confirm-dialog[open]');
    const footer = text => [...panel.querySelectorAll('footer button')].find(e => e.textContent.trim() === text);
    const apply = q('footer .run-button');
    const change = (el, value) => {
      const select = el instanceof HTMLSelectElement;
      Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
    };
    const center = el => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    };
    const reachable = el => {
      if (!el?.clientWidth) return false;
      const { x, y } = center(el);
      return el.contains(document.elementFromPoint(x, y));
    };
    const focused = el => el === document.activeElement && reachable(el);
    const enter = el => !el.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', bubbles: true, cancelable: true
    }));
    return (${expression});
  })()`);
  async function wait(expression) {
    for (let i = 0; i < 160; i++) {
      if (await ui(expression)) return;
      await delay(50);
    }
    throw new Error('Visitor settings condition failed: ' + expression);
  }
  async function open(projectsEnabled = true) {
    await js('document.querySelector(".global-sharing-button").click()');
    await wait('visitors && !visitors.matches(":disabled") && !!apply');
    await ui('visitors.click()');
    await wait(`grant?.checked === ${projectsEnabled} && card.clientWidth > 0`);
  }
  async function saveAndClose() {
    await ui('apply.click()');
    await wait('!panel || (!q(".pc-draft-state") && !q("dialog[aria-busy=true]"))');
    await ui('q("button[aria-label=关闭共享设置]")?.click()');
    await wait('!panel');
    return request('sharing');
  }
  async function chooseVisitor(index) {
    await wait(`!!row(${index})?.clientWidth`);
    await ui(`row(${index}).scrollIntoView({ block: 'nearest', behavior: 'instant' })`);
    await wait(`reachable(row(${index}))`);
    const point = await ui(`center(row(${index}))`);
    for (const type of ['mouseDown', 'mouseUp'])
      window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
    await wait(`row(${index})?.getAttribute('aria-pressed') === 'true'`);
  }
  async function checkVisitor(index, visitor, narrow = false) {
    if (narrow) {
      await wait('!!list?.clientWidth');
      await ui(`change(list, "${index}")`);
    } else await chooseVisitor(index);
    await wait(`list.value === "${index}" && name?.value === ${JSON.stringify(visitor.name)} && grant?.checked`);
    assert.equal(await ui('section.querySelectorAll(".sharing-visitor").length'), 1);
    assert.ok(await ui(`[q('dialog'), q('.pc-modal-body'), section, ${narrow ? 'list' : "q('.sharing-visitor-list')"},
      card, ...card.querySelectorAll('.sharing-visitor-service')]
      .every(e => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth + 1)`), 'Visitor controls fit without horizontal scrolling');
  }
  async function validate(field) {
    await ui('q("button[value=settings]").click()');
    await wait('visitors.getAttribute("aria-pressed") === "false"');
    await ui('apply.click()');
    await wait(`visitors.getAttribute("aria-pressed") === "true" && focused(${field})`);
  }

  const previous = await request('sharing');
  assert.equal(previous.running, false);
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const services = { projects: { enabled: true }, nginx: { enabled: false }, http: { enabled: false } };
  const settings = { host: '127.0.0.1', port, autoStart: false, tls: null, services,
    password: randomBytes(16).toString('hex') };
  const visitors = Array.from({ length: 30 }, (_, i) => ({
    name: '测试访客'.repeat(10) + '-' + i, password: randomBytes(16).toString('hex'), services,
  }));
  const size = window.getSize(), minimum = window.getMinimumSize();
  try {
    window.setSize(1280, 820);
    if (!previous.hasPassword) {
      // On a fresh installation, preparing a visitor does not require publishing a default login.
      await request('save-sharing-stopped', { ...settings, services: { ...services, projects: { enabled: false } },
        password: '', allowDefault: true, visitors: [] });
      await js('document.querySelector(".global-sharing-button").click()');
      await wait('visitors && !visitors.matches(":disabled") && !!apply');
      await ui('visitors.click()');
      await wait('reachable(action("添加第一位访客"))');
      assert.equal(await ui('section.querySelectorAll(".sharing-add-visitor").length'), 1);
      await ui('action("添加第一位访客").click()');
      await wait('focused(name)');
      await ui('change(name, "待分配访客")');
      await ui('action("生成口令").click()');
      await wait('!grant && password.value.length >= 8 && reachable(action("选择开放栏目"))');
      await ui('action("选择开放栏目").click()');
      await wait('!!q("[data-column=projects]")');
      await ui('q("[data-column=projects]").click()');
      await wait('reachable(q("[aria-label=开放项目中心]"))');
      await ui('q("[aria-label=开放项目中心]").click()');
      await ui('footer("返回访客权限").click()');
      await wait('focused(grant) && !grant.checked && name.value === "待分配访客" && password.value.length >= 8');
      await ui('grant.click()');
      await ui('footer("仅保存设置").click()');
      await wait('!q(".pc-draft-state") && !q("dialog[aria-busy=true]")');
      const staged = await request('sharing');
      assert.equal(staged.running, false);
      assert.ok(!staged.hasPassword && staged.visitors[0].services.projects.enabled);
      await ui('apply.click()');
      await wait('focused(q("[data-default-password]"))');
      assert.equal((await request('sharing')).running, false);
      await ui('q("button[aria-label=关闭共享设置]").click()');
      await wait('!panel');
    }
    await request('start', { ...settings, allowDefault: false, visitors: visitors.slice(0, 1) });
    await open();
    await ui('action("清空权限").click()');
    await wait('!grant.checked && apply.textContent.includes("保存并停止共享") && !apply.matches(":disabled")');
    const stopped = await saveAndClose();
    assert.equal(stopped.running, false);
    assert.equal(stopped.visitors[0].services.projects.enabled, false);

    const two = { ...services, projects: { enabled: true, edit: true }, http: { enabled: true } };
    await request('start', { ...settings, services: two, allowDefault: false, visitors: [{ ...visitors[0], services: two }] });
    await open();
    await ui('change(q("[aria-label=筛选访客栏目]"), "HTTP")');
    await wait('!grant && card.querySelectorAll(".sharing-visitor-service").length === 1');
    await ui('card.querySelector("[data-service=http] .visitor-blocked").click()');
    await wait('reachable(footer("返回访客权限")) && q("[aria-label=筛选共享栏目]").value === "HTTP 调试"');
    await wait('reachable(q(".sharing-service[data-service=http] .sharing-service-permissions input"))');
    await ui('footer("返回访客权限").click()');
    await wait('visitors.getAttribute("aria-pressed") === "true" && !grant && http.checked && !q(".pc-draft-state")');
    await ui('action("清空权限").click()');
    await wait('action("撤销全部访客更改") && !card.querySelector("[data-service=http] input").checked');
    await ui('action("撤销全部访客更改").click()');
    await wait('grant?.checked && card.querySelector("[data-service=http] input").checked && !q(".pc-draft-state")');
    await ui('grant.click()');
    await wait('!grant.checked && !!footer("停止共享")');
    await ui('footer("停止共享").click()');
    await wait('!grant.checked && !!footer("仅保存设置") && !footer("仅保存设置").matches(":disabled")');
    assert.equal((await request('sharing')).visitors[0].services.projects.enabled, true);
    await ui('footer("仅保存设置").click()');
    await wait('!q(".pc-draft-state") && !q("dialog[aria-busy=true]")');
    const offline = await request('sharing');
    assert.equal(offline.running, false);
    assert.equal(offline.visitors[0].services.projects.enabled, false);
    assert.equal(offline.visitors[0].services.http.enabled, true);
    await ui('q("button[aria-label=关闭共享设置]").click()');
    await wait('!panel');

    // The host offers both HTTP operations. A single click grants only send.
    const host = { ...two, http: { enabled: true, edit: true, send: true } };
    const paused = { ...services, projects: { enabled: false }, nginx: { enabled: true } };
    const before = await request('start', { ...settings, services: host, allowDefault: true,
      visitors: [{ ...visitors[0], name: '指定项目访客', services: paused }, visitors[1]] });
    await open(false);
    await wait('!http.checked && !send.checked && !send.matches(":disabled")');
    await ui('send.click()');
    await wait('confirmation?.textContent.includes("同时授予") && !http.checked && !send.checked');
    await ui('confirmation.querySelector(".confirm-cancel").click()');
    await wait('!confirmation && !http.checked && !send.checked');
    await ui('send.click()');
    await wait('!!confirmation');
    await ui('confirmation.querySelector(".confirm-discard").click()');
    await wait('http.checked && send.checked && !edit.checked && !grant.checked');
    await ui('card.querySelector(".visitor-effective summary").click()');
    await wait('card.querySelector("[data-access=http]")?.textContent.includes("发送调试请求") && card.querySelector("[data-access=nginx]")?.textContent.includes("主机未开放")');
    await ui('card.querySelector(".visitor-effective summary").click()');
    await ui('action("仅允许访客登录").click()');
    await wait('!!action("撤回") && !action("仅允许访客登录")');
    await ui('action("撤回").click()');
    await wait('!action("撤回") && !!action("仅允许访客登录") && send.checked');

    await ui('action("全选查看").click()');
    await wait('grant.checked && !projectEdit.checked && http.checked && send.checked && !edit.checked');
    await ui('grant.click()');
    await wait('!grant.checked && send.checked');
    await ui('action("改为只读").click()');
    await wait('!grant.checked && http.checked && !send.checked && !edit.checked');

    // Previewing or cancelling must leave the draft alone. Accepting edits only the draft.
    await ui('action("与主机同权").click()');
    await wait('confirmation?.querySelectorAll(".sharing-changes li").length === 2');
    assert.ok(await ui('!grant.checked && http.checked && !send.checked && !edit.checked'));
    await ui('confirmation.querySelector(".confirm-cancel").click()');
    await wait('!confirmation && !grant.checked && http.checked && !send.checked && !edit.checked');
    await ui('action("与主机同权").click()');
    await wait('confirmation?.querySelector(".confirm-discard")?.textContent === "更新草稿"');
    await ui('confirmation.querySelector(".confirm-discard").click()');
    await wait('!confirmation && grant.checked && projectEdit.checked && http.checked && send.checked && edit.checked');
    const draftOnly = await request('sharing');
    assert.equal(draftOnly.allowDefault, true);
    assert.deepEqual(draftOnly.visitors, before.visitors);
    await ui('action("还原此人").click()');
    await wait('!grant.checked && !http.checked && !q(".pc-draft-state")');
    await ui('send.click()');
    await wait('!!confirmation');
    await ui('confirmation.querySelector(".confirm-discard").click()');
    await wait('http.checked && send.checked && !edit.checked && !grant.checked');
    await ui('scope.click()');
    await wait('!!selected && !selected.matches(":disabled") && !grant.checked');
    await ui('selected.click()');
    await wait('grant.checked && selected?.getAttribute("aria-pressed") === "true"');
    await wait('card.querySelector(".sharing-scope [role=status]")?.textContent.includes("已选 0")');

    await chooseVisitor(1);
    await ui('grant.click()');
    await wait('!grant.checked && !!action("还原此人")');
    await ui('action("还原此人").click()');
    await wait('grant.checked && !action("还原此人") && !!q(".pc-draft-state")');
    await chooseVisitor(0);
    await wait('grant.checked && send.checked && !edit.checked');

    await ui('action("复制新建").click()');
    await wait('list.options.length === 3 && focused(name) && name.value === "" && password.value === ""');
    assert.ok(await ui('grant.checked && http.checked && send.checked && !edit.checked'));
    await ui('change(name, "副本访客")');
    assert.ok(await ui('enter(name)'), 'Enter in the visitor name prevents form submission');
    await wait('focused(password)');
    await ui('action("生成口令").click()');
    await wait('password.type === "password" && password.value.length >= 8');
    assert.ok(await ui('enter(password)'), 'Enter in the password prevents form submission');
    await wait('focused(q("[aria-label=筛选访客栏目]")) && !!q(".pc-draft-state")');
    assert.deepEqual((await request('sharing')).visitors, before.visitors);
    const copied = await saveAndClose();
    assert.equal(copied.allowDefault, true);
    assert.equal(copied.visitors.length, 3);
    assert.deepEqual(copied.visitors[1], before.visitors[1]);
    assert.equal(copied.visitors[2].name, '副本访客');
    assert.equal(copied.visitors[0].services.nginx.enabled, true);
    assert.equal(copied.visitors[2].services.nginx.enabled, false, 'Paused grants stay with the original visitor');
    for (const visitor of [copied.visitors[0], copied.visitors[2]]) {
      assert.deepEqual(visitor.services.http, { enabled: true, edit: false, send: true });
      assert.deepEqual(visitor.services.projects, { enabled: true, edit: false, probe: false, configBackup: false });
      assert.deepEqual(visitor.projectScope, { version: 1, mode: 'selected', allow: [] });
    }

    const initial = await request('start', { ...settings, allowDefault: true, visitors });
    const origin = 'http://127.0.0.1:' + port;
    const login = await fetch(origin + '/api/sharing/login', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitor: visitors[29].name, password: visitors[29].password }),
    });
    assert.equal(login.status, 200);
    await login.text();
    await open();
    await wait('list?.options.length === 30 && action("添加访客").disabled && action("复制新建").disabled');
    await ui('q(".sharing-history>summary").click()');
    await wait('!!q("[data-audit-visitor]")');
    await ui('change(q("[aria-label=按本地日期筛选访问记录]"), q("[aria-label=按本地日期筛选访问记录]").options[1].value)');
    await ui('change(q("[aria-label=搜索访问记录]"), "-29")');
    await wait('q("[data-audit-visitor]")?.dataset.auditVisitor.includes("-29")');
    await ui('q("[data-audit-visitor]").click()');
    await wait('list.value === "29" && !!footer("返回访问记录") && focused(row(29))');
    await wait('!q(".sharing-history").open && !q("[data-audit-visitor]")');
    await ui('footer("返回访问记录").click()');
    await wait('document.activeElement.dataset.auditVisitor?.includes("-29") && q("[aria-label=搜索访问记录]").value === "-29"');
    assert.ok(await ui('q("[aria-label=按本地日期筛选访问记录]").selectedIndex === 1'));
    await ui('q(".sharing-history>summary").click()');
    await wait('!q(".sharing-history").open && !q("[data-audit-visitor]")');
    await checkVisitor(0, visitors[0]);
    await ui('change(q("[aria-label=筛选访客栏目]"), "项目")');
    await ui('row(0).dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }))');
    await wait('focused(row(29)) && q("[aria-label=筛选访客栏目]").value === "项目" && grant.checked');
    await ui('change(q("[aria-label=筛选访客栏目]"), "")');
    await wait('reachable(search)');
    await ui('change(search, "-17")');
    await wait('!!row(17) && section.querySelectorAll(".sharing-visitor-list [data-visitor-index]").length === 1');
    await checkVisitor(17, visitors[17]);
    await ui('change(search, "")');
    await checkVisitor(29, visitors[29]);
    await ui('action("移除访客").click()');
    await wait('list.options.length === 29 && !!action("撤销移除")');
    await ui('action("撤销移除").click()');
    await wait('list.options.length === 30 && focused(row(29)) && !q(".pc-draft-state")');
    await checkVisitor(29, visitors[29]);

    window.setMinimumSize(360, 600);
    window.setSize(390, 600);
    await wait('innerWidth <= 392');
    await checkVisitor(0, visitors[0], true);
    assert.ok(await ui('list.offsetHeight <= 50 && reachable(list)'), 'A long visitor name leaves space for permissions');
    await ui('q(".sharing-history>summary").click()');
    await wait('q("[data-audit-visitor]")?.offsetWidth > 0');
    assert.ok(await ui('[q(".sharing-audit-content"), q(".sharing-audit-filter"), q(".sharing-audit")].every(el=>el.scrollWidth<=el.clientWidth+1)'),
      'History filters and long names fit a compact screen');
    await ui('q(".sharing-history>summary").click()');
    await wait('!q(".sharing-history").open');
    await checkVisitor(29, visitors[29], true);

    await ui('action("移除访客").click()');
    await wait('list.options.length === 29 && !action("添加访客").disabled');
    await ui('action("添加访客").click()');
    await wait('list.options.length === 30 && name?.value === "" && focused(name)');
    await validate('name');
    await ui('change(name, "新建访客")');
    await ui('change(password, "short")');
    await validate('password');
    await ui('action("移除访客").click()');
    await wait('list.options.length === 29');
    await checkVisitor(28, visitors[28], true);
    await ui('action("清空权限").click()');
    await wait('!grant.checked && !apply.matches(":disabled")');
    const saved = await saveAndClose();
    assert.equal(saved.running, true);
    assert.deepEqual(saved.visitors.slice(0, -1), initial.visitors.slice(0, 28));
    assert.equal(saved.visitors.at(-1).name, visitors[28].name);
    assert.equal(saved.visitors.at(-1).services.projects.enabled, false);
    console.log('Visitor selection, validation, saving and revocation passed.');
  } finally {
    window.setSize(...size);
    window.setMinimumSize(...minimum);
    try {
      await request('start', { ...settings, allowDefault: true, visitors: [] });
    } finally {
      await request('stop');
    }
  }
};
