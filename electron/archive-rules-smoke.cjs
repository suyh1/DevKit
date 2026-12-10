const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { dialog } = require('electron');

module.exports = async function archiveRules(window, installation, wait) {
  const js = code => window.webContents.executeJavaScript(code, true);
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const source = path.join(installation, 'example-project'), output = path.join(installation, 'archives');
  await fs.mkdir(source);
  await fs.mkdir(output);
  const original = dialog.showOpenDialog, size = window.getSize(), minimum = window.getMinimumSize();
  const click = async text => {
    const selector = `[...document.querySelectorAll('.project-archive button')].find(b => b.checkVisibility() && !b.disabled && b.textContent.trim() === ${JSON.stringify(text)})`;
    await wait('!!' + selector);
    await js(selector + '.click()');
  };
  const setName = async name => {
    await js(`{
      const input = document.querySelector('.ar-create-form input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
  };
  const getState = () => js("window.devkitProjectArchive.request('get', {}).then(r => r.data)");
  await js('window.archiveSmokeConfirm = window.confirm; window.confirm = () => true; void 0');
  try {
    await openWorkspace('代码项目打包');
    window.setMinimumSize(360, 580);
    for (const width of [1340, 390]) {
      window.setContentSize(width, 780);
      await wait('Math.abs(innerWidth - ' + width + ') <= 1');
      const chosen = [source, output];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen.shift()] });
      await click('新建规则');
      await wait("!!document.querySelector('dialog[open] .ar-create-form')");
      assert.ok(await js(`[...document.querySelectorAll('.ar-create-form .ar-path-controls')].length === 2 &&
        [...document.querySelectorAll('.ar-create-form .ar-path-controls')].every(row => {
          const input = row.firstElementChild.getBoundingClientRect(), browse = row.lastElementChild.getBoundingClientRect();
          return input.width > 40 && input.right <= browse.left && Math.abs(input.top - browse.top) < 3 && browse.right <= innerWidth;
        })`));
      await setName('源码交付');
      for (const [index, value] of [source, output].entries()) {
        await js(`document.querySelectorAll('.ar-create-form .ar-path-controls button')[${index}].click()`);
        await wait(`document.querySelectorAll('.ar-create-form .ar-path-controls input')[${index}].value === ${JSON.stringify(value)}`);
      }
      await js("document.querySelector('.ar-create-form details').open = true");
      assert.ok(await js(`(() => { const button = document.querySelector('.ar-modal footer [type=submit]');
        const r = button.getBoundingClientRect(); return !button.disabled && r.bottom <= innerHeight && r.top >= 0 &&
          button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`));
      await click('创建规则');
      await wait("document.querySelector('.ar-rulebar strong')?.textContent === '源码交付' && !document.querySelector('.ar-create-form')");
      const state = await getState();
      assert.equal(state.presets.length, 1);
      assert.equal(state.presets[0].rule.saveOutput, true);
      assert.equal(state.presets[0].rule.mode, 'current');
      assert.equal(state.roots[0].label, path.basename(source));
      await click('新建规则');
      await setName('复用目录');
      await js("document.querySelector('.ar-save-copy input').click()");
      await click('创建规则');
      await wait("document.querySelector('.ar-rulebar strong')?.textContent === '复用目录'");
      assert.equal((await getState()).roots.length, 1);
      assert.equal((await getState()).presets.find(p => p.name === '复用目录').rule.saveOutput, true);
      await click('删除规则');
      await wait("document.querySelector('.ar-rulebar strong')?.textContent === '临时配置'");
      assert.equal((await getState()).presets.length, 1);
      await click('移除来源');
      await wait("document.querySelector('.ar-rulebar strong')?.textContent === '尚无规则'");
      assert.equal((await getState()).presets.length, 0);
    }
    const roots = Array.from({ length: 100 }, (_, i) => ({
      id: 'source-' + i, label: '项目来源 ' + i, host: '共享主机', mode: 'local', platform: process.platform,
    }));
    const presets = Array.from({ length: 1000 }, (_, i) => ({
      id: 'rule-' + i, name: '交付规则 ' + i, editable: true, rule: {
        rootId: roots[i % roots.length].id, mode: 'current', format: 'zip', excludes: [], folder: [], projects: [],
      },
    }));
    const dirs = Array.from({ length: 5000 }, (_, i) => '目录 ' + i);
    window.webContents.ipc.handle('devkit:project-archive', (_event, action) => {
      if (action === 'browse') return { data: dirs };
      assert.equal(action, 'get');
      return { data: { roots, presets, jobs: [], hosts: [] } };
    });
    window.setContentSize(1340, 780);
    await openWorkspace('待办清单');
    await openWorkspace('代码项目打包');
    for (const width of [1340, 390]) {
      window.setContentSize(width, 780);
      await wait('Math.abs(innerWidth - ' + width + ') <= 1');
      for (const index of [0, 999]) {
        await click('切换规则');
        await wait("document.querySelectorAll('.ar-preset').length === 1000");
        assert.ok(await js(`(() => {
          const list = document.querySelector('.ar-presets');
          const button = list.children[${index}].querySelector('button');
          button.focus(); button.scrollIntoView({block: 'nearest'});
          const r = button.getBoundingClientRect(), footer = document.querySelector('.ar-modal footer').getBoundingClientRect();
          return list.scrollHeight > list.clientHeight && r.top >= 0 && r.bottom <= footer.top + 1 &&
            footer.bottom <= innerHeight && document.activeElement === button;
        })()`));
        await js(`document.querySelectorAll('.ar-preset')[${index}].querySelector('button').click()`);
        await wait(`document.querySelector('.ar-rulebar strong').textContent === '交付规则 ${index}'`);
        assert.equal(await js("document.querySelector('#archive-project-source').value"), roots[index % roots.length].id);
      }
      assert.equal(await js("document.querySelectorAll('.ar-dir').length"), 50);
      assert.equal(await js("document.querySelector('#archive-project-source').options.length"), 100);
    }
    console.log('Verified archive rule creation, both directory pickers, deletion and large lists at 1340 and 390 px.');
  } finally {
    window.webContents.ipc.removeHandler('devkit:project-archive');
    await js('window.confirm = window.archiveSmokeConfirm; delete window.archiveSmokeConfirm');
    dialog.showOpenDialog = original;
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
};
