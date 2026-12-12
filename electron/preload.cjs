const { contextBridge, ipcRenderer } = require('electron');

async function desktopRequest(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result?.error) throw new Error(result.error);
  return result?.data;
}

contextBridge.exposeInMainWorld('devkitDesktop', {
  platform: process.platform,
  openLanHost: (address, module) => ipcRenderer.invoke('devkit:lan-host', address, module),
  lanHosts: (action, value) => ipcRenderer.invoke('devkit:lan-hosts', action, value),
  saveText: (text, filename) => desktopRequest('devkit:save-text', { text, filename }),
  saveFile: (bytes, filename) => desktopRequest('devkit:save-text', { bytes, filename }),
  onCloseRequest: listener => {
    const handler = (_event, intent, error) => listener(intent, error);
    ipcRenderer.on('devkit:close-request', handler);
    return () => ipcRenderer.removeListener('devkit:close-request', handler);
  },
  answerClose: allow => ipcRenderer.send('devkit:answer-close', allow === true),
  closeSettings: (action, value) => desktopRequest('devkit:desktop-settings', action, value),
  chooseClose: (action, remember) => desktopRequest('devkit:choose-close', action, remember),
});
contextBridge.exposeInMainWorld('devkitPlugins', {
  onDownloadProgress: listener => {
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('devkit:plugin-download', handler);
    return () => ipcRenderer.removeListener('devkit:plugin-download', handler);
  },
  commandStatus: retry => desktopRequest('devkit:plugin-command-status', retry === true),
  request: (action, id) => desktopRequest('devkit:plugins', action, id),
  onChange: listener => {
    const handler = () => listener();
    ipcRenderer.on('devkit:plugins-changed', handler);
    return () => ipcRenderer.removeListener('devkit:plugins-changed', handler);
  },
});
contextBridge.exposeInMainWorld('devkitProjects', {
  request: (action, payload) => ipcRenderer.invoke('devkit:projects', action, payload),
});
contextBridge.exposeInMainWorld('devkitCollab', {
  request: (module, action, value) => ipcRenderer.invoke('devkit:collab', module, action, value),
});
contextBridge.exposeInMainWorld('devkitProjectArchive', {
  request: (action, payload) => ipcRenderer.invoke('devkit:project-archive', action, payload),
});
contextBridge.exposeInMainWorld('devkitFileShares', {
  request: (action, payload) => ipcRenderer.invoke('devkit:file-shares', action, payload),
});
contextBridge.exposeInMainWorld('devkitGit', {
  request: (action, value) => ipcRenderer.invoke('devkit:git', action, value),
});
contextBridge.exposeInMainWorld('devkitKnowledge', {
  request: (action, payload) => ipcRenderer.invoke('devkit:knowledge', action, payload),
});
contextBridge.exposeInMainWorld('devkitDevelopmentDocs', {
  request: (action, payload) => ipcRenderer.invoke('devkit:dev-docs', action, payload),
});
contextBridge.exposeInMainWorld('devkitProjectTodos', {
  request: (action, payload) => ipcRenderer.invoke('devkit:project-todos', action, payload),
});
contextBridge.exposeInMainWorld('devkitNginx', {
  request: (action, payload) => ipcRenderer.invoke('devkit:nginx', action, payload),
});
contextBridge.exposeInMainWorld('devkitJar', {
  request: (action, payload) => ipcRenderer.invoke('devkit:jar', action, payload),
});
contextBridge.exposeInMainWorld('devkitMonitor', {
  request: (action, payload) => ipcRenderer.invoke('devkit:monitor', action, payload),
});
contextBridge.exposeInMainWorld('devkitLogs', {
  request: (action, payload) => ipcRenderer.invoke('devkit:logs', action, payload),
});
contextBridge.exposeInMainWorld('devkitHttp', {
  request: (action, payload) => ipcRenderer.invoke('devkit:http', action, payload),
});
contextBridge.exposeInMainWorld('devkitOps', {
  request: (module, action, value) => ipcRenderer.invoke('devkit:ops', module, action, value),
});
