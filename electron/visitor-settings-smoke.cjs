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
    const card = section?.querySelector('.sharing-visitor');
    const name = card?.querySelector('input:not([type=password]):not([type=checkbox])');
    const password = card?.querySelector('input[type=password]');
    const grant = card?.querySelector('.sharing-visitor-service[data-service=projects] input');
    const action = text => [...section.querySelectorAll('button')].find(e => e.textContent.trim() === text);
    const footer = text => [...panel.querySelectorAll('footer button')].find(e => e.textContent.trim() === text);
    const apply = q('footer .run-button');
    const change = (el, value) => {
      const select = el instanceof HTMLSelectElement;
      Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
    };
    const focused = el => {
      if (!el || el !== document.activeElement) return false;
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    };
    return (${expression});
  })()`);
  async function wait(expression) {
    for (let i = 0; i < 160; i++) {
      if (await ui(expression)) return;
      await delay(50);
    }
    throw new Error('Visitor settings condition failed: ' + expression);
  }
  async function open() {
    await js('document.querySelector(".global-sharing-button").click()');
    await wait('visitors && !visitors.matches(":disabled") && !!apply');
    await ui('visitors.click()');
    await wait('grant?.checked && card.clientWidth > 0');
  }
  async function saveAndClose() {
    await ui('apply.click()');
    await wait('!panel || (!q(".pc-draft-state") && !q("dialog[aria-busy=true]"))');
    await ui('q("button[aria-label=关闭共享设置]")?.click()');
    await wait('!panel');
    return request('sharing');
  }
  async function checkVisitor(index, visitor) {
    await ui(`change(list, "${index}")`);
    await wait(`list.value === "${index}" && name?.value === ${JSON.stringify(visitor.name)} && grant?.checked`);
    assert.equal(await ui('section.querySelectorAll(".sharing-visitor").length'), 1);
    assert.ok(await ui(`[q('dialog'), q('.pc-modal-body'), section, card, ...card.querySelectorAll('.sharing-visitor-service')]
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
  const size = window.getSize();
  try {
    window.setSize(1280, 820);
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

    const initial = await request('start', { ...settings, allowDefault: true, visitors });
    await open();
    await wait('list?.options.length === 30 && action("添加访客").disabled');
    await checkVisitor(0, visitors[0]);
    await checkVisitor(29, visitors[29]);
    const [width, height] = window.getMinimumSize();
    window.setSize(Math.max(width, 390), Math.max(height, 600));
    await wait(`innerWidth <= ${Math.max(width, 390) + 2}`);
    await checkVisitor(0, visitors[0]);
    await checkVisitor(29, visitors[29]);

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
    await checkVisitor(28, visitors[28]);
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
    try {
      await request('start', { ...settings, allowDefault: true, visitors: [] });
    } finally {
      await request('stop');
    }
  }
};
