import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { atomicFile } from './atomic-file.mjs';
import { displayLocalTimestamp, localFileTimestamp } from '../shared/file-timestamp.mjs';

import { collectBaseline } from './fleet-baseline.mjs';
import { readSshBaseline } from './ssh-workspace-deploy.mjs';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function buildDriftMatrix(hosts, referenceId) {
  const valid = hosts.filter((h) => h.reachable);
  const ref = valid.find((h) => h.id === referenceId) || valid[0] || hosts[0];
  if (!ref) return { referenceId: '', rows: [], driftCount: 0 };

  const metricLabels = [
    ['os', '操作系统与内核'],
    ['arch', 'CPU 架构'],
    ['glibc', 'C 运行库 / glibc'],
    ['cpus', 'CPU 核心数'],
    ['memoryGb', '内存总量'],
    ['diskRoot', '根分区使用率'],
    ['ulimitNofile', '文件句柄上限 (ulimit -n)'],
    ['node', 'Node.js 版本'],
    ['java', 'Java 版本'],
    ['python', 'Python 版本'],
    ['nginx', 'Nginx 版本'],
    ['containerRuntime', 'Docker / Podman 版本'],
    ['git', 'Git 版本'],
  ];

  const rows = [];

  // 1. Clock skew row
  const clockValues = {};
  let clockStatus = 'match';
  for (const h of hosts) {
    if (!h.reachable) { clockValues[h.id] = '不可达'; clockStatus = 'warn'; continue; }
    if (h.id === ref.id) { clockValues[h.id] = '基准 (0s)'; continue; }
    if (!Number.isFinite(h.clockOffsetMs) || !Number.isFinite(ref.clockOffsetMs)) {
      clockValues[h.id] = '未测量';
      continue;
    }
    const skewSec = Number(((h.clockOffsetMs - ref.clockOffsetMs) / 1000).toFixed(1));
    clockValues[h.id] = `${skewSec >= 0 ? '+' : ''}${skewSec}s`;
    if (Math.abs(skewSec) >= 5) clockStatus = 'warn';
  }
  rows.push({ key: 'clockSkew', label: '相对基准时钟偏移', category: '系统', status: clockStatus, values: clockValues });

  // 2. Standard runtime & OS metrics
  for (const [key, label] of metricLabels) {
    const values = {};
    const refVal = ref.metrics?.[key] ?? '-';
    let status = 'match';
    for (const h of hosts) {
      if (!h.reachable) { values[h.id] = '不可达'; status = 'warn'; continue; }
      const v = h.metrics?.[key] ?? '-';
      values[h.id] = v;
      if (v !== refVal) status = 'drift';
      if (key === 'diskRoot') {
        const pct = Number.parseFloat(v);
        if (Number.isFinite(pct) && pct >= 85) status = 'warn';
      }
      if (key === 'ulimitNofile') {
        const lim = Number.parseInt(v, 10);
        if (Number.isFinite(lim) && lim > 0 && lim < 4096) status = 'warn';
      }
    }
    rows.push({ key, label, category: ['node', 'java', 'python', 'nginx', 'containerRuntime', 'git'].includes(key) ? '运行时' : '系统', status, values });
  }

  // 3. Env key presence/fingerprint drift
  const envKeys = [...new Set(hosts.flatMap((h) => Object.keys(h.envHashes || {})))].sort();
  for (const key of envKeys) {
    const values = {};
    const refVal = ref.envHashes?.[key] ?? 'MISSING';
    let status = 'match';
    for (const h of hosts) {
      const v = h.reachable ? (h.envHashes?.[key] ?? 'MISSING') : '不可达';
      values[h.id] = v;
      if (v !== refVal) status = v === 'MISSING' ? 'missing' : 'drift';
    }
    rows.push({ key: `env:${key}`, label: `环境变量 ${key}`, category: '环境指纹', status, values });
  }

  // 4. Directory file SHA-256 drift
  const fileNames = [...new Set(hosts.flatMap((h) => Object.keys(h.files || {})))].sort();
  for (const fname of fileNames) {
    const values = {};
    const refVal = ref.files?.[fname] ?? 'MISSING';
    let status = 'match';
    for (const h of hosts) {
      const v = h.reachable ? (h.files?.[fname] ?? 'MISSING') : '不可达';
      values[h.id] = v;
      if (v !== refVal) status = v === 'MISSING' ? 'missing' : 'drift';
    }
    rows.push({ key: `file:${fname}`, label: `文件哈希 ${fname}`, category: '目录一致性', status, values });
  }

  const driftCount = rows.filter((r) => r.status !== 'match').length;
  return { referenceId: ref.id, rows, driftCount };
}

const driftLabels = { match: '一致', missing: '缺失', drift: '有差异', warn: '需检查', unreachable: '不可达' };
function buildMarkdownMatrix(scan, timeZone) {
  const hosts = scan.hosts || [];
  const header = ['检查维度', '分类', '状态', ...hosts.map((h) => h.name)];
  const lines = [
    `# 多机环境漂移巡检报告 · ${scan.profileName}`,
    '',
    `- **扫描时间**：${displayLocalTimestamp(new Date(scan.scannedAt), timeZone)}`,
    `- **参与主机**：${hosts.length} 台（基准：${hosts.find((h) => h.id === scan.matrix.referenceId)?.name || '-'}）`,
    `- **漂移 / 告警项**：${scan.matrix.driftCount} / ${scan.matrix.rows.length}`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
  ];
  for (const row of scan.matrix.rows) {
    lines.push(`| ${row.label} | ${row.category} | ${driftLabels[row.status] || '需检查'} | ${hosts.map((h) => String(row.values[h.id] ?? '-').replace(/\|/g, '\\|')).join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}

export async function createFleetRadar(directory, { lan } = {}) {
  const folder = path.join(directory, 'fleet-radar');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });

  let state = {
    profiles: [
      {
        id: 'default-local',
        name: '默认环境基线巡检',
        hostIds: ['local'],
        referenceHostId: 'local',
        envKeys: ['NODE_ENV', 'JAVA_HOME', 'PATH'],
        watchDir: '',
        updatedAt: new Date().toISOString(),
      },
    ],
    scans: [],
  };

  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.profiles) && parsed.profiles.length) state.profiles = parsed.profiles;
    if (Array.isArray(parsed.scans)) state.scans = parsed.scans;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  async function persist() {
    await atomicFile(file, JSON.stringify(state, null, 2));
  }

  function listAvailableHosts() {
    const items = [{ id: 'local', name: `本机 (${os.hostname()})`, address: '127.0.0.1', kind: 'local' }];
    try {
      const lanCoord = lan?.();
      const saved = lanCoord?.sharedHosts?.({ jar: false, nginx: false }, { edit: false, diagnose: true }) || [];
      for (const h of saved) {
        if (h.protocol === 'ssh' || h.mode === 'ssh') {
          items.push({ id: h.id, name: h.name || h.address, address: `${h.address}:${h.port || 22}`, kind: 'ssh' });
        }
      }
    } catch { /* optional */ }
    return items;
  }

  return {
    async request(action, payload = {}, access = { edit: true, scan: true }) {
      if (action === 'get') {
        return {
          profiles: state.profiles,
          scans: state.scans.slice(0, 20),
          availableHosts: listAvailableHosts(),
        };
      }

      if (action === 'save-profile') {
        if (!access.edit) throw fail('未授予环境基线方案编辑权限。', 403);
        const name = String(payload.name || '').trim().slice(0, 80);
        if (!name) throw fail('请填写巡检方案名称。');
        const hostIds = Array.isArray(payload.hostIds) && payload.hostIds.length
          ? [...new Set(payload.hostIds.map((id) => String(id)))]
          : ['local'];
        const envKeys = (Array.isArray(payload.envKeys) ? payload.envKeys : String(payload.envKeys || '').split(/[,\s]+/))
          .map((k) => String(k).trim()).filter(Boolean).slice(0, 30);
        const existing = payload.id ? state.profiles.find((p) => p.id === payload.id) : null;
        const item = {
          id: existing?.id || randomUUID(),
          name,
          hostIds,
          referenceHostId: hostIds.includes(payload.referenceHostId) ? payload.referenceHostId : hostIds[0],
          envKeys,
          watchDir: String(payload.watchDir || '').trim().slice(0, 400),
          updatedAt: new Date().toISOString(),
        };
        if (existing) Object.assign(existing, item);
        else state.profiles.unshift(item);
        await persist();
        return { profiles: state.profiles, scans: state.scans.slice(0, 20), availableHosts: listAvailableHosts() };
      }

      if (action === 'remove-profile') {
        if (!access.edit) throw fail('未授予巡检方案删除权限。', 403);
        state.profiles = state.profiles.filter((p) => p.id !== payload.id);
        await persist();
        return { profiles: state.profiles, scans: state.scans.slice(0, 20), availableHosts: listAvailableHosts() };
      }

      if (action === 'scan') {
        if (!access.scan) throw fail('未授予触发环境漂移扫描权限。', 403);
        const profile = state.profiles.find((p) => p.id === payload.id) || state.profiles[0];
        if (!profile) throw fail('未找到巡检方案。', 404);
        const available = listAvailableHosts();
        const hosts = [];

        for (const hostId of profile.hostIds) {
          if (hostId === 'local') {
            hosts.push(await collectBaseline({ envKeys: profile.envKeys, watchDir: profile.watchDir }));
            continue;
          }
          const info = available.find((h) => h.id === hostId);
          const identity = { id: hostId, name: info?.name || '已移除的主机', address: info?.address || '-' };
          try {
            if (!info) throw new Error('远程 SSH 档案已移除，请更新巡检方案。');
            if (access.allowSsh === false) throw new Error('未授予远程主机诊断权限。');
            const { client, platform } = await lan().routingSession(hostId);
            try {
              const baseline = await readSshBaseline(client, platform, { envKeys: profile.envKeys, watchDir: profile.watchDir });
              hosts.push({ ...baseline, ...identity });
            } finally { client.destroy(); }
          } catch (error) {
            hosts.push({ ...identity, reachable: false, error: error.message, metrics: {}, envHashes: {}, files: {} });
          }
        }

        // Allow importing an external baseline JSON snapshot for offline air-gapped comparison
        if (payload.externalBaseline && typeof payload.externalBaseline === 'object' && payload.externalBaseline.metrics) {
          hosts.push({
            id: `imported-${randomUUID().slice(0, 6)}`,
            name: String(payload.externalBaseline.name || '离线导入主机').slice(0, 60),
            address: String(payload.externalBaseline.address || '离线快照'),
            reachable: true,
            error: '',
            collectedAtMs: Number(payload.externalBaseline.collectedAtMs) || Date.now(),
            clockOffsetMs: null,
            metrics: payload.externalBaseline.metrics,
            envHashes: payload.externalBaseline.envHashes || {},
            files: payload.externalBaseline.files || {},
          });
        }

        const refId = payload.referenceHostId || profile.referenceHostId || hosts[0]?.id;
        const scan = {
          id: randomUUID(),
          profileId: profile.id,
          profileName: profile.name,
          scannedAt: new Date().toISOString(),
          hosts,
          matrix: buildDriftMatrix(hosts, refId),
        };
        state.scans.unshift(scan);
        if (state.scans.length > 20) state.scans.length = 20;
        await persist();
        return { scan, scans: state.scans.slice(0, 20), profiles: state.profiles, availableHosts: available };
      }

      if (action === 'export-baseline') {
        if (!access.scan) throw fail('未授予采集环境基线的权限。', 403);
        const profile = state.profiles.find((p) => p.id === payload.id) || state.profiles[0];
        const baseline = await collectBaseline({ envKeys: profile?.envKeys || [], watchDir: profile?.watchDir || '' });
        return { text: JSON.stringify(baseline, null, 2), filename: `环境基线-${os.hostname()}-${localFileTimestamp(new Date(), payload.timeZone)}.json` };
      }

      if (action === 'export-report') {
        const scan = state.scans.find((s) => s.id === payload.id) || state.scans[0];
        if (!scan) throw fail('暂无可导出的巡检结果，请先执行一次扫描。', 404);
        return { text: buildMarkdownMatrix(scan, payload.timeZone), filename: `环境巡检-${localFileTimestamp(new Date(scan.scannedAt), payload.timeZone)}.md` };
      }

      throw fail('未知的多机环境基线比对操作。', 404);
    },
    async close() {},
  };
}
