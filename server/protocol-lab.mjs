import net from 'node:net';
import dgram from 'node:dgram';
import path from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { atomicJsonUpdates } from './atomic-file.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_FRAMES = 300;

function crc16Modbus(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
  }
  return crc & 0xffff;
}

function hexToBuffer(text) {
  const clean = String(text || '').replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  if (!clean || clean.length % 2 !== 0) throw fail('十六进制报文必须为偶数位 HEX 字符。');
  return Buffer.from(clean, 'hex');
}

function bufferToHex(buf) {
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

export function decodeFrameWithSpec(buf, specFields) {
  if (!Array.isArray(specFields) || !specFields.length || !buf.length) return [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = [];
  let offset = 0;
  for (const field of specFields) {
    if (offset >= buf.length) break;
    const name = String(field.name || `f${out.length}`);
    const type = String(field.type || 'u8');
    const rem = buf.length - offset;
    if (type === 'u8' || type === 'i8' || type === 'bits') {
      const val = type === 'i8' ? view.getInt8(offset) : buf[offset];
      const note = type === 'bits' && Array.isArray(field.bits)
        ? field.bits.map((b, i) => `${b}=${(buf[offset] >> i) & 1}`).join(', ')
        : '';
      out.push({ name, offset, value: note || String(val), hex: bufferToHex(buf.subarray(offset, offset + 1)) });
      offset += 1;
    } else if (['u16be', 'u16le', 'i16be', 'i16le', 'crc16-modbus'].includes(type)) {
      if (rem < 2) break;
      const le = type.endsWith('le') || type === 'crc16-modbus';
      const val = type.startsWith('i') ? view.getInt16(offset, le) : view.getUint16(offset, le);
      let display = String(val);
      if (type === 'crc16-modbus') {
        const calc = crc16Modbus(buf.subarray(0, offset));
        display = `0x${val.toString(16).padStart(4, '0').toUpperCase()} (${calc === val ? 'OK' : `期望 0x${calc.toString(16).padStart(4, '0').toUpperCase()}`})`;
      }
      out.push({ name, offset, value: display, hex: bufferToHex(buf.subarray(offset, offset + 2)) });
      offset += 2;
    } else if (['u32be', 'u32le', 'i32be', 'i32le', 'f32be', 'f32le'].includes(type)) {
      if (rem < 4) break;
      const le = type.endsWith('le');
      const val = type.startsWith('f') ? view.getFloat32(offset, le).toPrecision(6) : type.startsWith('i') ? String(view.getInt32(offset, le)) : String(view.getUint32(offset, le));
      out.push({ name, offset, value: val, hex: bufferToHex(buf.subarray(offset, offset + 4)) });
      offset += 4;
    } else {
      const len = Math.min(rem, Math.max(1, Number(field.length) || rem));
      const slice = buf.subarray(offset, offset + len);
      const value = type === 'utf8' || type === 'ascii' ? slice.toString('utf8') : bufferToHex(slice);
      out.push({ name, offset, value, hex: bufferToHex(slice.subarray(0, 12)) });
      offset += len;
    }
  }
  return out;
}

export async function createProtocolLab(directory, plugins) {
  const folder = path.join(directory, 'protocol-lab');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });

  const state = {
    profiles: [],
    specs: [
      {
        id: 'builtin-modbus',
        name: 'Modbus RTU 读寄存器帧',
        fields: [
          { name: 'slave', type: 'u8' },
          { name: 'func', type: 'u8' },
          { name: 'addr', type: 'u16be' },
          { name: 'qty', type: 'u16be' },
          { name: 'crc16', type: 'crc16-modbus' },
        ],
      },
    ],
  };

  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.profiles)) state.profiles = parsed.profiles;
    if (Object.hasOwn(parsed, 'specs')) {
      if (!Array.isArray(parsed.specs)) throw new Error('帧模板配置格式无效，请检查 protocol-lab/state.json。');
      state.specs = parsed.specs;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const sessions = new Map(); // profileId -> { status, error, peers, send, close, frames }
  const framesByProfile = new Map();

  const updates = atomicJsonUpdates(file, state);

  function getFrames(profileId) {
    if (!framesByProfile.has(profileId)) framesByProfile.set(profileId, []);
    return framesByProfile.get(profileId);
  }

  function findSpecFields(profile) {
    const spec = state.specs.find((s) => s.id === profile.specId);
    return spec?.fields || [];
  }

  function pushFrame(opened, dir, payloadBuf, peer = '') {
    // A live socket outlasts committed changes to its rules and frame layout.
    const profile = state.profiles.find(row => row.id === opened.id);
    if (!profile) return;
    const list = getFrames(profile.id);
    const buf = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), 'utf8');
    const hex = bufferToHex(buf.subarray(0, 2048));
    const text = buf.subarray(0, 4096).toString('utf8');
    const decoded = decodeFrameWithSpec(buf, findSpecFields(profile));
    const entry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      dir,
      peer,
      bytes: buf.length,
      truncated: buf.length > 2048,
      hex,
      text,
      decoded,
    };
    list.unshift(entry);
    if (list.length > MAX_FRAMES) list.length = MAX_FRAMES;

    // Evaluate non-HTTP auto-reply rules on incoming RX frames
    if (dir === 'rx' && Array.isArray(profile.autoReplies)) {
      const active = sessions.get(profile.id);
      if (active?.send) {
        for (const rule of profile.autoReplies) {
          const needle = String(rule.match || '').trim();
          if (!rule.enabled || !needle) continue;
          const value = rule.matchMode === 'hex' ? needle.replace(/0x|\s+/gi, '').toUpperCase() : needle;
          const matched = value && (rule.matchMode === 'hex' ? hex.replace(/\s+/g, '').includes(value) : text.includes(value));
          if (!matched) continue;
          const wait = Math.max(0, Math.min(10_000, Number(rule.delayMs) || 0));
          setTimeout(() => {
            const cur = sessions.get(profile.id);
            if (cur !== active || cur.status !== 'connected') return;
            try {
              const replyBuf = rule.replyMode === 'hex' ? hexToBuffer(rule.reply) : Buffer.from(String(rule.reply || ''), 'utf8');
              void Promise.resolve(cur.send(replyBuf, peer, rule.replyMode)).catch(() => {});
            } catch { /* ignore invalid reply rule */ }
          }, wait);
          break;
        }
      }
    }
    return entry;
  }

  function profileStatus(p) {
    const active = sessions.get(p.id);
    return {
      ...p,
      port: active?.boundPort || p.port,
      status: active?.status || 'disconnected',
      error: active?.error || '',
      peers: active?.peers || 0,
      frameCount: getFrames(p.id).length,
    };
  }

  const connecting = new Map();
  async function closeProfile(id) {
    const active = sessions.get(id);
    if (!active) return;
    sessions.delete(id);
    try { await active.close(); } catch { /* ignore */ }
    await active.release?.();
  }

  async function disconnectProfile(id) {
    await connecting.get(id)?.catch(() => {});
    await closeProfile(id);
  }

  async function connectProfile(profile) {
    await closeProfile(profile.id);
    const release = await acquireWorkspaceLease('protocol-lab', plugins);
    try {
      await openProfile(profile, release);
      sessions.get(profile.id).release = release;
    } catch (error) {
      await closeProfile(profile.id);
      await release();
      throw error;
    }
  }

  async function openProfile(profile, release) {
    const kind = profile.protocol;

    if (kind === 'ws') {
      const url = String(profile.url || '').trim();
      if (!/^wss?:\/\//i.test(url)) throw fail('WebSocket 地址必须以 ws:// 或 wss:// 开头。');
      const ws = new WebSocket(url);
      const entry = {
        status: 'connecting', error: '', peers: 1,
        async send(buf, _peer, mode) {
          if (ws.readyState !== WebSocket.OPEN) throw fail('WebSocket 尚未建立连接。');
          ws.send(mode === 'hex' ? buf : buf.toString('utf8'));
          pushFrame(profile, 'tx', buf, url);
        },
        async close() { try { ws.close(); } catch { /* ignore */ } },
      };
      sessions.set(profile.id, entry);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { try { ws.close(); } catch {} reject(fail('WebSocket 连接超时。', 504)); }, 8000);
        ws.addEventListener('open', () => { clearTimeout(timer); entry.status = 'connected'; resolve(); }, { once: true });
        ws.addEventListener('error', () => { clearTimeout(timer); entry.status = 'error'; entry.error = 'WebSocket 连接失败'; reject(fail('WebSocket 连接失败。', 502)); }, { once: true });
      });
      ws.addEventListener('message', async (ev) => {
        let buf;
        if (typeof ev.data === 'string') buf = Buffer.from(ev.data, 'utf8');
        else if (ev.data instanceof ArrayBuffer) buf = Buffer.from(ev.data);
        else if (ev.data?.arrayBuffer) buf = Buffer.from(await ev.data.arrayBuffer());
        else buf = Buffer.from(String(ev.data), 'utf8');
        pushFrame(profile, 'rx', buf, url);
      });
      ws.addEventListener('error', () => { entry.status = 'error'; entry.error = 'WebSocket 通信失败'; entry.peers = 0; });
      ws.addEventListener('close', () => { if (entry.status !== 'error') entry.status = 'disconnected'; entry.peers = 0; void release(); });
      return;
    }

    if (kind === 'sse') {
      const url = String(profile.url || '').trim();
      if (!/^https?:\/\//i.test(url)) throw fail('SSE 地址必须以 http:// 或 https:// 开头。');
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(fail('SSE 连接超时。', 504)), 8000);
      const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: ac.signal })
        .finally(() => clearTimeout(timer));
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw fail(`SSE 连接失败（HTTP ${res.status}）`, 502);
      }
      const entry = {
        status: 'connected', error: '', peers: 1,
        async send() { throw fail('SSE 为单向事件流，不支持客户端发送帧。'); },
        async close() { ac.abort(); },
      };
      sessions.set(profile.id, entry);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const blocks = buf.split(/\r?\n\r?\n/);
            buf = blocks.pop() || '';
            for (const block of blocks) {
              if (block.trim()) pushFrame(profile, 'rx', Buffer.from(block, 'utf8'), url);
            }
          }
        } catch (err) {
          if (!ac.signal.aborted) entry.error = err.message;
        } finally {
          entry.status = 'disconnected';
          entry.peers = 0;
          void release();
        }
      })();
      return;
    }

    if (kind === 'tcp-client') {
      const host = profile.host || '127.0.0.1';
      const port = Number(profile.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('请填写有效的 TCP 端口。');
      const sock = net.createConnection({ host, port });
      const entry = {
        status: 'connecting', error: '', peers: 1,
        async send(buf) {
          if (sock.destroyed) throw fail('TCP 连接已断开。');
          sock.write(buf);
          pushFrame(profile, 'tx', buf, `${host}:${port}`);
        },
        async close() { sock.destroy(); },
      };
      sessions.set(profile.id, entry);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { sock.destroy(); reject(fail(`TCP 连接 ${host}:${port} 超时。`, 504)); }, 8000);
        sock.once('connect', () => { clearTimeout(timer); entry.status = 'connected'; resolve(); });
        sock.on('error', (err) => { clearTimeout(timer); entry.status = 'error'; entry.error = err.message; reject(fail(`TCP 连接失败：${err.message}`, 502)); });
      });
      sock.on('data', (chunk) => pushFrame(profile, 'rx', chunk, `${host}:${port}`));
      sock.once('close', () => { if (entry.status !== 'error') entry.status = 'disconnected'; entry.peers = 0; void release(); });
      return;
    }

    if (kind === 'tcp-server') {
      const host = profile.host === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
      const port = Number(profile.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw fail('请填写有效的 TCP 监听端口（0–65535）。');
      const clients = new Map();
      const srv = net.createServer((sock) => {
        const peer = `${sock.remoteAddress}:${sock.remotePort}`;
        clients.set(peer, sock);
        entry.peers = clients.size;
        sock.on('data', (chunk) => pushFrame(profile, 'rx', chunk, peer));
        sock.once('close', () => { clients.delete(peer); entry.peers = clients.size; });
        sock.on('error', () => { clients.delete(peer); entry.peers = clients.size; sock.destroy(); });
      });
      const entry = {
        status: 'connecting', error: '', peers: 0, boundPort: 0,
        async send(buf, targetPeer) {
          const targets = targetPeer && clients.has(targetPeer) ? [[targetPeer, clients.get(targetPeer)]] : [...clients.entries()];
          if (!targets.length) throw fail('当前没有已接入的 TCP 客户端。');
          for (const [peer, sock] of targets) {
            if (!sock.destroyed) sock.write(buf);
            pushFrame(profile, 'tx', buf, peer);
          }
        },
        async close() {
          for (const s of clients.values()) s.destroy();
          clients.clear();
          await new Promise((r) => srv.close(() => r()));
        },
      };
      sessions.set(profile.id, entry);
      srv.once('close', release);
      await new Promise((resolve, reject) => {
        srv.on('error', (err) => { entry.status = 'error'; entry.error = err.message; reject(fail(`TCP 服务端启动失败：${err.message}`, 409)); });
        srv.listen(port, host, () => {
          entry.status = 'connected';
          entry.boundPort = srv.address().port;
          resolve();
        });
      });
      return;
    }

    if (kind === 'udp') {
      const host = profile.host || '127.0.0.1';
      const port = Number(profile.port);
      const localPort = Number(profile.localPort) || 0;
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('请填写有效的 UDP 目标端口。');
      const sock = dgram.createSocket('udp4');
      const peers = new Map();
      const entry = {
        status: 'connecting', error: '', peers: 1,
        async send(buf, peer) {
          const target = peers.get(peer) ?? { address: host, port };
          await new Promise((resolve, reject) => sock.send(buf, target.port, target.address, (err) => (err ? reject(err) : resolve())));
          pushFrame(profile, 'tx', buf, `${target.address}:${target.port}`);
        },
        async close() { try { sock.close(); } catch { /* ignore */ } },
      };
      sessions.set(profile.id, entry);
      await new Promise((resolve, reject) => {
        sock.on('error', (err) => { entry.status = 'error'; entry.error = err.message; reject(fail(`UDP 绑定失败：${err.message}`, 502)); });
        sock.bind(localPort, () => { entry.status = 'connected'; resolve(); });
      });
      sock.on('message', (msg, info) => {
        const peer = `${info.address}:${info.port}`;
        if (peers.size >= MAX_FRAMES) peers.delete(peers.keys().next().value);
        peers.set(peer, info);
        pushFrame(profile, 'rx', msg, peer);
      });
      sock.once('close', () => { if (entry.status !== 'error') entry.status = 'disconnected'; entry.peers = 0; void release(); });
      return;
    }

    if (kind === 'serial') {
      const devPath = String(profile.serialPath || '').trim();
      if (!devPath) throw fail('请选择或填写串口设备路径（如 COM3、/dev/ttyUSB0 或 /dev/cu.usbserial-*）。');
      const { openProtocol } = await import('./protocol-driver-host.mjs');
      const opening = openProtocol({
        mode: 'serial', address: devPath,
        baudRate: Number(profile.baudRate) || 9600,
        dataBits: Number(profile.dataBits) || 8,
        stopBits: Number(profile.stopBits) || 1,
        parity: profile.parity || 'none',
      }, {}, plugins);
      const entry = {
        status: 'connecting', error: '', peers: 0,
        async send(buf) {
          await (await opening).send(buf);
          pushFrame(profile, 'tx', buf, devPath);
        },
        async close() { await (await opening).dispose(); },
      };
      sessions.set(profile.id, entry);
      let port;
      try { port = await opening; }
      catch (error) { entry.status = 'error'; entry.error = error.message; throw error; }
      if (sessions.get(profile.id) !== entry) {
        await port.dispose();
        throw fail('串口会话已关闭。', 409);
      }
      entry.status = 'connected';
      entry.peers = 1;
      port.stream.on('error', error => {
        entry.status = 'error'; entry.peers = 0;
        entry.error = '串口通信失败：' + error.message;
        void port.dispose();
      });
      port.stream.on('data', chunk => pushFrame(profile, 'rx', chunk, devPath));
      port.stream.once('close', () => {
        if (entry.status !== 'error') entry.status = 'disconnected';
        entry.peers = 0;
        void release();
      });
      return;
    }

    throw fail('不支持的协议类型。');
  }

  return {
    async request(action, payload = {}, access = { edit: true, connect: true }) {
      if (action === 'get') {
        return {
          profiles: state.profiles.map(profileStatus),
          specs: state.specs,
        };
      }

      if (action === 'list-serial-ports') {
        const { serialDevices } = await import('./protocol-driver-host.mjs');
        return { ports: await serialDevices(plugins) };
      }

      if (action === 'save-profile') {
        const reconfigured = await updates.update(draft => {
          if (!access.edit) throw fail('未授予协议档案编辑权限。', 403);
          const name = String(payload.name || '').trim().slice(0, 80);
          const protocol = payload.protocol;
          if (!name || !['ws', 'sse', 'tcp-client', 'tcp-server', 'udp', 'serial'].includes(protocol)) {
            throw fail('请填写端点名称并选择协议类型。');
          }
          const existing = payload.id ? draft.profiles.find((p) => p.id === payload.id) : null;
          const autoReplies = (Array.isArray(payload.autoReplies) ? payload.autoReplies : []).slice(0, 20).map((r) => ({
            id: r.id || randomUUID(),
            enabled: r.enabled !== false,
            matchMode: r.matchMode === 'hex' ? 'hex' : 'text',
            match: String(r.match || '').slice(0, 200),
            replyMode: r.replyMode === 'hex' ? 'hex' : 'text',
            reply: String(r.reply || '').slice(0, 1000),
            delayMs: Math.max(0, Math.min(10_000, Number(r.delayMs) || 0)),
          }));
          const item = {
            id: existing?.id || randomUUID(),
            name,
            protocol,
            url: String(payload.url || '').trim().slice(0, 500),
            host: String(payload.host || '127.0.0.1').trim().slice(0, 200),
            port: Number(payload.port) || 0,
            localPort: Number(payload.localPort) || 0,
            serialPath: String(payload.serialPath || '').trim().slice(0, 200),
            baudRate: Number(payload.baudRate) || 9600,
            dataBits: Number(payload.dataBits) || 8,
            stopBits: Number(payload.stopBits) || 1,
            parity: ['none', 'even', 'odd'].includes(payload.parity) ? payload.parity : 'none',
            specId: String(payload.specId || ''),
            autoReplies,
            updatedAt: new Date().toISOString(),
          };
          if (existing?.port === 0 && item.port === sessions.get(existing.id)?.boundPort) item.port = 0;
          const reconfigured = existing && [
            'protocol', 'url', 'host', 'port', 'localPort', 'serialPath', 'baudRate', 'dataBits', 'stopBits', 'parity',
          ].some(key => item[key] !== existing[key]) && (sessions.has(existing.id) || connecting.has(existing.id));
          if (reconfigured && !access.connect) throw fail('修改已连接端点的连接参数需要断开权限。', 403);
          if (existing) Object.assign(existing, item);
          else draft.profiles.unshift(item);
          return !!reconfigured;
        }, async changed => {
          if (changed) await disconnectProfile(payload.id);
          return changed;
        });
        return { profiles: state.profiles.map(profileStatus), specs: state.specs, reconfigured };
      }

      if (action === 'remove-profile') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予协议档案删除权限。', 403);
          if (!access.connect && (sessions.has(payload.id) || connecting.has(payload.id)))
            throw fail('移除已连接端点需要断开权限。', 403);
          draft.profiles = draft.profiles.filter((p) => p.id !== payload.id);
        }, async () => {
          await disconnectProfile(payload.id);
          framesByProfile.delete(payload.id);
        });
        return { profiles: state.profiles.map(profileStatus), specs: state.specs };
      }

      if (action === 'save-spec') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予帧模板编辑权限。', 403);
          const name = String(payload.name || '').trim().slice(0, 80);
          if (!name || !Array.isArray(payload.fields) || !payload.fields.length) throw fail('请填写帧模板名称与字段数组。');
          const existing = payload.id ? draft.specs.find((s) => s.id === payload.id) : null;
          const spec = { id: existing?.id || randomUUID(), name, fields: payload.fields.slice(0, 64) };
          if (existing) Object.assign(existing, spec);
          else draft.specs.unshift(spec);
        });
        return { specs: state.specs };
      }

      if (action === 'remove-spec') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予帧模板删除权限。', 403);
          draft.specs = draft.specs.filter((s) => s.id !== payload.id);
          for (const profile of draft.profiles) if (profile.specId === payload.id) profile.specId = '';
        });
        return { specs: state.specs, profiles: state.profiles.map(profileStatus) };
      }

      if (['connect', 'disconnect', 'send'].includes(action)) await updates.flush();
      if (action === 'connect') {
        if (!access.connect) throw fail('未授予实时协议连接权限。', 403);
        const profile = state.profiles.find((p) => p.id === payload.id);
        if (!profile) throw fail('未找到协议档案。', 404);
        if (connecting.has(profile.id)) throw fail('端点正在连接，请稍后重试。', 409);
        const opening = connectProfile(profile);
        connecting.set(profile.id, opening);
        try { await opening; }
        finally { connecting.delete(profile.id); }
        return { profiles: state.profiles.map(profileStatus), frames: getFrames(profile.id) };
      }

      if (action === 'disconnect') {
        if (!access.connect) throw fail('未授予断开连接权限。', 403);
        await disconnectProfile(payload.id);
        return { profiles: state.profiles.map(profileStatus) };
      }

      if (action === 'send') {
        if (!access.connect) throw fail('未授予发送协议帧权限。', 403);
        const active = sessions.get(payload.id);
        if (!active || active.status !== 'connected') throw fail('当前端点尚未建立连接。', 409);
        const mode = payload.mode === 'hex' ? 'hex' : 'text';
        const buf = mode === 'hex' ? hexToBuffer(payload.data) : Buffer.from(String(payload.data ?? ''), 'utf8');
        await active.send(buf, payload.peer, mode);
        return { frames: getFrames(payload.id) };
      }

      if (action === 'frames') {
        return {
          profile: state.profiles.find((p) => p.id === payload.id) ? profileStatus(state.profiles.find((p) => p.id === payload.id)) : null,
          frames: getFrames(payload.id),
        };
      }

      if (action === 'clear-frames') {
        if (!access.connect) throw fail('未授予清空报文流权限。', 403);
        framesByProfile.set(payload.id, []);
        return { frames: [] };
      }

      throw fail('未知的协议调试操作。', 404);
    },
    async close() {
      await updates.flush();
      for (const id of new Set([...sessions.keys(), ...connecting.keys()])) await disconnectProfile(id);
    },
  };
}
