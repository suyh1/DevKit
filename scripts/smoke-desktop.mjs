import electron from 'electron';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root, prepareDesktop } from './desktop-files.mjs';
import { runDesktop } from './desktop-process.mjs';

const smokeRoot = path.join(root, 'artifacts', 'electron-smoke');
await mkdir(smokeRoot, { recursive: true });
const environment = { ...process.env, DEVKIT_TEST_OUTPUT: await mkdtemp(path.join(smokeRoot, 'run-')) };
console.log('Electron 测试输出', environment.DEVKIT_TEST_OUTPUT);
environment.DEVKIT_TEST_ANALYSIS_ONLY = process.argv.includes('--analysis-only') ? '1' : '';
environment.DEVKIT_TEST_DIAGRAM_ONLY = process.argv.includes('--mermaid-only') ? '1' : '';
environment.DEVKIT_TEST_BASIC_TOOLS_ONLY = process.argv.includes('--basic-tools-only') ? '1' : '';
environment.DEVKIT_TEST_DEV_DOCS_ONLY = process.argv.includes('--dev-docs-only') ? '1' : '';
environment.DEVKIT_TEST_GIT_ONLY = process.argv.includes('--git-only') ? '1' : '';
environment.DEVKIT_TEST_COMPONENTS_ONLY = process.argv.includes('--components-only') ? '1' : '';
environment.DEVKIT_TEST_TODO_PLUGIN_ONLY = process.argv.includes('--todo-plugin-only') ? '1' : '';
environment.DEVKIT_TEST_SHARING_SETTINGS_ONLY = process.argv.includes('--sharing-settings-only') ? '1' : '';
environment.DEVKIT_TEST_WITHOUT_SHARING_SETTINGS = process.argv.includes('--without-sharing-settings') ? '1' : '';
environment.DEVKIT_TEST_COLLAB_ONLY = process.argv.includes('--collaboration-only') ? '1' : '';
environment.DEVKIT_TEST_API_ONLY = process.argv.includes('--api-only') ? '1' : '';
environment.DEVKIT_TEST_PROJECTS_ONLY = process.argv.includes('--projects-only') ? '1' : '';
environment.DEVKIT_TEST_HTTP_CLOSE_ONLY = process.argv.includes('--http-close-only') ? '1' : '';
environment.DEVKIT_TEST_MESSAGES_ONLY = process.argv.includes('--messages-only') ? '1' : '';
environment.DEVKIT_TEST_CONFIG_RESTART_ONLY = process.argv.includes('--config-restart-only') ? '1' : '';
environment.DEVKIT_TEST_WORKBENCH_ONLY = process.argv.includes('--workbench-only') ? '1' : '';
environment.DEVKIT_TEST_SEARCH_ONLY = process.argv.includes('--search-only') ? '1' : '';
environment.DEVKIT_TEST_DESIGN_ONLY = process.argv.includes('--design-only') ? '1' : '';
environment.DEVKIT_TEST_NAVIGATION_ONLY = process.argv.includes('--navigation-only') ? '1' : '';
environment.DEVKIT_TEST_GEOGRAPHY_ONLY = process.argv.includes('--geography-only') ? '1' : '';
environment.DEVKIT_TEST_FEATURES_ONLY = process.argv.includes('--features-only') ? '1' : '';

environment.DEVKIT_TEST_NGINX_ONLY = process.argv.includes('--nginx-only') ? '1' : '';
environment.DEVKIT_TEST_VNC_ONLY = process.argv.includes('--vnc-only') ? '1' : '';
environment.DEVKIT_TEST_WORKSPACE_PAGES_ONLY = process.argv.includes('--workspace-pages-only') ? '1' : '';
environment.DEVKIT_TEST_ARCHIVE_ONLY = process.argv.includes('--archive-only') ? '1' : '';
environment.DEVKIT_TEST_SHARED_FLOWS_ONLY = process.argv.includes('--shared-flows-only') ? '1' : '';
environment.DEVKIT_TEST_INVENTORY_ONLY = process.argv.includes('--inventory-only') ? '1' : '';
environment.DEVKIT_TEST_JAR_ONLY = process.argv.includes('--jar-only') ? '1' : '';
environment.DEVKIT_TEST_MONITOR_ONLY = process.argv.includes('--monitor-only') ? '1' : '';
environment.DEVKIT_TEST_LOGS_ONLY = process.argv.includes('--logs-only') ? '1' : '';
delete environment.ELECTRON_RUN_AS_NODE;
environment.DEVKIT_TEST_TOOL_PLUGINS_ONLY = process.argv.includes('--tool-plugins-only') ? '1' : '';
environment.DEVKIT_TEST_OFFLINE_PLUGINS_ONLY = process.argv.includes('--offline-plugins-only') ? '1' : '';
if (environment.DEVKIT_TEST_OFFLINE_PLUGINS_ONLY) {
  const { testPackage } = await import('./test-plugins.mjs');
  const { plugins } = (await import('../test/fixtures/v1-signed.json', { with:{ type:'json' } })).default;
  for (let i = 0; i < plugins.length; i += 4) await Promise.all(plugins.slice(i, i + 4).map(item => testPackage(item.id)));
}
const full = !process.argv.some(arg => arg.endsWith('-only'));
const toolTests = full || ['geography','analysis','features','basic-tools','tool-plugins','workbench','design'].some(scope => process.argv.includes('--' + scope + '-only'));
const diagramTests = full || ['analysis','basic-tools','mermaid','workbench'].some(scope => process.argv.includes('--' + scope + '-only'));
if (toolTests || diagramTests) {
  const { testPackage } = await import('./test-plugins.mjs');
  const { plugins } = (await import('../test/fixtures/v1-signed.json', { with:{ type:'json' } })).default;
  const ids = plugins.filter(p => (toolTests && p.kind === 'tool') || (diagramTests && p.id === 'mermaid')).map(p => p.id);
  await Promise.all(ids.map(id => testPackage(id)));
  environment.DEVKIT_TEST_TOOL_PACKAGES = JSON.stringify(ids);
}
const workspaceScopes = ['workspace-plugins','dev-docs','logs','git','archive','workspace-pages','shared-flows','collaboration','vnc','inventory','design','sharing-settings','workbench','navigation','search','features'];
environment.DEVKIT_TEST_WORKSPACE_PLUGINS_ONLY = process.argv.includes('--workspace-plugins-only') ? '1' : '';
if (full || workspaceScopes.some(scope => process.argv.includes('--' + scope + '-only'))) {
  const { testPackage } = await import('./test-plugins.mjs');
  const { supportedPlugin } = await import('../server/plugin-catalog.mjs');
  const catalog = (await import('../test/fixtures/v1-signed.json', { with:{ type:'json' } })).default;
  const ids = catalog.plugins.filter(p => (p.apiVersion === 4 || p.contributes.workspaces?.length && p.kind === 'tool') && supportedPlugin(p)).map(p => p.id);
  for (let start=0; start<ids.length; start+=5) await Promise.all(ids.slice(start,start+5).map(id => testPackage(id)));
  environment.DEVKIT_TEST_WORKSPACE_PACKAGES = JSON.stringify(ids);
}
const scopes = ['design','sharing-settings','todo-plugin','shared-flows','archive','workspace-pages','navigation','search','workbench'];
if (full || scopes.some(scope => process.argv.includes('--' + scope + '-only'))) {
  const { testPackage } = await import('./test-plugins.mjs');
  await testPackage('project-todos');
  if (full || process.argv.includes('--search-only')) await testPackage('task-search');
}
const stageRoot = process.argv.includes('--packaged') ? null : await mkdtemp(path.join(tmpdir(), 'devkit-smoke-'));
try {
  environment.DEVKIT_TEST_APP = stageRoot
    ? (await prepareDesktop(process.platform, process.arch, stageRoot)).staging
    : path.join(root, 'artifacts', 'desktop-runtime', `DevKit-${process.platform}-${process.arch}`, 'resources', 'app.asar');
  if (environment.DEVKIT_TEST_CONFIG_RESTART_ONLY === '1') {
    await mkdir(environment.DEVKIT_TEST_OUTPUT, { recursive: true });
    environment.DEVKIT_TEST_RESTART_INSTALLATION = await mkdtemp(path.join(environment.DEVKIT_TEST_OUTPUT, 'restore-restart-'));
  }
  process.exitCode = await runDesktop(electron, [path.join(root, 'electron', 'smoke.check.cjs')], {
    stdio: 'inherit', windowsHide: true, env: environment,
  });
} finally {
  if (stageRoot) await rm(stageRoot, {recursive:true, force:true, maxRetries:3});
}
