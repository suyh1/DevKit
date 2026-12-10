const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('devkitMessage', {
  get: () => ipcRenderer.invoke('devkit:message:get'),
  answer: allow => ipcRenderer.send('devkit:message:answer', allow === true),
});
