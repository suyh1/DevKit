const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const net = require("node:net");
const { BrowserWindow, dialog } = require("electron");

module.exports = async function checkProjects(window, output, staging) {
  window.webContents.setBackgroundThrottling(false);
  window.show();
  const js = async (source) => { try { return await window.webContents.executeJavaScript(source); } catch (error) { console.error("Failed project UI script:", source); throw error; } };
  const wait = async (contents, expression) => {
    for (let index = 0; index < 100; index++) {
      if (await contents.executeJavaScript(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    console.error(
      await contents.executeJavaScript(
        'JSON.stringify({focused:document.hasFocus(),active:document.activeElement?.outerHTML.slice(0,220),errors:[...document.querySelectorAll(".pc-error")].map(item=>item.textContent),role:document.querySelector(".pc-role")?.textContent,cards:[...document.querySelectorAll(".pc-card h3")].map(item=>item.textContent),dialog:document.querySelector("dialog[open] h2")?.textContent,busy:document.querySelector(".portal-login .run-button")?.disabled})',
      ),
    );
    await fs.writeFile(
      path.join(output, "preview-project-failure.png"),
      (
        await BrowserWindow.fromWebContents(contents).webContents.capturePage()
      ).toPNG(),
    );
    throw new Error(`Project UI condition not met: ${expression}`);
  };
  const click = async (text) => {
    if (text === '刷新') {
      await js('document.querySelector(".pc-refresh").click()');
      await wait(window.webContents,'!document.querySelector(".pc-busy")');
      return;
    }
    if (text === '备份与恢复') {
      await js('document.querySelector(".pc-data > button").click()');
      await wait(window.webContents,'!!document.querySelector(".pc-data [popover]:popover-open")');
      await js(`[...document.querySelectorAll('.pc-data [popover] button')].find(button => button.textContent.includes('备份与恢复')).click()`);
      await wait(window.webContents,'!!document.querySelector("dialog[open] .pc-backup-create")');
      return;
    }
    if (text === '删除档案' || text === '复制档案') {
      await js('document.querySelector(".pc-profile-tools > button").click()');
    }
    const expression = `[...([...document.querySelectorAll('dialog:modal')].at(-1) || document).querySelectorAll('button')].find(button => button.getClientRects().length && button.textContent.trim() === ${JSON.stringify(text)})`;
    await wait(
      window.webContents,
      `!!${expression} && !${expression}.disabled`,
    );
    await js(`${expression}.click()`);
    await wait(window.webContents, '!document.querySelector(".project-workspace .pc-busy")');
  };
  async function projectAction(name, action) {
    const card = `[...document.querySelectorAll(".pc-card")].find(el => el.querySelector("h3").textContent === ${JSON.stringify(name)})`;
    const button = `${card}.querySelector(".pc-more [popover]:popover-open .pc-" + ${JSON.stringify(action)})`;
    await js(card + '.querySelector(".pc-more > button").click()');
    await wait(window.webContents, button + '?.checkVisibility()');
    await js(button + '.click()');
    await wait(window.webContents, '!!document.querySelector("dialog[open]")');
  }
  const field = (label, value) =>
    js(
      `{ const input = [...document.querySelectorAll('dialog[open] label')].find(label => label.querySelector('span')?.textContent === ${JSON.stringify(label)}).querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); }`,
    );
  const aria = (label, value) =>
    js(
      `{ const input = document.querySelector('dialog[open] input[aria-label=${JSON.stringify(label)}]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); }`,
    );
  const ipc = async (action, payload) => {
    const result = await js(
      `window.devkitProjects.request(${JSON.stringify(action)},${JSON.stringify(payload) ?? "undefined"})`,
    );
    assert.equal(result.error, undefined, result.error);
    return result.data;
  };
  window.setSize(1440, 1000);
  const current = await ipc("get");
  await ipc("save", {
    revision: current.revision,
    data: {
      schemaVersion: 2,
      revision: current.revision,
      profiles: [
        {
          id: "smoke-default",
          name: "开发环境",
          description: "本机开发入口",
          variables: [{ key: "host", value: "127.0.0.1" }],
          projects: [],
        },
      ],
    },
  });
  await require('./navigation-helpers.cjs')(window).openWorkspace('项目中心');
  await wait(
    window.webContents,
    '!!document.querySelector(".project-workspace .pc-directory-head")',
  );
  await click("刷新");
  await wait(
    window.webContents,
    'document.querySelector(".project-workspace .pc-current-profile strong, h2.pc-current-profile")?.textContent === "开发环境"',
  );
  const monitorFixture = await js(`(async () => {
    const state = (await window.devkitMonitor.request('get')).data;
    return window.devkitMonitor.request('upsert', {revision:state.revision, monitor:{id:'project-overview-fixture',name:'入口运行状态',type:'http',url:'http://127.0.0.1/',enabled:false}});
  })()`);
  assert.equal(monitorFixture.error, undefined);
  await click("添加项目");
  await field("项目名称", "管理控制台");
  const fieldMark = await js(`(() => {
    const field = [...document.querySelectorAll('dialog[open] label')].find(label => label.querySelector('span')?.textContent === '项目名称').querySelector('input');
    const before = field.getBoundingClientRect();
    field.focus();
    const after = field.getBoundingClientRect(), s = getComputedStyle(field);
    return { outline: s.outlineStyle, shadow: s.boxShadow, stable: before.width === after.width && before.height === after.height };
  })()`);
  assert.equal(fieldMark.outline, 'none');
  assert.match(fieldMark.shadow, /inset/);
  assert.equal(fieldMark.stable, true);
  await field("唯一编码", "admin");
  await field("分组", "业务应用");
  await field("说明", "项目定义与环境配置独立维护");
  await click("＋ 添加参数");
  await aria("参数 1 名称", "lang");
  await aria("参数 1 值", "中文");
  await js(`[...document.querySelectorAll('dialog[open] summary')].find(node => node.textContent.startsWith('关联运维资源')).click()`);
  await wait(window.webContents,`!!document.querySelector('dialog[open] option[value="project-overview-fixture"]')`);
  await js(`{const select=document.querySelector('dialog[open] option[value="project-overview-fixture"]').parentElement;select.value='project-overview-fixture';select.dispatchEvent(new Event('change',{bubbles:true}));}`);
  // Hold only the saved form's exit animation. In a fast round trip its
  // deferred unmount previously stole focus after returning to the card.
  await js(`(() => {
    const form = document.querySelector('dialog[open]');
    const animate = form.animate;
    form.animate = function (...args) {
      const motion = animate.apply(this, args);
      if (this.inert) {
        window.projectFormExit = motion;
        motion.pause();
      }
      return motion;
    };
  })()`);
  await click("保存项目定义");
  await wait(window.webContents,'!!document.querySelector(".pc-card-actions") && !document.querySelector("dialog[open]")');
  async function openMonitor() {
    await js('document.querySelector(".pc-overview-trigger").click()');
    await wait(window.webContents,'document.querySelector("dialog[open] h2")?.textContent.includes("运维总览") && !!document.querySelector("dialog[open] .devkit-bento")');
    await wait(window.webContents,'document.querySelector("dialog[open] .devkit-bento")?.textContent.includes("入口运行状态") && document.querySelector("dialog[open] .devkit-bento")?.textContent.includes("已暂停")');
    await click("打开监控项");
    await wait(window.webContents, 'document.querySelector(".project-return")?.textContent.includes("管理控制台") && document.querySelector("#panel-monitor:not([hidden])") !== null');
  }
  await openMonitor();
  const onOverview = 'document.activeElement === document.querySelector("#panel-projects:not([hidden]) .pc-overview-trigger")';
  await js('document.querySelector(".project-return").click()');
  await wait(window.webContents, onOverview);
  await js('window.projectFormExit?.finish(); delete window.projectFormExit');
  await js('new Promise(resolve => setTimeout(resolve, 250))');
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(await js(onOverview), true, 'saved form cleanup moved focus away from the overview');
  assert.equal(await js(`(() => {
    const box = document.activeElement.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  })()`), true);
  await openMonitor();
  await js('document.querySelector(".project-return").click(); document.querySelector("[data-search-capsule]").focus()');
  await wait(window.webContents, '!!document.querySelector("#panel-projects:not([hidden])")');
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(await js('document.activeElement === document.querySelector("[data-search-capsule]")'), true, 'return stole a later focus choice');
  await openMonitor();
  await js('document.querySelector(".project-return").focus(); document.activeElement.click()');
  await wait(window.webContents, onOverview);
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await wait(window.webContents, 'getComputedStyle(document.querySelector("#panel-projects .pc-card")).opacity === "1"');
  assert.equal(await js(onOverview), true);
  await fs.writeFile(path.join(output, 'w103-monitor-return.png'), (await window.webContents.capturePage()).toPNG());
  await js('document.activeElement.click()');
  await wait(window.webContents, 'document.querySelector("dialog[open] .devkit-bento")?.textContent.includes("入口运行状态")');
  await js('document.querySelector("dialog[open] button[aria-label]").click()');
  await wait(
    window.webContents,
    'document.querySelectorAll(".project-workspace .pc-card").length === 1 && !document.querySelector("dialog[open]")',
  );
  async function openProfiles() {
    await js(`document.querySelector('.pc-profile-switch[aria-expanded="false"]')?.click()`);
    await wait(window.webContents, 'document.querySelector(".pc-profiles")?.checkVisibility()');
  }
  await openProfiles();
  await click('新建档案');
  await field("档案名称", "测试环境");
  await field("说明", "共享测试服务器");
  await click("＋ 添加变量");
  await aria("变量 1 名称", "host");
  await aria("变量 1 值", "192.0.2.10");
  await click("保存配置档案");
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelectorAll(".project-workspace .pc-card").length === 0');
  assert.equal((await ipc('get')).profiles[0].projects.length, 1, 'new profile starts empty without modifying the first');
  await click('添加项目');
  await field('项目名称', '管理控制台'); await field('唯一编码', 'admin');
  await field('HTTP(S) 地址模板', 'https://{{host}}/console');
  await click('＋ 添加参数'); await aria('参数 1 名称', 'lang'); await aria('参数 1 值', '中文');
  await click('保存项目定义');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelector(".pc-card code")?.textContent.includes("https://192.0.2.10/console")');
  assert.equal(await js(`!!document.querySelector('button[title="仅覆盖当前档案"]')`), false);
  await click('对比方案');
  await wait(window.webContents, 'document.querySelector("dialog[open] h2")?.textContent === "对比方案" && document.querySelectorAll(".pc-comparison tbody tr").length > 0');
  assert.equal(await js('document.querySelector(".pc-comparison").textContent.includes("地址模板")'), true);
  await js('new Promise(resolve => setTimeout(resolve, 250))');
  await fs.writeFile(path.join(output, 'preview-project-comparison.png'), (await window.webContents.capturePage()).toPNG());
  const comparisonSize = window.getSize(), comparisonMinimum = window.getMinimumSize();
  window.setMinimumSize(360, 600); window.setContentSize(390, 700);
  await wait(window.webContents, 'innerWidth <= 400');
  assert.ok(await js(`(() => {
    const result = document.querySelector('.pc-comparison'), scroll = result.querySelector('.pc-compare-scroll');
    const headers = scroll.querySelectorAll('thead th');
    const start = headers[0].getBoundingClientRect().left;
    scroll.scrollLeft = scroll.scrollWidth;
    return headers.length === 3 && [...headers].every(label => label.offsetHeight > 0) &&
      scroll.scrollLeft > 0 && Math.abs(headers[0].getBoundingClientRect().left - start) < 1 &&
      result.scrollWidth <= result.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth;
  })()`), '对比列独立横滚，首列保持可读且外层无横滚');
  window.setSize(...comparisonSize); window.setMinimumSize(...comparisonMinimum);
  await click('下一处差异');
  const differenceFocused = 'document.activeElement?.matches(".pc-comparison tr[aria-current=true]")';
  await wait(window.webContents, differenceFocused);
  const saveComparison = 'document.querySelector(".pc-compare-dialog[open] footer .secondary-button")';
  const picker = dialog.showSaveDialog;
  const comparisonPath = path.join(output, 'scheme-comparison.json');
  try {
    for (const canceled of [true, false]) {
      dialog.showSaveDialog = async () => ({ canceled, filePath: canceled ? undefined : comparisonPath });
      await js(`{ const button = ${saveComparison}; button.focus(); button.click(); }`);
      await wait(window.webContents, differenceFocused);
      await wait(window.webContents, `document.querySelector(".pc-compare-dialog .pc-inline-feedback")?.textContent.includes(${JSON.stringify(canceled ? '已取消保存' : comparisonPath)})`);
      if (canceled) {
        await assert.rejects(fs.access(comparisonPath));
        await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        await fs.writeFile(path.join(output, 'w121-comparison-return.png'), (await window.webContents.capturePage()).toPNG());
      }
    }
    const report = JSON.parse(await fs.readFile(comparisonPath, 'utf8'));
    assert.equal(report.profiles.length, 2);
    assert.equal(report.profiles[0].id, report.baseline);
    assert.equal(report.profiles[1].id, report.comparison);
    assert.ok(report.projects.length > 0);
  } finally {
    dialog.showSaveDialog = picker;
  }
  await click('关闭'); await wait(window.webContents, '!document.querySelector("dialog[open]")');
  // Deletion stays local to the profile and can be cancelled from the card menu.
  await click('添加项目'); await field('项目名称', '待删除项目'); await field('唯一编码', 'delete-me');
  await field('HTTP(S) 地址模板', 'https://example.test/delete'); await click('保存项目定义');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelectorAll(".pc-card").length === 2');
  await projectAction('待删除项目', 'delete');
  await wait(window.webContents, 'document.querySelector("dialog[open] h2")?.textContent.includes("删除项目")');
  await click('取消'); await wait(window.webContents, '!document.querySelector("dialog[open]")');
  assert.equal((await ipc('get')).profiles[1].projects.length, 2);
  await projectAction('待删除项目', 'delete');
  await click('确认删除'); await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelectorAll(".pc-card").length === 1');
  assert.equal((await ipc('get')).profiles[0].projects.length, 1);
  // Batch deletion includes filtered selections, keeps other profiles and backs up once.
  const beforeBatch = await ipc('get');
  const batchState = structuredClone(beforeBatch);
  const template = batchState.profiles[1].projects[0];
  batchState.profiles[1].projects.push(...['batch-a', 'batch-b'].map((id, index) => ({ ...template, id, code: id, name: `批量项目${index + 1}` })));
  batchState.profiles[0].projects.push({ ...template, id: 'batch-a', code: 'batch-a', name: '其他档案同ID' });
  await ipc('save', { data: batchState, revision: batchState.revision });
  await click('刷新');
  await wait(window.webContents, 'document.querySelectorAll(".pc-card").length === 3');
  assert.equal(await js('!!document.querySelector(".pc-bulk")'), false);
  const originalMinimum = window.getMinimumSize();
  window.setMinimumSize(360, 600);
  async function checkBulkAlignment(state) {
    for (const style of require('./theme-fixtures.cjs').styles) {
      for (const mode of ['light', 'dark']) {
        await js(`document.documentElement.dataset.themeStyle = '${style}'; document.documentElement.dataset.theme = '${mode}'`);
        for (const width of [1440, 768, 375]) {
          window.setContentSize(width, 1000);
          await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          const geometry = await js(`(() => {
            const bar = document.querySelector('.project-workspace .pc-bulk');
            return { overflow: bar.scrollWidth > bar.clientWidth + 1, buttons: [...bar.querySelectorAll('button')].map(button => {
              const icon = button.querySelector('.motion-original-glyph svg, :scope > svg');
              const label = button.querySelector('.motion-label-slot') || button.querySelector('span');
              const i = icon?.getBoundingClientRect(), t = label?.getBoundingClientRect();
              return { name: button.textContent.trim(), icon: !!icon, gap: i && t ? t.x - i.right : 999, delta: i && t ? Math.abs(i.y + i.height / 2 - t.y - t.height / 2) : 999 };
            }) };
          })()`);
          assert.equal(geometry.overflow, false, `${style}/${mode}/${width}/${state} bulk fits`);
          const cards = await require('./project-card-layout.cjs')(js);
          if (style === 'default' && mode === 'light' && width === 375) {
            await js(`document.querySelector('.pc-more > button').click()`);
            await wait(window.webContents, `document.querySelector('.pc-more [popover]:popover-open .pc-delete')?.offsetWidth > 0`);
            assert.ok(await js(`['.pc-copy-address','.pc-edit','.pc-delete','.resource-copy button'].every(item =>
              document.querySelector('.pc-more [popover]:popover-open ' + item)?.checkVisibility())`));
            assert.deepEqual(await require('./project-card-layout.cjs')(js), cards);
            await js(`document.querySelector('.pc-more [popover]:popover-open').hidePopover()`);
          }
          for (const button of geometry.buttons) {
            assert.equal(button.icon, true, `${button.name} has icon`);
            assert.ok(Math.abs(button.gap - 6) <= .5, `${button.name} has consistent 6px gap: ${button.gap}`);
            assert.ok(button.delta <= 1, `${button.name} vertically centered: ${button.delta}`);
          }
          if (state === 'selected' && style === 'default' && [1440, 375].includes(width)) {
            await js(`document.querySelector('.pc-bulk').scrollIntoView({ block: 'center' })`);
            await js('new Promise(resolve => setTimeout(resolve, 200))');
            await fs.writeFile(path.join(output, `projects-bulk-${mode}-${width}.png`), (await window.webContents.capturePage()).toPNG());
          }
        }
      }
    }
    await js(`document.documentElement.dataset.themeStyle = 'default'; document.documentElement.dataset.theme = 'dark'`);
    window.setContentSize(1440, 1000);
  }
  await click('选择');
  await js(`[...document.querySelectorAll('.pc-card')].filter(card => card.textContent.includes('批量项目')).forEach(card => card.querySelector('input[type=checkbox]').click())`);
  await wait(window.webContents, 'document.querySelector(".pc-bulk").textContent.includes("已选 2 项")');
  await checkBulkAlignment('selected');
  window.setMinimumSize(...originalMinimum);
  await js(`{ const input = document.querySelector('.pc-content input[aria-label=搜索项目]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '批量项目1'); input.dispatchEvent(new Event('input', { bubbles: true })); }`);
  await wait(window.webContents, 'document.querySelectorAll(".pc-card").length === 1');
  const beforeNarrow = (await ipc('get')).revision;
  await click('停用所选');
  await wait(window.webContents, 'document.querySelector(".pc-bulk-review[open]")?.textContent.includes("筛选外 1 项")');
  await click('取消');
  await wait(window.webContents, '!document.querySelector("dialog[open]")');
  assert.equal((await ipc('get')).revision, beforeNarrow);
  await click('停用所选');
  await click('只停用匹配的 1 项');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelector(".pc-bulk")?.textContent.includes("已选 1 项")');
  const changed = (await ipc('get')).profiles[1].projects;
  assert.equal(changed.find(item => item.id === 'batch-a').enabled, false);
  assert.equal(changed.find(item => item.id === 'batch-b').enabled, true);
  await js("document.querySelector('.pc-select-all input').click()");
  await wait(window.webContents, 'document.querySelector(".pc-bulk")?.textContent.includes("已选 2 项")');
  await click('删除所选');
  await wait(window.webContents, 'document.querySelector("dialog[open]")?.textContent.includes("包含 1 个筛选外")');
  const batchRevision = (await ipc('get')).revision;
  await click('取消');
  await wait(window.webContents, '!document.querySelector("dialog[open]")');
  assert.equal((await ipc('get')).revision, batchRevision, 'cancel does not save');
  const snapshotsBefore = await ipc('snapshots');
  await click('删除所选');
  await wait(window.webContents, 'document.querySelector("dialog[open]")?.textContent.includes("包含 1 个筛选外")');
  await js('new Promise(resolve => setTimeout(resolve, 250))');
  await fs.writeFile(path.join(output, 'preview-project-batch-delete.png'), (await window.webContents.capturePage()).toPNG());
  await click('确认删除');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && !document.querySelector(".pc-bulk")');
  const afterBatch = await ipc('get');
  assert.equal(afterBatch.revision, batchRevision + 1, 'one atomic save');
  assert.equal(afterBatch.profiles[1].projects.length, 1);
  assert.equal(afterBatch.profiles[0].projects.some(project => project.id === 'batch-a'), true);
  const snapshotsAfter = await ipc('snapshots');
  assert.notEqual(snapshotsAfter[0].id, snapshotsBefore[0]?.id, 'automatic backup created');
  await js(`{ const input = document.querySelector('.pc-content input[aria-label=搜索项目]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); }`);
  await ipc('save', { data: beforeBatch, revision: afterBatch.revision });
  await click('刷新');
  const saved = await ipc("get");
  assert.equal(saved.profiles[1].projects.length, 1);
  assert.equal(saved.profiles.length, 2);
  assert.equal(saved.profiles[0].projects[0].url, "http://{{host}}:8080/");
  assert.equal(saved.profiles[1].projects[0].url, "https://{{host}}/console");
  await projectAction('管理控制台', 'edit');
  await field("项目名称", "管理控制台草稿");
  await ipc("save", { revision: saved.revision, data: saved });
  await click("保存项目定义");
  await wait(
    window.webContents,
    'document.querySelector("dialog[open] .pc-error")?.textContent.includes("其他使用者")',
  );
  assert.equal(
    await js(
      '[...document.querySelectorAll("dialog[open] label")].find(label => label.querySelector("span")?.textContent === "项目名称").querySelector("input").value',
    ),
    "管理控制台草稿",
  );
  await click("刷新共享数据");
  await wait(
    window.webContents,
    '!document.querySelector("dialog[open] .pc-error")',
  );
  await click("保存项目定义");
  await wait(
    window.webContents,
    '!document.querySelector("dialog[open]") && document.querySelector(".project-workspace .pc-card h3")?.textContent === "管理控制台草稿"',
  );
  await click("备份与恢复");
  await click("创建手动快照");
  await wait(
    window.webContents,
    'document.querySelector("dialog[open] .pc-snapshots")?.textContent.includes("手动快照")',
  );
  await wait(window.webContents, '!document.querySelector(\'dialog[open] button[aria-label="关闭项目中心窗口"]\').disabled');
  await js(
    `document.querySelector('dialog[open] button[aria-label="关闭项目中心窗口"]').click()`,
  );
  const beforeImport = await ipc("get"),
    imported = structuredClone(beforeImport);
  imported.profiles[1].projects[0].name = "团队管理台";
  const importSource = JSON.stringify({
    format: "devkit-project-center",
    version: 2,
    data: imported,
  });
  const chooseFile = () =>
    js(
      `{const input=document.querySelector('.project-workspace input[type=file]'); const files=new DataTransfer(); files.items.add(new File([${JSON.stringify(importSource)}], 'projects.json', {type:'application/json'})); input.files=files.files; input.dispatchEvent(new Event('change',{bubbles:true}));}`,
    );
  await chooseFile();
  await wait(
    window.webContents,
    'document.querySelector("dialog[open] h2")?.textContent === "导入预览"',
  );
  assert.equal(
    (await ipc("get")).profiles[1].projects[0].name,
    "管理控制台草稿",
    "import preview must not write",
  );
  await click("备份当前数据并导入");
  await wait(
    window.webContents,
    '!document.querySelector("dialog[open]") && document.querySelector(".project-workspace .pc-card h3")?.textContent === "团队管理台"',
  );
  const storage = await ipc('storage');
  assert.equal(path.resolve(storage.directory), path.resolve(process.env.DEVKIT_DEV_ROOT, 'configs'));
  assert.equal(JSON.parse(await fs.readFile(path.join(storage.directory, 'projects', 'profile-' + Buffer.from(imported.profiles[1].id).toString('hex') + '.json'),'utf8')).projects[0].name, '团队管理台');
  await click('配置文件');
  await wait(window.webContents, 'document.querySelector("dialog.config-storage-dialog[open] .config-section code")?.textContent.endsWith("configs")');
  await js('document.querySelector(".config-storage-dialog[open] > header button").click()');
  await wait(window.webContents,'!document.querySelector("dialog[open]")');
  await js('document.querySelector(".pc-data > button").click()');
  await wait(window.webContents, '!!document.querySelector(".pc-data [popover]:popover-open")');
  await js(`[...document.querySelectorAll('.pc-data [popover] button')].find(b => b.textContent.includes('查看配置目录')).click()`);
  await wait(window.webContents, `document.querySelector('.config-storage-dialog[open] .config-section code')?.textContent === ${JSON.stringify(storage.directory)}`);
  assert.ok(await js(`[...document.querySelectorAll('.config-storage-dialog[open] button')].some(b => b.textContent.includes('打开目录') && !b.disabled)`));
  await js('document.querySelector(".config-storage-dialog[open] > header button").click()');
  await wait(window.webContents, '!document.querySelector("dialog[open]")');
  // Closing a dirty editor must preserve the draft until explicitly discarded.
  await projectAction('团队管理台', 'edit');
  window.focus();
  window.webContents.focus();
  await field('项目名称','尚未保存的名称');
  await js('[...document.querySelectorAll("dialog[open] input")].find(input=>input.value==="尚未保存的名称").focus()');
  await click('取消');
  await wait(window.webContents, '!!document.querySelector("dialog[open] .pc-discard")');
  await click('继续编辑');
  await wait(window.webContents, 'document.activeElement.value === "尚未保存的名称"');
  assert.equal(await js('[...document.querySelectorAll("dialog[open] label")].find(label=>label.querySelector("span")?.textContent==="项目名称").querySelector("input").value'), '尚未保存的名称');
  await click('取消'); await click('放弃更改');
  assert.equal((await ipc('get')).profiles[1].projects[0].name,'团队管理台');
  // A second merge must retain entries absent from the file.
  const existing = await ipc('get');
  existing.profiles[1].projects.push({ ...existing.profiles[1].projects[0], id:'retained', code:'retained', name:'保留项目', url:'https://example.test/status', query:[] });
  await ipc('save', {data:existing, revision:existing.revision});
  await click('刷新'); await chooseFile();
  await wait(window.webContents, '!!document.querySelector("dialog[open] .pc-import-modes")');
  await click('备份当前数据并导入');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelectorAll(".project-workspace .pc-card").length===2');
  assert.equal((await ipc('get')).profiles[1].projects.length,2);
  if (!await js('!!document.querySelector(".pc-selection")')) await click('选择');
  await js(`document.querySelector('input[aria-label="选择 团队管理台"]').click()`);
  await click('停用所选');
  await wait(window.webContents, '!!document.querySelector(\'button[aria-label="启用 团队管理台（仅当前档案）"]\')');
  let after = await ipc('get');
  assert.equal(after.profiles[1].projects.find(item=>item.id==='retained').enabled, true);
  assert.equal(after.profiles[0].projects[0].enabled, true);
  await click('启用所选'); await click('清除选择');
  await js(`document.querySelector('button[aria-label="列表视图"]').click()`);
  await wait(window.webContents, '!!document.querySelector(".project-workspace .pc-list")');
  await js(`document.querySelector('button[aria-label="卡片视图"]').click()`);
  // Restore is reviewed before a new revision is written.
  await click('备份与恢复');
  await aria('快照名称','恢复验收快照'); await click('创建手动快照');
  await wait(window.webContents, 'document.querySelector(".pc-snapshots")?.textContent.includes("恢复验收快照") && !document.querySelector(\'dialog[open] button[aria-label="关闭项目中心窗口"]\').disabled');
  await js(`document.querySelector('dialog[open] button[aria-label="关闭项目中心窗口"]').click()`);
  after=await ipc('get'); after.profiles[1].projects[0].name='临时变更';
  await ipc('save',{data:after,revision:after.revision});
  await click('刷新'); await click('备份与恢复');
  await js(`[...document.querySelectorAll('.pc-snapshots > div')].find(row=>row.querySelector('strong')?.textContent==='恢复验收快照').querySelector('button').click()`);
  await wait(window.webContents, 'document.querySelector("dialog[open] h2")?.textContent==="恢复预览"');
  assert.equal((await ipc('get')).profiles[1].projects[0].name,'临时变更');
  await click('备份当前数据并恢复');
  await wait(window.webContents, 'document.querySelector("dialog[open] h2")?.textContent==="备份与恢复" && !document.querySelector(\'dialog[open] button[aria-label="关闭项目中心窗口"]\').disabled');
  assert.equal((await ipc('get')).profiles[1].projects[0].name,'团队管理台');
  await js(`document.querySelector('dialog[open] button[aria-label="关闭项目中心窗口"]').click()`);
  // A copied profile owns independent projects, and deleting it removes only its file.
  await openProfiles();
  await click('复制档案'); await click('保存配置档案');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelector(".pc-current-profile strong, h2.pc-current-profile")?.textContent === "测试环境 副本"');
  let copyState = await ipc('get');
  const copiedId = copyState.profiles.find(item => item.name === '测试环境 副本').id;
  const copiedFile = path.join(storage.directory, 'projects', 'profile-' + Buffer.from(copiedId).toString('hex') + '.json');
  assert.equal(JSON.parse(await fs.readFile(copiedFile, 'utf8')).projects.length, 2);
  await projectAction('团队管理台', 'edit');
  await field('项目名称', '副本独立入口'); await click('保存项目定义');
  await wait(window.webContents, '!document.querySelector("dialog[open]") && document.querySelector(".pc-card h3")?.textContent === "副本独立入口"');
  copyState = await ipc('get');
  assert.equal(copyState.profiles[1].projects[0].name, '团队管理台');
  await openProfiles();
  await click('删除档案'); await click('确认删除');
  await wait(window.webContents, '!document.querySelector("dialog[open]")');
  await assert.rejects(fs.access(copiedFile));
  await openProfiles();
  await js(`[...document.querySelectorAll('.pc-profile')].find(button => button.querySelector('strong')?.textContent === '测试环境').click()`);
  await wait(window.webContents, 'document.querySelector(".pc-current-profile strong, h2.pc-current-profile")?.textContent === "测试环境"');
  await projectAction('团队管理台', 'edit');
  window.show();
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await js('new Promise(resolve=>setTimeout(resolve,150))');
  assert.ok(await js('document.querySelector(\'dialog[open] input[aria-label="参数 1 名称"]\').getBoundingClientRect().width > 150'), 'Query fields must use their grid columns');
  await fs.writeFile(path.join(output,'preview-project-editor.png'),(await window.webContents.capturePage()).toPNG());
  const editorSize=window.getSize(), editorMinimum=window.getMinimumSize();
  window.setMinimumSize(360,600); window.setContentSize(375,800);
  await js('new Promise(resolve=>setTimeout(resolve,150))');
  assert.equal(await js('document.querySelector("dialog[open]").scrollWidth <= document.querySelector("dialog[open]").clientWidth + 1'),true,'Narrow editor must not overflow horizontally');
  await fs.writeFile(path.join(output,'preview-project-editor-narrow.png'),(await window.webContents.capturePage()).toPNG());
  assert.ok(await js(`(() => {
    const dialog = document.querySelector('dialog[open]'), body = dialog.querySelector('.pc-modal-body');
    const last = body.querySelector('input[aria-label="参数 1 值"]');
    const header = dialog.querySelector('header').getBoundingClientRect();
    const footer = dialog.querySelector('footer').getBoundingClientRect();
    last.focus();
    return body.scrollTop > 0 && dialog.scrollTop === 0 && body.scrollWidth <= body.clientWidth + 1 &&
      body.getBoundingClientRect().top >= header.bottom - 1 && last.getBoundingClientRect().bottom <= footer.top + 1;
  })()`), 'Keyboard focus scrolls the narrow project form above its fixed actions');
  window.setSize(...editorSize); window.setMinimumSize(...editorMinimum);
  await aria('参数 1 名称','');
  assert.ok(await js(`(() => {
    const save = [...document.querySelectorAll("dialog[open] button")].find(item=>item.textContent.trim()==="保存项目定义");
    return !save.disabled && document.getElementById(save.getAttribute("aria-describedby"))?.textContent.includes("参数");
  })()`), 'Save explains why it would focus the invalid parameter');
  await click('保存项目定义');
  await wait(window.webContents,'document.activeElement.matches("input[name=parameter]")');
  await aria('参数 1 名称','lang');
  await js('document.querySelector("dialog[open]").dispatchEvent(new Event("cancel",{cancelable:true}))');
  await wait(window.webContents, '!document.querySelector("dialog[open]")');
  const heights = await js('[...document.querySelectorAll(".project-workspace .pc-card")].map(item=>item.getBoundingClientRect().height)');
  assert.ok(heights.every(height=>height <= 180), `Compact cards exceeded 180 CSS px: ${heights}`);
  console.log(`Compact card heights (CSS px): ${heights.join(', ')}`);
  const port = await new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  const hosted = await ipc("start", {
    host: "127.0.0.1",
    port,
    canEdit: false,
    password: "project-smoke-only",
  });
  const remote = new BrowserWindow({
    width: 1280,
    height: 900,
    show: false,
    webPreferences: {
      partition: `project-smoke-${Date.now()}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  try {
    const url = hosted.addresses[0];
    await remote.loadURL(url);
    await wait(
      remote.webContents,
      '!!document.querySelector(".portal-login input[type=password]")',
    );
    await remote.webContents.executeJavaScript(
      `{const input=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'project-smoke-only');input.dispatchEvent(new Event('input',{bubbles:true}));}`,
    );
    await wait(
      remote.webContents,
      '!document.querySelector(".portal-login .run-button").disabled',
    );
    await remote.webContents.executeJavaScript(
      'document.querySelector(".portal-login .run-button").click()',
    );
    await wait(
      remote.webContents,
      'document.querySelector(".pc-card h3")?.textContent === "管理控制台"',
    );
    assert.equal(
      await remote.webContents.executeJavaScript(
        '!document.querySelector(".pc-add-project, .pc-edit, .pc-delete, .pc-profile-tools")',
      ),
      true,
    );
    assert.equal(
      await remote.webContents.executeJavaScript(
        "typeof window.devkitProjects",
      ),
      "undefined",
    );
    assert.equal(
      await remote.webContents.executeJavaScript(
        'fetch("/api/projects/state",{method:"PUT",headers:{"Content-Type":"application/json"},body:"{}"}).then(r=>r.status)',
      ),
      403,
    );
    const privateFile = (
      await fs.readdir(path.join(staging, "dist", "assets"))
    ).find((name) => /^tool\.worker-/.test(name));
    assert.equal(
      await remote.webContents.executeJavaScript(
        `fetch(${JSON.stringify(`/assets/${privateFile}`)}).then(r=>r.status)`,
      ),
      404,
    );
    const buildManifest = JSON.parse(
      await fs.readFile(
        path.join(staging, "dist", ".vite", "manifest.json"),
        "utf8",
      ),
    );
    assert.equal(
      await remote.webContents.executeJavaScript(
        `fetch(${JSON.stringify("/" + buildManifest["index.html"].file)}).then(r=>r.status)`,
      ),
      404,
    );
    remote.showInactive();
    await remote.webContents.executeJavaScript(
      'document.documentElement.dataset.theme="light"; new Promise(resolve=>setTimeout(resolve,200))',
    );
    assert.deepEqual(await remote.webContents.executeJavaScript('({background:getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),accent:getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()})'), { background: '#f3f5f7', accent: '#20599a' });
    await fs.writeFile(
      path.join(output, "preview-project-portal.png"),
      (await remote.webContents.capturePage()).toPNG(),
    );
    const responsive = [];
    async function sizePortal(width) {
      remote.setContentSize(width, 800);
      await remote.webContents.executeJavaScript('new Promise(resolve=>setTimeout(resolve,100))');
      const actual = await remote.webContents.executeJavaScript('innerWidth');
      if (actual !== width) remote.setContentSize(width + (width - actual), 800);
      await wait(remote.webContents, 'innerWidth === ' + width);
    }
    for (const width of [375,390,768,1024,1440]) {
      await sizePortal(width);
      const metrics = await remote.webContents.executeJavaScript('({width:innerWidth,scroll:document.documentElement.scrollWidth})');
      assert.ok(metrics.scroll <= metrics.width, `Portal overflow at ${metrics.width}`); responsive.push(metrics);
      if (width === 375) {
        // The first profile has one read-only entry. Its filters are intentionally absent.
        assert.ok(await remote.webContents.executeJavaScript(
          'document.querySelectorAll(".pc-viewer .pc-card").length === 1 && !document.querySelector(".pc-viewer .pc-directory-toolbar")',
        ));
        await remote.webContents.executeJavaScript('document.querySelector(".pc-profile-switch").click()');
        await wait(remote.webContents, 'document.querySelectorAll(".pc-profile-dialog[open] .pc-profile").length === 2');
        await remote.webContents.executeJavaScript('document.querySelectorAll(".pc-profile-dialog[open] .pc-profile")[1].click()');
        await wait(remote.webContents, 'document.querySelectorAll(".pc-viewer .pc-card").length === 2 && document.querySelector(".pc-card h3")?.textContent === "团队管理台"');
        await wait(remote.webContents, 'document.activeElement === document.querySelector(".pc-profile-switch[aria-expanded=false]")');
      }
      if (width <= 390) {
        const toggle = 'document.querySelector(".pc-viewer .pc-refine > button")';
        await wait(remote.webContents, '!!(' + toggle + ')');
        assert.equal(await remote.webContents.executeJavaScript(toggle + '.getAttribute("aria-expanded")'), 'false');
        await remote.webContents.executeJavaScript(toggle + '.click()');
        await wait(remote.webContents, '!!document.querySelector(".pc-refine :popover-open select[aria-label=项目排序]")');
        assert.ok(await remote.webContents.executeJavaScript(`(() => {
          const sort = document.querySelector('[aria-label="项目排序"]');
          return sort.options.length === 3 && sort.scrollWidth <= sort.clientWidth + 1;
        })()`), 'All project sort options fit on narrow screens');
        await remote.webContents.executeJavaScript(toggle + '.click()');
        await wait(remote.webContents, '!document.querySelector(".pc-refine :popover-open")');
        await remote.webContents.executeJavaScript("document.querySelector('.pc-profile-switch[aria-expanded=false]').click()");
        await wait(remote.webContents, 'document.querySelectorAll("dialog[open] .pc-profiles .pc-profile").length===2');
        const spareHeight = await remote.webContents.executeJavaScript(`(() => {
          const profiles = document.querySelector('.pc-profiles');
          const last = profiles.querySelectorAll('.pc-profile');
          return profiles.getBoundingClientRect().bottom - last[last.length - 1].getBoundingClientRect().bottom;
        })()`);
        await remote.webContents.executeJavaScript('document.querySelector(".pc-profile-dialog[open] header button").click()');
        await wait(remote.webContents,'!document.querySelector("dialog[open]")');
        assert.ok(spareHeight <= 24, `Two readonly profiles fit their content at ${width}px: ${spareHeight}px trailing space`);
      }
    }
    await fs.writeFile(path.join(output,'project-responsive.json'),JSON.stringify(responsive,null,2));
    await sizePortal(375);
    await remote.webContents.executeJavaScript(
      'document.documentElement.dataset.theme="dark"; new Promise(resolve=>setTimeout(resolve,200))',
    );
    assert.equal(
      await remote.webContents.executeJavaScript(
        "document.documentElement.scrollWidth <= innerWidth",
      ),
      true,
    );
    await fs.writeFile(
      path.join(output, "preview-project-portal-narrow.png"),
      (await remote.webContents.capturePage()).toPNG(),
    );
    const few = await ipc('get');
    const extraProfiles = Array.from({ length: 19 }, (_, index) => ({
      id: 'responsive-' + index, name: '布局测试档案 ' + index, description: '', variables: [], projects: [],
    }));
    await ipc('save', { revision: few.revision, data: { ...few, profiles: [...few.profiles, ...extraProfiles] } });
    const lastName = extraProfiles.at(-1).name;
    const remoteJs = code => remote.webContents.executeJavaScript(code);
    await remoteJs('document.querySelector(".pc-refresh").click()');
    await wait(remote.webContents, '!document.querySelector(".pc-busy")');
    await remoteJs('document.querySelector(".pc-profile-switch").click()');
    await wait(remote.webContents, 'document.querySelector(".pc-profiles")?.textContent.includes(' + JSON.stringify(lastName) + ')');
    await remoteJs('document.querySelector(".pc-profile-dialog[open] header button").click()');
    for (const width of [375, 390]) {
      await sizePortal(width);
      await remoteJs("document.querySelector('.pc-profile-switch[aria-expanded=false]')?.click()");
      await wait(remote.webContents, '!!document.querySelector("dialog[open] .pc-profiles")');
      assert.ok(await remoteJs(`(() => {
        const profiles=document.querySelector('.pc-profiles');
        const choices=profiles.querySelectorAll('.pc-profile');
        const last=choices[choices.length-1];
        last.scrollIntoView({block:'nearest', behavior:'instant'});
        const shell = profiles.querySelector('.pc-profile-results');
        const visible = last.getBoundingClientRect().bottom <= shell.getBoundingClientRect().bottom + 1;
        last.click();
        return visible;
      })()`), '末项档案应可滚动到可视区域');
      await wait(remote.webContents, 'document.querySelector(".pc-profile-switch[aria-expanded=false]") === document.activeElement');
      await wait(remote.webContents, 'document.querySelector(".pc-current-profile strong, h2.pc-current-profile").textContent === ' + JSON.stringify(lastName));
    }
    window.show();
    await js("new Promise(resolve=>setTimeout(resolve,200))");
    await fs.writeFile(
      path.join(output, "preview-project-center.png"),
      (await window.webContents.capturePage()).toPNG(),
    );
  } finally {
    remote.destroy();
    await ipc("stop");
  }
  console.log(
    "Project center smoke passed: real independent profile CRUD, card menu deletion, scheme comparison, import preview, snapshots, conflict draft retention, browser cookie login, readonly access, toolkit resource isolation and responsive portal.",
  );
};
