const { app, clipboard, ClipboardItem, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, protocol, session, shell, Tray, Menu } = require('electron');
const { readFile } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { origin, csp, isAppUrl, assetPath, validateSave, lanPortalUrl } = require('./policy.cjs');
const launchPath = process.env.PATH;

if (process.platform === 'darwin') {
  const home = app.getPath('home');
  const current = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const system = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const development = [
    '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin',
    ...['.orbstack/bin', '.docker/bin', '.volta/bin', '.asdf/shims', '.local/share/mise/shims', '.local/bin'].map(directory => path.join(home, directory)),
  ];
  process.env.PATH = [...new Set([...current.filter(directory => !system.includes(directory)), ...development, ...system])].join(path.delimiter);
}

protocol.registerSchemesAsPrivileged([{ scheme: 'devkit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.enableSandbox();
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}
app.setName('DevKit');
const previewProfile = !app.isPackaged && process.env.DEVKIT_PREVIEW_PROFILE;
if (previewProfile) {
  app.setPath('userData', previewProfile);
  app.setPath('sessionData', previewProfile);
}
let window;
let saving = false;
let configRestorePreview, finishingConfigRestore, restartForConfigRestore = false;
let sharingStartupError = '';
let projectStore, projectHost, pluginLibrary, gatewayDeployment, projectError = '', closing = false, shutdownComplete = false;
let nginxManager, nginxError = '';
let jarManager, jarError = '';
let lan, lanError = '';
let collab, collabError = '', transferLinks, transferLinksError = '';
let knowledge, knowledgeError = '', developmentDocs, developmentDocsError = '';
let gitWorkspace, gitError = '';
let projectArchive, archiveError = '';
let fileShares, fileSharesError = '', projectTodos, projectTodosError = '';
let monitorManager, monitorError = '';
let logCenter;
let httpClient;
let apiWorkspace, apiWorkspaceError = '';
let dbWorkbench, dbWorkbenchError = '';
let containersManager, containersError = '';
let cronManager, cronError = '';
let opsHub, opsHubError = '';
let trafficProxy, trafficProxyError = '';
let incidentBlackbox, incidentBlackboxError = '';
let protocolLab, protocolLabError = '';
let fleetRadar, fleetRadarError = '';
let closeAllowed = false, reloadAllowed = false, closeIntent = false, pendingUnload = null;
const desktopPreferences = require('./desktop-preferences.cjs').createDesktopPreferences(path.join(app.getPath('userData'), 'desktop-settings.json'));
let tray, choosingClose = false, quitRequested = false, rememberQuit = false;
const lanWindows = new Map();
let quitAttempt, settleQuit;
const messageUrl = `${origin}/desktop-message.html`;
const desktopMessages = new Map();

function trustedMessage(event) {
  return event.senderFrame && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === messageUrl
    ? desktopMessages.get(event.sender) : undefined;
}

async function showDesktopMessage(options, parent) {
  const modal = !!parent && !parent.isDestroyed();
  const savedTheme = window && !window.isDestroyed() && isAppUrl(window.webContents.getURL())
    ? await window.webContents.executeJavaScript("document.documentElement.dataset.theme").catch(() => '')
    : '';
  const popup = new BrowserWindow({
    width: 498, height: 360, minWidth: 360, minHeight: 280,
    show: false, frame: false, skipTaskbar: modal, modal, parent: modal ? parent : undefined,
    title: options.title, backgroundColor: (savedTheme ? savedTheme === 'dark' : nativeTheme.shouldUseDarkColors) ? '#141518' : '#f6f7fa',
    webPreferences: { preload: path.join(__dirname, 'desktop-message-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = popup.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('render-process-gone', () => { if (!popup.isDestroyed()) popup.destroy(); });
  return new Promise(resolve => {
    let answer = false;
    desktopMessages.set(contents, { options, answer: allow => { answer = allow; popup.close(); } });
    popup.once('closed', () => {
      desktopMessages.delete(contents);
      resolve(answer);
    });
    contents.once('did-finish-load', () => {
      void contents.executeJavaScript("document.body.hasAttribute('data-desktop-message')").then(valid => {
        if (popup.isDestroyed()) return;
        if (valid && contents.getURL() === messageUrl) popup.show();
        else popup.destroy();
      }, () => { if (!popup.isDestroyed()) popup.destroy(); });
    });
    void popup.loadURL(messageUrl).catch(error => {
      console.error(options.title, options.detail, error.message);
      if (!popup.isDestroyed()) popup.destroy();
    });
  });
}

async function rememberQuitChoice(parent) {
  if (!rememberQuit) return;
  rememberQuit = false;
  try { desktopPreferences.set('quit'); }
  catch (error) {
    await showDesktopMessage({
      title: '关闭偏好未保存',
      detail: `本次仍会退出。下次关闭窗口时将继续沿用原设置。\n${error.message}`,
      confirm: '退出 DevKit', dismissOnly: true,
    }, parent);
  }
}

async function clearConfigRestorePreview() {
  const current = configRestorePreview;
  configRestorePreview = undefined;
  const prepared = await current?.task.catch(() => undefined);
  await prepared?.discard();
}

function showWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show(); window.focus();
}
function requestQuit() {
  if (quitAttempt) return quitAttempt;
  if (finishingConfigRestore && !restartForConfigRestore) return Promise.resolve(false);
  if (!window || window.isDestroyed()) { app.quit(); return Promise.resolve(true); }
  quitAttempt = closeWorkspaces().finally(() => { quitAttempt = undefined; });
  return quitAttempt;
}
async function closeWorkspaces() {
  for (const remote of lanWindows.values()) {
    const closed = await new Promise(resolve => {
      remote.resolveClose = resolve;
      if (remote.window.isMinimized()) remote.window.restore();
      remote.window.show();
      remote.window.close();
    });
    if (!closed) {
      rememberQuit = false;
      if (!remote.window.isDestroyed()) remote.window.focus();
      return false;
    }
  }
  const target = window;
  return new Promise(resolve => {
    const closed = () => settleQuit(true);
    settleQuit = allowed => {
      target.removeListener('closed', closed);
      settleQuit = undefined;
      resolve(allowed);
    };
    choosingClose = false;
    quitRequested = true;
    showWindow();
    target.once('closed', closed);
    target.close();
  });
}

async function restartForRestore(rollback) {
  restartForConfigRestore = true;
  try {
    if (await requestQuit()) return '正在重启 DevKit 并恢复配置。';
  } catch (error) {
    restartForConfigRestore = false;
    await rollback?.();
    throw error;
  }
  restartForConfigRestore = false;
  await rollback?.();
  return '已取消本次恢复操作，可以继续编辑。';
}
function hideToTray() {
  if (!tray || tray.isDestroyed()) {
    const iconPath = path.join(__dirname, 'tray-icon.png');
    let trayIcon = iconPath;
    if (process.platform === 'darwin') {
      const source = nativeImage.createFromPath(iconPath);
      trayIcon = source.resize({ width: 18, height: 18 });
      trayIcon.addRepresentation({ scaleFactor: 2, buffer: source.resize({ width: 36, height: 36 }).toPNG() });
    }
    const created = new Tray(trayIcon);
    try {
      created.setToolTip('DevKit · 本地开发工作台');
      created.setContextMenu(Menu.buildFromTemplate([
        { label: '打开 DevKit', click: showWindow },
        { type: 'separator' },
        { label: '退出 DevKit', click: requestQuit },
      ]));
      created.on('click', showWindow); created.on('double-click', showWindow);
      tray = created;
    } catch (error) { created.destroy(); throw error; }
  }
  window.hide();
}
const packagedConfigsRoot = process.platform === 'darwin' ? app.getPath('userData') : path.dirname(app.getPath('exe'));
let projectStorage = { directory: path.join(app.isPackaged ? packagedConfigsRoot : (process.env.DEVKIT_DEV_ROOT || app.getAppPath()), 'configs'), portable: !app.isPackaged || process.platform !== 'darwin', migratedFrom: '' };
const primary = app.requestSingleInstanceLock();
if (!primary) {
  if (previewProfile) {
    console.error('A DevKit source preview is already running. Quit it before previewing new changes.');
    app.exit(1);
  } else app.quit();
}
app.on('second-instance', showWindow);
app.on('activate', showWindow);

async function openLanWindow(address, module) {
  if (quitAttempt) throw new Error('正在关闭远程窗口。');
  const url = lanPortalUrl(address, module);
  const key = url.href;
  const existing = lanWindows.get(key)?.window;
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return;
  }
  const partition = 'devkit-lan-' + createHash('sha256').update(url.origin).digest('hex');
  const isolated = session.fromPartition(partition);
  const sameHost = target => {
    try { return new URL(target).origin === url.origin; } catch { return false; }
  };
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  isolated.webRequest.onBeforeRequest((details, reply) => reply({ cancel: !sameHost(details.url) }));
  const title = `DevKit · ${module === 'jar' ? '远程 服务管理' : '远程 Nginx 配置'} · ${url.host}`;
  const remote = new BrowserWindow({
    width: 1240, height: 820, minWidth: 480, minHeight: 540, show: false, title, autoHideMenuBar: true,
    webPreferences: {
      session: isolated, preload: path.join(__dirname, 'remote-navigation-preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false,
    },
  });
  let closeRequested = false, navigation, pending = false, replaying = false;
  const entry = {
    window: remote, resolveClose: null,
    recordNavigation: (address, type, index) => {
      navigation = sameHost(address) ? { address, type, index } : undefined;
    },
  };
  function settleClose(allowed) {
    entry.resolveClose?.(allowed);
    entry.resolveClose = null;
  }
  lanWindows.set(key, entry);
  remote.on('close', () => { closeRequested = true; });
  remote.on('closed', () => { lanWindows.delete(key); settleClose(true); });
  remote.on('page-title-updated', event => event.preventDefault());
  remote.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const name of ['will-frame-navigate', 'will-redirect']) {
    remote.webContents.on(name, (event, target) => {
      if (!sameHost(event.url ?? target)) event.preventDefault();
    });
  }
  remote.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame) navigation = undefined;
  });
  remote.webContents.on('did-finish-load', () => { replaying = false; });
  remote.webContents.on('will-prevent-unload', event => {
    if (replaying) {
      replaying = false;
      event.preventDefault();
      return;
    }
    if (pending) return;
    pending = true;
    const destination = navigation;
    navigation = undefined;
    setImmediate(async () => {
      try {
        if (remote.isDestroyed()) return;
        const approved = await showDesktopMessage({
          context: url.host, title: '远程工作台有未保存的更改',
          detail: '离开当前页面会放弃未保存的更改。可以继续编辑，或放弃这次修改后继续。',
          confirm: '放弃并继续', cancel: '继续编辑',
        }, remote);
        if (remote.isDestroyed()) return;
        if (!approved) { closeRequested = false; settleClose(false); return; }
        replaying = true;
        if (closeRequested) remote.close();
        else if (destination?.type === 'traverse' && remote.webContents.navigationHistory.getEntryAtIndex(destination.index)?.url === destination.address) {
          remote.webContents.navigationHistory.goToIndex(destination.index);
        } else if (destination?.type === 'replace') {
          await remote.webContents.executeJavaScript(`location.replace(${JSON.stringify(destination.address)})`);
        } else if (destination && destination.type !== 'reload') await remote.loadURL(destination.address);
        else remote.webContents.reload();
      } catch (error) {
        replaying = false; closeRequested = false; settleClose(false);
        console.error('远程工作台未能继续操作', error.message);
      } finally { pending = false; }
    });
  });
  let timer;
  try {
    await Promise.race([
      remote.loadURL(key),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('连接超时。')), 10_000); }),
    ]);
    remote.show();
  } catch {
    if (!remote.isDestroyed()) remote.destroy();
    throw new Error(`无法打开 ${url.host}。请检查主机地址、网络及 DevKit 共享状态。`);
  } finally { clearTimeout(timer); }
}

async function createWindow() {
  httpClient = (await import('./server/http-client.mjs')).createHttpClient();
  window = new BrowserWindow({
    width: 1360, height: 880, minWidth: 800, minHeight: 600, title: previewProfile ? 'DevKit · 源码预览' : 'DevKit · 本地开发工作台',
    backgroundColor: '#11171f', show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false },
  });
  if (previewProfile) window.on('page-title-updated', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) {
      httpClient?.cancelAll(); lan?.closeTerminals();
      void clearConfigRestorePreview().catch(error => console.error('清理配置预览失败', error.message));
    }
  });
  window.webContents.on('render-process-gone', () => {
    lan?.closeTerminals();
    choosingClose = false;
    pendingUnload = null;
    closeAllowed = true;
  });
  window.on('closed', () => {
    httpClient?.close();
    lan?.closeTerminals();
    void rememberQuitChoice().catch(error => console.error('关闭偏好未保存', error.message));
  });
  window.on('close', event => {
    if (closeAllowed || quitRequested || window.webContents.isCrashed()) { closeIntent = true; return; }
    event.preventDefault();
    if (choosingClose || pendingUnload || finishingConfigRestore) return;
    const action = desktopPreferences.get().closeAction;
    if (action === 'quit') { setImmediate(requestQuit); return; }
    let trayError;
    if (action === 'tray') {
      try { hideToTray(); return; }
      catch (error) { trayError = `无法最小化到托盘。窗口仍保持打开。 ${error.message}`; }
    }
    choosingClose = true; window.webContents.send('devkit:close-request', 'choose', trayError);
  });
  window.webContents.on('will-prevent-unload', event => {
    if (closeAllowed || reloadAllowed) { reloadAllowed = false; event.preventDefault(); return; }
    if (pendingUnload) return;
    choosingClose = false;
    pendingUnload = closeIntent ? restartForConfigRestore ? 'restore' : 'close' : 'reload';
    window.webContents.send('devkit:close-request', pendingUnload);
  });
  window.webContents.on('will-navigate', (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('did-finish-load', () => { reloadAllowed = false; closeIntent = false; pendingUnload = null; choosingClose = false; quitRequested = false; settleQuit?.(false); });
  window.once('ready-to-show', () => window.show());
  await window.loadURL(`${origin}/index.html`);
}

app.whenReady().then(async () => {
  if (!primary) return;
  const root = path.join(__dirname, 'dist');
  const { assetHeaders } = await import('./shared/web-assets.mjs');
  const { configureOfficialPlugins } = await import('./server/official-plugins.mjs');
  const plugins = configureOfficialPlugins(path.join(app.getPath('userData'), 'official-plugins'), app.isPackaged ? { devPackages: undefined } : {});
  pluginLibrary = plugins.library;
  const registerCommand = () => require('./macos-cli-registration.cjs').registerMacCli({
    resources: process.resourcesPath, home: app.getPath('home'), env: { ...process.env, PATH: launchPath },
    shell: process.env.SHELL || '/bin/zsh',
  });
  const macInstall = process.platform === 'darwin' && app.isPackaged;
  let commandRegistration = macInstall ? registerCommand() : undefined;
  plugins.onChange(() => { if (window && !window.isDestroyed()) window.webContents.send('devkit:plugins-changed'); });
  protocol.handle('devkit', async request => {
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const file = assetPath(root, request.url);
    if (!file) return new Response(null, { status: 403 });
    try {
      const relative = path.relative(root, file).split(path.sep).join('/');
      const pluginAsset = /^official-plugins\/assets\/([a-z0-9-]+)\/([\w./-]+)$/.exec(relative);
      const source = pluginAsset ? plugins.publicFile(pluginAsset[1], pluginAsset[2]) : file;
      return new Response(await readFile(source), { headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...assetHeaders(relative) } });
    } catch { return new Response(null, { status: 404 }); }
  });
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isAppUrl(details.url) && !details.url.startsWith('blob:devkit://app/') && !details.url.startsWith('data:') }));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(isAppUrl(contents.getURL()) && ['clipboard-sanitized-write', 'fullscreen'].includes(permission)));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => !!contents && isAppUrl(contents.getURL()) && ['clipboard-sanitized-write', 'fullscreen'].includes(permission));
  ipcMain.handle('devkit:message:get', event => {
    const message = trustedMessage(event);
    if (!message) throw new Error('拒绝未知页面的提示请求。');
    return message.options;
  });
  ipcMain.on('devkit:message:answer', (event, allow) => trustedMessage(event)?.answer(allow === true));
  ipcMain.on('devkit:remote-navigation', (event, address, type, index) => {
    event.returnValue = null;
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || typeof address !== 'string'
      || !['push', 'replace', 'traverse', 'reload'].includes(type) || !Number.isInteger(index)) return;
    for (const entry of lanWindows.values()) {
      if (entry.window.webContents === event.sender) {
        entry.recordNavigation(address, type, index);
        break;
      }
    }
  });
  try {
    const { createProjectStore } = await import('./server/project-store.mjs');
    const { createProjectHost } = await import('./server/project-host.mjs');
    const { prepareProjectConfigs } = await import('./server/project-configs.mjs');
    projectStorage = { ...(await prepareProjectConfigs(projectStorage.directory, [path.join(app.getPath('userData'), 'project-center')], plugins)), portable: !app.isPackaged || process.platform !== 'darwin' };
    projectStore = await createProjectStore(projectStorage.directory);
    try { nginxManager = await (await import('./server/nginx-manager.mjs')).createNginxManager(projectStorage.directory); }
    catch (error) { nginxError = error.message; }
    try { jarManager = await (await import('./server/jar-manager.mjs')).createJarManager(projectStorage.directory); }
    catch (error) { jarError = error.message; }
    try { monitorManager = await (await import('./server/monitor-manager.mjs')).createMonitorManager(projectStorage.directory, { projects: () => projectStore, jar: () => jarManager, lan: () => lan }); }
    catch (error) { monitorError = error.message; }
    logCenter = (await import('./server/log-center.mjs')).createLogCenter({ jar: () => jarManager, nginx: () => nginxManager, lan: () => lan });
    try { apiWorkspace = await (await import('./server/api-workspace.mjs')).createApiWorkspace(projectStorage.directory); }
    catch (error) { apiWorkspaceError = error.message; }
    try { lan = await (await import('./server/lan-workspaces.mjs')).createLanWorkspaces(projectStorage.directory); }
    catch (error) { lanError = error.message; }
    try { gitWorkspace = await (await import('./server/git-workspace.mjs')).createGitWorkspace(projectStorage.directory); }
    catch (error) { gitError = error.message; }
    try { projectArchive = await (await import('./server/project-archive.mjs')).createProjectArchive(projectStorage.directory, lan); }
    catch (error) { archiveError = error.message; }
    try { fileShares = await (await import('./server/file-shares.mjs')).createFileShares(projectStorage.directory); }
    catch (error) { fileSharesError = error.message; }
    try { knowledge = await (await import('./server/knowledge-base.mjs')).createKnowledgeBase(projectStorage.directory); }
    catch (error) { knowledgeError = error.message; }
    try { developmentDocs = await (await import('./server/knowledge-base.mjs')).createKnowledgeBase(projectStorage.directory, 'dev-docs'); }
    catch (error) { developmentDocsError = error.message; }
    try { projectTodos = (await import('./server/todo-plugin-host.mjs')).createTodoPluginHost(projectStorage.directory); }
    catch (error) { projectTodosError = error.message; }
    try { collab = await (await import('./server/collab-store.mjs')).createCollabStore(projectStorage.directory, lan); }
    catch (error) { collabError = error.message; }
    if (collab) {
      try {
        const { createTransferLinks } = await import('./server/transfer-links.mjs');
        transferLinks = await createTransferLinks(projectStorage.directory, path.join(__dirname, 'dist'), collab);
      } catch (error) { transferLinksError = error.message; }
    }
    try { dbWorkbench = await (await import('./server/db-workbench.mjs')).createDbWorkbench(projectStorage.directory); }
    catch (error) { dbWorkbenchError = error.message; }
    try { containersManager = await (await import('./server/containers-manager.mjs')).createContainersManager(projectStorage.directory); }
    catch (error) { containersError = error.message; }
    try { cronManager = await (await import('./server/cron-manager.mjs')).createCronManager(projectStorage.directory); }
    catch (error) { cronError = error.message; }
    try { opsHub = await (await import('./server/ops-hub.mjs')).createOpsHub(projectStorage.directory); }
    catch (error) { opsHubError = error.message; }
    try { trafficProxy = await (await import('./server/traffic-proxy.mjs')).createTrafficProxy(projectStorage.directory, { collab: () => collab }); }
    catch (error) { trafficProxyError = error.message; }
    try { incidentBlackbox = await (await import('./server/incident-blackbox.mjs')).createIncidentBlackbox(projectStorage.directory, { jar: () => jarManager, nginx: () => nginxManager, monitor: () => monitorManager, containers: () => containersManager, opsHub: () => opsHub, git: () => gitWorkspace, projects: () => projectStore, knowledge: () => knowledge }); }
    catch (error) { incidentBlackboxError = error.message; }
    try { protocolLab = await (await import('./server/protocol-lab.mjs')).createProtocolLab(projectStorage.directory); }
    catch (error) { protocolLabError = error.message; }
    try { fleetRadar = await (await import('./server/fleet-radar.mjs')).createFleetRadar(projectStorage.directory, { lan: () => lan }); }
    catch (error) { fleetRadarError = error.message; }
    projectHost = await createProjectHost(projectStore, path.join(__dirname, 'dist'), { git: () => gitWorkspace, nginx: () => nginxManager, library: () => apiWorkspace, jar: () => jarManager, monitor: () => monitorManager, logs: () => logCenter, lan: () => lan, projectArchive: () => projectArchive, fileShares: () => fileShares, projectTodos: () => projectTodos, knowledge: () => knowledge, 'dev-docs': () => developmentDocs, collab: () => collab, transferLinks: () => transferLinks, dbWorkbench: () => dbWorkbench, containers: () => containersManager, cronJobs: () => cronManager, opsHub: () => opsHub, trafficProxy: () => trafficProxy, incidentBlackbox: () => incidentBlackbox, protocolLab: () => protocolLab, fleetRadar: () => fleetRadar });
    const sharing = await projectStore.settings();
    if (sharing.autoStart) {
      try { await projectHost.start(sharing); }
      catch (error) { sharingStartupError = error.message; }
    }
  } catch (error) { projectError = error.message; }
  ipcMain.handle('devkit:save-text', async (event, value) => {
    if (!trustedDesktop(event)) return { error: '拒绝未知页面的保存请求。' };
    if (saving) return { error: '请先完成当前保存操作。' };
    let file;
    try { file = validateSave(value); } catch (error) { return { error: error.message }; }
    saving = true;
    try {
      const extension = path.extname(file.filename).slice(1);
      const result = await dialog.showSaveDialog(window, { defaultPath: file.filename, filters: extension ? [{ name: '文件', extensions: [extension] }] : [] });
      if (result.canceled || !result.filePath) return { data: '已取消保存' };
      const { atomicFile } = await import('./server/atomic-file.mjs');
      await atomicFile(result.filePath, file.bytes ?? file.text);
      return { data: `已保存：${result.filePath}` };
    } catch (error) {
      return { error: error.code === 'ENOSPC' ? '保存位置空间不足，请清理空间或选择其他目录。' : '无法保存文件，请确认目标文件未被占用且目录可写。' };
    } finally { saving = false; }
  });
  ipcMain.handle('devkit:projects', async (event, action, value) => {
    if (window?.isDestroyed() || event.sender.isDestroyed()) return { error: '工作台已关闭。' };
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isAppUrl(event.senderFrame.url)) throw new Error('拒绝未知页面的项目中心请求。');
    try {
      if (action === 'session') return { data: { authenticated: true, role: 'owner' } };
      if (action === 'storage') {
        const { pendingConfigRestore, readRestoredPlugins } = await import('./server/config-restore.mjs');
        const pending = await pendingConfigRestore(projectStorage.directory);
        const restored = await readRestoredPlugins(projectStorage.directory);
        return { data: { ...projectStorage, ...restored, pending, error: projectError } };
      }
      if (action === 'preview-config-restore') {
        if (configRestorePreview || finishingConfigRestore) throw new Error('请先完成当前的配置恢复操作。');
        const preview = { id: randomUUID(), task: (async () => {
          const selected = await dialog.showOpenDialog(window, {
            title: '选择 DevKit 配置备份', properties: ['openFile'],
            filters: [{ name: 'DevKit 配置 ZIP', extensions: ['zip'] }],
          });
          if (selected.canceled || !selected.filePaths.length) return undefined;
          const { prepareConfigRestore } = await import('./server/config-restore.mjs');
          return prepareConfigRestore(projectStorage.directory, selected.filePaths[0], plugins);
        })() };
        configRestorePreview = preview;
        try {
          const prepared = await preview.task;
          if (configRestorePreview !== preview) return { data: null };
          if (!prepared) { configRestorePreview = undefined; return { data: null }; }
          const { filename, files, destination, backup, pluginInventory, pluginWarning } = prepared;
          return { data: { id: preview.id, filename, files, destination, backup, pluginInventory, pluginWarning } };
        } catch (error) {
          if (configRestorePreview === preview) configRestorePreview = undefined;
          throw error;
        }
      }
      if (action === 'finish-config-restore') {
        const preview = configRestorePreview;
        if (!preview || preview.id !== value?.id || typeof value.approved !== 'boolean') throw new Error('配置备份预览已失效，请重新选择文件。');
        configRestorePreview = undefined;
        finishingConfigRestore = (async () => {
          const prepared = await preview.task;
          if (!prepared) return '已取消恢复。';
          try {
            if (!value.approved) return '已取消恢复。';
            if (quitAttempt || closing) throw new Error('工作台正在退出，请稍后再试。');
            await prepared.queue();
          } finally { await prepared.discard(); }
          const { cancelConfigRestore } = await import('./server/config-restore.mjs');
          return restartForRestore(() => cancelConfigRestore(projectStorage.directory, prepared.backup));
        })();
        try { return { data: await finishingConfigRestore }; }
        finally { finishingConfigRestore = undefined; }
      }
      if (action === 'retry-config-restore') {
        if (configRestorePreview || finishingConfigRestore || quitAttempt || closing) throw new Error('请先完成当前操作。');
        finishingConfigRestore = (async () => {
          const { pendingConfigRestore } = await import('./server/config-restore.mjs');
          const pending = await pendingConfigRestore(projectStorage.directory);
          if (!pending || pending.backup !== value?.backup) throw new Error('待恢复的配置备份已变化，请重新打开配置文件面板。');
          return restartForRestore();
        })();
        try { return { data: await finishingConfigRestore }; }
        finally { finishingConfigRestore = undefined; }
      }
      if (action === 'cancel-restore-configs') {
        if (finishingConfigRestore) throw new Error('正在恢复配置，请稍候。');
        const { cancelConfigRestore } = await import('./server/config-restore.mjs');
        await cancelConfigRestore(projectStorage.directory);
        return { data: '已取消下次启动时的配置恢复。' };
      }
      if (action === 'download-configs') {
        const result = await dialog.showSaveDialog(window, { title: '保存工作台配置备份', defaultPath: 'DevKit-configs.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }] });
        if (result.canceled || !result.filePath) return { data: '' };
        const { saveConfigArchive } = await import('./server/config-archive.mjs');
        await saveConfigArchive(projectStorage.directory, result.filePath, plugins);
        return { data: '已保存到 ' + result.filePath };
      }
      if (action === 'open-configs') {
        const failure = await shell.openPath(projectStorage.directory);
        if (failure) throw new Error(failure);
        return { data: true };
      }
      if (action === 'open') {
        if (typeof value?.url !== 'string' || value.url.length > 12000) throw new Error('入口地址无效。');
        const url = new URL(value.url);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('仅允许打开 HTTP(S) 入口。');
        await shell.openExternal(url.href);
        return { data: true };
      }
      if (!projectStore || !projectHost) throw new Error(projectError || '项目中心尚未准备好。');
      let data;
      switch (action) {
        case 'session': data = { authenticated: true, role: 'owner' }; break;
        case 'get': data = await projectStore.get(); break;
        case 'save': data = await projectStore.save(value?.data, value?.revision); break;
        case 'snapshots': data = await projectStore.snapshots(); break;
        case 'snapshot': data = await projectStore.snapshot(value?.id); break;
        case 'backup': data = { id: await projectStore.backup(value?.name) }; break;
        case 'restore': data = await projectStore.restore(value?.id, value?.revision); break;
        case 'probe': data = await (await import('./server/project-probe.mjs')).probeProjects(projectStore, value); break;
        case 'sharing': data = { ...projectHost.status(), startupError: sharingStartupError }; break;
        case 'sharing-audit': data = await projectHost.audit(); break;
        case 'start': data = await projectHost.start(value); sharingStartupError = ''; break;
        case 'stop': data = await projectHost.stop(true); sharingStartupError = ''; break;
        default: throw new Error('未知项目中心操作。');
      }
      return { data };
    } catch (error) { return { error: error.message || '项目中心操作失败。' }; }
  });
  ipcMain.handle('devkit:http', async (event, action, value) => {
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isAppUrl(event.senderFrame.url)) throw new Error('拒绝未知页面的 HTTP 请求。');
    try {
      if (['get-library', 'save-library', 'restore-library'].includes(action)) {
        if (!apiWorkspace) throw new Error(apiWorkspaceError || projectError || 'API工作区尚未准备好。');
        if (action === 'get-library') return { data: await apiWorkspace.get() };
        if (action === 'save-library') return { data: await apiWorkspace.save(value?.data, value?.revision) };
        return { data: await apiWorkspace.restore(value?.revision) };
      }
      if (!httpClient) throw new Error('HTTP 客户端尚未准备好。');
      if (action === 'send') return { data: await httpClient.send(value?.id, value?.request) };
      if (action === 'cancel') return { data: httpClient.cancel(value?.id) };
      throw new Error('未知 HTTP 操作。');
    } catch (error) { return { error: error.message || 'HTTP 请求失败。' }; }
  });
  ipcMain.handle('devkit:nginx', async (event, action, value) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isAppUrl(event.senderFrame.url)) throw new Error('拒绝未知页面的 Nginx 管理请求。');
    try {
      if (action === 'pick') {
        if (!['main', 'files', 'executable', 'prefix', 'directory'].includes(value?.kind)) throw new Error('无效的文件选择类型。');
        const result = await dialog.showOpenDialog(window, {
          title: value.kind === 'directory' ? '选择新建配置的目录' : value.kind === 'prefix' ? '选择 Nginx 运行目录' : value.kind === 'executable' ? '选择 nginx 程序' : '选择 Nginx 配置文件',
          properties: ['prefix', 'directory'].includes(value.kind) ? ['openDirectory'] : value.kind === 'files' ? ['openFile', 'multiSelections'] : ['openFile'],
        });
        return { data: result.canceled ? [] : result.filePaths };
      }
      if (!nginxManager) throw new Error(nginxError || projectError || 'Nginx 管理器尚未准备好。');
      if (!lan && action === 'browse') {
        if (value?.hostId) throw new Error('目标主机连接尚未准备好。');
        const { managedRequest } = await import('./server/managed-workspace.mjs');
        return { data: await managedRequest(nginxManager, 'nginx', action, value) };
      }
      return { data: await (lan ? lan.request(nginxManager, 'nginx', action, value) : nginxManager.request(action, value)) };
    } catch (error) { return { error: error.message || 'Nginx 操作失败。' }; }
  });
  const trustedDesktop = event => window && !window.isDestroyed() && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && isAppUrl(event.senderFrame.url);
  ipcMain.handle('devkit:plugin-command-status', async (event, retry) => {
    if (!trustedDesktop(event)) return { error: '请在 DevKit 桌面端查看终端命令。' };
    if (!macInstall) return { data: { installed: false, message: '桌面安装版会注册 devkit plugin 命令。' } };
    if (retry === true) commandRegistration = commandRegistration.then(registerCommand);
    return { data: await commandRegistration };
  });
  let downloading = false, latestLibrary, selectedImport;
  ipcMain.handle('devkit:plugins', async (event, action, id) => {
    if (!trustedDesktop(event)) return { error: '请在 DevKit 桌面端管理官方插件。' };
    try {
      if (action === 'snapshot') return { data: plugins.snapshot() };
      if (action === 'list') return { data: plugins.list() };
      if (action === 'download-all') {
        if (downloading) throw new Error('正在下载官方插件，请等待本次下载完成。');
        downloading = true;
        try {
          const pick = await dialog.showOpenDialog(window, {
            title: '选择保存位置，将创建 DevKit-Plugins 分类文件夹',
            defaultPath: latestLibrary ? path.dirname(latestLibrary) : app.getPath('downloads'),
            properties: ['openDirectory', 'createDirectory'],
          });
          if (pick.canceled || !pick.filePaths.length) return { data: null };
          const result = await plugins.downloadAll(pick.filePaths[0], progress => {
            if (!event.sender.isDestroyed()) event.sender.send('devkit:plugin-download', progress);
          });
          latestLibrary = result.folder;
          return { data: result };
        } finally { downloading = false; }
      }
      if (action === 'download-use') {
        if (!latestLibrary || downloading) throw new Error('请先完成插件下载。');
        return { data: await plugins.setOfflineFolder(latestLibrary) };
      }
      if (action === 'share-status') return { data: pluginLibrary.status() };
      if (action === 'share-start') return { data: await pluginLibrary.start(id) };
      if (action === 'share-refresh') return { data: await pluginLibrary.refresh() };
      if (action === 'share-stop') return { data: await pluginLibrary.stop() };
      if (action === 'lan-scan') return { data: await pluginLibrary.scan(id?.address) };
      if (action === 'lan-disconnect') return { data: pluginLibrary.disconnect() };
      if (['lan-install', 'offline-install', 'import', 'install', 'update'].includes(action) &&
          (!id || typeof id !== 'object' || !id.sha256 || !id.version || !id.status))
        throw new Error('请重新选择插件包并确认当前安装状态。');
      if (action === 'lan-install') return { data: await pluginLibrary.install({ ...id, expected: id }) };
      if (action === 'offline-folder') return { data: await plugins.offlineFolder() };
      if (action === 'offline-choose') {
        const pick = await dialog.showOpenDialog(window, {
          title: '选择离线插件文件夹', properties: ['openDirectory'],
        });
        return { data: pick.canceled || !pick.filePaths.length ? null : await plugins.setOfflineFolder(pick.filePaths[0]) };
      }
      if (action === 'offline-clear') return { data: await plugins.clearOfflineFolder() };
      if (action === 'offline-scan') return { data: await plugins.scanOffline() };
      if (action === 'offline-install') {
        if (!id || ![id.id, id.sha256, id.filename].every(value => typeof value === 'string' && value.length))
          throw new Error('请重新扫描后选择离线插件包。');
        return { data: await plugins.installOffline(id.id, id.sha256, id.filename, id) };
      }
      if (action === 'check') return { data: await plugins.check() };
      if (action === 'install' || action === 'update') {
        await plugins.check();
        return { data: await plugins.install(id.id, action === 'update', true, id) };
      }
      if (action === 'preview-import') {
        selectedImport = undefined;
        const pick = await dialog.showOpenDialog(window, { title: '导入官方插件', properties: ['openFile'], filters: [{ name: 'DevKit 官方插件', extensions: ['devkit-plugin'] }] });
        if (pick.canceled || !pick.filePaths.length) return { data: null };
        const file = pick.filePaths[0];
        const preview = await plugins.previewImport(file);
        selectedImport = { file, preview };
        return { data: preview };
      }
      if (action === 'import') {
        const selection = selectedImport;
        selectedImport = undefined;
        if (!selection || selection.preview.sha256 !== id.sha256) throw new Error('请重新选择离线插件包。');
        return { data: await plugins.importFile(selection.file, { ...selection.preview, confirmSchedule: id.confirmSchedule }) };
      }
      return { data: typeof id === 'string' ? await plugins.change(id, action) : await plugins.change(id?.id, action, id) };
    } catch (error) { return { error: error.message }; }
  });
  let directSave;
  function getGatewayDeployment() {
    gatewayDeployment ??= import('./server/relay-gateway-deployment.mjs').then(({ createGatewayDeployment }) =>
      createGatewayDeployment(path.join(app.getPath('userData'), 'gateway-deployment.json'), lan)
    ).catch(error => { gatewayDeployment = undefined; throw error; });
    return gatewayDeployment;
  }
  // Resume interrupted recovery even if the user opens another workspace first.
  void getGatewayDeployment().catch(error => console.error('网段部署恢复记录：',error.message));
  const { workspacePluginFor } = await import('./server/workspace-plugins.mjs');
  function workspaceHandler(channel, handle) {
    const section = channel.slice('devkit:'.length);
    ipcMain.handle(channel, async (event, ...args) => {
      if (!trustedDesktop(event)) throw new Error('拒绝未知页面的请求。');
      const plugin = ['ops','collab'].includes(section) ? workspacePluginFor(args[0], args[1]) : workspacePluginFor(section, args[0]);
      if (!plugin) return handle(event, ...args);
      try { return await plugins.withPlugin(plugin, () => handle(event, ...args)); }
      catch (error) { return {error: error.message}; }
    });
  }
  workspaceHandler('devkit:collab', async (event, module, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的请求。');
    try {
      if (!collab) throw new Error(collabError || projectError || '共享工具尚未准备好。');
      if (module === 'relay' && ['gateway-status','gateway-start','gateway-cancel'].includes(action)) {
        const service = await getGatewayDeployment();
        if (action === 'gateway-start') return { data:service.start(value) };
        if (action === 'gateway-cancel') return { data:service.cancel(value.id) };
        return { data:service.status() };
      }
      if (module === 'relay' && action === 'exportgateway') {
        const { gatewayArchive } = await import('./server/relay-gateway-config.mjs');
        const { atomicFile } = await import('./server/atomic-file.mjs');
        const result = await dialog.showSaveDialog(window, { title: '保存网段接入配置', defaultPath: value.mode === 'direct' ? '网关路由.zip' : 'WireGuard-私密配置.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }] });
        if (result.canceled || !result.filePath) return { data: '已取消保存' };
        await atomicFile(result.filePath, await gatewayArchive(value));
        return { data: '配置已保存到 ' + result.filePath };
      }
      if (module === 'transfer' && ['links-get', 'links-save'].includes(action)) {
        if (!transferLinks) throw new Error(transferLinksError || projectError || '快速链接尚未准备好。');
        return { data: action === 'links-get' ? transferLinks.status() : await transferLinks.save(value) };
      }
      if (module === 'transfer' && ['directsave', 'directwrite', 'directfinish', 'directabort'].includes(action)) {
        directSave ??= require('./direct-save.cjs')(window);
        return { data: await directSave(action, value) };
      }
      if (module === 'transfer' && action === 'save-file') {
        const { file, name } = await collab.openTransfer(value, { owner: event.sender.id });
        try {
          const result = await dialog.showSaveDialog(window, { title: '保存快传文件', defaultPath: ['.', '..'].includes(name) ? 'download' : name });
          if (result.canceled || !result.filePath) return { data: '已取消保存' };
          const { atomicFile } = await import('./server/atomic-file.mjs');
          await atomicFile(result.filePath, file.createReadStream());
          return { data: `已保存：${result.filePath}` };
        } finally { await file.close(); }
      }
      return { data: await collab.request(module, action, value, { owner: event.sender.id, actor: '主机', desktopAdmin: true }) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  workspaceHandler('devkit:git', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的仓库请求。');
    try {
      if (!gitWorkspace) throw new Error(gitError || projectError || 'Git 工作台尚未准备好。');
      if (action === 'choose' || action === 'choose-parent') {
        const selection = await dialog.showOpenDialog(window, { title: action === 'choose-parent' ? '选择克隆目标父目录' : '选择 Git 工作目录', properties: ['openDirectory'] });
        return { data: selection.filePaths[0] || '' };
      }
      return { data: await gitWorkspace.request(action, value) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  ipcMain.handle('devkit:project-archive', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的打包请求。');
    try {
      if (!projectArchive) throw new Error(archiveError || projectError || '打包服务尚未就绪。');
      if (action === 'choose-directory') {
        const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
        return { data: selection.filePaths[0] || '' };
      }
      if (action === 'download') {
        const file = await projectArchive.download(value);
        try {
          const result = await dialog.showSaveDialog(window, {defaultPath:file.name});
          if (result.canceled || !result.filePath) return { data: '已取消保存' };
          await (await import('./server/atomic-file.mjs')).atomicFile(result.filePath,file.stream);
          return { data: `已保存：${result.filePath}` };
        } finally {file.stream.destroy();}
      }
      return {data:await projectArchive.request(action,value)};
    } catch (error) { return {error:error.message}; }
  });
  ipcMain.handle('devkit:file-shares', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的文件共享请求。');
    try {
      if (!fileShares) throw new Error(fileSharesError || projectError || '本机文件共享尚未准备好。');
      if (action === 'choose-files' || action === 'choose-directory') {
        const result = await dialog.showOpenDialog(window, action === 'choose-files'
          ? { title: '选择要共享的文件', properties: ['openFile', 'multiSelections'] }
          : { title: '选择要共享的文件夹', properties: ['openDirectory'] });
        return { data: result.canceled ? [] : result.filePaths };
      }
      if (action === 'open') {
        const share = fileShares.get(false).shares.find(item => item.id === value?.id);
        if (!share?.links[0]) throw new Error('请先启动此共享。');
        await shell.openExternal(share.links[0]);
        return { data: true };
      }
      return { data: await fileShares.request(action, value) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  workspaceHandler('devkit:knowledge', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的知识库请求。');
    try {
      if (!knowledge) throw new Error(knowledgeError || projectError || '知识库尚未准备好。');
      return { data: await knowledge.request(action, value) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  workspaceHandler('devkit:dev-docs', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的开发文档库请求。');
    try {
      if (!developmentDocs) throw new Error(developmentDocsError || projectError || '开发文档库尚未准备好。');
      return { data: await developmentDocs.request(action, value) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  ipcMain.handle('devkit:project-todos', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的待办清单请求。');
    try {
      if (!projectTodos) throw new Error(projectTodosError || projectError || '待办清单尚未准备好。');
      return { data: await projectTodos.request(action, value) };
    } catch (error) { return { error: error.message, status: error.status }; }
  });
  workspaceHandler('devkit:lan-hosts', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的远程主机与终端请求。');
    try {
      if (!lan) throw new Error(lanError || projectError || '远程主机与终端管理器尚未准备好。');
      if (action === 'clipboard-write') {
        if (typeof value !== 'string' || Buffer.byteLength(value) > 4 * 1024 * 1024) throw new Error('剪贴板文本超过限制。');
        await clipboard.writeText(value); return { data: true };
      }
      if (action === 'clipboard-content') {
        const items = await clipboard.read();
        if (items.some(item => item.types.some(type => /hdrop|file(name|drop)|text\/uri-list/i.test(type)))) return { data: { kind: 'files' } };
        const image = items.find(item => item.types.includes('image/png'));
        if (image) {
          const png = await image.getType('image/png');
          if (png.size > 40 * 1024 * 1024) throw new Error('PNG 图片超过 40 MiB。');
          return { data: { kind: 'png', bytes: await png.arrayBuffer() } };
        }
        return { data: { kind: 'text', text: await clipboard.readText() } };
      }
      if (action === 'clipboard-write-image') {
        if (!(value instanceof ArrayBuffer) || value.byteLength < 24 || value.byteLength > 40 * 1024 * 1024 ||
            Buffer.from(value).readUInt32BE() !== 0x89504e47) throw new Error('无效的 PNG 图片。');
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([value], { type: 'image/png' }) })]);
        return { data: true };
      }
      if (action === 'clipboard-read') return { data: await clipboard.readText() };
      if (action === 'pick-sftp-directory') {
        const result = await dialog.showOpenDialog(window, { title: '选择本机目录', properties: ['openDirectory'] });
        return { data: result.canceled ? null : result.filePaths[0] };
      }
      if (action === 'pick-ssh-key') {
        const result = await dialog.showOpenDialog(window, { title: '选择 SSH 私钥', properties: ['openFile', 'showHiddenFiles'] });
        return { data: result.canceled ? null : result.filePaths[0] };
      }
      if (action === 'open-rdp') {
        const linux = process.platform === 'linux';
        const mac = process.platform === 'darwin';
        if (!linux && !mac && process.platform !== 'win32') throw new Error('当前平台不支持打开系统 RDP 客户端。');
        const endpoint = await lan.hostRequest('rdp-target', value);
        const executable = linux ? 'remmina' : mac ? 'open' : path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mstsc.exe');
        const args = linux ? ['-c', `rdp://${endpoint}`] : mac ? [`rdp://full%20address=s:${endpoint}`] : [`/v:${endpoint}`, '/f'];
        await new Promise((resolve, reject) => {
          const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
          child.once('error', error => reject(new Error(linux ? '无法打开 Remmina，请安装 Remmina 及其 RDP 插件。' : mac ? '无法打开系统 RDP 客户端，请安装 Windows App（Microsoft Remote Desktop）。' : `无法打开 Windows 远程桌面：${error.message}`)));
          if (mac) child.once('exit', code => code === 0 ? resolve() : reject(new Error('未找到可用的 macOS RDP 客户端，请安装 Windows App（Microsoft Remote Desktop）。')));
          else child.once('spawn', () => { child.unref(); resolve(); });
        });
        return { data: true };
      }
      let localFile;
      if (action === 'file-upload') {
        const result = await dialog.showOpenDialog(window, { title: '选择要上传的文件', properties: ['openFile'] });
        if (result.canceled) return { data: null };
        [localFile] = result.filePaths;
      } else if (action === 'file-download') {
        const remote = value?.path;
        if (typeof remote !== 'string' || !remote.trim() || remote.length > 4096) throw new Error('远程文件路径无效。');
        const defaultPath = remote.split(/[\\/]/).at(-1).replace(/[\x00-\x1f<>:"|?*]/g, '_');
        const result = await dialog.showSaveDialog(window, { title: '保存远程文件', defaultPath: ['.', '..'].includes(defaultPath) ? '' : defaultPath });
        if (result.canceled) return { data: null };
        localFile = result.filePath;
      }
      return { data: await lan.hostRequest(action, value, localFile) };
    } catch (error) { return { error: error.message }; }
  });
  ipcMain.handle('devkit:lan-host', async (event, address, module) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的主机连接请求。');
    try { await openLanWindow(address, module); return {}; }
    catch (error) { return { error: error.message }; }
  });
  ipcMain.handle('devkit:jar', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的服务管理请求。');
    try {
      if (action === 'pick') {
        if (!['jar', 'executable', 'directory', 'script'].includes(value?.kind)) throw new Error('无效的文件选择类型。');
        const result = await dialog.showOpenDialog(window, {
          title: value.kind === 'jar' ? '选择 JAR 文件' : value.kind === 'directory' ? '选择服务目录' : value.kind === 'script' ? '选择入口脚本' : '选择程序', properties: [value.kind === 'directory' ? 'openDirectory' : 'openFile'],
          ...(value.kind === 'jar' ? { filters: [{ name: 'Java 应用', extensions: ['jar'] }] } : {}),
        });
        return { data: result.canceled ? [] : result.filePaths };
      }
      if (!jarManager) throw new Error(jarError || projectError || '服务管理器尚未准备好。');
      if (!lan && action === 'browse') {
        if (value?.hostId) throw new Error('目标主机连接尚未准备好。');
        const { managedRequest } = await import('./server/managed-workspace.mjs');
        return { data: await managedRequest(jarManager, 'jar', action, value) };
      }
      return { data: await (lan ? lan.request(jarManager, 'jar', action, value) : jarManager.request(action, value)) };
    } catch (error) { return { error: error.message || '应用服务操作失败。' }; }
  });
  ipcMain.handle('devkit:monitor', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的监控请求。');
    try {
      if (!monitorManager) throw new Error(monitorError || projectError || '监控管理器尚未准备好。');
      return { data: await monitorManager.request(action, value) };
    } catch (error) { return { error: error.message || '监控操作失败。' }; }
  });
  ipcMain.handle('devkit:logs', async (event, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的日志请求。');
    try {
      if (!logCenter) throw new Error(projectError || '日志中心尚未准备好。');
      return { data: await logCenter.request(action, value) };
    }
    catch (error) { return { error: error.message || '日志读取失败。' }; }
  });
  workspaceHandler('devkit:ops', async (event, module, action, value) => {
    if (!trustedDesktop(event)) throw new Error('拒绝未知页面的运维工作台请求。');
    try {
      if (module === 'db-workbench' && action === 'pick-sqlite') {
        const result = await dialog.showOpenDialog(window, { title: '选择 SQLite 数据库文件', properties: ['openFile'], filters: [{ name: 'SQLite 数据库', extensions: ['sqlite', 'sqlite3', 'db', 'db3'] }] });
        return { data: result.canceled ? '' : result.filePaths[0] || '' };
      }
      if (module === 'containers' && action === 'pick-directory') {
        const result = await dialog.showOpenDialog(window, { title: '选择 Compose 项目目录', properties: ['openDirectory'] });
        return { data: result.canceled ? '' : result.filePaths[0] || '' };
      }
      if (module === 'cron-jobs' && action === 'pick-cwd') {
        const result = await dialog.showOpenDialog(window, { title: '选择任务工作目录', properties: ['openDirectory'] });
        return { data: result.canceled ? '' : result.filePaths[0] || '' };
      }
      if (module === 'db-workbench') {
        if (!dbWorkbench) throw new Error(dbWorkbenchError || projectError || '数据库工作台尚未准备好。');
        return { data: await dbWorkbench.request(action, value) };
      }
      if (module === 'containers') {
        if (!containersManager) throw new Error(containersError || projectError || '容器管理尚未准备好。');
        return { data: await containersManager.request(action, value) };
      }
      if (module === 'cron-jobs') {
        if (!cronManager) throw new Error(cronError || projectError || '定时任务调度中心尚未准备好。');
        return { data: await cronManager.request(action, value) };
      }
      if (module === 'traffic-proxy') {
        if (!trafficProxy) throw new Error(trafficProxyError || projectError || 'HTTP 代理与故障注入尚未准备好。');
        return { data: await trafficProxy.request(action, value) };
      }
      if (module === 'incident-blackbox') {
        if (!incidentBlackbox) throw new Error(incidentBlackboxError || projectError || '故障快照与复盘尚未准备好。');
        return { data: await incidentBlackbox.request(action, value, { edit: true, capture: true }, '本机') };
      }
      if (module === 'protocol-lab') {
        if (!protocolLab) throw new Error(protocolLabError || projectError || '网络与串口协议调试尚未准备好。');
        return { data: await protocolLab.request(action, value) };
      }
      if (module === 'fleet-radar') {
        if (!fleetRadar) throw new Error(fleetRadarError || projectError || '多机环境基线比对尚未准备好。');
        return { data: await fleetRadar.request(action, value) };
      }
      if (!opsHub) throw new Error(opsHubError || projectError || '运维协作工作台尚未准备好。');
      return { data: await opsHub.request(module, action, value, { actor: '本机' }) };
    } catch (error) { return { error: error.message || '操作失败。', status: error.status }; }
  });
  ipcMain.handle('devkit:desktop-settings', (event, action, value) => {
    if (!trustedDesktop(event)) return { error: '拒绝未知页面的桌面设置请求。' };
    try {
      if (action === 'get') return { data: desktopPreferences.get() };
      if (action === 'set' && ['ask', 'tray', 'quit'].includes(value)) return { data: desktopPreferences.set(value) };
      return { error: '未知桌面设置操作。' };
    } catch { return { error: '无法保存桌面设置，请确认配置目录可写后重试。' }; }
  });
  ipcMain.handle('devkit:choose-close', (event, action, remember) => {
    if (!trustedDesktop(event) || !choosingClose) return;
    if (!['cancel', 'tray', 'quit'].includes(action) || typeof remember !== 'boolean') return { error: '无效的关闭选择。' };
    if (action === 'tray') {
      // Establish a usable tray before persisting or hiding anything.
      try { hideToTray(); if (remember) desktopPreferences.set('tray'); }
      catch { showWindow(); return { error: '无法最小化到托盘或保存关闭设置，请重试。' }; }
    }
    choosingClose = false;
    if (action === 'quit') { rememberQuit = remember; setImmediate(requestQuit); }
  });
  ipcMain.on('devkit:answer-close', async (event, allow) => {
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isAppUrl(event.senderFrame.url) || !pendingUnload) return;
    const intent = pendingUnload; pendingUnload = null;
    if (allow !== true) { closeIntent = false; quitRequested = false; rememberQuit = false; settleQuit?.(false); return; }
    if (intent === 'reload') { reloadAllowed = true; window.webContents.reload(); }
    else {
      try { await rememberQuitChoice(window); }
      catch (error) { console.error('关闭偏好未保存', error.message); }
      closeAllowed = true;
      if (!window.isDestroyed()) window.close();
    }
  });
  await createWindow();
}).catch(async error => {
  console.error('DevKit 启动失败', error);
  try {
    const shown = showDesktopMessage({ title: 'DevKit 启动失败', detail: error.message || String(error), confirm: '关闭 DevKit', dismissOnly: true });
    if (window && !window.isDestroyed()) window.destroy();
    await shown;
  } catch (failure) { console.error('无法显示启动错误', failure); }
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (window && !window.isDestroyed() && !closeAllowed) { event.preventDefault(); requestQuit(); return; }
  if (shutdownComplete) return;
  event.preventDefault();
  if (closing) return;
  closing = true;
  (async () => {
    try {
      await clearConfigRestorePreview().catch(error => console.error('清理配置预览失败', error.message));
      await finishingConfigRestore?.catch(error => console.error('安排配置恢复失败', error.message));
      pluginLibrary?.disconnect();
      await pluginLibrary?.stop();
      await projectHost?.stop();
      await gatewayDeployment?.then(service => service.settled());
    } catch (error) {
      console.error('停止共享服务时发生错误', error);
    }
    for (const manager of [transferLinks, collab, dbWorkbench, containersManager, cronManager, opsHub,
      trafficProxy, incidentBlackbox, protocolLab, fleetRadar,
      projectArchive, fileShares, projectTodos, knowledge, developmentDocs, lan, monitorManager, projectStore, nginxManager, jarManager, apiWorkspace]) {
      try { await manager?.close(); }
      catch (error) { console.error('关闭工作区时发生错误', error); }
    }
    shutdownComplete = true;
    if (restartForConfigRestore) {
      const launcherExit = !app.isPackaged && Number(process.env.DEVKIT_DESKTOP_RESTART_EXIT_CODE);
      if (launcherExit) {
        tray?.destroy();
        app.exit(launcherExit);
        return;
      }
      app.relaunch();
    }
    app.quit();
  })();
});
app.on('will-quit', () => tray?.destroy());
