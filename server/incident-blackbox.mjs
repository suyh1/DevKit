import { officialPlugins } from './official-plugins.mjs';
import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { atomicFile } from './atomic-file.mjs';
import { displayLocalTimestamp, localFileTimestamp } from '../shared/file-timestamp.mjs';
import { redactLogResult } from './log-redaction.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_SNAPSHOTS = 40;
const canRead = (access, module) => !access.sources || access.sources[module]?.enabled === true;
const canReadJarLogs = access => canRead(access, 'jar') &&
  (!access.sources || canRead(access, 'logs') && access.sources.logs?.jar === true);

function visibleSnapshot(snap, access) {
  if (!access.sources) return snap;
  const sections = { ...snap.sections };
  for (const [key, module] of Object.entries({
    services: 'jar', nginx: 'nginx', monitors: 'monitor', containers: 'containers', ports: 'net-diag', envSets: 'env-vault',
  })) {
    if (!canRead(access, module)) sections[key] = [];
  }
  if (!access.sources.jar?.backend) sections.services = sections.services.filter(service => service.kind === 'jar');
  sections.logSnippets = canReadJarLogs(access) ? sections.logSnippets.filter(log => sections.services.some(service => log.source === '服务:' + service.name)) : [];
  const events = snap.events.filter(event => {
    if (event.source.startsWith('服务:')) return canReadJarLogs(access) && sections.services.some(service => event.source === '服务:' + service.name);
    if (event.source.startsWith('监控:')) return canRead(access, 'monitor');
    if (event.source === '运维审计') return canRead(access, 'audit-release');
    return event.source === '黑匣子';
  });
  const sources = new Set([...events.map(event => event.source), '协作批注']);
  const clockOffsets = Object.fromEntries(Object.entries(snap.clockOffsets || {}).filter(([source]) => sources.has(source)));
  return { ...snap, sections, events, clockOffsets };
}

function toIso(value, fallback) {
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : fallback;
}

const levels = { debug: '调试', info: '信息', warn: '警告', error: '错误', critical: '严重' };
function buildMarkdownReport(snap, timeZone) {
  const lines = [
    `# 故障复盘报告 · ${snap.title}`,
    '',
    `- **严重级别**：${snap.severity}`,
    `- **采集时间**：${displayLocalTimestamp(new Date(snap.capturedAt), timeZone)}`,
    `- **采集主机**：${snap.host.hostname} (${snap.host.platform}/${snap.host.arch})`,
    `- **关联项目**：${snap.project || '未指定'}`,
    `- **初步根因**：${snap.rootCause || '待补充'}`,
    '',
    '## 统一事件时间线',
    '',
    '| 时间 (校准后) | 来源 | 级别 | 事件描述 |',
    '| --- | --- | --- | --- |',
  ];
  const merged = buildAlignedTimeline(snap);
  for (const ev of merged.slice(0, 120)) {
    lines.push(`| ${displayLocalTimestamp(new Date(ev.alignedAt), timeZone)} | ${ev.source} | ${levels[ev.level] || '信息'} | ${String(ev.message || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')} |`);
  }
  lines.push('', '## 现场模块摘要', '');
  lines.push(`- 应用服务：${snap.sections.services.length} 个（运行中 ${snap.sections.services.filter((s) => s.running).length} 个）`);
  lines.push(`- 监控项：${snap.sections.monitors.length} 个（异常 ${snap.sections.monitors.filter((m) => m.status && m.status !== 'up' && m.status !== 'ok').length} 个）`);
  lines.push(`- 容器实例：${snap.sections.containers.length} 个`);
  lines.push(`- 本机监听端口：${snap.sections.ports.length} 个`);
  lines.push(`- 环境配置集（仅键名脱敏）：${snap.sections.envSets.length} 套`);
  if (snap.annotations.length) {
    lines.push('', '## 协作批注与结论', '');
    for (const note of snap.annotations) {
      lines.push(`- [${displayLocalTimestamp(new Date(note.at), timeZone)}] **${note.author}**（${note.tag}）：${note.text}`);
    }
  }
  return lines.join('\n') + '\n';
}

function buildAlignedTimeline(snap) {
  const offsets = snap.clockOffsets || {};
  const all = [
    ...(snap.events || []),
    ...(snap.annotations || []).map((a) => ({
      id: `note-${a.id}`,
      at: a.at,
      source: '协作批注',
      level: a.tag === '根因' ? 'error' : 'info',
      message: `${a.author}：${a.text}`,
    })),
  ];
  return all.map((ev) => {
    const baseMs = Date.parse(ev.at) || Date.parse(snap.capturedAt) || Date.now();
    const shift = Number(offsets[ev.source]) || 0;
    const alignedMs = baseMs + shift;
    return { ...ev, shiftMs: shift, alignedMs, alignedAt: new Date(alignedMs).toISOString() };
  }).sort((a, b) => a.alignedMs - b.alignedMs);
}

export async function createIncidentBlackbox(directory, deps = {}) {
  const folder = path.join(directory, 'incident-blackbox');
  const indexFile = path.join(folder, 'index.json');
  await mkdir(folder, { recursive: true });

  let index = [];
  try {
    const parsed = JSON.parse(await readFile(indexFile, 'utf8'));
    if (Array.isArray(parsed.items)) index = parsed.items;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  async function saveIndex() {
    await atomicFile(indexFile, JSON.stringify({ items: index }, null, 2));
  }

  async function loadSnapshot(id) {
    if (typeof id !== 'string' || !index.some(item => item.id === id) || !/^[a-f0-9-]{36}$/.test(id)) throw fail('未找到指定故障快照。', 404);
    const file = path.join(folder, `snapshot-${id}.json`);
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') throw fail('未找到指定故障快照。', 404);
      throw err;
    }
  }

  async function saveSnapshot(snap) {
    const file = path.join(folder, `snapshot-${snap.id}.json`);
    await atomicFile(file, JSON.stringify(snap, null, 2));
  }

  const plugins = deps.plugins ?? officialPlugins;
  async function captureLive(payload, actor, access) {
    const capturedAt = new Date().toISOString();
    const events = [{ id: randomUUID(), at: capturedAt, source: '黑匣子', level: 'info', message: `${actor} 触发一键现场快照采集` }];
    const sections = { services: [], nginx: [], monitors: [], containers: [], ports: [], envSets: [], logSnippets: [] };

    // 1. Services (JAR/npm/script) + redacted log tails
    try {
      const jarMgr = canRead(access, 'jar') && deps.jar?.();
      if (jarMgr) {
        const opts = { allowBackend: !access.sources || access.sources.jar?.backend === true, allowEdit: false };
        const res = await jarMgr.request('get', {}, opts);
        const list = Array.isArray(res?.instances) ? res.instances : [];
        const statuses = new Map((await jarMgr.request('statuses', {}, opts) || []).map(status => [status.id, status]));
        sections.services = list.map(service => {
          const status = statuses.get(service.id);
          return { id: service.id, name: service.name, kind: service.kind || 'jar', running: status?.state === 'running', pid: status?.pid || 0, status: status?.state || 'unknown' };
        });
        for (const inst of canReadJarLogs(access) ? list.slice(0, 4) : []) {
          try {
            const tail = await jarMgr.request('log-tail', { id: inst.id, lines: 60 });
            if (tail?.text) {
              const safe = redactLogResult(tail, { tail: true });
              sections.logSnippets.push({ source: `服务:${inst.name || inst.id}`, text: safe.text.slice(-12_000) });
              for (const line of safe.text.split('\n').slice(-20)) {
                if (/\b(?:ERROR|EXCEPTION|FATAL|WARN)\b/i.test(line)) {
                  events.push({ id: randomUUID(), at: capturedAt, source: `服务:${inst.name || inst.id}`, level: /WARN/i.test(line) ? 'warn' : 'error', message: line.slice(0, 220) });
                }
              }
            }
          } catch { /* log file optional */ }
        }
      }
    } catch { /* optional */ }

    // 2. Nginx instances
    try {
      const ngMgr = canRead(access, 'nginx') && deps.nginx?.();
      if (ngMgr) {
        const res = await ngMgr.request('get');
        const list = Array.isArray(res?.instances) ? res.instances : [];
        const statuses = new Map((await ngMgr.request('statuses') || []).map(status => [status.id, status]));
        sections.nginx = list.map(n => ({ id: n.id, name: n.name, running: statuses.get(n.id)?.state === 'running', mainConfig: n.main || '' }));
      }
    } catch { /* optional */ }

    // 3. Monitor statuses + recent incidents
    try {
      const monMgr = canRead(access, 'monitor') && deps.monitor?.();
      if (monMgr) {
        const res = await monMgr.request('get', {}, { allowLan: canRead(access, 'lan-hosts'), allowJar: canRead(access, 'jar'), allowProjects: canRead(access, 'projects'), allowWebhook: false });
        const list = Array.isArray(res?.monitors) ? res.monitors : [];
        sections.monitors = list.map((m) => ({
          id: m.id, name: m.name, target: m.source ? m.sourceHost || m.executionHost || '关联来源' : m.url || (m.host ? `${m.host}:${m.port}` : ''), status: m.state || 'unknown',
          latencyMs: m.samples?.at(-1)?.elapsed ?? null, enabled: Boolean(m.enabled),
        }));
        const incidents = list.flatMap(monitor => (monitor.incidents || []).map(incident => ({ ...incident, name: monitor.name })));
        incidents.sort((a, b) => String(b.start).localeCompare(String(a.start)));
        for (const inc of incidents.slice(0, 25)) {
          const source = '监控:' + inc.name;
          events.push({ id: randomUUID(), at: toIso(inc.start, capturedAt), source, level: 'error', message: inc.detail || '检测到故障' });
          if (inc.end) events.push({ id: randomUUID(), at: toIso(inc.end, capturedAt), source, level: 'info', message: inc.reason || '监控恢复' });
        }
      }
    } catch { /* optional */ }

    // 4. Containers
    try {
      const cMgr = canRead(access, 'containers') && (!plugins || plugins.has('containers')) && deps.containers?.();
      if (cMgr) {
        const res = await cMgr.request('get');
        sections.containers = (res?.containers || []).slice(0, 50);
      }
    } catch { /* optional */ }

    // 5. Net-Diag listening ports + Ops Audit + EnvVault keys-only (never secrets!)
    try {
      const hub = deps.opsHub?.();
      if (hub) {
        const net = canRead(access, 'net-diag') && await hub.request('net-diag', 'get');
        sections.ports = (net?.ports || []).slice(0, 120);
        const vault = canRead(access, 'env-vault') && (!plugins || plugins.has('env-vault')) && await hub.request('env-vault', 'get', { reveal: false }, { access: { edit: false, reveal: false } });
        sections.envSets = (vault?.sets || []).map((s) => ({
          name: s.name, env: s.env, project: s.project, updatedAt: s.updatedAt,
          keys: (s.entries || []).map((e) => ({ key: e.key, secret: Boolean(e.secret) })),
        }));
        const auditRes = canRead(access, 'audit-release') && await hub.request('audit-release', 'get', { query: '' });
        for (const a of (auditRes?.audit || []).slice(0, 20)) {
          events.push({
            id: randomUUID(),
            at: toIso(a.at, capturedAt),
            source: '运维审计',
            level: a.outcome === 'ok' ? 'info' : 'warn',
            message: `${a.visitor || '本机'} · ${a.action} ${a.detail || ''}`.trim(),
          });
        }
      }
    } catch { /* optional */ }

    const snap = {
      id: randomUUID(),
      title: String(payload.title || `故障快照 ${displayLocalTimestamp(new Date(capturedAt), payload.timeZone)}`).trim().slice(0, 120),
      severity: ['P1', 'P2', 'P3', 'info'].includes(payload.severity) ? payload.severity : 'P2',
      project: String(payload.project || '').trim().slice(0, 80),
      rootCause: String(payload.rootCause || '').trim().slice(0, 2000),
      capturedAt,
      capturedBy: actor,
      host: { hostname: os.hostname(), platform: process.platform, arch: process.arch, node: process.version },
      clockOffsets: {},
      events: events.slice(0, 300),
      annotations: [],
      sections,
    };

    await saveSnapshot(snap);
    const meta = {
      id: snap.id, title: snap.title, severity: snap.severity, project: snap.project,
      capturedAt: snap.capturedAt, capturedBy: actor, eventCount: snap.events.length,
      serviceCount: sections.services.length, monitorCount: sections.monitors.length,
      portCount: sections.ports.length,
    };
    index.unshift(meta);
    while (index.length > MAX_SNAPSHOTS) {
      const dropped = index.pop();
      if (dropped) await unlink(path.join(folder, `snapshot-${dropped.id}.json`)).catch(() => {});
    }
    await saveIndex();
    return { snapshot: present(snap, access), items: list(access) };
  }

  const list = access => index.map(item => ({
    ...item,
    ...(!canRead(access, 'jar') && { serviceCount: 0 }),
    ...(!canRead(access, 'monitor') && { monitorCount: 0 }),
    ...(!canRead(access, 'net-diag') && { portCount: 0 }),
    ...(access.sources && { eventCount: undefined }),
  }));
  function present(snap, access) {
    const visible = visibleSnapshot(snap, access);
    return { ...visible, timeline: buildAlignedTimeline(visible) };
  }

  async function request(action, payload, access, actor) {
    if (action === 'get') return { items: list(access) };

    if (action === 'capture') {
      if (!access.capture) throw fail('未授予触发故障快照采集权限。', 403);
      return captureLive(payload, actor, access);
    }

    if (action === 'detail') {
      const snap = await loadSnapshot(payload.id);
      return { snapshot: present(snap, access) };
    }

    if (action === 'update-meta') {
      if (!access.edit) throw fail('未授予故障快照编辑权限。', 403);
      const snap = await loadSnapshot(payload.id);
      if (payload.title !== undefined) snap.title = String(payload.title).trim().slice(0, 120) || snap.title;
      if (['P1', 'P2', 'P3', 'info'].includes(payload.severity)) snap.severity = payload.severity;
      if (payload.project !== undefined) snap.project = String(payload.project).trim().slice(0, 80);
      if (payload.rootCause !== undefined) snap.rootCause = String(payload.rootCause).trim().slice(0, 2000);
      if (payload.clockOffsets && typeof payload.clockOffsets === 'object') {
        const clean = {};
        for (const [k, v] of Object.entries(payload.clockOffsets)) {
          const num = Number(v);
          if (Number.isFinite(num) && Math.abs(num) <= 86_400_000) clean[String(k).slice(0, 80)] = Math.round(num);
        }
        snap.clockOffsets = { ...snap.clockOffsets, ...clean };
      }
      await saveSnapshot(snap);
      const entry = index.find((i) => i.id === snap.id);
      if (entry) Object.assign(entry, { title: snap.title, severity: snap.severity, project: snap.project });
      await saveIndex();
      return { snapshot: present(snap, access), items: list(access) };
    }

    if (action === 'annotate') {
      if (!access.edit) throw fail('未授予故障复盘批注权限。', 403);
      const snap = await loadSnapshot(payload.id);
      const text = String(payload.text || '').trim().slice(0, 1000);
      if (!text) throw fail('请输入批注内容。');
      snap.annotations.push({
        id: randomUUID(),
        at: payload.at ? toIso(payload.at, new Date().toISOString()) : new Date().toISOString(),
        author: actor,
        tag: ['线索', '根因', '止血', '待跟进'].includes(payload.tag) ? payload.tag : '线索',
        text,
      });
      await saveSnapshot(snap);
      return { snapshot: present(snap, access) };
    }

    if (action === 'remove') {
      if (!access.edit) throw fail('未授予删除故障快照权限。', 403);
      const snap = await loadSnapshot(payload.id);
      index = index.filter((i) => i.id !== snap.id);
      await saveIndex();
      await unlink(path.join(folder, `snapshot-${snap.id}.json`)).catch(() => {});
      return { items: list(access) };
    }

    if (action === 'export-markdown') {
      const snap = await loadSnapshot(payload.id);
      return { text: buildMarkdownReport(visibleSnapshot(snap, access), payload.timeZone), filename: `故障复盘-${localFileTimestamp(new Date(snap.capturedAt), payload.timeZone)}.md` };
    }

    if (action === 'export-bundle') {
      const snap = await loadSnapshot(payload.id);
      return { text: JSON.stringify({ format: 'devkit-incident-blackbox', version: 1, ...visibleSnapshot(snap, access) }, null, 2), filename: `故障快照-${localFileTimestamp(new Date(snap.capturedAt), payload.timeZone)}.json` };
    }

    if (action === 'save-to-knowledge') {
      if (!access.edit) throw fail('未授予写入知识库权限。', 403);
      const snap = await loadSnapshot(payload.id);
      const md = buildMarkdownReport(visibleSnapshot(snap, access), payload.timeZone);
      const kb = deps.knowledge?.();
      if (!kb || (plugins && !plugins.has('documents'))) throw fail('请在主机启用「团队知识库与开发文档」，或导出 Markdown。', 503);
      const create = () => kb.request('create', {
        folder: '故障复盘',
        title: `故障复盘：${snap.title}`.slice(0, 120),
        body: md,
        tags: ['故障复盘', snap.severity],
        project: snap.project || '',
      }, { actor, authorize: access.authorize });
      const created = await (plugins ? plugins.withPlugin('documents', create) : create());
      return { documentId: created.id, title: created.title, folder: created.folder };
    }

    throw fail('未知的故障快照操作。', 404);
  }
  let pending = Promise.resolve();
  return {
    request(action, payload = {}, access = { edit: true, capture: true }, actor = '本机') {
      const result = pending.then(() => request(action, payload, access, actor));
      pending = result.catch(() => {});
      return result;
    },
    close: () => pending,
  };
}
