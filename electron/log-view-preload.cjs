const { contextBridge, ipcRenderer } = require('electron');

// The owner and source are bound in main. No source selector, raw flag or export IPC.
contextBridge.exposeInMainWorld('devkitLogView', {
  source: () => ipcRenderer.invoke('devkit:log-view', 'source'),
  read: cursor => ipcRenderer.invoke('devkit:log-view', 'read', cursor),
});
