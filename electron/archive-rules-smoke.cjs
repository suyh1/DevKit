const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { dialog } = require('electron');

module.exports = async function archiveRules(window, installation, wait) {
  const js = code => window.webContents.executeJavaScript(code, true);
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const source = path.join(installation, 'example-project'), output = path.join(installation, 'archives');
  const second = path.join(installation, 'second-project');
  await fs.mkdir(path.join(source, 'first-child'), { recursive: true });
  const project = path.join(second, 'team', 'frontend');
  await fs.mkdir(path.join(project, '.config'), { recursive: true });
  await fs.mkdir(path.join(second, 'outside-project'));
  await fs.writeFile(path.join(project, '.config', 'settings.json'), '{}');
  await fs.mkdir(output);
  const original = dialog.showOpenDialog, size = window.getSize(), minimum = window.getMinimumSize();
  const click = async text => {
    const selector = `[...document.querySelectorAll('.project-archive button')].find(b => b.checkVisibility() && !b.disabled && b.textContent.trim() === ${JSON.stringify(text)})`;
    await wait('!!' + selector);
    await js(selector + '.click()');
  };
  const setName = async name => {
    await js(`{
      const input = document.querySelector('.ar-projects input[maxlength]');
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
      for (const [pathToGrant, destination] of [[source, output], [second, '']]) {
        const chosen = [pathToGrant, destination];
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen.shift()] });
        await click('添加授权');
        await wait("!!document.querySelector('dialog[open] .ar-create-form')");
        assert.ok(await js(`[...document.querySelectorAll('.ar-create-form .ar-path-controls')].length === 2 &&
          [...document.querySelectorAll('.ar-create-form .ar-path-controls')].every(row => {
            const input = row.firstElementChild.getBoundingClientRect(), browse = row.lastElementChild.getBoundingClientRect();
            return input.width > 40 && input.right <= browse.left && Math.abs(input.top - browse.top) < 3 && browse.right <= innerWidth;
          })`));
        for (const [index, value] of chosen.slice().entries()) {
          if (!value) continue;
          await js(`document.querySelectorAll('.ar-create-form .ar-path-controls button')[${index}].click()`);
          await wait(`document.querySelectorAll('.ar-create-form .ar-path-controls input')[${index}].value === ${JSON.stringify(value)}`);
        }
        await click('确认授权');
        await wait("!document.querySelector('.ar-create-form')");
      }
      const granted = await getState();
      assert.equal(granted.roots.length, 2);
      assert.equal(granted.presets.length, 0);
      await click('新建规则');
      await wait("document.activeElement === document.querySelector('.ar-projects input[maxlength]')");
      assert.ok(await js("!document.querySelector('dialog[open]')"));
      await setName('源码交付');
      await click('保存规则');
      await wait("document.querySelector('.ar-projects .ar-card-heading small').textContent === '已保存'");
      const first = (await getState()).presets[0];
      await setName('改名并换路径');
      await click('选择目录');
      await js(`{const el = document.querySelector('#archive-project-source'); el.value = ${JSON.stringify(granted.roots[1].id)}; el.dispatchEvent(new Event('change',{bubbles:true}));}`);
      for (const name of ['team', 'frontend']) {
        await wait(`Array.from(document.querySelector('[aria-label="进入子文件夹"]').options).some(o => o.value === ${JSON.stringify(name)})`);
        await js(`{ const field = document.querySelector('[aria-label="进入子文件夹"]'); field.value = ${JSON.stringify(name)}; field.dispatchEvent(new Event('change', { bubbles: true })); }`);
      }
      await click('完成选择');
      assert.equal(await js("document.querySelector('.ar-project-path').textContent"), project);
      await wait("document.querySelector('.ar-directory-list').innerText.includes('.config')");
      assert.ok(await js("!document.querySelector('.ar-directory-list').innerText.includes('first-child')"));
      await click('保存规则');
      await wait("document.querySelector('.ar-projects .ar-card-heading small').textContent === '已保存'");
      const [edited] = (await getState()).presets;
      assert.equal((await getState()).presets.length, 1);
      assert.equal(edited.id, first.id);
      assert.equal(edited.rule.rootId, granted.roots[1].id);
      assert.equal(edited.name, '改名并换路径');
      assert.equal(edited.rule.hidden, false);
      assert.deepEqual(edited.rule.folder, ['team', 'frontend']);
      await click('新建规则');
      await click('切换规则');
      await js("document.querySelector('.ar-preset button').click()");
      await wait(`document.querySelector('.ar-project-path').textContent === ${JSON.stringify(project)}`);
      await click('预览');
      await wait("document.querySelector('.ar-file-list')?.innerText.includes('frontend/.config/settings.json')");
      assert.ok(await js("!document.querySelector('.ar-file-list').innerText.includes('outside-project')"));
      await click('关闭');
      await click('执行规则');
      await wait("!!document.querySelector('.ar-results .ar-product button')");
      assert.ok(await js("document.querySelector('.ar-projects').checkVisibility() && !document.querySelector('dialog[open]')"));
      assert.equal((await getState()).jobs[0].label, edited.name);
      await click('删除规则');
      await wait("document.querySelector('.ar-projects input[maxlength]').value === ''");
      assert.equal((await getState()).roots.length, 2);
      await js("document.querySelector('.ar-grants details').open = true");
      for (const root of granted.roots) {
        await js(`document.querySelector('.ar-grants button[aria-label=' + CSS.escape(${JSON.stringify('撤销授权 ')} + ${JSON.stringify(root.label)}) + ']').click()`);
        await wait(`!document.querySelector('.ar-grants button[aria-label=' + CSS.escape(${JSON.stringify('撤销授权 ')} + ${JSON.stringify(root.label)}) + ']')`);
      }
      assert.equal((await getState()).roots.length, 0);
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
        await wait(`document.querySelector('.ar-projects input[maxlength]').value === '交付规则 ${index}'`);
        assert.equal(await js("document.querySelector('.ar-project-path').textContent"), roots[index % roots.length].label);
      }
      assert.equal(await js("document.querySelectorAll('.ar-dir').length"), 50);
      await click('选择目录');
      assert.equal(await js("document.querySelector('#archive-project-source').options.length"), 100);
      await wait(`document.querySelector('[aria-label="进入子文件夹"]')?.options.length === 5001`);
      await click('完成选择');
    }
    console.log('Verified folder grants, inline rule editing, path changes, execution results and large lists at 1340 and 390 px.');
  } finally {
    window.webContents.ipc.removeHandler('devkit:project-archive');
    await js('window.confirm = window.archiveSmokeConfirm; delete window.archiveSmokeConfirm');
    dialog.showOpenDialog = original;
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
};
