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
    const selector = `[...(document.querySelector('.project-archive dialog[open]') || document.querySelector('.project-archive')).querySelectorAll('button')].find(b => b.checkVisibility() && !b.disabled && b.textContent.trim() === ${JSON.stringify(text)})`;
    await wait('!!' + selector);
    await js(`{ const button = ${selector}; button.focus(); button.click(); }`);
  };
  async function resize(width) {
    for (let attempt=0; attempt<4; attempt++) {
      window.setContentSize(width, 780);
      await new Promise(resolve => setTimeout(resolve, 200));
      if (Math.abs(await js('innerWidth') - width) <= 1) return;
    }
    throw Error('Archive viewport: expected ' + width + ', got ' + await js('innerWidth'));
  }
  const inspector = window.webContents.debugger;
  const attachInspector = !inspector.isAttached();
  async function wheel(selector, deltaY) {
    const point = await js(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      const rect = target.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2);
      if (!target.contains(document.elementFromPoint(x, y))) throw Error('无法滚动 ' + ${JSON.stringify(selector)});
      return {x, y};
    })()`);
    await inspector.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY });
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const setName = async name => {
    await js(`{
      const input = document.querySelector('.ar-projects input[maxlength]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
  };
  const getState = () => js("window.devkitProjectArchive.request('get', {}).then(r => r.data)");
  const row = key => `[...document.querySelectorAll('.ar-picker-list button')].find(b => b.dataset.key === ${JSON.stringify(key)})`;
  const openFolder = async key => {
    await wait('!!' + row(key));
    await js(row(key) + '.click()');
  };
  async function confirmation(text, choice) {
    const modal = 'dialog.confirm-dialog[open]';
    await wait(`document.querySelector('${modal} p')?.textContent.includes(${JSON.stringify(text)}) && document.activeElement?.matches('.confirm-cancel')`);
    if (choice === 'escape') await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    else await js(`document.querySelector('${modal} .${choice}').click()`);
    await wait(`!document.querySelector('${modal}')`);
  }
  await js('window.archiveSmokeConfirm = window.confirm; window.confirm = () => { throw Error("Unexpected native confirmation"); }; void 0');
  try {
    if (attachInspector) inspector.attach();
    await openWorkspace('代码项目打包');
    await wait("!!document.querySelector('.project-archive .ar-projects input[maxlength]')");
    await setName('未保存的规则');
    await js('window.devkitPlugins.request("disable", "project-archive")');
    await wait('!document.querySelector("#tab-project-archive, #panel-project-archive")');
    await js('window.devkitPlugins.request("enable", "project-archive")');
    await openWorkspace('代码项目打包');
    await wait("document.querySelector('.ar-projects input[maxlength]')?.value === '未保存的规则'");
    await setName('');
    window.setMinimumSize(360, 580);
    for (const width of [1340, 390]) {
      await resize(width);
      for (const pathToGrant of [source, second]) {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pathToGrant] });
        await click('添加授权');
        await wait("!!document.querySelector('dialog[open] .ar-create-form')");
        assert.equal(await js("document.querySelectorAll('.ar-create-form .ar-path-controls').length"), 1);
        assert.ok(await js("!document.querySelector('.ar-create-form textarea')"));
        await js("document.querySelector('.ar-create-form .ar-path-controls button').click()");
        await wait(`document.querySelector('.ar-create-form .ar-path-controls input').value === ${JSON.stringify(pathToGrant)}`);
        await click('确认授权');
        await wait("!document.querySelector('.ar-create-form')");
      }
      const granted = await getState();
      assert.equal(granted.roots.length, 2);
      assert.equal(granted.presets.length, 0);
      await click('新建规则');
      await wait("document.activeElement === document.querySelector('.ar-projects input[maxlength]')");
      assert.ok(await js("!document.querySelector('dialog[open]')"));
      assert.equal(await js("document.querySelector('.ar-project-path').textContent"), '请选择此规则的项目文件夹');
      await setName('源码交付');
      await click('选择目录');
      await openFolder(granted.roots[0].id);
      await click('选择此文件夹');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [output] });
      await js("document.querySelector('.ar-projects [aria-label^=浏览成品保存目录]').click()");
      await wait(`document.querySelector('.ar-projects .ar-path-controls input').value === ${JSON.stringify(output)}`);
      await click('保存规则');
      await wait("document.querySelector('.ar-projects .ar-card-heading small').textContent === '已保存'");
      const first = (await getState()).presets[0];
      await setName('改名并换路径');
      await click('选择目录');
      await openFolder(granted.roots[1].id);
      await openFolder('team');
      await openFolder('frontend');
      await click('上一级');
      await wait(row('frontend') + ' === document.activeElement');
      await click('取消');
      assert.equal(await js("document.querySelector('.ar-project-path').textContent"), source);
      await click('选择目录');
      await openFolder(granted.roots[1].id);
      await openFolder('team');
      await openFolder('frontend');
      await click('选择此文件夹');
      assert.equal(await js("document.querySelector('.ar-project-path').textContent"), project);
      await wait("document.querySelector('.ar-directory-list').innerText.includes('.config')");
      assert.ok(await js("!document.querySelector('.ar-directory-list').innerText.includes('first-child')"));
      if (width === 390) await click('归档与排除');
      const levels = "document.querySelector('.ar-side [aria-label=压缩等级]')";
      // Released plugins without compression controls still run the original workflow.
      const supportsLevels = await js('!!' + levels);
      if (supportsLevels) {
        assert.deepEqual(await js(`[...${levels}.options].map(o => o.value)`), ['0', '1', '3', '6', '9']);
        assert.equal(await js(levels + '.value'), '6');
        await js(`{const element = ${levels}; element.value = '1'; element.dispatchEvent(new Event('change', {bubbles:true}));}`);
        await click('编辑');
        await wait("!!document.querySelector('dialog[open] .ar-shortcuts')");
        for (const name of ['.git', 'target', 'build', '.gradle']) {
          await click(name);
          await wait(`[...document.querySelectorAll('.ar-excludes code')].filter(el => el.textContent === '${name}').length === 1`);
        }
        assert.ok(await js(`['.ar-shortcuts','.ar-exclude-list','.ar-excludes','.ar-modal'].every(s => {
          const el = document.querySelector(s);
          return el.scrollWidth <= el.clientWidth + 1;
        }) && document.querySelector('.ar-modal footer').getBoundingClientRect().bottom <= innerHeight + 1`));
        await js(`document.querySelector('.ar-excludes [aria-label="移除 .git"]').click()`);
        await click('完成');
      }
      const format = await js(`(() => {
        const select = document.querySelector('.ar-side select');
        select.value = select.value === 'zip' ? 'tar.gz' : 'zip';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return select.value;
      })()`);
      assert.ok(await js(`['保存规则', '删除规则'].every(label =>
        [...document.querySelectorAll('.ar-toolbar button')].some(b =>
          b.textContent.trim() === label && b.checkVisibility() && !b.disabled))`));
      await click('保存规则');
      await wait("document.querySelector('.ar-projects .ar-card-heading small').textContent === '已保存'");
      const [edited] = (await getState()).presets;
      assert.equal((await getState()).presets.length, 1);
      assert.equal(edited.id, first.id);
      assert.equal(edited.rule.rootId, granted.roots[1].id);
      assert.equal(edited.name, '改名并换路径');
      assert.equal(edited.rule.hidden, false);
      assert.equal(edited.rule.outputPath, output);
      assert.equal(edited.rule.format, format);
      if (supportsLevels) {
        assert.equal(edited.rule.level, 1);
        assert.deepEqual(edited.rule.excludes.slice(-3).map(item => item.name), ['target', 'build', '.gradle']);
        assert.ok(!edited.rule.excludes.some(item => item.name === '.git'));
      }
      assert.deepEqual(edited.rule.folder, ['team', 'frontend']);
      await click('新建规则');
      assert.equal(await js("document.querySelector('.ar-project-path').textContent"), '请选择此规则的项目文件夹');
      assert.ok(await js("!document.querySelector('.ar-dir') && !document.querySelector('.ar-projects .ar-path-controls input')"));
      await setName('另一项目');
      await click('选择目录');
      await openFolder(granted.roots[0].id);
      await click('选择此文件夹');
      await click('勾选直属子目录');
      await wait("!!document.querySelector('.ar-dir input')");
      await js("document.querySelector('.ar-dir input').click()");
      await click('保存规则');
      await wait("document.querySelector('.ar-projects .ar-card-heading small').textContent === '已保存'");
      const twins = (await getState()).presets;
      assert.deepEqual(twins[0], edited);
      const independent = twins[1];
      assert.equal(independent.rule.rootId, granted.roots[0].id);
      assert.deepEqual(independent.rule.projects, ['first-child']);
      assert.equal(independent.rule.outputPath, '');
      if (supportsLevels) {
        assert.equal(independent.rule.level, 6);
        assert.deepEqual(independent.rule.excludes.map(item => item.name), ['node_modules', 'dist', '.vite', 'devkit-vite-cache']);
      }
      await click('切换规则');
      await js("document.querySelector('.ar-preset button').click()");
      await wait(`document.querySelector('.ar-project-path').textContent === ${JSON.stringify(project)}`);
      if (supportsLevels) assert.equal(await js(levels + '.value'), '1');
      await click('预览');
      await wait("document.querySelector('.ar-file-list')?.innerText.includes('frontend/.config/settings.json')");
      assert.ok(await js("!document.querySelector('.ar-file-list').innerText.includes('outside-project')"));
      await click('关闭');
      await click('执行规则');
      await wait("!!document.querySelector('.ar-results .ar-product button')");
      assert.ok(await js("document.querySelector('.ar-projects').checkVisibility() && !document.querySelector('dialog[open]')"));
      assert.equal((await getState()).jobs[0].label, edited.name);
      await click('切换规则');
      const trash = `document.querySelector('.ar-presets [aria-label^="删除规则"]')`;
      await js(`{ const b = ${trash}; b.focus(); b.click(); }`);
      await confirmation(edited.name, 'escape');
      await wait(trash + ' === document.activeElement');
      await click('关闭');
      await click('删除规则');
      await confirmation(edited.name, 'confirm-cancel');
      assert.equal((await getState()).presets.length, 2);
      await click('删除规则');
      await confirmation(edited.name, 'confirm-discard');
      await wait("document.querySelector('.ar-projects input[maxlength]').value === ''");
      assert.deepEqual((await getState()).presets, [independent]);
      assert.equal((await getState()).roots.length, 2);
      await js("document.querySelector('.ar-grants details').open = true");
      for (const root of granted.roots) {
        const revoke = `document.querySelector('.ar-grants button[aria-label=' + CSS.escape(${JSON.stringify('撤销授权 ' + root.label)}) + ']')`;
        await js(`{ const b = ${revoke}; b.focus(); b.click(); }`);
        await confirmation(root.path, 'escape');
        await wait(revoke + ' === document.activeElement');
        assert.ok((await getState()).roots.some(r => r.id === root.id));
        await js(revoke + '.click()');
        await confirmation(root.path, 'confirm-discard');
        await wait(`!document.querySelector('.ar-grants button[aria-label=' + CSS.escape(${JSON.stringify('撤销授权 ')} + ${JSON.stringify(root.label)}) + ']')`);
      }
      assert.equal((await getState()).roots.length, 0);
    }
    const roots = Array.from({ length: 100 }, (_, i) => ({
      id: 'source-' + i, label: '项目来源 ' + i, host: '共享主机', mode: 'local', platform: process.platform,
    }));
    const presets = Array.from({ length: 1000 }, (_, i) => ({
      id: 'rule-' + i, name: '交付规则 ' + i, editable: true, rule: {
        rootId: roots[i % roots.length].id, mode: 'current', format: 'zip', folder: [], projects: [],
        excludes: i !== 999 ? [] : Array.from({length: 100}, (_, k) => ({ name: '长名称'.repeat(20) + k, scope: 'any' })),
      },
    }));
    const dirs = Array.from({ length: 5000 }, (_, i) => '目录 ' + i);
    window.webContents.ipc.handle('devkit:project-archive', (_event, action) => {
      if (action === 'browse') return { data: dirs };
      assert.equal(action, 'get');
      return { data: { roots, presets, jobs: [{
        id: 'large', label: '很长的规则名称'.repeat(12), status: '压缩中', created: Date.now(),
        files: 99999, processed: 88888, omitted: 12345, bytes: 1e10, total: 16e9,
        speed: 12345678, remaining: 486, products: [],
      }], hosts: [] } };
    });
    window.setContentSize(1340, 780);
    await openWorkspace('待办清单');
    await openWorkspace('代码项目打包');
    for (const width of [1340, 390]) {
      await resize(width);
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
      if (await js("!!document.querySelector('.ar-side [aria-label=压缩等级]')")) {
        if (width === 390) await click('归档与排除');
        await click('编辑');
        await wait("document.querySelectorAll('.ar-exclude-list code').length === 100");
        assert.ok(await js(`(() => {
          const list = document.querySelector('.ar-exclude-list');
          list.scrollTop = list.scrollHeight;
          return list.scrollTop > 0 && list.scrollWidth <= list.clientWidth + 1 &&
            [...document.querySelectorAll('.ar-shortcuts button')].every(b => b.disabled);
        })()`));
        await click('完成');
        if (width === 390) await click('规则配置');
        if (await js("!!document.querySelector('.ar-results button[aria-expanded=false]')")) await click('查看结果');
        await wait("document.querySelector('.ar-progress')?.innerText.includes('预计还需')");
        assert.ok(await js(`document.querySelector('.ar-results').innerText.includes('88888 / 99999') &&
          ['.ar-stats','.ar-progress','.ar-result-controls','.ar-results'].every(selector => {
            const el = document.querySelector(selector);
            return el.scrollWidth <= el.clientWidth + 1;
          })`));
        await click('收起结果');
      }
      await wait("document.querySelectorAll('.ar-dir').length === 50");
      const page = "document.querySelector('#panel-project-archive')";
      const directory = "document.querySelector('.ar-directory-list')";
      await js(page + '.scrollTop = 0');
      await wheel('.ar-hero', 2000);
      await wait(page + '.scrollTop >= ' + page + '.scrollHeight - ' + page + '.clientHeight - 2');
      await wheel('.ar-directory-list', 650);
      await wait(directory + '.scrollTop > 0');
      await wheel('.ar-directory-list', -2400);
      await wait(directory + '.scrollTop === 0');
      await wheel('.ar-directory-list', -1800);
      await wait(page + '.scrollTop === 0');
      await click('选择目录');
      await wait("document.querySelectorAll('.ar-picker-list button').length === 50");
      await click('下一页');
      await openFolder('source-99');
      await wait("document.querySelector('.ar-source-picker .ar-pager small')?.textContent === '1 / 100'");
      assert.ok(await js(`(() => {
        const picker = document.querySelector('.ar-source-picker');
        const list = picker.querySelector('.ar-picker-list');
        const footer = picker.querySelector('footer').getBoundingClientRect();
        return !picker.querySelector('select') && list.scrollHeight > list.clientHeight &&
          list.getBoundingClientRect().bottom <= footer.top && footer.bottom <= innerHeight + 1;
      })()`));
      await wheel('.ar-picker-list', 700);
      await wait("document.querySelector('.ar-picker-list').scrollTop > 0");
      await click('上一级');
      await wait(row('source-99') + ' === document.activeElement');
      await click('取消');
      await setName('未保存的交付规则');
      await click('新建规则');
      await confirmation('当前规则还有未保存的内容', 'confirm-cancel');
      await wait("document.querySelector('.ar-projects input[maxlength]').value === '未保存的交付规则'");
      await click('切换规则');
      await wait("document.querySelectorAll('.ar-preset').length === 1000");
      await js("document.querySelector('.ar-preset button').click()");
      await confirmation('当前规则还有未保存的内容', 'confirm-discard');
      await wait("document.querySelector('.ar-projects input[maxlength]').value === '交付规则 0'");
    }
    console.log('Verified folder grants, inline rule editing, path changes, execution results and large lists at 1340 and 390 px.');
  } finally {
    if (attachInspector && inspector.isAttached()) inspector.detach();
    window.webContents.ipc.removeHandler('devkit:project-archive');
    await js('window.confirm = window.archiveSmokeConfirm; delete window.archiveSmokeConfirm');
    dialog.showOpenDialog = original;
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
};
