// Observe registrations in the smoke process only. A WebContents override can
// then delegate unrelated calls to the application's real, guarded IPC route.
const { ipcMain, dialog } = require('electron');
const { randomUUID } = require('node:crypto');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const handlers = new Map();
const register = ipcMain.handle;
ipcMain.handle = function (channel, handler) {
  register.call(this, channel, handler);
  handlers.set(channel, handler);
};

exports.interruptWorkspace = (contents, id, message, failed, onlyAction) => {
  const channels = ['devkit:' + id, 'devkit:ops', 'devkit:collab'].filter(channel => handlers.has(channel));
  for (const channel of channels) {
    contents.ipc.handle(channel, (event, ...args) => {
      const [module, action] = channel === 'devkit:' + id ? [id, args[0]] : args;
      if (module !== id || (onlyAction && action !== onlyAction)) return handlers.get(channel)(event, ...args);
      failed.push(action);
      return { error: message };
    });
  }
  return () => channels.forEach(channel => contents.ipc.removeHandler(channel));
};

// Read the exact receipt returned by the real save IPC, including cancellation
// and errors. A prior toast or a file that happens to exist is never a receipt.
exports.saveCase = async (window, name, perform, outcome = 'saved') => {
  const contents = window.webContents;
  const channel = 'devkit:save-text';
  const original = dialog.showSaveDialog;
  const directory = path.join(process.env.DEVKIT_DEV_SESSION || process.env.DEVKIT_TEST_OUTPUT, name + '-' + randomUUID());
  await mkdir(directory);
  let file, timer, receipt;
  const finished = Promise.withResolvers();
  try {
    dialog.showSaveDialog = async (_parent, options) => {
      file = path.join(directory, path.basename(options.defaultPath));
      if (outcome === 'slow') await new Promise(resolve => setTimeout(resolve, 150));
      if (outcome === 'cancel') return { canceled: true };
      if (outcome === 'denied') await mkdir(file); // a directory cannot be replaced with the exported file
      return { canceled: false, filePath: file };
    };
    contents.ipc.handle(channel, async (event, value) => {
      try {
        receipt = await handlers.get(channel)(event, value);
        finished.resolve();
        return receipt;
      } catch (error) { finished.reject(error); throw error; }
    });
    await perform();
    await Promise.race([finished.promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('未收到保存回执')), 8000);
    })]);
    assert.ok(file);
    if (outcome === 'cancel') assert.equal(receipt.data, '已取消保存');
    else if (outcome === 'denied') assert.match(receipt.error, /无法保存文件/);
    else assert.equal(receipt.data, '已保存：' + file);
    return file;
  } catch (error) {
    throw new Error('保存检查失败 ' + JSON.stringify({ name, file, receipt }), { cause: error });
  } finally {
    clearTimeout(timer);
    contents.ipc.removeHandler(channel);
    dialog.showSaveDialog = original;
  }
};
