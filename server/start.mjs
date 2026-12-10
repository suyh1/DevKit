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
import { createTodoLists } from './todo-lists.mjs';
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
if (process.argv[2] === '--restore-configs') {
  if (process.argv.length !== 4) throw new Error('用法：node server/start.mjs --restore-configs <备份.zip>');
  const { applyConfigRestore, cancelConfigRestore, prepareConfigRestore } = await import('./config-restore.mjs');
  const prepared = await prepareConfigRestore(directory, path.resolve(process.argv[3]));
  try {
    console.log(`恢复 ${prepared.filename}（${prepared.files} 个文件）到 ${prepared.destination}。原配置备份位置为 ${prepared.backup}。`);
    await prepared.queue();
    let restored;
    try { restored = await applyConfigRestore(directory); }
    catch (error) {
      await cancelConfigRestore(directory, prepared.backup).catch(() => {});
      throw error;
    }
    console.log(`已恢复 ${restored.filename}。${restored.backup ? '原配置保存在 ' + restored.backup + '。' : ''} 现在可以正常启动独立服务。`);
  } finally {
    await prepared.discard();
  }
  process.exit(0);
}
const storage = await prepareProjectConfigs(directory, [path.join(root, 'data/project-center')]);
if (storage.restoredConfig) console.log(`已恢复 ${storage.restoredConfig.filename}。原配置保存在 ${storage.restoredConfig.backup}。`);
const store = await createProjectStore(directory);
let projectArchive, gitWorkspace, collab, transferLinks, nginx, library, jar, monitor, lan, fileShares, projectTodos, knowledge, developmentDocs, dbWorkbench, containers, cronJobs, opsHub, trafficProxy, incidentBlackbox, protocolLab, fleetRadar;
const logs = createLogCenter({ nginx: () => nginx, jar: () => jar, lan: () => lan });
const host = await createProjectHost(store, path.join(root, "dist"), { git: () => gitWorkspace, nginx: () => nginx, library: () => library, jar: () => jar, monitor: () => monitor, logs: () => logs, lan: () => lan, projectArchive: () => projectArchive, fileShares: () => fileShares, projectTodos: () => projectTodos, knowledge: () => knowledge, 'dev-docs': () => developmentDocs, collab: () => collab, transferLinks: () => transferLinks, dbWorkbench: () => dbWorkbench, containers: () => containers, cronJobs: () => cronJobs, opsHub: () => opsHub, trafficProxy: () => trafficProxy, incidentBlackbox: () => incidentBlackbox, protocolLab: () => protocolLab, fleetRadar: () => fleetRadar });
try {
  lan = await createLanWorkspaces(directory);
  const saved = await store.settings();
  const services = sharingFromEnvironment(process.env, saved);
  const publishWorkspaces = Object.values(services).some(service => service.enabled);
  if (services.relay.enabled || services.transfer.enabled || services.whiteboard.enabled || services.mock.enabled) collab = await createCollabStore(directory, lan);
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
  if (services.nginx.enabled || services.logs.nginx) nginx = await createNginxManager(directory);
  if (services.http.enabled) library = await createApiWorkspace(directory);
  jar = await createJarManager(directory);
  monitor = await createMonitorManager(directory, { projects: () => store, jar: () => jar, lan: () => lan });
  fileShares = await createFileShares(directory).catch(error => console.error(`文件共享配置：${error.message}`));
  if (services['project-archive'].enabled) {
    const {createProjectArchive} = await import('./project-archive.mjs');
    projectArchive = await createProjectArchive(directory, lan);
    const configured = JSON.parse(process.env.DEVKIT_ARCHIVE_ROOTS || '[]');
    for (const root of configured) {
      const existing = (await projectArchive.request('get')).roots;
      if (!existing.some(r => r.path === root.path && r.hostId === (root.hostId || ''))) await projectArchive.request('add-root',root);
    }
  }
  if (services.git.enabled) gitWorkspace = await createGitWorkspace(directory);
  if (services['dev-docs'].enabled) developmentDocs = await createKnowledgeBase(directory, 'dev-docs');
  if (services.knowledge.enabled) knowledge = await createKnowledgeBase(directory);
  if (services['project-todos'].enabled)
    projectTodos = await createTodoLists(directory).catch(error => console.error(`待办清单配置：${error.message}`));
  if (services['db-workbench'].enabled) dbWorkbench = await createDbWorkbench(directory);
  if (services.containers.enabled) containers = await createContainersManager(directory);
  if (services['cron-jobs'].enabled) cronJobs = await createCronManager(directory);
  if (services['env-vault'].enabled || services.runbooks.enabled || services['audit-release'].enabled || services['net-diag'].enabled) opsHub = await createOpsHub(directory);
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
  await transferLinks?.close();
  await collab?.close();
  await dbWorkbench?.close();
  await containers?.close();
  await cronJobs?.close();
  await opsHub?.close();
  await trafficProxy?.close();
  await incidentBlackbox?.close();
  await protocolLab?.close();
  await fleetRadar?.close();
  await projectArchive?.close();
  await fileShares?.close();
  await projectTodos?.close();
  await knowledge?.close();
  await developmentDocs?.close();
  lan?.close();
  await monitor?.close();
  await nginx?.close();
  await library?.close();
  await jar?.close();
  await store.close();
  console.error(error.message);
  process.exitCode = 1;
}
let closing = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await host.stop();
    await transferLinks?.close();
    await collab?.close();
    await dbWorkbench?.close();
    await containers?.close();
    await cronJobs?.close();
    await opsHub?.close();
    await trafficProxy?.close();
    await incidentBlackbox?.close();
    await protocolLab?.close();
    await fleetRadar?.close();
    await projectArchive?.close();
    await fileShares?.close();
    await projectTodos?.close();
    await knowledge?.close();
    await developmentDocs?.close();
    lan?.close();
    await monitor?.close();
    await nginx?.close();
    await library?.close();
    await jar?.close();
    await store.close();
  });
