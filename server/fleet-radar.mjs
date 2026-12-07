import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { atomicFile } from './atomic-file.mjs';

const execFileAsync = promisify(execFile);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function cmdVersion(bin, args = ['--version']) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 3500, maxBuffer: 512 * 1024 });
    const first = String(stdout || stderr || '').trim().split(/\r?\n/)[0] || '';
    return first.slice(0, 100);
  } catch {
    return '';
  }
}

async function hashDirectoryManifest(dirPath) {
  const result = {};
  const clean = String(dirPath || '').trim();
  if (!clean) return result;
  try {
    const entries = await readdir(clean, { withFileTypes: true });
    let count = 0;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || count >= 50) continue;
      const full = path.join(clean, entry.name);
      const info = await stat(full).catch(() => null);
      if (!info || info.size > 16 * 1024 * 1024) continue;
      const bytes = await readFile(full);
      result[entry.name] = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
      count++;
    }
  } catch { /* directory inaccessible */ }
  return result;
}

async function collectLocalBaseline({ envKeys = [], watchDir = '' } = {}) {
  const [nodeV, javaV, pyV, nginxV, dockerV, gitV, glibcV, ulimitV, diskPct] = await Promise.all([
    Promise.resolve(process.version),
    cmdVersion('java', ['-version']),
    cmdVersion(process.platform === 'win32' ? 'python' : 'python3', ['--version']).then((v) => v || cmdVersion('python', ['--version'])),
    cmdVersion('nginx', ['-v']),
    cmdVersion('docker', ['--version']).then((v) => v || cmdVersion('podman', ['--version'])),
    cmdVersion('git', ['--version']),
    process.platform === 'linux' ? cmdVersion('ldd', ['--version']) : Promise.resolve(process.platform === 'darwin' ? 'macOS libSystem' : 'Windows CRT'),
    process.platform === 'win32'
      ? Promise.resolve('Windows N/A')
      : execFileAsync('/bin/sh', ['-c', 'ulimit -n'], { timeout: 2500 }).then((r) => r.stdout.trim()).catch(() => ''),
    process.platform === 'win32'
      ? execFileAsync('powershell.exe', ['-NoProfile', '-Command', '$d=Get-PSDrive C; [math]::Round(($d.Used/($d.Used+$d.Free))*100,1)'], { timeout: 4000 }).then((r) => `${r.stdout.trim()}%`).catch(() => '')
      : execFileAsync('df', ['-Pk', '/'], { timeout: 3000 }).then((r) => {
          const line = r.stdout.trim().split(/\r?\n/)[1] || '';
          return line.trim().split(/\s+/)[4] || '';
        }).catch(() => ''),
  ]);

  const envHashes = {};
  for (const rawKey of envKeys) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    const val = process.env[key];
    envHashes[key] = val === undefined ? 'MISSING' : `SET#${createHash('sha256').update(val).digest('hex').slice(0, 8)}`;
  }

  const files = watchDir ? await hashDirectoryManifest(watchDir) : {};
  return {
    id: 'local',
    name: `本机 (${os.hostname()})`,
    address: '127.0.0.1',
    reachable: true,
    error: '',
    collectedAtMs: Date.now(),
    metrics: {
      os: `${process.platform} ${os.release()}`,
      arch: process.arch,
      glibc: glibcV || '-',
      cpus: `${os.cpus().length} 核`,
      memoryGb: `${(os.totalmem() / (1024 ** 3)).toFixed(1)} GB`,
      diskRoot: diskPct || '-',
      ulimitNofile: ulimitV || '-',
      node: nodeV || '未安装',
      java: javaV || '未安装',
      python: pyV || '未安装',
      nginx: nginxV || '未安装',
      containerRuntime: dockerV || '未安装',
      git: gitV || '未安装',
    },
    envHashes,
    files,
  };
}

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
    const skewSec = Number(((h.collectedAtMs - ref.collectedAtMs) / 1000).toFixed(1));
    clockValues[h.id] = h.id === ref.id ? '基准 (0s)' : `${skewSec >= 0 ? '+' : ''}${skewSec}s`;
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

function buildMarkdownMatrix(scan) {
  const hosts = scan.hosts || [];
  const header = ['检查维度', '分类', '状态', ...hosts.map((h) => h.name)];
  const lines = [
    `# 多机环境漂移巡检报告 · ${scan.profileName}`,
    '',
    `- **扫描时间**：${scan.scannedAt}`,
    `- **参与主机**：${hosts.length} 台（基准：${hosts.find((h) => h.id === scan.matrix.referenceId)?.name || '-'}）`,
    `- **漂移 / 告警项**：${scan.matrix.driftCount} / ${scan.matrix.rows.length}`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
  ];
  for (const row of scan.matrix.rows) {
    lines.push(`| ${row.label} | ${row.category} | ${row.status} | ${hosts.map((h) => String(row.values[h.id] ?? '-').replace(/\|/g, '\\|')).join(' | ')} |`);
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
            hosts.push(await collectLocalBaseline({ envKeys: profile.envKeys, watchDir: profile.watchDir }));
            continue;
          }
          const info = available.find((h) => h.id === hostId);
          // Remote SSH probe via lan-workspaces diagnose/probe when available; graceful report if offline/unsupported
          let reachable = false;
          let error = '未连接到远程 SSH 主机（可在远程主机与终端中验证连接后重试）';
          const metrics = {};
          try {
            const lanCoord = lan?.();
            if (lanCoord && info) {
              const diag = await lanCoord.hostRequest('diagnose', { id: hostId });
              if (diag?.ok || diag?.steps?.some?.((s) => s.ok)) {
                reachable = true;
                error = '';
                metrics.os = diag.os || 'SSH 远程主机';
                metrics.arch = diag.arch || '-';
                metrics.glibc = '-';
                metrics.cpus = '-';
                metrics.memoryGb = '-';
                metrics.diskRoot = '-';
                metrics.ulimitNofile = '-';
                metrics.node = diag.nodeVersion || '-';
                metrics.java = diag.javaVersion || '-';
                metrics.python = '-';
                metrics.nginx = '-';
                metrics.containerRuntime = '-';
                metrics.git = '-';
              } else {
                error = diag?.summary || diag?.error || error;
              }
            }
          } catch (err) {
            error = err.message || error;
          }
          hosts.push({
            id: hostId,
            name: info?.name || hostId,
            address: info?.address || '-',
            reachable,
            error,
            collectedAtMs: Date.now(),
            metrics,
            envHashes: {},
            files: {},
          });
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
        const profile = state.profiles.find((p) => p.id === payload.id) || state.profiles[0];
        const baseline = await collectLocalBaseline({ envKeys: profile?.envKeys || [], watchDir: profile?.watchDir || '' });
        return { text: JSON.stringify(baseline, null, 2), filename: `devkit-baseline-${os.hostname()}.json` };
      }

      if (action === 'export-report') {
        const scan = state.scans.find((s) => s.id === payload.id) || state.scans[0];
        if (!scan) throw fail('暂无可导出的巡检结果，请先执行一次扫描。', 404);
        return { text: buildMarkdownMatrix(scan), filename: `fleet-drift-${scan.id.slice(0, 8)}.md` };
      }

      throw fail('未知的多机环境基线比对操作。', 404);
    },
    async close() {},
  };
}
