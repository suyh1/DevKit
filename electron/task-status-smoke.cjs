const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function taskStatusSmoke(window, output, { js, wait, key }) {
  const size = window.getContentSize();
  window.setContentSize(900, 720);
  const menu = '.running-tasks [popover]:popover-open';
  const count = 'document.querySelectorAll(".task-tab").length';
  const prior = await js(count);
  // Use the built worker and defer only delivery, so that the user has time
  // to open the upward menu while two independent requests are in flight.
  await js(`{
    const NativeWorker = window.Worker;
    window.statusProbe = { NativeWorker, replies: [], started: [] };
    window.Worker = class extends NativeWorker {
      postMessage(data, ...args) {
        if (data?.id === 'json' && data.input.includes('status-probe')) {
          window.statusProbe.started.push(performance.now());
          const finish = this.onmessage;
          this.onmessage = event => {
            window.statusProbe.replies.push(() => finish.call(this, event));
          };
        }
        super.postMessage(data, ...args);
      }
    };
    void 0;
  }`);
  try {
    for (let i = 0; i < 2; i++) {
      await key('K', ['control']);
      await wait('!!document.querySelector(".command-dialog[open] .command-search input")');
      await js(`{
        const field = document.querySelector('.command-search input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'JSON 格式化');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }`);
      await wait('document.querySelector(".command-result")?.textContent.includes("JSON 格式化")');
      await key('Enter', ['shift']);
      await wait(count + ' === ' + (prior + 1 + i));
      const input = 'document.querySelector(".task-pane:not([hidden]) .input-card .cm-content")';
      await wait(input + '?.getClientRects().length > 0');
      await js(input + '.focus()');
      await window.webContents.insertText(JSON.stringify({ name: 'status-probe', index: i }));
      await key('Enter', ['control']);
      await wait('window.statusProbe.replies.length === ' + (i + 1));
    }
    const menuProbe = () => js(`({
      waiting: window.statusProbe.started.map(at => Math.round(performance.now() - at)),
      trigger: document.querySelector('.running-tasks > button')?.innerText,
      active: [document.activeElement.tagName, document.activeElement.className],
      rows: document.querySelectorAll('.running-tasks [popover]:popover-open button').length
    })`);
    await js('document.querySelector(".running-tasks > button").focus()');
    console.log('Opening running tasks:', await menuProbe());
    await key('Enter');
    try {
      await wait(`document.querySelector("${menu} button") === document.activeElement`);
    } catch (cause) {
      console.error('Running task menu lost focus:', await menuProbe());
      throw cause;
    }
    assert.equal((await menuProbe()).rows, 2, 'Both independent replies must still be pending');
    await key('End');
    const current = await js('document.activeElement.textContent');
    await fs.writeFile(path.join(output, 'running-tasks-900.png'), (await window.webContents.capturePage()).toPNG());
    await js('window.statusProbe.replies.shift()()');
    await wait(`document.querySelectorAll("${menu} button").length === 1`);
    assert.equal(await js('document.activeElement.textContent'), current);
    await js('window.statusProbe.replies.shift()()');
    await wait('!document.querySelector(".running-tasks") && !!document.querySelector(".task-pane:not([hidden]) .status-success")');
    await js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    assert.ok(await js('document.activeElement.matches(\'[role="tab"][aria-selected="true"]\')'),
      'A completed job should not move focus from a tab to the narrow result editor');
    assert.equal(await js(count), prior + 2);
  } finally {
    await js('window.Worker = window.statusProbe.NativeWorker; delete window.statusProbe');
    window.setContentSize(...size);
  }
};
