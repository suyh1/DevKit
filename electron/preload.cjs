const { contextBridge, ipcRenderer } = require('electron');

if (process.platform === 'darwin') {
  ipcRenderer.on('devkit:native-fullscreen', (_event, full) => {
    window.dispatchEvent(new Event(full ? 'devkit:entered-fullscreen' : 'devkit:left-fullscreen'));
  });
}

async function desktopRequest(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result?.error) throw new Error(result.error);
  return result?.data;
}

contextBridge.exposeInMainWorld('devkitDesktop', {
  platform: process.platform,
  captureShortcut: value => {
    if (typeof value==='boolean' && !navigator.userActivation.isActive) throw Error('请点击快捷键开关。');
    return desktopRequest('devkit:capture-shortcut',value);
  },
  onCaptured: listener => {
    const handler=(_,result)=>listener(result);
    ipcRenderer.on('devkit:shortcut-result',handler);
    return ()=>ipcRenderer.removeListener('devkit:shortcut-result',handler);
  },
  pinImage: bytes => {
    if(!navigator.userActivation.isActive) throw Error('请点击贴图。');
    return desktopRequest('devkit:pin-image',bytes);
  },
  captureRegion: async mode => {
    if (!navigator.userActivation.isActive) throw Error('请点击截图按钮后框选。');
    return desktopRequest('devkit:capture-region',mode);
  },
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
contextBridge.exposeInMainWorld('devkitFileShares', {
  request: (action, payload) => ipcRenderer.invoke('devkit:file-shares', action, payload),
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
