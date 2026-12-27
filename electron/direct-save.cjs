const { basename } = require('node:path');
const { PassThrough } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { dialog } = require('electron');

const saveError = error => new Error(error?.code === 'ENOSPC'
  ? '保存位置空间不足，请清理空间或选择其他目录。'
  : '无法保存直传文件，请检查所选目录的写入权限或文件占用后重试。');

// The renderer can write only to the destination explicitly chosen in this window.
module.exports = function directSave(window) {
  const sinks = new Map();
  function cancel(key) {
    const sink = sinks.get(key);
    if (!sink) return;
    sinks.delete(key);
    clearTimeout(sink.timer);
    sink.stream.destroy(new Error('直传保存已中止。'));
  }
  function reset(key, sink) {
    clearTimeout(sink.timer);
    sink.timer = setTimeout(() => cancel(key), 120000);
  }
  function cancelAll() {
    for (const key of sinks.keys()) cancel(key);
  }
  window.webContents.on('render-process-gone', cancelAll);
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) cancelAll();
  });
  window.on('closed', cancelAll);
  return async (action, input) => {
    if (action === 'directsave') {
      if (sinks.size >= 4 || !Number.isSafeInteger(input.size) || input.size < 0) throw new Error('无法开始接收。');
      const name = String(input.name || 'download').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
      const result = await dialog.showSaveDialog(window, {
        title: '保存直传文件',
        defaultPath: ['.', '..'].includes(name) ? 'download' : name,
      });
      if (result.canceled || !result.filePath) return null;
      const { atomicFile } = await import('./server/atomic-file.mjs');
      const key = randomUUID(),
        stream = new PassThrough();
      const sink = { stream, filename: result.filePath, remaining: input.size };
      stream.on('error', (error) => {
        sink.error ??= error;
      });
      sinks.set(key, sink);
      reset(key, sink);
      const opened = Promise.withResolvers();
      sink.saved = atomicFile(result.filePath, stream, 0o600, { onOpen: opened.resolve });
      sink.saved.catch((error) => {
        sink.error = error;
        stream.destroy(saveError(error));
        opened.reject(saveError(error));
      });
      try { await opened.promise; } catch (error) { cancel(key); throw error; }
      return input.includeName === true ? {key, name:basename(result.filePath)} : key;
    }
    const sink = sinks.get(input.key);
    if (!sink) throw new Error('直传保存已结束。');
    if (action === 'directabort') {
      cancel(input.key);
      return;
    }
    if (sink.error) throw saveError(sink.error);
    reset(input.key, sink);
    if (action === 'directwrite') {
      if (!(input.bytes instanceof Uint8Array) || input.bytes.length > 524288 || input.bytes.length > sink.remaining)
        throw new Error('直传数据大小无效。');
      sink.remaining -= input.bytes.length;
      await new Promise((resolve, reject) => {
        const closed = () => reject(sink.error ? saveError(sink.error) : new Error('直传保存已中止。'));
        sink.stream.once('close', closed);
        sink.stream.write(input.bytes, (error) => {
          sink.stream.off('close', closed);
          if (error) reject(saveError(error));
          else resolve();
        });
      });
      return;
    }
    if (action !== 'directfinish' || sink.remaining) throw new Error('直传文件尚未完整接收。');
    try {
      sink.stream.end();
      await sink.saved;
      return `已保存：${sink.filename}`;
    } catch (error) {
      throw saveError(error);
    } finally {
      clearTimeout(sink.timer);
      sinks.delete(input.key);
    }
  };
};
