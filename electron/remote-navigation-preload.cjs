const { ipcRenderer } = require('electron');

if (process.isMainFrame) {
  window.navigation.addEventListener('navigate', event => {
    const { destination, navigationType } = event;
    if (!event.isTrusted || !event.canIntercept || destination.sameDocument || event.formData || event.downloadRequest !== null) return;
    // Chromium can check beforeunload before Electron reports the destination.
    const record = ['devkit:remote-navigation', destination.url, navigationType, destination.index];
    const id = ipcRenderer.sendSync(...record);
    // A page can cancel the approved navigation before Electron emits
    // any load events. Retract only this attempt, never a newer one.
    if (Number.isSafeInteger(id)) {
      event.signal.addEventListener('abort', () => ipcRenderer.sendSync(...record, id), { once: true });
    }
  });
}
