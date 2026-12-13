const { app, dialog } = require('electron');
const { saveCase } = require('./smoke-ipc.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const staging = process.env.DEVKIT_TEST_APP;
const output = process.env.DEVKIT_TEST_OUTPUT;
if (!staging || !output) throw new Error('Run with npm run test:electron');
require('node:fs').mkdirSync(output, { recursive: true });
const installation = process.env.DEVKIT_TEST_RESTART_INSTALLATION || require('node:fs').mkdtempSync(path.join(output, 'installation-'));
const profile = path.join(installation, 'profile');
// Keep installation-local configs isolated from both the real installation and source tree.
process.env.DEVKIT_DEV_ROOT = installation;
require('node:fs').mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
if (process.env.DEVKIT_TEST_SEARCH_ONLY === '1' || process.env.DEVKIT_TEST_TOOL_PLUGINS_ONLY === '1' || !process.env.DEVKIT_DEV_CATALOG && (process.env.DEVKIT_TEST_WORKSPACE_PACKAGES || process.env.DEVKIT_TEST_TOOL_PACKAGES || process.env.DEVKIT_TEST_OFFLINE_PLUGINS_ONLY)) {
  const dir = path.join(profile,'official-plugins');
  require('node:fs').mkdirSync(dir,{recursive:true});
  require('node:fs').copyFileSync(process.env.DEVKIT_DEV_CATALOG || path.join(__dirname,'../test/fixtures/v1-signed.json'),path.join(dir,'catalog.json'));
}
if (process.env.DEVKIT_TEST_COLLAB_ONLY === '1') {
  require('node:fs').writeFileSync(path.join(profile,'gateway-deployment.json'), JSON.stringify({
    id:'resume-connection', a:'192.0.2.1', phase:'active', mode:'direct', message:'上次的网段接入', pending:[], devices:{},
  }));
}
// Serve the real signed catalog locally so a regression run does not depend on GitHub.
const originalFetch = globalThis.fetch;
let catalogRequests = 0, exportRequests;
globalThis.fetch = async (url, options) => {
  if (String(url) === 'https://github.com/suyh1/DevKit-Plugins/releases/download/plugin-catalog-v2/official-plugins.json') {
    catalogRequests++;
    return new Response(await fs.readFile((process.env.DEVKIT_DEV_CATALOG || path.join(__dirname, '../test/fixtures/v1-signed.json'))));
  }
  if (process.env.DEVKIT_TEST_OFFLINE_PLUGINS_ONLY && String(url).endsWith('.devkit-plugin')) {
    if (!exportRequests) throw new Error('离线安装不应联网下载插件');
    const filename = path.basename(new URL(url).pathname);
    exportRequests.push(filename);
    if (filename.startsWith('excel-') && exportRequests.filter(f => f === filename).length === 1)
      return new Response(null, {status:503});
    return new Response(await fs.readFile(path.join(process.env.DEVKIT_TEST_PACKAGES || path.join(__dirname, '..', 'artifacts', 'test-plugins'), filename)));
  }
  return originalFetch(url, options);
};
let tested = false;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(output, require('node:crypto').randomUUID() + '.txt') });
const focusedRun = Object.entries(process.env).some(([key, value]) =>
  key.startsWith('DEVKIT_TEST_') && key.endsWith('_ONLY') && value === '1');
const timeout = setTimeout(() => { console.error('Electron smoke check timed out'); app.exit(1); },
  focusedRun && process.env.DEVKIT_TEST_WORKBENCH_ONLY !== '1' ? 600_000 : 1_800_000);
app.on('browser-window-created', (_event, window) => {
  window.webContents.on('console-message', event => { if (event.level === 'error') console.error(`Renderer: ${event.message}`); });
  window.webContents.once('did-finish-load', async () => {
    if (tested) return;
    tested = true;
    try {
      await fs.mkdir(output, { recursive: true });
      const { officialPlugins } = await import(require('node:url').pathToFileURL(path.join(staging,'server/official-plugins.mjs')).href);
      const { samples } = require('./theme-fixtures.cjs');
      const snapshot = officialPlugins.snapshot;
      officialPlugins.snapshot = () => {
        const state = snapshot();
        return {...state,extensions:[...(state.extensions || []),...samples]};
      };
      const settings = window.webContents.getLastWebPreferences();
      assert.equal(settings.nodeIntegration, false);
      assert.equal(settings.contextIsolation, true);
      assert.equal(settings.sandbox, true);
      const globals = await window.webContents.executeJavaScript('({secure: isSecureContext, bridge: typeof window.devkitDesktop?.saveText, require: typeof window.require})');
      assert.deepEqual(globals, { secure: true, bridge: 'function', require: 'undefined' });
      const waitFor = async expression => {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (await window.webContents.executeJavaScript(expression)) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`UI condition not met: ${expression}`);
      };
      await waitFor('[...document.querySelectorAll("button")].some(button => button.getAttribute("aria-label") === "新建JSON 格式化任务")');
      window.webContents.send('devkit:plugins-changed');
      await waitFor('document.querySelectorAll("input[name=theme-style]").length >= 12');
      if (process.env.DEVKIT_TEST_OFFLINE_PLUGINS_ONLY) {
        await require('./offline-plugins-smoke.cjs')(window, output, requests => { exportRequests = requests; });
        assert.equal(catalogRequests, 8, 'Only explicit online switches, downloads and retries should request the catalog');
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_TOOL_PACKAGES) {
        const catalog = JSON.parse(await fs.readFile((process.env.DEVKIT_DEV_CATALOG || path.join(__dirname, '../test/fixtures/v1-signed.json')), 'utf8'));
        const ids = JSON.parse(process.env.DEVKIT_TEST_TOOL_PACKAGES);
        const tools = catalog.plugins.filter(plugin => ids.includes(plugin.id));
        const install = async (plugin, throughPage = false) => {
          const pick = dialog.showOpenDialog;
          try {
            dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[path.join(process.env.DEVKIT_TEST_PACKAGES || path.join(__dirname, '..', 'artifacts', 'test-plugins'), plugin.filename)] });
            if (throughPage) {
              const page = '.official-plugin-page:not([hidden])';
              const card = page + ' [data-plugin-id="' + plugin.id + '"]';
              await window.webContents.executeJavaScript('{ const open = document.querySelector(".sidebar-workspace [title=官方插件]"); open.focus(); open.click(); }');
              await waitFor('!!document.querySelector(' + JSON.stringify(card + ' [data-plugin-action=install]') + ')');
              await window.webContents.executeJavaScript('document.querySelector("' + page + ' [title*=devkit-plugin]").click()');
              await waitFor('!!document.querySelector(' + JSON.stringify(card + '[data-selected=true] [data-plugin-action=disable]') + ')');
              await window.webContents.executeJavaScript('document.querySelector("' + page + ' [aria-label=返回上一页]").click()');
              await waitFor('!document.querySelector(".official-plugin-page:not([hidden])") && document.activeElement.matches(".sidebar-workspace [title=官方插件]")');
            } else assert.equal(await window.webContents.executeJavaScript('window.devkitPlugins.request("preview-import").then(item => window.devkitPlugins.request("import", { ...item, confirmSchedule: true }))'),plugin.id);
          } finally { dialog.showOpenDialog = pick; }
        };
        if (process.env.DEVKIT_TEST_TOOL_PLUGINS_ONLY === '1') {
          await require('./tool-plugins-smoke.cjs')(window, tools, install, waitFor);
          clearTimeout(timeout); app.exit(0); return;
        }
        const diagram = '.tool-card[data-motion-key=mermaid-diagram]';
        for (const plugin of tools) {
          if (plugin.id === 'mermaid') {
            assert.equal(await window.webContents.executeJavaScript(`!!document.querySelector("${diagram}")`), false);
            await install(plugin, process.env.DEVKIT_TEST_DIAGRAM_ONLY === '1');
            await waitFor(`!!document.querySelector("${diagram}")`);
          } else await install(plugin);
        }
      }
      if (process.env.DEVKIT_TEST_WORKSPACE_PACKAGES) {
        const ids = JSON.parse(process.env.DEVKIT_TEST_WORKSPACE_PACKAGES);
        const list = await window.webContents.executeJavaScript('window.devkitPlugins.request("list")');
        const install = async id => {
          const plugin = list.find(item => item.id === id);
          assert.ok(plugin, 'Missing compatible plugin: ' + id);
          const pick = dialog.showOpenDialog;
          try {
            dialog.showOpenDialog = async () => ({canceled:false,filePaths:[path.join(process.env.DEVKIT_TEST_PACKAGES || path.join(__dirname, '..', 'artifacts', 'test-plugins'), plugin.filename)]});
            assert.equal(await window.webContents.executeJavaScript('window.devkitPlugins.request("preview-import").then(item => window.devkitPlugins.request("import", { ...item, confirmSchedule: true }))'),id);
          } finally { dialog.showOpenDialog = pick; }
        };
        if (process.env.DEVKIT_TEST_WORKSPACE_PLUGINS_ONLY === '1') {
          await require('./workspace-plugins-smoke.cjs')(window, ids, install, waitFor);
          clearTimeout(timeout); app.exit(0); return;
        }
        for (const id of ids) if (!list.find(item => item.id === id)?.installedVersion) await install(id);
      }
      const usesTodos = ['TODO_PLUGIN', 'DESIGN', 'SHARING_SETTINGS', 'SHARED_FLOWS', 'ARCHIVE', 'WORKSPACE_PAGES', 'NAVIGATION', 'SEARCH', 'WORKBENCH'];
      if (!focusedRun || usesTodos.some(scope => process.env['DEVKIT_TEST_' + scope + '_ONLY'] === '1')) {
        const catalog = JSON.parse(await fs.readFile((process.env.DEVKIT_DEV_CATALOG || path.join(__dirname, '../test/fixtures/v1-signed.json')), 'utf8'));
        const archive = catalog.plugins.find(item => item.id === 'project-todos').filename;
        const selectFile = dialog.showOpenDialog;
        try {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(process.env.DEVKIT_TEST_PACKAGES || path.join(__dirname, '..', 'artifacts', 'test-plugins'), archive)] });
          assert.equal(await window.webContents.executeJavaScript('window.devkitPlugins.request("preview-import").then(item => window.devkitPlugins.request("import", { ...item, confirmSchedule: true }))'), 'project-todos');
        } finally { dialog.showOpenDialog = selectFile; }
      }
      if (!focusedRun || process.env.DEVKIT_TEST_SEARCH_ONLY === '1') {
        await require('./search-smoke.cjs')(window);
        if (focusedRun) { clearTimeout(timeout); app.exit(0); return; }
      }
      if (process.env.DEVKIT_TEST_SHARED_FLOWS_ONLY === '1') {
        await require('./shared-flows-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_ARCHIVE_ONLY === '1') {
        await require('./archive-rules-smoke.cjs')(window, installation, waitFor);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_WORKSPACE_PAGES_ONLY === '1') {
        await require('./workspace-pages-smoke.cjs')(window, output);
        await require('./archive-rules-smoke.cjs')(window, installation, waitFor);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_ANALYSIS_ONLY === '1' || process.env.DEVKIT_TEST_DIAGRAM_ONLY === '1') {
        await require('./analysis-workflows-smoke.cjs')(window);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_BASIC_TOOLS_ONLY === '1') {
        await require('./basic-tools-smoke.cjs').basicTools(window, output);
        await require('./workflows-smoke.cjs')(window, output);
        await require('./analysis-workflows-smoke.cjs')(window);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_DEV_DOCS_ONLY === '1') {
        await require('./development-docs-smoke.cjs')(window);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_GIT_ONLY === '1') {
        await require('./git-workspace-smoke.cjs')(window, installation, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_COMPONENTS_ONLY === '1') {
        await require('./component-adaptations-smoke.cjs')(window);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_NAVIGATION_ONLY === '1') {
        await require('./navigation-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_API_ONLY === '1') {
        await require('./api-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_COLLAB_ONLY === '1') {
        await require('./collaboration-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_TODO_PLUGIN_ONLY === '1') {
        await require('./sharing-settings-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_SHARING_SETTINGS_ONLY === '1') {
        await require('./sharing-settings-smoke.cjs')(window, output);
        await require('./collaboration-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_PROJECTS_ONLY === '1') {
        await require('./projects-smoke.cjs')(window, output, staging);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_CONFIG_RESTART_ONLY === '1') {
        const relaunched = await require('./desktop-messages-smoke.cjs').verifyRestart(window, installation);
        if (relaunched) { clearTimeout(timeout); app.quit(); }
        return;
      }
      if (process.env.DEVKIT_TEST_MESSAGES_ONLY === '1') {
        await require('./desktop-messages-smoke.cjs')(window, installation, output);
        await require('./close-behavior-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_HTTP_CLOSE_ONLY === '1') {
        await require('./desktop-messages-smoke.cjs')(window, installation, output);
        await require('./close-behavior-smoke.cjs')(window, output);
        await require('./http-smoke.cjs')(window, output);
        await require('./close-smoke.cjs')(window, output);
        clearTimeout(timeout); return;
      }
      if (process.env.DEVKIT_TEST_FEATURES_ONLY === '1') {
        await require('./features-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_NGINX_ONLY === '1') {
        await require('./nginx-smoke.cjs')(window, output);
        await require('./close-smoke.cjs')(window, output);
        clearTimeout(timeout); return;
      }
      if (process.env.DEVKIT_TEST_VNC_ONLY === '1') {
        await require('./plugin-test-suite.cjs')('session-smoke')(window, waitFor, {electron:require('electron'),remote:require('./remote-clipboard-smoke.cjs'),navigation:require('./navigation-helpers.cjs')});
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_INVENTORY_ONLY === '1') {
        await require('./inventory-navigation-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_JAR_ONLY === '1') {
        await require('./jar-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_MONITOR_ONLY === '1') {
        await require('./monitor-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_LOGS_ONLY === '1') {
        await require('./logs-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_GEOGRAPHY_ONLY === '1') {
        window.webContents.setBackgroundThrottling(false);
        window.setMinimumSize(360, 600); window.setSize(1440, 1000);
        await window.webContents.executeJavaScript('document.querySelector(".overview-library-entry").click()');
        await waitFor('!document.querySelector(".home-catalog").inert');
        await window.webContents.executeJavaScript('document.querySelector(\'button[aria-label="新建经纬度工具任务"]\').click()');
        await waitFor('!!document.querySelector(".geo-workbench .editor-footer button")');
        await window.webContents.executeJavaScript('[...document.querySelectorAll(".geo-workbench .editor-footer button")].find(b=>b.textContent.includes("示例")).click()');
        await window.webContents.executeJavaScript('document.querySelector(".geo-workbench .run-button").click()');
        await waitFor('!!document.querySelector(".geo-workbench .status-success")');
        await require('./geography-smoke.cjs')(window, output);
        clearTimeout(timeout); app.exit(0); return;
      }
      if (process.env.DEVKIT_TEST_WITHOUT_SHARING_SETTINGS !== '1') {
        await require('./sharing-settings-smoke.cjs')(window, output);
        await require('./collaboration-smoke.cjs')(window, output);
      }
      await require('./design-smoke.cjs')(window, output);
      if (process.env.DEVKIT_TEST_DESIGN_ONLY === '1') { clearTimeout(timeout); app.exit(0); return; }
      await window.webContents.executeJavaScript(`{
        const input = document.querySelector('textarea[aria-label="待识别内容"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '{"name":"推荐测试","id":9007199254740993}');
        input.dispatchEvent(new Event('input', {bubbles:true}));
      }`);
      await waitFor('!document.querySelector(".smart-open .run-button").disabled');
      await window.webContents.executeJavaScript('document.querySelector(".smart-open .run-button").click()');
      await waitFor('document.querySelectorAll(".smart-suggestion").length >= 3');
      await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 200))');
      await fs.writeFile(path.join(output, 'preview-recommendations.png'), (await window.webContents.capturePage()).toPNG());
      const originalSize = window.getSize();
      const originalMinimum = window.getMinimumSize();
      window.setMinimumSize(360, 600);
      window.setSize(390, 844);
      await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 200))');
      assert.ok(await window.webContents.executeJavaScript('window.innerWidth < 600'), 'Responsive screenshot must use a genuinely narrow viewport');
      assert.equal(await window.webContents.executeJavaScript('document.documentElement.scrollWidth <= window.innerWidth'), true);
      await fs.writeFile(path.join(output, 'preview-recommendations-narrow.png'), (await window.webContents.capturePage()).toPNG());
      window.setSize(...originalSize);
      window.setMinimumSize(...originalMinimum);
      await window.webContents.executeJavaScript('[...document.querySelectorAll(".smart-suggestion")].find(button => button.textContent.includes("YAML")).click()');
      await waitFor('document.querySelector(".task-pane:not([hidden]) h1")?.textContent === "JSON ↔ YAML"');
      assert.equal(await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .field-mode button[aria-pressed=true]").value'), 'json-yaml');
      await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .run-button").click()');
      await waitFor('document.querySelector(".task-pane:not([hidden]) .status-success") !== null');
      await waitFor('document.querySelector(".task-pane:not([hidden]) .output-card .cm-content")?.textContent.includes("9007199254740993")');
      assert.equal(await window.webContents.executeJavaScript('JSON.stringify(localStorage).includes("推荐测试")'), false);
      await window.webContents.executeJavaScript('document.querySelector(".home-tab").click()');
      await window.webContents.executeJavaScript('document.querySelector(".overview-library-entry").click()');
      await waitFor('!document.querySelector(".home-catalog").inert');
      await window.webContents.executeJavaScript('[...document.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "新建JSON 格式化任务").click()');
      await waitFor('!!document.querySelector(".task-pane:not([hidden]) .editor-footer button")');
      await window.webContents.executeJavaScript('[...document.querySelectorAll(".task-pane:not([hidden]) .editor-footer button")].find(button => button.textContent.includes("示例")).click()');
      await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .run-button").click()');
      await waitFor('document.querySelector(".task-pane:not([hidden]) .status-success") !== null');
      const tree = await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .result-preview").textContent');
      assert.match(tree, /DevKit/);
      const workerFile = (await fs.readdir(path.join(staging, 'dist', 'assets'))).find(name => /^tool\.worker-.*\.js$/.test(name));
      const runWorker = async (id, input, options) => window.webContents.executeJavaScript(`new Promise((resolve, reject) => { const worker = new Worker(${JSON.stringify(`devkit://app/assets/${workerFile}`)}, {type: 'module'}); const timeout = setTimeout(() => {worker.terminate(); reject(new Error('Worker timeout'))}, 5000); worker.onmessage = event => {clearTimeout(timeout); worker.terminate(); resolve(event.data)}; worker.onerror = event => {clearTimeout(timeout); worker.terminate(); reject(new Error(event.message))}; worker.postMessage(${JSON.stringify({ id, input, options })}); })`);
      const yaml = await runWorker('yaml', 'id: 9007199254740993\nname: 测试', { mode: 'yaml-json' });
      assert.equal(yaml.error, undefined); assert.match(yaml.output, /9007199254740993/);
      const sql = await runWorker('sql', 'select * from users', { dialect: 'sql', keywordCase: 'upper', indent: '2' });
      assert.equal(sql.error, undefined); assert.match(sql.output, /SELECT/);
      const hash = await runWorker('hash', 'hello', { algorithm: 'SHA-256' });
      assert.equal(hash.error, undefined); assert.equal(hash.output.length, 64);
      const developerCases = [
        ['json-path', '{"items":[9007199254740993]}', { path: '$.items[0]' }, /9007199254740993/],
        ['json-schema', '{"name":"Alice"}', {}, /2020-12/],
        ['query-string', 'tag=java&tag=react', {}, /react/],
        ['http-code', '{"url":"https://example.com"}', { style: 'fetch' }, /await fetch/],
        ['cron', '*/15 * * * *', { start: '2026-10-24T00:00:00Z', count: '1' }, /00:15:00/],
        ['env', 'APP_NAME=DevKit', {}, /DevKit/],
        ['properties', 'name=\\u4f60\\u597d', {}, /你好/],
        ['hmac', 'The quick brown fox jumps over the lazy dog', { key: 'key', algorithm: 'SHA-256' }, /^f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8$/],
        ['unicode', '\\u4f60\\u597d', { mode: 'decode' }, /你好/],
        ['css-unit', '16px', { from: 'px', to: 'rem', base: '16', viewport: '1440' }, /^1rem$/],
        ['http-status', '404', {}, /Not Found/],
        ['json-code', '{"id":1}', { language: 'ts', tsStyle: 'interface', rootName: 'User' }, /interface User/],
        ['json-code', '{"id":1}', { language: 'java', javaStyle: 'record', rootName: 'User' }, /record User/],
        ['type-json', 'interface User {id:number;name:string;tags:string[]}', { language: 'ts' }, /"id": 0/],
        ['type-json', 'class User {Long id; List<Profile> profiles; static class Profile {String city;}}', { language: 'java' }, /"city": ""/],
        ['type-json', 'record User(Address address) {record Address(String city){}}', { language: 'java' }, /"city": ""/],
        ['xml', '<root><!--local--><name>你好</name></root>', { mode: 'format', indent: '2' }, /\n  <name>你好<\/name>/],
        ['gzip', 'Hello', { mode: 'compress' }, /^H4sI/],
        ['gzip', 'H4sIAAAAAAACA/NIzcnJBwCCidH3BQAAAA==', { mode: 'decompress' }, /^Hello$/],
        ['ipv4', '192.168.10.42/24', {}, /192.168.10.254/],
        ['chmod', '4755', {}, /rwsr-xr-x/],
        ['ulid', '3', { timestamp: '0', mode: 'generate' }, /^0000000000/],
        ['ulid', '00000000000000000000000000', { mode: 'parse' }, /1970-01-01/],
        ['text-stats', '👨‍👩‍👧‍👦', {}, /"graphemeClusters": 1/],
      ];
      for (const [id, input, options, expected] of developerCases) {
        console.log(`Checking worker: ${id} ${options.language || ''}`);
        const result = await runWorker(id, input, options);
        assert.equal(result.error, undefined, `${id}: ${result.error}`);
        assert.match(result.output, expected);
      }
      // Exercise the visible tool workspace, not only the worker transform API.
      const { openTool } = require('./navigation-helpers.cjs')(window);
      await openTool('前端代码格式化');
      await waitFor('document.querySelector(".task-pane:not([hidden]) h1")?.textContent === "前端代码格式化"');
      await window.webContents.executeJavaScript('[...document.querySelectorAll(".task-pane:not([hidden]) .editor-footer button")].find(button => button.textContent.includes("示例")).click()');
      await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .run-button").click()');
      await waitFor('document.querySelector(".task-pane:not([hidden]) .status-success") !== null');
      await waitFor('document.querySelector(".task-pane:not([hidden]) .output-card .cm-content")?.textContent.includes("const users")');
      await fs.writeFile(path.join(output, 'preview-developer-tools.png'), (await window.webContents.capturePage()).toPNG());
      const option = async (key, value) => {
        await window.webContents.executeJavaScript(`document.querySelector('.task-pane:not([hidden]) .field-${key} button[value=${JSON.stringify(value)}]').click()`);
        await waitFor(`document.querySelector('.task-pane:not([hidden]) .field-${key} button[aria-pressed=true]')?.value === ${JSON.stringify(value)}`);
      };
      const sampleAndRun = async () => {
        await window.webContents.executeJavaScript('[...document.querySelectorAll(".task-pane:not([hidden]) .editor-footer button")].find(button => button.textContent.includes("示例"))?.click()');
        await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .run-button").click()');
        await waitFor('document.querySelector(".task-pane:not([hidden]) .status-success") !== null');
      };
      await openTool('JSON 转类型');
      await option('language', 'java');
      await waitFor('!!document.querySelector(".task-pane:not([hidden]) .field-javaStyle")');
      await option('javaStyle', 'record'); await sampleAndRun();
      await waitFor('document.querySelector(".task-pane:not([hidden]) .output-card .cm-content")?.textContent.includes("public record Root")');
      await option('language', 'ts');
      await waitFor('!!document.querySelector(".task-pane:not([hidden]) .field-tsStyle")');
      await option('tsStyle', 'type'); await sampleAndRun();
      await waitFor('document.querySelector(".task-pane:not([hidden]) .output-card .cm-content")?.textContent.includes("export type Root")');
      await option('language', 'java');
      assert.equal(await window.webContents.executeJavaScript('document.querySelector(".task-pane:not([hidden]) .field-javaStyle button[aria-pressed=true]").value'), 'record');
      await openTool('类型转 JSON');
      await sampleAndRun();
      await option('language', 'java'); await sampleAndRun();
      await waitFor('document.querySelector(".task-pane:not([hidden]) .result-preview")?.textContent.includes("city")');
      await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 400))');
      await fs.writeFile(path.join(output, 'preview-type-conversion.png'), (await window.webContents.capturePage()).toPNG());
      for (const name of ['XML 格式化', 'GZip 压缩与解压', 'IPv4 子网计算', 'chmod 权限换算', 'ULID 生成与解析', '文本统计']) {
        await openTool(name); await sampleAndRun();
        if (name === 'GZip 压缩与解压') { await option('mode', 'decompress'); await sampleAndRun(); }
        if (name === 'ULID 生成与解析') { await option('mode', 'parse'); await sampleAndRun(); }
      }
      await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 200))');
      await fs.writeFile(path.join(output, 'preview-text-stats.png'), (await window.webContents.capturePage()).toPNG());
      await require('./workflows-smoke.cjs')(window, output);
      await require('./analysis-workflows-smoke.cjs')(window);
      const file = await saveCase(window, 'workbench', async () => {
        const saved = await window.webContents.executeJavaScript('window.devkitDesktop.saveText("本地离线保存", "saved.txt")');
        assert.match(saved, /已保存/);
      });
      assert.equal(await fs.readFile(file, 'utf8'), '本地离线保存');
      dialog.showSaveDialog = async () => ({ canceled: true });
      assert.equal(await window.webContents.executeJavaScript('window.devkitDesktop.saveText("cancel", "cancel.txt")'), '已取消保存');
      await fs.writeFile(path.join(output, 'preview-electron.png'), (await window.webContents.capturePage()).toPNG());
      if (process.env.DEVKIT_TEST_WORKBENCH_ONLY === '1') {
        console.log('Workbench navigation, all tool workflows, native save and cancellation passed.');
        clearTimeout(timeout); app.exit(0); return;
      }
      await require('./projects-smoke.cjs')(window, output, staging);
      await require('./nginx-smoke.cjs')(window, output);
      await require('./jar-smoke.cjs')(window, output);
      await require('./features-smoke.cjs')(window, output);
      await require('./plugin-test-suite.cjs')('session-smoke')(window, waitFor, {electron:require('electron'),remote:require('./remote-clipboard-smoke.cjs'),navigation:require('./navigation-helpers.cjs')});
      await require('./inventory-navigation-smoke.cjs')(window, output);
      await require('./close-behavior-smoke.cjs')(window, output);
      console.log('Electron smoke passed: sandbox, secure origin, explicit recommendations with direction/data transfer, responsive home, all extended tool UIs/workers, local parsers, Web Crypto, native-save IPC and cancel.');
      await require('./close-smoke.cjs')(window, output);
      clearTimeout(timeout);
    } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
  });
});
require(path.join(staging, 'main.cjs'));
