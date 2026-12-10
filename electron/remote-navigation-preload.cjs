const { ipcRenderer } = require('electron');

if (process.isMainFrame) {
  window.navigation.addEventListener('navigate', event => {
    const { destination, navigationType } = event;
    if (!event.isTrusted || !event.canIntercept || destination.sameDocument || event.formData || event.downloadRequest !== null) return;
    // Chromium can check beforeunload before Electron reports the destination.
    ipcRenderer.sendSync('devkit:remote-navigation', destination.url, navigationType, destination.index);
  });
}
