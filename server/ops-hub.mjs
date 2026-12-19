import { workspaceLoader } from './workspace-loader.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { decodeShellOutput } from './shell-output.mjs';
import { createAuditLog } from './sharing-visitors.mjs';

const execFileAsync = promisify(execFile);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const HOSTS_MARKER_START = '# >>> DevKit Hosts Start >>>';
const HOSTS_MARKER_END = '# <<< DevKit Hosts End <<<';

export function systemHostsPath(platform = process.platform) {
  return platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/hosts';
}

function sanitizeProfileContent(content) {
  return String(content || '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== HOSTS_MARKER_START && line.trim() !== HOSTS_MARKER_END)
    .join('\n')
    .trim();
}

function mergeHostsContent(baseText, activeProfiles) {
  const pattern = new RegExp(`\\r?\\n?${HOSTS_MARKER_START}[\\s\\S]*?${HOSTS_MARKER_END}\\r?\\n?`, 'g');
  const cleaned = baseText.replace(pattern, '').trimEnd();
  if (!activeProfiles.length) return cleaned + '\n';
  const block = [
    HOSTS_MARKER_START,
    ...activeProfiles.flatMap((p) => [`# Profile: ${p.name}`, sanitizeProfileContent(p.content)]),
    HOSTS_MARKER_END,
  ].join('\n');
  return `${cleaned}\n\n${block}\n`;
}

function parseLsofListening(stdout) {
  const rows = [];
  for (const line of String(stdout || '').split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 9) continue;
    const rawName = parts[8] === '(LISTEN)' ? parts[7] : parts[8];
    const addrPort = rawName.replace(/->.*$/, '');
    const idx = addrPort.lastIndexOf(':');
    const port = idx >= 0 ? Number(addrPort.slice(idx + 1)) : 0;
    const proto = /udp/i.test(parts[7] || '') ? 'UDP' : 'TCP';
    if (port > 0) rows.push({ protocol: proto, address: addrPort.slice(0, idx), port, pid: Number(parts[1]) || 0, process: parts[0] });
  }
  return rows;
}

async function listListeningPorts() {
  const ports = [];
  if (process.platform === 'win32') {
    const [{ stdout: netOut }, { stdout: taskOutBuf }] = await Promise.all([
      execFileAsync('netstat', ['-ano'], { timeout: 6000, maxBuffer: 4 * 1024 * 1024 }).catch(() => ({ stdout: '' })),
      execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 6000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' }).catch(() => ({ stdout: Buffer.alloc(0) })),
    ]);
    const taskOut = decodeShellOutput(taskOutBuf);
    const pidNames = new Map();
    for (const line of taskOut.split(/\r?\n/)) {
      const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
      if (m) pidNames.set(Number(m[2]), m[1]);
    }
    for (const line of netOut.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) continue;
      const proto = parts[0];
      if (!['TCP', 'UDP'].includes(proto)) continue;
      if (proto === 'TCP' && parts[3] !== 'LISTENING') continue;
      const local = parts[1];
      const lastColon = local.lastIndexOf(':');
      if (lastColon < 0) continue;
      const address = local.slice(0, lastColon);
      const port = Number(local.slice(lastColon + 1));
      const pid = Number(proto === 'TCP' ? parts[4] : parts[3]);
      if (!Number.isInteger(port) || port <= 0) continue;
      ports.push({ protocol: proto, address, port, pid, process: pidNames.get(pid) || `PID ${pid}` });
    }
  } else if (process.platform === 'darwin') {
    const results = await Promise.all([['-iTCP', '-sTCP:LISTEN'], ['-iUDP']].map(args =>
      execFileAsync('lsof', ['-n', '-P', ...args], { timeout: 6000, maxBuffer: 4 * 1024 * 1024 }).catch(error => ({ stdout: error.stdout || '' }))));
    for (const { stdout } of results) ports.push(...parseLsofListening(stdout));
  } else {
    // Linux (amd64 / ARM64 / Kylin)
    let usedLsof = false;
    const { stdout } = await execFileAsync('ss', ['-tulpn'], { timeout: 6000, maxBuffer: 4 * 1024 * 1024 }).catch(async () => {
      usedLsof = true;
      return execFileAsync('lsof', ['-i', '-P', '-n', '-sTCP:LISTEN'], { timeout: 6000, maxBuffer: 4 * 1024 * 1024 }).catch(() => ({ stdout: '' }));
    });
    if (usedLsof) {
      ports.push(...parseLsofListening(stdout));
    } else {
      for (const line of stdout.split(/\r?\n/).slice(1)) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5) continue;
        if (/^(?:tcp|udp)/i.test(parts[0])) {
          const local = parts[4];
          const idx = local.lastIndexOf(':');
          const port = idx >= 0 ? Number(local.slice(idx + 1)) : 0;
          const procM = /"([^"]+)",pid=(\d+)/.exec(line);
          if (port > 0) ports.push({ protocol: parts[0].toUpperCase(), address: local.slice(0, idx), port, pid: procM ? Number(procM[2]) : 0, process: procM ? procM[1] : '' });
        }
      }
    }
  }
  const unique = new Map();
  for (const item of ports) unique.set(`${item.protocol}:${item.address}:${item.port}:${item.pid}`, item);
  return [...unique.values()].sort((a, b) => a.port - b.port);
}

export async function createOpsHub(directory, { hostsPath = systemHostsPath(), readPorts = listListeningPorts } = {}) {
  const folder = path.join(directory, 'ops-hub');
  await mkdir(folder, { recursive: true });
  const hostsFile = path.join(folder, 'hosts-profiles.json');
  const opsAuditFile = path.join(folder, 'ops-audit.jsonl');

  async function loadJson(filepath, fallback) {
    try { return JSON.parse(await readFile(filepath, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
  }

  let hostProfiles;
  const modules = new Map([
    ['net-diag', workspaceLoader('网络诊断', hostsFile, async () => {
      hostProfiles = (await loadJson(hostsFile, { profiles: [] })).profiles || [];
    })],
  ]);

  const localAudit = createAuditLog(opsAuditFile);

  return {
    recordAudit: (actor, module, action, detail, outcome = 'ok') => localAudit.record(actor, `${module}.${action}`, outcome, String(detail || '').slice(0, 200)),
    async request(module, action, payload = {}, context = {}) {
      await modules.get(module)?.load();
      const actor = context.actor || '本机';
      const audit = context.audit || localAudit;
      const recordAudit = (visitor, section, method, detail, outcome = 'ok') =>
        audit.record(visitor, `${section}.${method}`, outcome, String(detail || '').slice(0, 200));

      if (module === 'net-diag') {
        const { edit, control } = context.access ?? { edit: true, control: true };
        if (['save-profile', 'remove-profile'].includes(action) && edit !== true)
          throw fail('未授予 Hosts 方案编辑权限。', 403);
        if (action === 'get') {
          if (payload?.section === 'ports') return { ports: await readPorts().catch(() => []), platform: process.platform };
          const [systemHosts, ports] = await Promise.all([
            readFile(hostsPath, 'utf8').catch(() => ''),
            payload?.section === 'hosts' ? [] : readPorts().catch(() => []),
          ]);
          return { hostsPath, systemHosts, profiles: hostProfiles, ports, platform: process.platform };
        }
        if (action === 'save-profile') {
          const name = String(payload.name || '').trim().slice(0, 80);
          if (!name) throw fail('请填写 Hosts 方案名称。');
          const existing = payload.id ? hostProfiles.find((p) => p.id === payload.id) : null;
          const item = {
            id: existing?.id || randomUUID(),
            name,
            enabled: payload.enabled === true,
            content: String(payload.content || ''),
            updatedAt: new Date().toISOString(),
          };
          if (existing) Object.assign(existing, item);
          else hostProfiles.unshift(item);
          await atomicFile(hostsFile, JSON.stringify({ profiles: hostProfiles }, null, 2));
          await recordAudit(actor, 'net-diag', 'save-hosts-profile', name);
          return { profiles: hostProfiles };
        }
        if (action === 'remove-profile') {
          hostProfiles = hostProfiles.filter((p) => p.id !== payload.id);
          await atomicFile(hostsFile, JSON.stringify({ profiles: hostProfiles }, null, 2));
          return { profiles: hostProfiles };
        }
        if (action === 'preview-hosts' || action === 'apply-hosts') {
          if (control !== true) throw fail('应用系统 Hosts 需要运行控制权限。', 403);
          const current = await readFile(hostsPath, 'utf8');
          const enabled = hostProfiles.filter((p) => p.enabled);
          const merged = mergeHostsContent(current, enabled);
          if (action === 'preview-hosts') return { current, merged, hostsPath, names: enabled.map(p => p.name) };
          if (payload.expected !== undefined && (payload.expected !== merged || payload.before !== current)) {
            throw fail('系统文件或已启用方案已变化，请重新预览。', 409);
          }
          await atomicFile(path.join(folder, 'hosts.backup.txt'), current);
          try {
            // Write in place so OS-managed ACLs, symlinks, and container bind mounts stay intact.
            await writeFile(hostsPath, merged, 'utf8');
          } catch (err) {
            if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
              throw fail(process.platform === 'win32'
                ? `无权写入 ${hostsPath}，请以管理员身份运行 DevKit，或复制预览内容手动更新。`
                : `无权写入 ${hostsPath}，请使用具备写入权限的账号（如 sudo）或复制预览内容手动应用。`, 403);
            }
            throw err;
          }
          await recordAudit(actor, 'net-diag', 'apply-hosts', `${hostProfiles.filter((p) => p.enabled).length} 个启用方案`);
          return { systemHosts: merged, applied: true };
        }
        if (action === 'kill-port') {
          if (control !== true) throw fail('终止占用进程需要运行控制权限。', 403);
          const pid = Number(payload.pid);
          if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) throw fail('拒绝终止系统关键进程或 DevKit 自身进程。');
          const current = await readPorts();
          if (!current.some(row => row.pid === pid && row.port === payload.port &&
              row.protocol === payload.protocol && row.address === payload.address && row.process === payload.process)) {
            throw fail('端口占用或进程信息已变化，请刷新列表并重新确认。', 409);
          }
          try {
            process.kill(pid, 'SIGTERM');
          } catch (err) {
            if (err.code !== 'ESRCH') throw fail('无法终止此进程，请检查主机上的运行权限。');
          }
          let exited = false;
          for (let attempt = 0; attempt < 20; attempt++) {
            try { process.kill(pid, 0); }
            catch (error) { if (error.code === 'ESRCH') exited = true; break; }
            await delay(100);
          }
          await recordAudit(actor, 'net-diag', 'kill-port', `PID ${pid}`);
          return { killed: pid, exited, ports: await readPorts() };
        }
        throw fail('未知的网络诊断操作。', 404);
      }

      throw fail('未知的工作台模块。', 404);
    },
    async close() { await localAudit.flush(); },
  };
}
