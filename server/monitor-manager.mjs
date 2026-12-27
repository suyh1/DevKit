import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import net from 'node:net';
import https from 'node:https';
import http from 'node:http';
import { normalizeContentRule, checkContent, monitorBodyLimit } from '../shared/monitor-content.mjs';
import { checkMissingMonitorIndex, monitorHistory } from './monitor-history.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { resolveProject } from '../shared/projects.mjs';

const fail = message => { throw new Error(message); };
const text = (value, max = 200) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f]/.test(value) ? value.trim() : fail('监控文本无效或过长。');
const number = (value, min, max) => Number.isInteger(value) && value >= min && value <= max ? value : fail(`数值范围为 ${min}–${max}。`);
function abortable(promise, signal) {
  if (signal.aborted) { void promise.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
function address(value) {
  const url = new URL(text(value, 4000));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('仅支持不含用户名和密码的 HTTP(S) 地址。');
  return url.href;
}
export function normalizeMonitor(input) {
  if (!input || typeof input !== 'object') fail('监控配置无效。');
  const name = text(input.name, 120); if (!name) fail('请填写监控名称。');
  if (typeof input.enabled !== 'boolean' || !['http', 'tcp'].includes(input.type)) fail('监控类型或启用状态无效。');
  let source = null;
  if (input.source) {
    if (input.source.type === 'project') source = { type: 'project', profileId: text(input.source.profileId), projectId: text(input.source.projectId) };
    else if (input.source.type === 'jar') source = { type: 'jar', id: text(input.source.id) };
    else if (input.source.type === 'lan') source = { type: 'lan', id: text(input.source.id) };
    else fail('关联来源无效。');
    if (Object.values(source).some(value => !value)) fail('关联来源缺少标识。');
  }
  const maintenance = input.maintenance ? { start: new Date(input.maintenance.start).toISOString(), end: new Date(input.maintenance.end).toISOString() } : null;
  if (maintenance && maintenance.end <= maintenance.start) fail('维护结束时间必须晚于开始时间。');
  const id = input.id ? text(input.id, 100) : randomUUID(); if (!id || !/^[\w-]+$/.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) fail('监控标识无效。');
  const host = source || input.type !== 'tcp' ? '' : text(input.host, 253);
  if (!source && input.type === 'tcp' && (!host || /[\s/\\?#@]/.test(host))) fail('请填写 TCP 主机名或 IP，不包含协议和路径。');
  const contentRule = normalizeContentRule(input.contentRule);
  if (contentRule && (source ? source.type !== 'project' : input.type !== 'http'))
    fail('业务内容检查只支持自定义 HTTP(S) 地址和项目入口，远程应用服务不能代为验证。');
  return { id, name, ...(contentRule ? { contentRule } : {}), enabled: input.enabled, type: source?.type === 'lan' ? 'tcp' : input.type, source,
    url: !source && input.type === 'http' ? address(input.url) : '', host,
    port: !source && input.type === 'tcp' ? number(input.port, 1, 65535) : 0,
    status: number(input.status ?? 200, 100, 599), interval: number(input.interval ?? 60, 10, 86400),
    timeout: number(input.timeout ?? 5, 1, 60), failures: number(input.failures ?? 2, 1, 10), maintenance,
    webhook: input.webhook ? { url: address(input.webhook.url), down: input.webhook.down !== false, up: input.webhook.up !== false, certificate: input.webhook.certificate === true } : null };
}

const isRedirect = (status, location) => [301, 302, 303, 307, 308].includes(status) && location;
async function inspectBody(response, rule) {
  if (response.headers['content-encoding'] && response.headers['content-encoding'].toLowerCase() !== 'identity')
    return '内容未验证，不支持压缩响应';
  if (Number(response.headers['content-length']) > monitorBodyLimit) return '内容未验证，响应超过 256 KiB';
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of response) {
      size += chunk.length;
      if (size > monitorBodyLimit) return '内容未验证，响应超过 256 KiB';
      chunks.push(chunk);
    }
  } catch { return '内容未验证，响应传输中断'; }
  if (!response.complete) return '内容未验证，响应传输中断';
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)); }
  catch { return '内容未验证，响应不是 UTF-8'; }
  return checkContent(rule, text);
}

// Keep one deadline for DNS, certificate validation, redirects and bounded body reads.
function requestMonitor(url, signal, certificate, target) {
  const client = url.startsWith('https:') ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.get(url, { signal, agent: false, headers: { 'User-Agent': 'DevKit-Monitor', 'Accept-Encoding': 'identity' } }, async response => {
      try {
        if (client === https && certificate) {
          const peer = response.socket.getPeerCertificate();
          if (peer.valid_to && peer.fingerprint256) certificate({ host: new URL(url).host, expires: new Date(peer.valid_to).toISOString(), fingerprint: peer.fingerprint256 });
        }
        const status = response.statusCode, location = response.headers.location;
        const verdict = target.contentRule && status === target.status && !isRedirect(status, location)
          ? await inspectBody(response, target.contentRule) : undefined;
        signal.throwIfAborted();
        resolve({ status, location, verdict });
      } catch (error) { reject(error); }
      finally { response.destroy(); }
    });
    request.on('error', reject);
  });
}
export async function probeMonitor(target, signal, certificate) {
  if (target.type === 'tcp') return new Promise((resolve, reject) => {
    const socket = net.connect({ host: target.host, port: target.port });
    const finish = error => { signal.removeEventListener('abort', abort); socket.destroy(); error ? reject(error) : resolve('TCP 连接成功'); };
    const abort = () => finish(new Error('检测超时或已停止'));
    socket.once('connect', () => finish()); socket.once('error', finish);
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  });
  let url = address(target.url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    let status, location, verdict;
    if (url.startsWith('https:') || target.contentRule) {
      ({ status, location, verdict } = await requestMonitor(url, signal, redirects === 0 ? certificate : undefined, target));
    } else {
      const response = await fetch(url, { signal, redirect: 'manual', headers: { 'User-Agent': 'DevKit-Monitor' } });
      await response.body?.cancel();
      status = response.status; location = response.headers.get('location');
    }
    if (isRedirect(status, location)) {
      if (redirects === 5) fail('重定向超过 5 次。');
      url = address(new URL(location, url).href); continue;
    }
    if (status !== target.status) fail(`HTTP ${status}，预期 ${target.status}`);
    if (target.contentRule && verdict !== '业务内容符合') fail(verdict || '内容未验证');
    return verdict ? `HTTP ${status} · ${verdict}` : `HTTP ${status}`;
  }
}

export async function createMonitorManager(directory, { projects, jar, lan, auto = true, now = Date.now, probe = probeMonitor, deliver = fetch } = {}) {
  const folder = path.join(directory, 'monitor'); await mkdir(folder, { recursive: true });
  const unlock = await acquireProjectLock(folder), filename = path.join(folder, 'monitors.json');
  const history = monitorHistory(folder);
  let data = { schemaVersion: 1, revision: 0, monitors: [], runtime: {}, notifications: [] }, closed = false, storageError = '';
  try {
    if ((await stat(filename).catch(error => { if (error.code !== 'ENOENT') throw error; }))?.size > 128000000) fail('监控存储超过 128 MB。');
    const raw = await readFile(filename, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (raw === undefined) await checkMissingMonitorIndex(folder);
    else {
      const parsed = JSON.parse(raw);
      if (![1, 2, 3].includes(parsed.schemaVersion) || !Number.isSafeInteger(parsed.revision) || parsed.revision < 0 || !Array.isArray(parsed.monitors) || parsed.monitors.length > 100 || !parsed.runtime || typeof parsed.runtime !== 'object' || Array.isArray(parsed.runtime)) fail('监控存储格式无效。');
      parsed.monitors = parsed.monitors.map(normalizeMonitor);
      parsed.notifications ??= [];
      if (!Array.isArray(parsed.notifications) || parsed.notifications.length > 200 || parsed.notifications.some(item => !item || !['down', 'up','certificate'].includes(item.event) || typeof item.id !== 'string' || !parsed.monitors.some(monitor => monitor.id === item.monitorId) || !Number.isSafeInteger(item.attempts) || item.attempts < 0 || item.attempts > 2 || !Number.isFinite(item.nextAt))) fail('Webhook 通知队列无效。');
      if (new Set(parsed.monitors.map(item => item.id)).size !== parsed.monitors.length) fail('监控标识重复。');
      if (Object.keys(parsed.runtime).length > parsed.monitors.length) fail('监控历史格式无效。');
      await history.load(parsed);
      const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
      for (const [id, value] of Object.entries(parsed.runtime)) {
        if (!parsed.monitors.some(item => item.id === id) || !value || !['up', 'down', 'pending', 'unknown'].includes(value.state) || !Number.isSafeInteger(value.streak) || value.streak < 0 || value.checkedAt !== undefined && !validDate(value.checkedAt) || !Array.isArray(value.samples) || value.samples.length > 1440 || !Array.isArray(value.incidents) || value.incidents.length > 100) fail('监控历史格式无效。');
        if (value.incidents.some(item => !item || typeof item.id !== 'string' || !validDate(item.start) || item.end !== null && !validDate(item.end) || typeof item.detail !== 'string')) fail('监控样本或故障记录无效。');
      }
      data = parsed;
      await history.clean();
    }
  } catch (error) { await unlock(); throw new Error(`监控存储无法读取，原文件已保留：${error.message}`); }
  let queue = Promise.resolve();
  const transaction = work => { const next = queue.then(work); queue = next.catch(() => {}); return next; };
  function draft() {
    return { ...data, monitors: [...data.monitors], runtime: { ...data.runtime }, notifications: [...data.notifications] };
  }
  async function commit(next) {
    try {
      await history.save(next);
      data = next; storageError = '';
    } catch (error) { storageError = error.message; throw error; }
  }
  // Concurrent completions share an atomic write, including their incidents
  // and notifications. No caller reports success until that write completes.
  let pending;
  function record(change) {
    if (!pending) {
      const changes = [];
      const done = new Promise(resolve => setTimeout(resolve, 4)).then(() => {
        pending = undefined;
        return transaction(async () => {
          const next = draft();
          let changed = false;
          for (const apply of changes) if (apply(next)) changed = true;
          if (changed) await commit(next);
        });
      });
      pending = { changes, done };
    }
    pending.changes.push(change);
    return pending.done;
  }
  const waiting = new Map();
  const running = new Map(), versions = new Map(), due = new Map(), controllers = new Set();
  let delivering;
  const maintenance = monitor => monitor.maintenance && now() >= Date.parse(monitor.maintenance.start) && now() < Date.parse(monitor.maintenance.end);
  const blank = () => ({ state: 'unknown', streak: 0, samples: [], incidents: [] });
  function stateOf(monitor, runtime) {
    if (!monitor.enabled) return 'paused';
    if (maintenance(monitor)) return 'maintenance';
    if (!runtime.checkedAt || now() - Date.parse(runtime.checkedAt) > Math.max(monitor.interval * 3, monitor.timeout + 10) * 1000) return 'unknown';
    return runtime.state;
  }
  async function resolve(monitor) {
    if (!monitor.source) return monitor;
    if (monitor.source.type === 'project') {
      const state = await projects?.()?.get(), profile = state?.profiles.find(item => item.id === monitor.source.profileId), project = profile?.projects.find(item => item.id === monitor.source.projectId);
      if (!project) fail('关联项目或档案已删除。');
      const result = resolveProject(project, profile); if (result.error || !result.enabled) fail(result.error || '关联项目已停用。');
      return { ...monitor, type: 'http', url: result.url };
    }
    if (monitor.source.type === 'lan') {
      const target = lan?.()?.monitorTargets().find(item => item.id === monitor.source.id);
      if (!target) fail('关联的远程主机已移除或不可用。');
      return { ...monitor, type: 'tcp', host: target.address, port: target.port };
    }
    if (monitor.source.type === 'jar' && monitor.source.id.includes(':')) return { remoteJar: monitor.source.id };
    const state = await jar?.()?.request('get'), item = state?.instances.find(item => item.id === monitor.source.id);
    if (!item) fail('关联的应用服务已删除或管理器不可用。');
    if (!['http', 'tcp'].includes(item.health.type)) fail('请先为关联的应用服务配置 HTTP/TCP 健康检查。');
    return { ...monitor, ...item.health, timeout: monitor.timeout };
  }
  function runRestriction(source, access) {
    if (source?.type === 'lan' && access.allowLan === false) return '运行此端口监控需要远程主机与终端访问权限。';
    if (source?.type === 'jar' && source.id.includes(':') && access.allowRemoteJar === false) return '检测远程应用服务需要服务管理的运行权限。';
    return '';
  }
  function authorizeRun(source, access) {
    const reason = runRestriction(source, access);
    if (reason) throw Object.assign(new Error(reason), { status: 403 });
  }
  function visibleSource(source, access) {
    if (source?.type !== 'project') return true;
    return access.allowProjects !== false && (!access.projectAllow ||
      access.projectAllow.has(source.profileId + ':' + source.projectId));
  }
  function requireVisible(source, access) {
    if (!visibleSource(source, access)) throw Object.assign(new Error('关联来源不存在或未开放对应服务。'), { status: 403 });
  }
  const summaries = new WeakMap();
  function summary(samples, at) {
    const cached = summaries.get(samples);
    if (cached && at >= cached.from && at <= cached.until) return cached.value;
    let until = Infinity, ok = 0, count = 0, elapsed = 0;
    for (const sample of samples) {
      const expires = Date.parse(sample.at) + 86400000;
      if (expires < at) continue;
      until = Math.min(until, expires);
      count++; if (sample.ok) ok++;
      elapsed += sample.elapsed;
    }
    const value = { availability: count ? Math.round(ok / count * 10000) / 100 : null,
      sampleCount: count, average: count ? Math.round(elapsed / count) : null };
    summaries.set(samples, { value, from: at, until });
    return value;
  }
  function view(access, payload) {
    const at = now(), compact = payload?.compact === true;
    // The comparison list only needs histories for one visible page. Keep
    // the existing compact defaults, authorization filter and response shape.
    const trends = new Set(compact && Array.isArray(payload.trendIds) ? payload.trendIds.slice(0, 20) : []);
    const result = { contentRuleVersion: 1, revision: data.revision, storageError, monitors: data.monitors.filter(m => visibleSource(m.source, access)).map(monitor => {
      const runtime = Object.hasOwn(data.runtime, monitor.id) ? data.runtime[monitor.id] : blank();
      const detail = !compact || payload.detailId === monitor.id;
      const state = stateOf(monitor, runtime);
      const remoteHost = monitor.source?.type === 'jar' && monitor.source.id.includes(':') ? lan?.()?.hostName?.(monitor.source.id.split(':')[0]) || '目标主机' : '';
      const sourceHost = monitor.source?.type === 'lan' && access.allowLan !== false ? lan?.()?.hostName?.(monitor.source.id) : undefined;
      const webhook = access.allowWebhook === false && monitor.webhook ? { ...monitor.webhook, url: '' } : monitor.webhook;
      return { ...monitor, ...runtime, ...(access.allowEdit === false ? { contentRule: undefined } : {}), webhook, state, executionHost: remoteHost, sourceHost, runRestriction: runRestriction(monitor.source, access), checking: running.has(monitor.id), delayed: at - waiting.get(monitor.id) >= 1000,
        samples: compact ? runtime.samples.slice(detail || trends.has(monitor.id) ? -60 : -1) : runtime.samples,
        incidents: detail || payload?.showEvents === true ? runtime.incidents : runtime.incidents.filter(item => !item.end),
        ...summary(runtime.samples, at) };
    }) };
    if (compact) {
      // Hash the authorized projection only, including changes due to expiry,
      // maintenance or permission changes that don't affect the config revision.
      result.version = createHash('sha256').update(JSON.stringify(result)).digest('base64url');
      if (payload.known === result.version) return { unchanged: true };
    }
    return structuredClone({ ...result, checkedAt: new Date(at).toISOString() });
  }
  function queueNotification(next, monitor, event, incident, at) {
    if (!monitor.webhook?.[event]) return;
    if (next.notifications.length >= 200) {
      next.runtime[monitor.id].notification = { event, at, state: 'failed', detail: '通知队列已满' };
      return;
    }
    next.notifications.push({ id: `${incident.id}-${event}`, monitorId: monitor.id, incidentId: incident.id, ...(incident.certificate ? { certificate: incident.certificate } : {}), at, event, attempts: 0, nextAt: now() });
    next.runtime[monitor.id].notification = { event, at, state: 'pending', detail: '等待 Webhook 投递' };
  }
  function dispatchNotifications() {
    if (closed || delivering) return delivering;
    const item = data.notifications.find(row => row.nextAt <= now() && !data.notifications.some(previous => previous.monitorId === row.monitorId && previous !== row && previous.event === 'down' && previous.incidentId === row.incidentId && row.event === 'up'));
    if (!item) return;
    const monitor = data.monitors.find(row => row.id === item.monitorId);
    const controller = new AbortController(); controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 5000);
    delivering = (async () => {
      let detail = '', retryable = true;
      try {
        if (!monitor?.webhook?.[item.event]) return;
        const response = await deliver(monitor.webhook.url, {
          method: 'POST', signal: controller.signal, redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': item.id },
          body: JSON.stringify({ id: item.id, event: item.event, at: item.at, monitor: { id: monitor.id, name: monitor.name }, incidentId: item.incidentId, certificate: item.certificate }),
        });
        await response.body?.cancel();
        if (!response.ok) {
          detail = `Webhook HTTP ${response.status}`;
          retryable = response.status === 429 || response.status >= 500;
        }
      } catch (error) { detail = controller.signal.aborted ? 'Webhook 连接超时' : 'Webhook 连接失败'; }
      finally { clearTimeout(timer); controllers.delete(controller); }
      if (closed) return;
      await transaction(async () => {
        const next = draft(), index = next.notifications.findIndex(row => row.id === item.id);
        if (index === -1) return;
        if (detail && retryable && item.attempts < 2) {
          next.notifications[index] = { ...item, attempts: item.attempts + 1, nextAt: now() + (item.attempts + 1) * 15000 };
        } else {
          next.notifications.splice(index, 1);
          if (Object.hasOwn(next.runtime, item.monitorId)) next.runtime[item.monitorId] = { ...next.runtime[item.monitorId], notification: { event: item.event, at: new Date(now()).toISOString(), state: detail ? 'failed' : 'sent', detail: detail || 'Webhook 已接收' } };
        }
        await commit(next);
      });
    })().catch(error => { storageError = error.message; }).finally(() => { delivering = undefined; });
    return delivering;
  }
  async function check(id) {
    if (closed) fail('监控管理器已停止。');
    if (running.has(id)) return running.get(id);
    const monitor = data.monitors.find(item => item.id === id); if (!monitor) fail('监控不存在。');
    if (!monitor.enabled || maintenance(monitor)) fail('监控已暂停或处于维护窗口。');
    if (running.size >= 3) fail('主机正在检测其他监控，请稍后再试。');
    waiting.delete(id);
    const version = versions.get(id), controller = new AbortController(); controllers.add(controller);
    const task = (async () => {
      const started = now(), timer = setTimeout(() => controller.abort(), monitor.timeout * 1000); let ok = false, detail, certificate;
      try {
        const target = await resolve(monitor);
        if (target.remoteJar) {
          const resolved = lan?.();
          if (!resolved) fail('目标主机管理器不可用。');
          const result = await abortable(resolved.monitorJar(target.remoteJar, monitor.timeout), controller.signal);
          detail = result.detail;
          ok = result.state === 'healthy';
        } else { detail = await probe(target, controller.signal, observed => { certificate = observed; }); ok = true; }
      }
      catch (error) { detail = controller.signal.aborted ? '检测超时或已停止' : error.cause?.code || error.message; }
      finally { clearTimeout(timer); controllers.delete(controller); }
      if (closed || versions.get(id) !== version || maintenance(monitor)) return;
      const finished = now(), at = new Date(finished).toISOString();
      await record(next => {
        if (versions.get(id) !== version || maintenance(monitor) || !next.monitors.some(item => item.id === id)) return;
        const previousRuntime = Object.hasOwn(next.runtime, id) ? next.runtime[id] : blank();
        const runtime = next.runtime[id] = { ...previousRuntime, incidents: previousRuntime.incidents.map(item => ({ ...item })) };
        if (certificate) {
          const previous = runtime.certificate;
          const notified = previous?.fingerprint === certificate.fingerprint && previous.host === certificate.host ? [...previous.notified] : [];
          runtime.certificate = { ...certificate, checkedAt: at, notified };
          const days = Math.ceil((Date.parse(certificate.expires) - now()) / 86400000);
          const threshold = days <= 7 ? 7 : days <= 30 ? 30 : 0;
          if (threshold && monitor.webhook?.certificate && !notified.includes(threshold) && !notified.includes(7)) {
            const payload = { host: certificate.host, expires: certificate.expires, days, threshold };
            queueNotification(next, monitor, 'certificate', { id: randomUUID(), certificate: payload }, at);
            notified.push(threshold);
          }
        }
        if (ok && !certificate) delete runtime.certificate;
        runtime.streak = ok ? 0 : runtime.streak + 1;
        runtime.state = ok ? 'up' : runtime.streak >= monitor.failures ? 'down' : 'pending';
        runtime.detail = String(detail).slice(0, 500); runtime.checkedAt = at;
        runtime.samples = [...runtime.samples.filter(sample => finished - Date.parse(sample.at) < 7 * 86400000), { at, ok, elapsed: Math.max(0, finished - started), detail: runtime.detail }].slice(-1440);
        const incident = runtime.incidents.find(item => !item.end);
        if (runtime.state === 'down' && !incident) {
          const created = { id: randomUUID(), start: at, detail: runtime.detail, end: null, jarId: monitor.source?.type === 'jar' ? monitor.source.id : null };
          runtime.incidents.unshift(created);
          queueNotification(next, monitor, 'down', created, at);
        }
        if (ok && incident) { incident.end = at; queueNotification(next, monitor, 'up', incident, at); }
        runtime.incidents = runtime.incidents.slice(0, 100);
        return true;
      });
    })();
    running.set(id, task);
    try { await task; void dispatchNotifications(); }
    finally {
      running.delete(id);
      if (versions.get(id) === version) due.set(id, now() + monitor.interval * 1000);
      drain();
    }
  }
  async function sources(access = {}) {
    const result = [];
    if (access.allowProjects !== false) for (const profile of (await projects?.()?.get())?.profiles || []) for (const project of profile.projects) {
      const source = { type: 'project', profileId: profile.id, projectId: project.id };
      if (visibleSource(source, access)) result.push({ label: `${profile.name} / ${project.name}`, source });
    }
    if (access.allowJar !== false) for (const item of (await jar?.()?.request('get', {}, { allowEdit: false, allowBackend: access.allowBackend !== false }))?.instances || []) result.push({ label: `后端 / ${item.name}`, source: { type: 'jar', id: item.id } });
    if (access.allowRemoteJar !== false && access.allowJar !== false) result.push(...await lan?.()?.monitorJarSources?.(access.session, access.allowBackend !== false) || []);
    if (access.allowLan !== false) for (const item of lan?.()?.monitorTargets?.() || []) result.push({ label: `远程主机与终端 / ${item.name}`, source: { type: 'lan', id: item.id } });
    return result;
  }
  function drain() {
    if (closed || !waiting.size) return;
    for (const [id] of [...waiting].sort((a, b) => a[1] - b[1])) {
      if (running.size >= 3) break;
      waiting.delete(id);
      const item = data.monitors.find(row => row.id === id);
      if (item?.enabled && !maintenance(item) && !running.has(id))
        void check(id).catch(error => { storageError = error.message; });
    }
  }
  async function tick() {
    if (closed) return;
    const delivery = dispatchNotifications(), at = now();
    for (const item of data.monitors) {
      const ready = due.get(item.id) ?? at;
      if (!item.enabled || maintenance(item)) waiting.delete(item.id);
      else if (!running.has(item.id) && !waiting.has(item.id) && ready <= at) waiting.set(item.id, ready);
    }
    drain();
    return delivery;
  }
  const timer = auto ? setInterval(tick, 1000) : null; timer?.unref();
  return {
    async request(action, payload = {}, access = {}) {
      if (closed) fail('监控管理器已停止。');
      // A deleted project must not keep exposing a stale linked monitor.
      if (access.projectAllow && action !== 'sources' && action !== 'lan-statuses') {
        const state = access.allowProjects !== false && await projects?.()?.get();
        const current = new Set();
        for (const profile of state?.profiles || []) for (const project of profile.projects) {
          const key = profile.id + ':' + project.id;
          if (access.projectAllow.has(key)) current.add(key);
        }
        access = { ...access, projectAllow: current };
      }
      access.ensureCurrentSession?.();
      if (action === 'visible-ids') return new Set(data.monitors.filter(m => visibleSource(m.source, access)).map(m => m.id));
      if (action === 'get') return view(access, payload);
      if (action === 'lan-statuses' && access.allowLan !== false) return data.monitors.filter(item => item.source?.type === 'lan').map(item => {
        const runtime = Object.hasOwn(data.runtime, item.id) ? data.runtime[item.id] : blank();
        return { hostId: item.source.id, id: item.id, checkedAt: runtime.checkedAt, state: stateOf(item, runtime), elapsed: runtime.samples.at(-1)?.elapsed };
      });
      if (action === 'sources') return sources(access);
      if (action === 'check') {
        const source = data.monitors.find(item => item.id === payload.id)?.source;
        requireVisible(source, access);
        authorizeRun(source, access);
        await check(payload.id); return view(access, payload);
      }
      if (!['upsert', 'remove', 'toggle'].includes(action)) fail('未知监控操作。');
      return transaction(async () => {
        if (closed) fail('监控管理器已停止。');
        access.ensureCurrentSession?.();
        const target = action === 'upsert' && typeof payload.monitor?.id === 'string' ? payload.monitor.id.trim() : payload.id;
        requireVisible(data.monitors.find(m => m.id === target)?.source, access);
        if (payload.revision !== data.revision) fail('监控配置已被更新，请刷新后重试；当前草稿仍保留。');
        const next = draft(); let id = payload.id;
        if (access.allowControl === false && (action === 'toggle' || data.monitors.find(item => item.id === (id || payload.monitor?.id))?.enabled || payload.monitor?.enabled)) fail('修改运行中的监控需要运行权限。');
        if (action === 'upsert') {
          const previous = next.monitors.find(item => item.id === payload.monitor?.id);
          if (access.allowWebhook === false && payload.monitor?.webhook?.url) fail('未授予 Webhook 配置权限。');
          if (previous?.contentRule && !Object.hasOwn(payload.monitor, 'contentRule')) fail('当前客户端未确认业务检查规则，请更新客户端后再编辑。');
          const monitor = normalizeMonitor(access.allowWebhook === false ? { ...payload.monitor, webhook: previous?.webhook } : payload.monitor); id = monitor.id;
          requireVisible(monitor.source, access);
          if (monitor.enabled) authorizeRun(monitor.source, access);
          if (JSON.stringify(monitor.webhook) !== JSON.stringify(previous?.webhook || null)) next.notifications = next.notifications.filter(item => item.monitorId !== id);
          const index = next.monitors.findIndex(item => item.id === id);
          // Editing may configure a future target, but does not authorize outbound checks.
          if (monitor.source?.type === 'lan') {
            const retained = index >= 0 && next.monitors[index].source?.type === 'lan' && next.monitors[index].source.id === monitor.source.id;
            if (!retained && access.allowLan === false) throw Object.assign(new Error('关联监控需要远程主机与终端访问权限。'), { status: 403 });
            if ((!retained || monitor.enabled) && !lan?.()?.monitorTargets().some(item => item.id === monitor.source.id)) fail('关联的远程主机不存在或不可用。');
          } else if (monitor.source) {
            const remote = monitor.source.type === 'jar' && monitor.source.id.includes(':');
            const candidates = await sources({ ...access, allowRemoteJar: remote && access.allowRemoteJar !== false, allowLan: false });
            if (!candidates.some(item => JSON.stringify(item.source) === JSON.stringify(monitor.source))) fail('关联来源不存在或未开放对应服务。');
          }
          if (index < 0) { if (next.monitors.length >= 100) fail('监控最多 100 项。'); next.monitors.push(monitor); }
          else next.monitors[index] = monitor;
          const previousRuntime = Object.hasOwn(next.runtime, id) && next.runtime[id];
          const sameTarget = previous && ['type', 'url', 'host', 'port', 'status'].every(key => previous[key] === monitor[key]) &&
            JSON.stringify(previous.source) === JSON.stringify(monitor.source) &&
            JSON.stringify(previous.contentRule) === JSON.stringify(monitor.contentRule);
          if (previousRuntime && !sameTarget) {
            next.runtime[id] = {
              ...blank(),
              incidents: previousRuntime.incidents.map(item => ({
                jarId: previous.source?.type === 'jar' ? previous.source.id : null, ...item,
                ...(!item.end ? { end: new Date(now()).toISOString(), reason: '配置已变更' } : {}),
              })),
            };
          }
        } else {
          const item = next.monitors.find(item => item.id === id); if (!item) fail('监控不存在。');
          if (action === 'remove') { next.monitors = next.monitors.filter(item => item.id !== id); next.notifications = next.notifications.filter(item => item.monitorId !== id); delete next.runtime[id]; }
          else {
            if (typeof payload.enabled !== 'boolean') fail('启用状态无效。');
            if (payload.enabled) authorizeRun(item.source, access);
            next.monitors[next.monitors.indexOf(item)] = { ...item, enabled: payload.enabled };
          }
        }
        access.ensureCurrentSession?.();
        next.revision++; await commit(next); versions.set(id, randomUUID()); due.delete(id); waiting.delete(id); return view(access, payload);
      });
    },
    tick,
    async close() { closed = true; clearInterval(timer); for (const controller of controllers) controller.abort(); await Promise.allSettled([...running.values(), delivering]); await queue; await unlock(); },
  };
}
