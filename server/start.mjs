import { compareRestoredPlugins } from '../shared/plugin-recovery.mjs';
import { workspaceLoader } from './workspace-loader.mjs';
import { workspaceProvider } from '../shared/workspace-plugins.mjs';
import { stat } from 'node:fs/promises';
import { createTransferLinks, transferLinksFile } from './transfer-links.mjs';
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectStore } from "./project-store.mjs";
import { createProjectHost } from "./project-host.mjs";
import { prepareProjectConfigs } from './project-configs.mjs';
import { createNginxManager } from './nginx-manager.mjs';
import { createApiWorkspace } from './api-workspace.mjs';
import { createJarManager } from './jar-manager.mjs';
import { createMonitorManager } from './monitor-manager.mjs';
import { createLogCenter } from './log-center.mjs';
import { sharingFromEnvironment } from './sharing-environment.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';
import { createCollabStore } from './collab-store.mjs';
import { createFileShares } from './file-shares.mjs';
import { createKnowledgeBase } from './knowledge-base.mjs';
import { createGitWorkspace } from './git-workspace.mjs';
import { createTodoPluginHost } from './todo-plugin-host.mjs';
import { createDbWorkbench } from './db-workbench.mjs';
import { createContainersManager } from './containers-manager.mjs';
import { createCronManager } from './cron-manager.mjs';
import { createOpsHub } from './ops-hub.mjs';
import { createTrafficProxy } from './traffic-proxy.mjs';
import { createIncidentBlackbox } from './incident-blackbox.mjs';
import { createProtocolLab } from './protocol-lab.mjs';
import { createFleetRadar } from './fleet-radar.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const directory = path.resolve(process.env.DEVKIT_PROJECT_DATA || path.join(root, 'configs'));
const { configureOfficialPlugins } = await import('./official-plugins.mjs');
const plugins = configureOfficialPlugins(process.env.DEVKIT_PLUGIN_DIR || directory + '.plugins');
if (process.argv[2] === '--plugins') {
  try {
    const { runPluginCommand } = await import('./plugin-commands.mjs');
    const output = await runPluginCommand(plugins, process.argv.slice(3), 'node server/start.mjs --plugins');
    await new Promise(resolve => process.stdout.write(output + '\n', resolve));
  } catch (error) {
    process.exitCode = 1;
    await new Promise(resolve => process.stderr.write(error.message + '\n', resolve));
  }
  process.exit(process.exitCode || 0);
}
function pluginReport({ pluginInventory, pluginWarning }) {
  if (pluginWarning) console.log(pluginWarning);
  if (!pluginInventory) {
    if (!pluginWarning) console.log('此备份没有插件清单。请按需核对已安装的插件。');
    return;
  }
  const rows = compareRestoredPlugins(pluginInventory, plugins.list());
  const differences = rows.filter(row => row.issue !== 'matched');
  console.log('备份记录 ' + rows.length + ' 个插件，本机有 ' + differences.length + ' 项需要核对。插件和启停状态保持不变。');
  for (const row of differences) console.log(row.id + ' · ' + row.name + ' · ' + row.detail);
  if (differences.length) console.log('使用 node server/start.mjs --plugins list 查看本机插件，或用 --plugins offline 查看离线库。首次安装定时任务后需明确启用，请先核对自动任务和服务配置。');
}
if (process.argv[2] === '--restore-configs') {
  const preview = process.argv.length === 5 && process.argv[4] === '--preview';
  if (!preview && process.argv.length !== 4) throw new Error('用法：node server/start.mjs --restore-configs <备份.zip> [--preview]');
  const { applyConfigRestore, pendingConfigRestore, prepareConfigRestore } = await import('./config-restore.mjs');
  const source = path.resolve(process.argv[3]);
  const pending = await pendingConfigRestore(directory);
  if (preview && pending) throw new Error('已有配置备份等待恢复，请先完成当前恢复。');
  if (pending && pending.filename !== path.basename(source))
    throw new Error(`正在恢复「${pending.filename}」。请用同一份备份的文件名重试。`);
  if (!pending) {
    const prepared = await prepareConfigRestore(directory, source, plugins);
    try {
      if (preview) console.log(`预览恢复 ${prepared.filename}（${prepared.files} 个文件）到 ${prepared.destination}。正式恢复时会保留原配置。`);
      else console.log(`恢复 ${prepared.filename}（${prepared.files} 个文件）到 ${prepared.destination}。原配置备份位置为 ${prepared.backup}。`);
      pluginReport(prepared);
      if (!preview) await prepared.queue();
    } finally { await prepared.discard(); }
  } else {
    pluginReport(pending);
    console.log(`继续恢复 ${pending.filename} 到 ${directory}。原配置备份位置为 ${pending.backup}。`);
  }
  if (preview) {
    console.log('预览结束，未替换配置。实际恢复后，本机已启用的服务和定时任务可能按新配置运行。');
    process.exit(0);
  }
  const restored = await applyConfigRestore(directory, plugins);
  if (restored) console.log(`已恢复 ${restored.filename}。原配置保存在 ${restored.backup}。`);
  process.exit(0);
}
const storage = await prepareProjectConfigs(directory, [path.join(root, 'data/project-center')], plugins);
if (storage.restoredConfig) pluginReport(storage.restoredConfig);
if (storage.restoredConfig) console.log(`已恢复 ${storage.restoredConfig.filename}。原配置保存在 ${storage.restoredConfig.backup}。`);
const store = await createProjectStore(directory);
const dist = path.join(root, 'dist');
const loaders = [];
const managers = {};
const bySection = new Map();
function register(key, sections, label, filename, create) {
  const slot = workspaceLoader(label, path.join(directory, filename), create);
  loaders.push(slot);
  managers[key] = slot.current;
  for (const section of sections) bySection.set(section, slot);
  return slot.load;
}

const lan = register('lan', ['lan-hosts'], '远程主机与终端', 'lan-hosts/connections.json', () => createLanWorkspaces(directory));
const jar = register('jar', ['jar'], '应用服务', 'jar/instances.json', () => createJarManager(directory));
const monitor = register('monitor', ['monitor'], '监控', 'monitor/monitors.json',
  () => createMonitorManager(directory, { projects: () => store, jar: managers.jar, lan: managers.lan }));
const shares = register('fileShares', ['file-shares'], '本机文件共享', 'sharing/file-shares.json', () => createFileShares(directory));
const nginx = register('nginx', ['nginx'], 'Nginx', 'nginx/instances.json', () => createNginxManager(directory));
register('library', ['http'], '接口调试', 'http/api-workspace.json', () => createApiWorkspace(directory));
const logs = createLogCenter({ nginx, jar, lan: managers.lan });
managers.logs = () => logs;
const collab = register('collab', ['transfer', 'relay', 'whiteboard', 'mock'], '协作工具', 'collaboration',
  () => createCollabStore(directory, managers.lan, plugins, { lazy: true }));
register('projectArchive', ['project-archive'], '代码项目打包', 'sharing/project-archive.json', async () => {
  const { createProjectArchive } = await import('./project-archive.mjs');
  // Local archives remain available if the host registry needs repair.
  const archiveLan = {
    archiveHosts: () => managers.lan()?.archiveHosts() ?? [],
    archivePeer: async id => (await lan()).archivePeer(id),
    archiveSftp: async id => (await lan()).archiveSftp(id),
  };
  return createProjectArchive(directory, archiveLan, plugins, JSON.parse(process.env.DEVKIT_ARCHIVE_ROOTS || '[]'));
});
register('projectTodos', ['project-todos'], '待办清单', 'planning', () => createTodoPluginHost(directory));
register('git', ['git'], 'Git', 'sharing/git-repositories.json', () => createGitWorkspace(directory));
register('dev-docs', ['dev-docs'], '开发文档', 'planning/dev-docs.json', () => createKnowledgeBase(directory, 'dev-docs'));
register('knowledge', ['knowledge'], '团队知识库', 'planning/knowledge.json', () => createKnowledgeBase(directory));
register('dbWorkbench', ['db-workbench'], '数据库工作台', 'db-workbench/state.json', () => createDbWorkbench(directory));
register('containers', ['containers'], '容器管理', 'containers/projects.json', () => createContainersManager(directory));
const cronJobs = register('cronJobs', ['cron-jobs'], '定时任务', 'cron-jobs/state.json', () => createCronManager(directory));
const opsSections = ['env-vault', 'runbooks', 'audit-release', 'net-diag'];
register('opsHub', opsSections, '运维协作', 'ops-hub', () => createOpsHub(directory));
register('trafficProxy', ['traffic-proxy'], 'HTTP 代理与故障注入', 'traffic-proxy/state.json',
  () => createTrafficProxy(directory, { collab: managers.collab }));
register('incidentBlackbox', ['incident-blackbox'], '故障快照与复盘', 'incident-blackbox/index.json',
  () => createIncidentBlackbox(directory, { ...managers, projects: () => store }));
register('protocolLab', ['protocol-lab'], '网络与串口协议调试', 'protocol-lab/state.json', () => createProtocolLab(directory));
register('fleetRadar', ['fleet-radar'], '多机环境基线比对', 'fleet-radar/state.json', () => createFleetRadar(directory, { lan: managers.lan }));

let transferLinks, unsubscribe, closing = false;
managers.transferLinks = () => transferLinks;
async function prepare(section, services, operation) {
  if (closing) throw Object.assign(new Error('共享工作台正在停止。'), { status: 503 });
  if (!services[section]?.enabled) return;
  const provider = workspaceProvider(section);
  if (provider && !plugins.has(provider))
    throw Object.assign(new Error('此栏目未开放或主机尚未启用对应插件。'), { status: 404 });
  // These sources are optional. Each one still needs its own grant and plugin.
  if (section === 'incident-blackbox' && operation === 'capture' && services[section].capture) {
    await Promise.allSettled(['jar', 'nginx', 'monitor', 'containers', 'env-vault', 'net-diag', 'audit-release'].map(id => prepare(id, services)));
  }
  if (section === 'incident-blackbox' && operation === 'save-to-knowledge' && services.knowledge.edit) await prepare('knowledge', services);
  if (section === 'traffic-proxy' && operation === 'save-to-mock' && services.mock.edit) await prepare('mock', services);
  if (section === 'monitor' && services.jar.enabled) await Promise.allSettled([jar()]);
  if (['monitor', 'relay', 'fleet-radar', 'project-archive', 'logs', 'jar', 'nginx'].includes(section) && !managers.lan())
    await Promise.allSettled([lan()]);
  await bySection.get(section)?.load();
}
managers.prepare = prepare;
const host = await createProjectHost(store, dist, managers);
async function closeWorkspaces() {
  closing = true;
  unsubscribe?.();
  const resources = loaders.toReversed();
  const operations = [
    () => host.stop(), () => transferLinks?.close(),
    ...resources.map(slot => async () => { await slot.settle(); await slot.current()?.close?.(); }),
    () => store.close(),
  ];
  for (const close of operations) {
    try { await close(); }
    catch (error) { console.error('停止工作台失败：' + error.message); process.exitCode = 1; }
  }
}
try {
  const saved = await store.settings();
  const services = sharingFromEnvironment(process.env, saved);
  const publishWorkspaces = Object.values(services).some(service => service.enabled);
  // Only services with independent listeners or background work need to
  // start without a request. Configuration errors stay local to each loader.
  await Promise.allSettled([lan(), jar(), shares()]);
  await Promise.allSettled([monitor(), services.transfer.enabled && collab().then(store => store.prepare('transfer'))]);
  if (services['cron-jobs'].enabled) {
    let wasEnabled = false;
    function refreshCron() {
      let active;
      try { active = plugins.has('cron-jobs'); }
      catch {
        console.error('定时任务插件不可用，请检查插件目录 ' + plugins.directory);
        active = false;
      }
      if (active && !wasEnabled) void cronJobs().catch(() => {});
      wasEnabled = active;
    }
    unsubscribe = plugins.onChange(refreshCron);
    refreshCron();
  }
  try {
    const configured = await stat(path.join(directory, transferLinksFile)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (configured) {
      const collaboration = await collab();
      await collaboration.prepare('transfer');
      transferLinks = await createTransferLinks(directory, dist, collaboration);
      for (const link of transferLinks.status()) if (link.error) console.error(link.error);
    }
  } catch (error) {
    if (!publishWorkspaces) throw error;
    console.error('快速链接配置：' + error.message);
  }
  if (!publishWorkspaces && transferLinks?.status().some(link => link.addresses.length)) {
    console.log('DevKit 快速链接已启动，数据目录', directory);
  } else {
    const result = await host.start({
      host: process.env.HOST || "0.0.0.0",
      port: Number(process.env.PORT || 8765),
      services,
      ...(process.env.DEVKIT_SHARE_CERT || process.env.DEVKIT_SHARE_KEY ? { tls: { cert: process.env.DEVKIT_SHARE_CERT, key: process.env.DEVKIT_SHARE_KEY, hostname: process.env.DEVKIT_SHARE_HOSTNAME } } : {}),
      password:
        process.env.DEVKIT_PROJECT_PASSWORD || (saved.hash ? "" : undefined),
    });
    console.log(
      "DevKit shared workspaces:",
      result.addresses.join("\n"),
      "\nData:",
      result.directory,
    );
  }
} catch (error) {
  await closeWorkspaces();
  console.error(error.message);
  process.exitCode = 1;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await closeWorkspaces();
  });
