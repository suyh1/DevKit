const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function workspacePages(window, output) {
  window.webContents.setBackgroundThrottling(false);
  const js = code => window.webContents.executeJavaScript(code, true);
  const paint = () => js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const { openWorkspace } = require('./navigation-helpers.cjs')(window);
  const size = window.getSize(), minimum = window.getMinimumSize();
  const report = [];
  let count = 2;
  const fixtures = () => Array.from({ length: count }, (_, i) => {
    const name = '长目录项目 ' + i + ' / ' + '跨平台'.repeat(14);
    return { id: 'item-' + i, name, title: name, entries: [], params: [], checklist: [], updatedAt: '2026-01-01',
      content: '127.0.0.1 localhost', enabled: false, risk: 'low', env: 'dev', status: 'draft',
      engine: 'sqlite', readOnly: true, file: 'compose.yml', template: '', category: '演示' };
  });
  let queryStarted, finishQuery;
  window.webContents.ipc.handle('devkit:ops', async (_event, module, action, payload) => {
    if (module === 'db-workbench' && action === 'query' && queryStarted) {
      const blocked = new Promise(resolve => { finishQuery = resolve; });
      queryStarted();
      await blocked;
      return { data: { elapsedMs: 1, columns: ['连接'], rows: [[payload.id]] } };
    }
    const rows = fixtures();
    if (action === 'read-compose') return { data: { content: 'services: {}', path: '/fixture/compose.yml' } };
    assert.equal(action, 'get', module + ' must only read fixtures');
    const data = {
      'env-vault': { sets: rows }, 'net-diag': { hostsPath: '/fixture/hosts', systemHosts: '', profiles: rows, ports: [] },
      containers: { runtime: { available: false }, projects: rows, containers: [] }, runbooks: { items: rows },
      'audit-release': { releases: rows, audit: [] }, 'db-workbench': { connections: rows, savedQueries: [] },
      'cron-jobs': { jobs: [], history: [] },
    };
    return { data: data[module] };
  });
  window.webContents.ipc.handle('devkit:project-todos', () => ({ data: {
    documents: fixtures().map(row => ({ id: row.id, name: row.name, body: '一项待办', published: false, revision: 1 })),
  } }));
  window.webContents.ipc.handle('devkit:file-shares', () => ({ data: {
    revision: 1, shares: fixtures().slice(0, 40).map((row, index) => ({
      id: row.id, name: row.name, port: 8780 + index, roots: [], links: [], running: false,
    })),
  } }));
  const active = '.workspace-stage > .workspace:not([hidden])';
  try {
    window.setMinimumSize(360, 580);
    window.setContentSize(1340, 844);
    await js(`document.querySelector('.topbar [aria-label="展开导航"]')?.click()`);
    await js('document.querySelector(".shared-sidebar-trigger").click()');
    await paint();
    const names = await js('[...document.querySelectorAll("#shared-sidebar-panel .category-tool[title]")].map(b => b.title)');
    assert.ok(names.includes('代码项目打包'));
    assert.equal(new Set(names).size, 28);
    await js('document.querySelector(".shared-sidebar-trigger").click()');
    async function checkDirectory(name, width, total) {
      const selector = active + ' .ops-split aside .ops-list-item';
      const pick = (index) => js(`(() => {
        const row = document.querySelectorAll('${selector}')[${index}];
        const button = row.matches('button') ? row : row.querySelector('button');
        button.focus(); button.click(); return button.textContent;
      })()`);
      if (width === 390) {
        await js(`document.querySelector('${active} .ops-split[data-detail-open=true] .ops-directory-back')?.click()`);
        await paint();
      }
      const metrics = await js(`(() => {
        const rows = document.querySelector('${selector}').closest('.ops-list');
        return { room: rows.clientHeight, content: rows.scrollHeight, bottom: rows.getBoundingClientRect().bottom };
      })()`);
      if (total > 2) {
        assert.ok(metrics.content > metrics.room, name + ' scrolls within the directory ' + width + ' ' + JSON.stringify(metrics));
        assert.ok(metrics.bottom > 844 - 85, name + ' uses the remaining height at ' + width + ': ' + metrics.bottom);
      } else assert.ok(metrics.room <= metrics.content + 1 && metrics.room < 300, name + ' short directory stays compact');
      for (const index of [0, total - 1]) {
        await pick(index);
        await paint();
        const detail = active + ' .ops-split > aside + .ops-card';
        assert.ok(await js(`document.querySelector('${detail}').checkVisibility()`), name);
        const selected = '长目录项目 ' + index + ' /';
        assert.ok(await js(`[document.querySelector('${detail}').innerText, ...[...document.querySelectorAll('${detail} input')].map(el => el.value)].some(text => text.includes(${JSON.stringify(selected)}))`), name + ' selected detail');
        if (width === 390) {
          await js(`document.querySelector('${detail} .ops-directory-back').click()`);
          await paint();
          assert.ok(await js(`document.querySelectorAll('${selector}')[${index}].contains(document.activeElement)`), name + ' focus restored');
        }
      }
    }
    async function resizePage(width) {
      window.setContentSize(width, 844);
      for (let frame = 0; frame < 120; frame++) {
        await paint();
        const ready = await js(`(() => {
          const side = document.querySelector('.sidebar');
          const rect = side.getBoundingClientRect();
          return Math.abs(innerWidth - ${width}) <= 1 && (${width} > 760
            ? !side.inert && rect.left >= 0
            : side.inert && rect.right <= 0);
        })()`);
        if (ready) return;
      }
      throw Error('Sidebar did not settle at viewport width ' + width);
    }
    const splitNames = [];
    for (const name of names) {
      await openWorkspace(name);
      // Lazy plugin panels can render their heading before the host data arrives.
      for (let frame = 0; frame < 120; frame++) {
        if (await js(`[...document.querySelector('${active}').querySelectorAll('button, input, select, textarea, summary')].some(el => el.getClientRects().length)`)) break;
        await paint();
      }
      for (const width of [1340, 390]) {
        await resizePage(width);
        const result = await js(`(() => {
          const page = document.querySelector('${active}');
          return { title: page?.querySelector('h1, h2')?.textContent,
            controls: [...(page?.querySelectorAll('button, input, select, textarea, summary') || [])].filter(el => el.getClientRects().length).length,
            width: innerWidth, pageWidth: document.documentElement.scrollWidth };
        })()`);
        assert.ok(result.title && result.controls > 0, name + ' ' + JSON.stringify(result));
        assert.ok(result.pageWidth <= result.width + 1, name + ' horizontal overflow');
        const rows = await js(`document.querySelectorAll('${active} .ops-split aside .ops-list-item').length`);
        if (rows) {
          assert.equal(rows, count, name);
          await checkDirectory(name, width, count);
          if (!splitNames.includes(name)) splitNames.push(name);
        }
        const capture = 'workspace-' + name + '-' + width + '.png';
        await fs.writeFile(path.join(output, capture), (await window.webContents.capturePage()).toPNG());
        const theme = await js('document.documentElement.dataset.theme || "system"');
        report.push({ name, rows, ...result, capture, theme, requestedWidth: width });
      }
      window.setContentSize(1340, 844);
      await paint();
    }
    assert.equal(splitNames.length, 6);
    count = 200;
    for (const name of splitNames) {
      await openWorkspace(name);
      for (const width of [1340, 390]) {
        await resizePage(width);
        await checkDirectory(name, width, count);
        report.push({ name, rows: count, width, firstAndLast: true });
      }
      window.setContentSize(1340, 844); await paint();
    }
    for (count of [2, 200]) {
      for (const [name, selector] of [['待办清单', '.td-documents nav'], ['本机文件共享管理', '.file-share-list']]) {
        await openWorkspace(name);
        for (const width of [1340, 390]) {
          await resizePage(width);
          const metrics = await js(`(() => {
            const list = document.querySelector('${active} ${selector}');
            return { height: list.clientHeight, count: list.children.length, overflow: list.scrollHeight > list.clientHeight,
              bottom: list.getBoundingClientRect().bottom };
          })()`);
          const todo = name === '待办清单';
          assert.equal(metrics.count, todo ? count : Math.min(count, 40));
          if (todo && width === 390) {
            assert.equal(metrics.height, 0);
            assert.ok(await js(`document.querySelector('${active} .td-document-picker select').checkVisibility()`));
          } else {
            assert.equal(metrics.overflow, count > 2, name + ' ' + width + ' ' + JSON.stringify(metrics));
            if (count > 2 && width > 390) assert.ok(metrics.bottom > 760, name + ' uses available desktop height');
          }
        }
      }
    }
    await resizePage(1340);
    // A late response from the first connection must not populate the last connection.
    await openWorkspace('数据库与缓存工作台');
    const rows = active + ' aside button.ops-list-item';
    await js(`document.querySelector('${rows}').click()`);
    await paint();
    await js(`[...document.querySelectorAll('${active} button')].find(b => b.textContent === 'SQL 查询台').click()`);
    await paint();
    const started = new Promise(resolve => { queryStarted = resolve; });
    await js(`[...document.querySelectorAll('${active} button')].find(b => b.textContent === '执行').click()`);
    await started;
    await js(`[...document.querySelectorAll('${rows}')].at(-1).click()`);
    await paint();
    finishQuery();
    await paint();
    await paint();
    assert.equal(await js(`document.querySelector('${active} .ops-pager') === null`), true);
    await fs.writeFile(path.join(output, 'workspace-pages.json'), JSON.stringify(report, null, 2));
    console.log(`Verified ${names.length} workspace pages at 1340 and 390 px.`);
  } finally {
    for (const channel of ['devkit:ops', 'devkit:project-todos', 'devkit:file-shares']) window.webContents.ipc.removeHandler(channel);
    window.setMinimumSize(...minimum);
    window.setSize(...size);
  }
};
