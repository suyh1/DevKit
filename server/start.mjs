import { compareRestoredPlugins } from '../shared/plugin-recovery.mjs';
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
  const differences = compareRestoredPlugins(pluginInventory, plugins.list()).filter(row => row.issue !== 'matched');
  console.log('备份记录 ' + pluginInventory.length + ' 个插件，本机有 ' + differences.length + ' 项需要核对。插件和启停状态保持不变。');
  for (const row of differences) console.log(row.id + ' · ' + row.name + ' · ' + row.detail);
  if (differences.length) console.log('使用 node server/start.mjs --plugins list 查看本机插件，或用 --plugins offline 查看离线库。安装会启用插件，请先核对自动任务和服务配置。');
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
let projectArchive, gitWorkspace, collab, transferLinks, nginx, library, jar, monitor, lan, fileShares, projectTodos, knowledge, developmentDocs, dbWorkbench, containers, cronJobs, opsHub, trafficProxy, incidentBlackbox, protocolLab, fleetRadar;
const logs = createLogCenter({ nginx: () => nginx, jar: () => jar, lan: () => lan });
const host = await createProjectHost(store, path.join(root, "dist"), { git: () => gitWorkspace, nginx: () => nginx, library: () => library, jar: () => jar, monitor: () => monitor, logs: () => logs, lan: () => lan, projectArchive: () => projectArchive, fileShares: () => fileShares, projectTodos: () => projectTodos, knowledge: () => knowledge, 'dev-docs': () => developmentDocs, collab: () => collab, transferLinks: () => transferLinks, dbWorkbench: () => dbWorkbench, containers: () => containers, cronJobs: () => cronJobs, opsHub: () => opsHub, trafficProxy: () => trafficProxy, incidentBlackbox: () => incidentBlackbox, protocolLab: () => protocolLab, fleetRadar: () => fleetRadar });
async function closeWorkspaces() {
  const resources = [transferLinks, trafficProxy, incidentBlackbox, protocolLab, fleetRadar, dbWorkbench,
    containers, cronJobs, opsHub, projectArchive, fileShares, projectTodos, knowledge, developmentDocs,
    collab, monitor, lan, nginx, library, jar, store];
  for (const close of [() => host.stop(), ...resources.map(resource => () => resource?.close?.())]) {
    try { await close(); }
    catch (error) { console.error('停止工作台失败：' + error.message); process.exitCode = 1; }
  }
}
try {
  lan = await createLanWorkspaces(directory);
  const saved = await store.settings();
  const services = sharingFromEnvironment(process.env, saved);
  const publishWorkspaces = Object.values(services).some(service => service.enabled);
  if (services.relay.enabled || services.transfer.enabled || services.whiteboard.enabled || services.mock.enabled || services['traffic-proxy'].enabled) collab = await createCollabStore(directory, lan);
  try {
    const configured = await stat(path.join(directory, transferLinksFile)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (configured) {
      collab ??= await createCollabStore(directory, lan);
      transferLinks = await createTransferLinks(directory, path.join(root, 'dist'), collab);
      for (const link of transferLinks.status()) if (link.error) console.error(link.error);
    }
  } catch (error) {
    if (!publishWorkspaces) throw error;
    console.error('快速链接配置：' + error.message);
  }
  if (services.nginx.enabled || services.logs.nginx || services['incident-blackbox'].enabled) nginx = await createNginxManager(directory);
  if (services.http.enabled) library = await createApiWorkspace(directory);
  jar = await createJarManager(directory);
  monitor = await createMonitorManager(directory, { projects: () => store, jar: () => jar, lan: () => lan });
  fileShares = await createFileShares(directory).catch(error => console.error(`文件共享配置：${error.message}`));
  if (services['project-archive'].enabled) {
    const {createProjectArchive} = await import('./project-archive.mjs');
    const configured = JSON.parse(process.env.DEVKIT_ARCHIVE_ROOTS || '[]');
    projectArchive = createProjectArchive(directory, lan, plugins, configured);
  }
  if (services.git.enabled) gitWorkspace = await createGitWorkspace(directory);
  if (services['dev-docs'].enabled) developmentDocs = await createKnowledgeBase(directory, 'dev-docs');
  if (services.knowledge.enabled || services['incident-blackbox'].enabled) knowledge = await createKnowledgeBase(directory);
  if (services['project-todos'].enabled)
    projectTodos = createTodoPluginHost(directory);
  if (services['db-workbench'].enabled) dbWorkbench = await createDbWorkbench(directory);
  if (services.containers.enabled || services['incident-blackbox'].enabled) containers = await createContainersManager(directory);
  if (services['cron-jobs'].enabled) cronJobs = await createCronManager(directory);
  if (services['env-vault'].enabled || services.runbooks.enabled || services['audit-release'].enabled || services['net-diag'].enabled || services['incident-blackbox'].enabled) opsHub = await createOpsHub(directory);
  if (services['traffic-proxy'].enabled) trafficProxy = await createTrafficProxy(directory, { collab: () => collab });
  if (services['incident-blackbox'].enabled) incidentBlackbox = await createIncidentBlackbox(directory, { jar: () => jar, nginx: () => nginx, monitor: () => monitor, containers: () => containers, opsHub: () => opsHub, git: () => gitWorkspace, projects: () => store, knowledge: () => knowledge });
  if (services['protocol-lab'].enabled) protocolLab = await createProtocolLab(directory);
  if (services['fleet-radar'].enabled) fleetRadar = await createFleetRadar(directory, { lan: () => lan });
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
let closing = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await closeWorkspaces();
  });
