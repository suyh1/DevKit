import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

// Only expose the browser input channel after the saved target sends an RFB greeting.
export async function openVncDisplay(target, signal) {
  const socket = createConnection({ host: target.address, port: target.port, signal });
  const timeout = setTimeout(() => socket.destroy(new Error('等待 VNC 服务响应超时')), 12000);
  try {
    socket.setNoDelay(true);
    const reader = socket[Symbol.asyncIterator]();
    let prefix = Buffer.alloc(0);
    while (prefix.length < 12) {
      const chunk = await reader.next();
      if (chunk.done) throw new Error('服务在握手前断开');
      prefix = Buffer.concat([prefix, chunk.value]);
    }
    if (!/^RFB \d{3}\.\d{3}\n$/.test(prefix.toString('latin1', 0, 12))) throw new Error('目标端口未返回 VNC 协议标识');
    return { socket, async *display() {
      yield prefix;
      yield* reader;
    } };
  } catch (error) {
    socket.destroy();
    if (signal.aborted) throw error;
    throw Object.assign(new Error(`共享主机无法连接 VNC 服务（TCP ${target.port}）：${error.code || error.message}`), { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}

// A pull-based desktop IPC channel. The socket's high-water mark bounds unread frames.
export function createVncSockets(find, store, plugins) {
  const sessions = new Map();
  function close(id) {
    const entry = sessions.get(id);
    sessions.delete(id);
    clearTimeout(entry?.expiry);
    entry?.socket?.destroy();
    return entry?.release?.();
  }
  async function request(action, value) {
    if (action === 'vnc-open') {
      const host = find(value?.id);
      if (host?.mode !== 'vnc') throw new Error('请选择已保存的 VNC 会话。');
      if (sessions.size >= 8) throw new Error('最多同时打开 8 个 VNC 会话。');
      const id = randomUUID(), entry = { host };
      sessions.set(id, entry);
      let timeout;
      try {
        entry.release = await acquireWorkspaceLease('remote-desktop', plugins);
        if (!sessions.has(id)) throw new Error('VNC 会话已关闭。');
        const socket = entry.socket = createConnection({ host: host.address, port: host.port });
        timeout = setTimeout(() => socket.destroy(new Error('VNC 连接超时。')), 12000);
        socket.on('error', () => {});
        socket.once('close', () => {
          if (sessions.get(id) !== entry) return;
          close(id);
          // An authentication failure can arrive with FIN. Release the socket
          // and plugin now, but let the renderer clear the rejected credential
          // once, until its vnc-close IPC arrives. No new reads or writes.
          if (entry.usedSavedPassword) {
            const expiry = setTimeout(() => sessions.delete(id), 10_000).unref();
            sessions.set(id, { host, expiry });
          }
        });
        await Promise.race([once(socket, 'connect'), once(socket, 'close').then(() => { throw new Error('VNC 连接已关闭。'); })]);
        socket.setNoDelay(true);
        entry.reader = socket[Symbol.asyncIterator]();
        return { id };
      } catch (error) {
        sessions.delete(id);
        entry.socket?.destroy();
        await entry.release?.();
        if (!entry.release) throw error;
        throw new Error('无法连接 VNC 服务，请检查主机与端口。' + (error.code || error.message));
      } finally { clearTimeout(timeout); }
    }
    const id = value?.id, entry = sessions.get(id);
    if (action === 'vnc-close') { await close(id); return; }
    if (entry?.expiry && action === 'vnc-password-save' && value.password === '') {
      close(id);
      return store.setVncPassword(entry.host, '');
    }
    if (!entry?.reader) throw new Error('VNC 会话已关闭。');
    if (action === 'vnc-password-read') {
      const current = find(entry.host.id);
      if (current?.mode !== 'vnc' || current.secret !== entry.host.secret) throw new Error('VNC 主机或凭据已变更。');
      const password = await store.password(current);
      entry.usedSavedPassword = !!password;
      return password;
    }
    if (action === 'vnc-password-save') return store.setVncPassword(entry.host, value.password);
    if (action === 'vnc-read') {
      if (entry.reading) throw new Error('显示通道正在读取。');
      entry.reading = true;
      try {
        const chunk = await entry.reader.next();
        if (chunk.done) { await close(id); return null; }
        const bytes = chunk.value;
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      } finally { entry.reading = false; }
    }
    if (action === 'vnc-write') {
      const raw = value?.data;
      const bytes = raw instanceof ArrayBuffer ? Buffer.from(raw)
        : ArrayBuffer.isView(raw) ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength) : null;
      if (bytes && bytes.byteLength <= 65536 && entry.socket.writable) {
        if (entry.socket.writableLength >= 262144) {
          const wait = new AbortController();
          const timer = setTimeout(() => wait.abort(), 5000);
          try {
            await Promise.race([
              once(entry.socket, 'drain', { signal: wait.signal }),
              once(entry.socket, 'close', { signal: wait.signal }).then(() => { throw new Error('VNC 会话已关闭。'); }),
            ]);
          } catch (error) {
            if (wait.signal.aborted) throw new Error('VNC 输入通道繁忙，请重试。');
            throw error;
          } finally { clearTimeout(timer); wait.abort(); }
        }
        if (!entry.socket.writable) throw new Error('VNC 输入通道不可用。');
        await new Promise((resolve, reject) => entry.socket.write(bytes, error => error ? reject(error) : resolve()));
        return true;
      }
    }
    throw new Error('VNC 输入通道不可用。');
  }
  return { request, close() { return Promise.all(Array.from(sessions.keys(), close)); }, invalidate() {
    for (const [id, { host }] of sessions) if (find(host.id)?.mode !== 'vnc') close(id);
  } };
}
