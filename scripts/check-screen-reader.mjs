import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { preview } from 'vite';
import { portalFixture } from '../electron/portal-fixture.mjs';

const drivers = createRequire(path.resolve(process.env.RUNNER_TEMP, 'readers/package.json'));
const { chromium, firefox } = drivers('playwright');
const { nvda, voiceOver, orca } = drivers('@guidepup/guidepup');
const reader = { win32: nvda, darwin: voiceOver, linux: orca }[process.platform];
const viewport = { width: 1280, height: 800 };
const wrongPassword = randomUUID();
const fixture = await portalFixture(process.cwd(), { bindAddress: '127.0.0.1' });
const failures = [];
let browser, server;

try {
  server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  browser = await (process.platform === 'linux' ? firefox : chromium).launch({
    headless: false,
    ...(process.platform === 'linux'
      ? { firefoxUserPrefs: { 'accessibility.force_disabled': -1 } }
      : { args: ['--force-renderer-accessibility'] }),
  });
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(10000);
  console.log(os.type(), os.release(), os.arch(), browser.version(), viewport);
  await reader.start({ capture: 'initial' });
  await page.goto(fixture.url);
  await page.bringToFront();

  async function hear(label, action, pattern) {
    await reader.clearSpokenPhraseLog();
    const capture = await reader.capture(async () => {
      await action();
      await delay(1200);
    }, { capture: true, timeout: 10000 });
    const phrases = new Set([capture.spokenPhrase, ...await reader.spokenPhraseLog()].filter(Boolean));
    for (let attempt = 0; attempt < 8 && ![...phrases].some(phrase => pattern.test(phrase)); attempt++) {
      await delay(250);
      for (const phrase of await reader.spokenPhraseLog()) if (phrase) phrases.add(phrase);
    }
    for (const phrase of phrases) {
      assert.ok(![wrongPassword, fixture.options.password].some(p => phrase.includes(p)), 'Protected password was spoken');
    }
    if ([...phrases].some(p => pattern.test(p))) {
      console.log(label, JSON.stringify([...phrases]));
      return;
    }
    failures.push(label);
    console.error(label, 'missing speech', JSON.stringify([...phrases]));
  }

  async function settleFocus(control) {
    // Let the reader finish the preceding field or dialog announcement before the next action.
    await reader.capture(async () => { await control.focus(); await delay(700); }, { capture: true, timeout:10000 });
    assert.equal(await control.evaluate(node => node === document.activeElement), true);
  }

  const visitor = page.locator('#visitor-login-name');
  const password = page.locator('#visitor-login-password');
  await hear('Visitor name', () => visitor.focus(), /访客名称/);
  await hear('Protected password', () => page.keyboard.press('Tab'), /访问口令/);
  assert.equal(await password.evaluate(input => input === document.activeElement), true);
  await password.fill(wrongPassword);
  assert.equal(await password.getAttribute('type'), 'password');
  await hear('Credential error', () => password.press('Enter'), /口令不正确/);
  assert.match(await page.locator('#portal-login-error').innerText(), /口令不正确/);
  await password.fill(fixture.options.password);
  await password.press('Enter');
  await page.locator('.portal-authenticated').waitFor();
  await hear('Authenticated search', () => page.getByRole('button', { name: '搜索共享资源' }).focus(), /搜索共享资源/);

  await page.goto(server.resolvedUrls.local[0]);
  await page.getByRole('button', { name: 'JSON 格式化', exact: true }).click();
  const task = page.getByRole('tabpanel').filter({ has: page.locator('.task-status') });
  const input = task.getByRole('textbox', { name: '输入内容' });
  const run = task.getByRole('button', { name: '整理 JSON', exact: true });
  await input.fill('invalid json token');
  await settleFocus(run);
  await hear('JSON error', () => run.press('Enter'), /处理失败|本次处理失败/);
  await page.locator('.task-error:visible').waitFor();
  await input.fill('{"reader":true}');
  await settleFocus(run);
  await hear('JSON success', () => run.press('Enter'), /已完成/);
  await page.locator('.status-success:visible').waitFor();
  // Keep the host offline while exercising the same modal and focus paths as desktop IPC.
  await page.addInitScript(() => {
    window.devkitOps = { request: async (_module, action) => action === 'get'
      ? { data: { connections: [], savedQueries: [], jobs: [], history: [], runtime: null, projects: [], containers: [], items: [] } }
      : { error: '暂时无法保存，请稍后重试。' } };
  });
  for (const [route, opener, fieldMessage, required] of [
    ['db-workbench', '新增连接', '请填写连接名称', { filePath: '/fixture/sample.sqlite' }],
    ['cron-jobs', '新建定时任务', '请填写任务名称', { command: 'echo sample' }],
    ['containers', '登记 Compose', '请填写项目名称', { directory: '/fixture' }],
    ['runbooks', '新建手册模板', '请填写模板名称', {}],
  ]) {
    await page.goto(server.resolvedUrls.local[0] + '#' + route);
    await page.reload();
    await page.getByRole('button', { name: opener, exact: true }).click();
    const dialog = page.locator('.pc-dialog[open]');
    const submit = dialog.locator('button[type=submit]');
    await settleFocus(submit);
    await hear(opener + '必填项', async () => {
      await submit.press('Enter');
      const invalid = dialog.locator('[aria-invalid=true]');
      assert.equal(await invalid.getAttribute('name'), 'name');
      assert.ok((await invalid.ariaSnapshot()).includes(fieldMessage));
    }, new RegExp(fieldMessage));
    await dialog.locator('[name=name]').fill('读屏样本');
    for (const [name, value] of Object.entries(required)) await dialog.locator('[name=' + name + ']').fill(value);
    await hear(opener + '服务失败', () => submit.click(), /暂时无法保存/);
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await dialog.getByRole('button', { name: '放弃更改', exact: true }).click();
  }
  assert.deepEqual(failures, [], 'Missing screen reader announcements');
} finally {
  try {
    await reader.stop();
  } finally {
    await Promise.allSettled([browser?.close(), server?.close(), fixture.close()]);
  }
}
