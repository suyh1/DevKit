import {logHistory} from './log-history.mjs';
import { decodeLogText } from './log-text.mjs';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { jarPaths } from './jar-manager.mjs';
import { redactLogResult } from './log-redaction.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const sourceId = (kind, id, filename) => digest(`${kind}\0${id}\0${filename}`);
const fail = message => { throw new Error(message); };

// File cursors are byte offsets. Verify the bytes before the offset to detect copy-truncate
// and same-size rewrites, and leave a split UTF-8 character for the next read.
export async function readLogFile(filename, cursor, { initial = 128 * 1024, chunk = 64 * 1024 } = {}) {
  const handle = await open(filename, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NONBLOCK));
  try {
    const info = await handle.stat(); if (!info.isFile()) fail('日志目标不是普通文件。');
    const identity = `${info.dev}:${info.ino}:${info.birthtimeMs}`;
    let reset = !cursor || cursor.kind !== 'file' || cursor.identity !== identity || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0 || cursor.offset > info.size;
    if (!reset) {
      const check = Buffer.alloc(Math.min(64, cursor.offset));
      const read = await handle.read(check, 0, check.length, cursor.offset - check.length);
      reset = digest(check.subarray(0, read.bytesRead)) !== cursor.anchor;
      if (!reset && info.size === cursor.offset && read.bytesRead === check.length) {
        return { text: '', cursor: { kind: 'file', identity, offset: info.size, encoding: cursor.encoding === 'gb18030' ? 'gb18030' : undefined, anchor: cursor.anchor },
          reset: false, truncated: false, startsMidline: info.size > 0 && check.at(-1) !== 10, size: info.size, more: false, checkedAt: new Date().toISOString() };
      }
    }
    let offset = reset ? Math.max(0, info.size - initial) : cursor.offset;
    const truncated = reset && offset > 0;
    const previousByte = Buffer.alloc(1);
    const startsMidline = !reset && offset > 0 && ((await handle.read(previousByte, 0, 1, offset - 1)).bytesRead !== 1 || previousByte[0] !== 10);
    const buffer = Buffer.alloc(Math.min(reset ? initial : chunk, Math.max(0, info.size - offset)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    let end = bytesRead;

    // A leading byte announces 2–4 bytes. Do not consume an incomplete final sequence.
    if (end && (reset || cursor.encoding !== 'gb18030')) {
      let start = end - 1; while (start > 0 && (buffer[start] & 0xc0) === 0x80) start--;
      const byte = buffer[start], expected = byte >= 0xf0 && byte <= 0xf4 ? 4 : byte >= 0xe0 && byte <= 0xef ? 3 : byte >= 0xc2 && byte <= 0xdf ? 2 : 1;
      if (expected > end - start) end = start;
    }
    let bytes = buffer.subarray(0, end);
    let encoding = !reset ? cursor.encoding : undefined;
    let text;
    if (process.platform === 'win32' && (encoding === 'gb18030' || bytes.toString('utf8').includes('�'))) {
      const legacy = new TextDecoder('gb18030', { fatal: true });
      for (let final = bytesRead; final >= Math.max(0, bytesRead - 3); final--) {
        try {
          text = legacy.decode(buffer.subarray(0, final));
          encoding = 'gb18030'; end = final; bytes = buffer.subarray(0, end);
          break;
        } catch { /* Leave a partial character for the next batch. */ }
      }
    }
    if (truncated) { const newline = bytes.indexOf(10); bytes = newline < 0 ? Buffer.alloc(0) : bytes.subarray(newline + 1); text = undefined; }
    offset += end;
    const anchor = Buffer.alloc(Math.min(64, offset)), checked = await handle.read(anchor, 0, anchor.length, offset - anchor.length);
    return { text: text ?? decodeLogText(bytes, encoding === 'gb18030'), cursor: { kind: 'file', identity, offset, encoding, anchor: digest(anchor.subarray(0, checked.bytesRead)) }, reset, truncated, startsMidline, size: info.size, more: info.size > offset, checkedAt: new Date().toISOString() };
  } finally { await handle.close(); }
}

export function incidentExcerpt(result, at) {
  const center = Date.parse(at);
  if (!Number.isFinite(center)) fail('故障时间无效。');
  let include = false, length = 0, limited = false;
  const lines = [];
  for (const line of result.text.split('\n')) {
    const timestamp = /^\[?(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d{1,9})?(?:Z|[+-]\d\d:?\d\d)?)/.exec(line);
    if (timestamp) {
      const time = Date.parse(timestamp[1].replace(' ', 'T').replace(',', '.'));
      include = Number.isFinite(time) && Math.abs(time - center) <= 300000;
    }
    if (include) {
      if (length + line.length > 128 * 1024) { limited = true; break; }
      lines.push(line); length += line.length + 1;
    }
  }
  return { text: lines.join('\n'), incidentAt: at, truncated: result.truncated || limited, checkedAt: result.checkedAt };
}

export function createLogCenter({ jar, nginx, lan }) {
  const history=logHistory();
  const clientId = randomUUID();
  const active = { local: 0, remote: 0 };
  // A hint narrows the scan to a candidate instance only. Permissions,
  // membership and the path from its live configuration remain mandatory.
  const hints = new Map();
  async function discover(access = {}, wanted) {
    const sources = [], warnings = [];
    if (access.jar !== false) {
      try {
        const state = await (await jar?.())?.request('get', {}, { allowEdit: false, allowControl: false });
        for (const item of state?.instances || []) {
          if (item.logMode === 'silent') continue;
          const console = item.logMode === 'console', filename = console ? '' : jarPaths(item).logPath;
          sources.push({ id: sourceId('jar', item.id, filename), kind: 'jar', instanceId: item.id, name: `${item.name} · ${console ? '控制台输出' : '文件日志'}`, path: filename, mode: console ? 'console' : 'file' });
        }
      } catch (error) { warnings.push(`服务日志来源读取失败：${error.message}`); }
    }
    const remaining = wanted?.filter(id => !sources.some(source => source.id === id));
    if (access.nginx !== false && (!remaining || remaining.length)) {
      const candidates = remaining?.every(id => hints.has(id)) ? new Set(remaining.map(id => hints.get(id))) : null;
      try {
        const manager = await nginx?.(), state = await manager?.request('get');
        for (const item of state?.instances || []) {
          if (sources.length >= 300) break;
          if (candidates && !candidates.has(item.id)) continue;
          try {
            const scan = await manager.request('inspect', { id: item.id }, { allowExecution: false });
            warnings.push(...scan.warnings.map(value => `${item.name}：${value}`));
            for (const log of scan.logs) {
              if (sources.length >= 300) break;
              const id = sourceId('nginx', item.id, log.path);
              if (hints.size >= 600) hints.delete(hints.keys().next().value);
              hints.set(id, item.id);
              sources.push({ id, kind: 'nginx', instanceId: item.id, name: `${item.name} · ${log.kinds.join(' / ')}`, path: log.path, mode: 'file' });
            }
          } catch (error) { warnings.push(`${item.name}：${error.message}`); }
        }
      } catch (error) { warnings.push(`Nginx 来源读取失败：${error.message}`); }
    }
    if (sources.length >= 300) warnings.push('来源列表最多显示 300 项，请在原模块整理实例配置。');
    return { sources: sources.slice(0, 300), warnings: [...new Set(warnings)].slice(0, 30) };
  }
  async function read(source, cursor, exporting = false) {
    if (source.mode === 'file') return readLogFile(source.path, exporting ? null : cursor, exporting ? { initial: 1024 * 1024 } : {});
    let result, text = '', count = 0, startsMidline = false, reset = false, truncated = false;
    do {
      result = await (await jar()).request('console-read', { id: source.instanceId, clientId, cursor: cursor?.offset, generation: cursor?.identity }, { allowEdit: false, allowControl: false });
      if (!result.available) return { text: '', cursor: null, reset: true, truncated: false, available: false, checkedAt: new Date().toISOString() };
      if (!count || result.reset) { text = ''; ({ startsMidline, reset, truncated } = result); }
      text += result.text; cursor = { kind: 'console', identity: result.generation, offset: result.cursor };
      count++;
    } while (exporting && result.cursor < result.end && count < 16);
    return { text, cursor, reset, truncated, startsMidline, available: true, more: result.cursor < result.end, checkedAt: new Date().toISOString() };
  }
  return {
    releaseHistory:history.release,
    async request(action, payload = {}, access = { raw: true }, session) {
      if (!['sources', 'read', 'export'].includes(action)) fail('未知日志中心操作。');
      if(action==='read'&&payload.history?.op==='cancel')return history.cancel(payload.history.ticket,session);
      const remote = action === 'sources' ? !!payload.hostId : Array.isArray(payload.sources) && payload.sources.some(item => typeof item?.id === 'string' && item.id.includes(':'));
      const lane = remote ? 'remote' : 'local';
      if (active[lane] >= 4) throw Object.assign(new Error('日志读取繁忙，请稍后重试。'), { status: 429 });
      active[lane]++;
      try {
      if (action === 'export' && access.export === false) fail('未授予日志导出权限。');
      const coordinator = payload.scope === 'local' ? undefined : lan?.();
      const hosts = (coordinator?.logTargets() || []).filter(host => host.modules.jar && access.jar !== false || host.modules.nginx && access.nginx !== false);
      if (action === 'sources') {
        if (payload.hostId) {
          const host = hosts.find(item => item.id === payload.hostId);
          if (!host) fail('日志来源主机已移除。');
          const result = await coordinator.logs(host.id, action, {}, access, session);
          return { warnings: result.warnings, sources: result.sources.map(source => ({
            ...source, id: `${host.id}:${source.id}`, instanceId: `${host.id}:${source.instanceId}`, hostId: host.id, hostName: host.name,
          })) };
        }
        const local = await discover(access);
        return payload.scope === 'inventory-local' ? { ...local, hosts } : local;
      }
      const requested = payload.sources;
      if (!Array.isArray(requested) || requested.length < 1 || requested.length > 4 || requested.some(item => !item || typeof item.id !== 'string' || !/^(?:[a-f0-9-]{36}:)?[a-f0-9]{64}$/.test(item.id)) || new Set(requested.map(item => item.id)).size !== requested.length) fail('每次请选择 1–4 个不同的已登记日志来源。');
      const localIds = requested.map(item => item.id).filter(id => !id.includes(':'));
      const catalog = localIds.length ? await discover(access, localIds) : { sources: [] };
      if(payload.history!==undefined){
        if(requested.length!==1||remote||payload.scope==='local'||payload.path!==undefined||requested[0].path!==undefined)fail('仅支持一个已登记的本机文件来源。');
        const source=catalog.sources.find(s=>s.id===requested[0].id);
        const result=await history.request(source,payload.history,session,access.ensureCurrent,action==='export');
        return {history:result};
      }
      const authorizeDisplay = action === 'export' && payload.authorizeDisplay === true;
      if (authorizeDisplay && payload.raw && access.raw !== true) fail('原始日志权限已变更，请重新加载。');
      const raw = access.raw === true && payload.raw === true;
      // A fixed bound protects the host even when several visitors track the same files.
      const batches = new Map();
      const results = await Promise.all(requested.map(async value => {
        const [hostId, id] = value.id.split(':');
        if (id) {
          try {
            if (!hosts.some(item => item.id === hostId)) fail('日志来源主机已移除。');
            if (!batches.has(hostId)) {
              const sources = requested.filter(row => row.id.startsWith(hostId + ':')).map(row => ({
                id: row.id.slice(hostId.length + 1), cursor: row.cursor,
              }));
              batches.set(hostId, coordinator.logs(hostId, action, { raw, ...(authorizeDisplay ? { authorizeDisplay: true } : {}), incidentAt: payload.incidentAt, sources }, access, session));
            }
            const result = await batches.get(hostId);
            const row = result.results.find(item => item.id === id);
            if (!row) fail('目标主机未返回当前来源。');
            if (authorizeDisplay && !row.displayAllowed) fail(row.error || '目标主机未确认显示内容的导出权限。');
            return { ...row, id: value.id };
          } catch (error) { return { id: value.id, error: error.message }; }
        }
        const source = catalog.sources.find(item => item.id === value.id);
        if (!source) return { id: value.id, error: '来源已移除、变更或未授权，请刷新来源列表。' };
        try {
          if (authorizeDisplay) {
            await access.ensureCurrent?.();
            return { id: source.id, displayAllowed: true };
          }
          if (payload.incidentAt !== undefined) {
            if (action !== 'read' || source.kind !== 'jar' || source.mode !== 'file' || typeof payload.incidentAt !== 'string' || !Number.isFinite(Date.parse(payload.incidentAt))) fail('请选择有效的应用服务文件日志与故障时间。');
            const tail = await readLogFile(source.path, null, { initial: 4 * 1024 * 1024 });
            return { id: source.id, ...incidentExcerpt(raw ? tail : redactLogResult(tail), payload.incidentAt) };
          }
          const result = await read(source, value.cursor, action === 'export');
          return { id: source.id, ...(raw ? result : redactLogResult(result)) };
        } catch (error) { return { id: source.id, error: error.code === 'ENOENT' ? '日志文件尚未生成或已被移走。' : error.message }; }
      }));
      return { results };
      } finally { active[lane]--; }
    },
  };
}
