import { workspaceLoader } from './workspace-loader.mjs';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';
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

function killProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => { try { child.kill(); } catch { /* Process already exited. */ } });
      killer.unref?.();
    } catch { /* fallback below */ }
    try { child.kill(); } catch { /* ignore */ }
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); } catch {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
  }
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

function runbookCommand(template, params, platform = process.platform) {
  const windows = platform === 'win32';
  const environment = {};
  const names = new Map();
  const prefix = 'DEVKIT_RUNBOOK_' + randomUUID().replaceAll('-', '') + '_';
  const placeholder = /\{\{\s*([\w.-]+)\s*\}\}/g;
  const reference = (_, key) => {
    if (!names.has(key)) {
      const value = String(Object.hasOwn(params, key) ? params[key] ?? '' : '');
      if (value.includes('\0')) throw fail('脚本参数不能包含空字符。');
      const name = prefix + names.size;
      environment[name] = value;
      names.set(key, name);
    }
    return (windows ? '${env:' : '${') + names.get(key) + '}';
  };
  // The shell parses the saved template. Parameter values travel separately.
  const tokens = windows
    ? /`[\s\S]|'(?:[^']|'')*'|"(?:[^"`]|`[\s\S])*"|\{\{\s*([\w.-]+)\s*\}\}/g
    : /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\{\{\s*([\w.-]+)\s*\}\}/g;
  const command = template.replace(tokens, (token, key) => {
    if (key !== undefined) return '"' + reference(token, key) + '"';
    if (token.startsWith('"')) return token.replace(placeholder, reference);
    if (!token.startsWith("'") || !token.includes('{{')) return token;
    if (!windows) return token.replace(placeholder, (match, name) => '\'"' + reference(match, name) + '"\'');
    const content = token.slice(1, -1).replaceAll("''", "'").replace(/[`"$]/g, char => '`' + char);
    return '"' + content.replace(placeholder, reference) + '"';
  });
  return { ...buildShellCommand(command, platform), env: { ...process.env, ...environment } };
}

export async function createOpsHub(directory, { hostsPath = systemHostsPath() } = {}) {
  const folder = path.join(directory, 'ops-hub');
  await mkdir(folder, { recursive: true });
  const envFile = path.join(folder, 'env-vault.json');
  const runbookFile = path.join(folder, 'runbooks.json');
  const releaseFile = path.join(folder, 'releases.json');
  const hostsFile = path.join(folder, 'hosts-profiles.json');
  const opsAuditFile = path.join(folder, 'ops-audit.jsonl');
  const sharingAuditFile = path.join(directory, 'sharing', 'sharing-audit.jsonl');

  async function loadJson(filepath, fallback) {
    try { return JSON.parse(await readFile(filepath, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
  }

  // Legacy records get opaque identities without deriving anything from secrets.
  // These migrate on the next successful write, never just by opening the vault.
  const identify = (entries) => entries.map(e => ({ ...e, id: e.id || randomUUID() }));
  let envSets, runbooks, releases, hostProfiles;
  let envWrite = Promise.resolve();
  const modules = new Map([
    ['env-vault', workspaceLoader('团队环境配置', envFile, async () => {
      envSets = ((await loadJson(envFile, { sets: [] })).sets || []).map(set => ({
        ...set, version: set.version || randomUUID(), entries: identify(set.entries || []),
        revisions: (set.revisions || []).map(rev => ({ ...rev, id: rev.id || randomUUID() })),
      }));
    })],
    ['runbooks', workspaceLoader('脚本库', runbookFile, async () => {
      runbooks = (await loadJson(runbookFile, { items: [] })).items || [];
    })],
    ['audit-release', workspaceLoader('审计和发布', releaseFile, async () => {
      releases = (await loadJson(releaseFile, { items: [] })).items || [];
    })],
    ['net-diag', workspaceLoader('网络诊断', hostsFile, async () => {
      hostProfiles = (await loadJson(hostsFile, { profiles: [] })).profiles || [];
    })],
  ]);

  const localAudit = createAuditLog(opsAuditFile);

  async function readCombinedAudit(query = '') {
    await localAudit.flush();
    const files = [sharingAuditFile + '.previous', sharingAuditFile, opsAuditFile + '.previous', opsAuditFile];
    const chunks = await Promise.all(files.map((f) => readFile(f, 'utf8').catch(() => '')));
    const entries = [];
    for (const chunk of chunks) {
      for (const line of chunk.split('\n')) {
        if (!line.trim()) continue;
        try { entries.push(JSON.parse(line)); } catch { /* skip */ }
      }
    }
    entries.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    const q = String(query || '').trim().toLowerCase();
    const filtered = q ? entries.filter((e) => `${e.visitor || ''} ${e.action || ''} ${e.detail || ''} ${e.outcome || ''}`.toLowerCase().includes(q)) : entries;
    return filtered.slice(0, 250);
  }

  function sanitizeEnvSet(set, reveal, key, entryId) {
    return {
      ...set,
      revisions: set.revisions.map(({ id, at, by, count }) => ({ id, at, by, count })),
      entries: set.entries.map(e => {
        const masked = e.secret && (!reveal || (key !== undefined && key !== e.key) || (entryId !== undefined && entryId !== e.id));
        return { ...e, value: masked ? '••••••••' : e.value, masked };
      }),
    };
  }
  function sensitiveHistory(set) {
    return new Set([set.entries, ...(set.revisions || []).map(revision => revision.entries || [])]
      .flat().filter(entry => entry.secret).map(entry => entry.key));
  }

  function uniqueEnvKeys(entries) {
    const first = new Map();
    for (const [i, entry] of entries.entries()) {
      const key = String(entry.key || '').trim();
      if (!key) continue;
      if (first.has(key)) throw fail(`第 ${first.get(key)} 行与第 ${i + 1} 行的变量名重复，请更名或删除重复行。`);
      first.set(key, i + 1);
    }
  }

  function envConflict() {
    return fail('配置集或历史版本已变更，请刷新后重新选择。', 409);
  }

  function updateEnv(action, payload, access, actor, recordAudit) {
    const result = envWrite.then(async () => {
      if (!access.edit) throw fail('未授予环境配置编辑权限。', 403);
      if (action === 'restore-revision' && !payload.revisionId && Object.hasOwn(payload, 'index'))
        throw fail('旧版历史列表无法确认所选版本。请更新环境密钥插件，刷新后重新选择。', 409);
      const existing = envSets.find(s => s.id === payload.id);
      if (!existing && (action !== 'upsert' || payload.id)) throw envConflict();
      if (existing && (action === 'restore-revision' || payload.version !== undefined) && existing.version !== payload.version)
        throw envConflict();

      const snapshot = existing && {
        id: existing.version, at: existing.updatedAt, by: existing.updatedBy || '本机',
        count: existing.entries.length, entries: existing.entries,
      };
      const revisions = existing ? [snapshot, ...existing.revisions].slice(0, 15) : [];
      const stamp = { revisions, version: randomUUID(), updatedAt: new Date().toISOString(), updatedBy: actor };
      let next;
      let detail;
      if (action === 'upsert') {
        const name = String(payload.name || '').trim().slice(0, 80);
        const env = String(payload.env || 'dev').trim().slice(0, 32);
        if (!name) throw fail('请填写配置集名称。');
        const input = Array.isArray(payload.entries) ? payload.entries : [];
        uniqueEnvKeys(input);
        const byKey = new Map();
        for (const entry of existing?.entries || []) {
          if (!byKey.has(entry.key)) byKey.set(entry.key, []);
          byKey.get(entry.key).push(entry);
        }
        const entries = input.map(item => {
          const key = String(item.key || '').trim();
          const matches = byKey.get(key) || [];
          const prev = item.id ? matches.find(e => e.id === item.id) : matches.length === 1 ? matches[0] : undefined;
          if (item.masked && !prev?.secret) throw fail('无法匹配原变量，请刷新，或在更名时填写新的敏感值。');
          const secret = item.secret === true;
          if (!secret && !access.reveal && matches.some(e => e.secret)) throw fail('取消密钥标记需要查看敏感值权限。', 403);
          const value = item.masked ? prev.value : String(item.value ?? '');
          return { id: prev?.id || randomUUID(), key, value, secret, note: String(item.note || '').slice(0, 120) };
        }).filter(e => e.key);
        next = { id: existing?.id || randomUUID(), name, project: String(payload.project || '').trim().slice(0, 80), env, entries, ...stamp };
        detail = `${name} (${env}) · ${next.version}`;
      } else if (action === 'restore-revision') {
        const rev = existing.revisions.find(r => r.id === payload.revisionId);
        if (!rev || !Array.isArray(rev.entries)) throw envConflict();
        uniqueEnvKeys(rev.entries);
        const sensitive = sensitiveHistory(existing);
        if (!access.reveal && [...existing.entries, ...rev.entries].some(entry => sensitive.has(entry.key)))
          throw fail('恢复涉及敏感变量的版本需要查看敏感值权限。', 403);
        const entries = identify(rev.entries).map(e => ({ ...e, secret: sensitive.has(e.key) }));
        next = { ...existing, ...stamp, entries };
        detail = `${rev.id} → ${next.version} · ${existing.name} (${existing.env})`;
      } else {
        detail = existing.name;
      }

      const sets = !next ? envSets.filter(s => s !== existing)
        : existing ? envSets.map(s => s === existing ? next : s) : [next, ...envSets];
      await atomicFile(envFile, JSON.stringify({ sets }, null, 2));
      envSets = sets;
      await recordAudit(actor, 'env-vault', action, detail);
      return { sets: sets.map(s => sanitizeEnvSet(s, false)) };
    });
    envWrite = result.catch(() => {});
    return result;
  }

  const runningScripts = new Map();
  const scriptResults = new Set();
  return {
    recordAudit: (actor, module, action, detail, outcome = 'ok') => localAudit.record(actor, `${module}.${action}`, outcome, String(detail || '').slice(0, 200)),
    async request(module, action, payload = {}, context = {}) {
      await modules.get(module)?.load();
      const actor = context.actor || '本机';
      const access = context.access || { edit: true, reveal: true, run: true, control: true };
      const audit = context.audit || localAudit;
      const recordAudit = (visitor, section, method, detail, outcome = 'ok') =>
        audit.record(visitor, `${section}.${method}`, outcome, String(detail || '').slice(0, 200));

      // ── 1. Env Vault ───────────────────────────────────────────────────────
      if (module === 'env-vault') {
        if (action === 'get') {
          const reveal = payload.reveal === true && access.reveal === true;
          if (reveal) await recordAudit(actor, 'env-vault', 'reveal', payload.setId || 'all');
          return { sets: envSets.map((s) => sanitizeEnvSet(s, reveal && (!payload.setId || payload.setId === s.id), payload.key, payload.entryId)), canReveal: access.reveal === true };
        }
        if (['upsert', 'remove', 'restore-revision'].includes(action))
          return updateEnv(action, payload, access, actor, recordAudit);
        if (action === 'export') {
          const set = envSets.find((s) => s.id === payload.id);
          if (!set) throw fail('未找到配置集。', 404);
          if (payload.version !== undefined && set.version !== payload.version) throw envConflict();
          uniqueEnvKeys(set.entries);
          const includeSecrets = payload.includeSecrets === true;
          if (includeSecrets && !access.reveal) throw fail('导出明文密钥需要查看敏感值权限。', 403);
          if (includeSecrets) await recordAudit(actor, 'env-vault', 'export-secrets', `${set.name} (${set.env})`);
          const rows = set.entries.map((e) => [e.key, e.secret && !includeSecrets ? '***' : e.value]);
          if (payload.format === 'json') return { text: JSON.stringify(Object.fromEntries(rows), null, 2) };
          return { text: rows.map(([k, v]) => `${k}=${/[\s#"'$]/.test(v) ? JSON.stringify(v) : v}`).join('\n') };
        }
        if (action === 'revisions') {
          const set = envSets.find((s) => s.id === payload.id);
          if (!set) throw fail('未找到配置集。', 404);
          const sensitive = sensitiveHistory(set);
          return {
            version: set.version,
            revisions: set.revisions.map(rev => ({
              id: rev.id,
              at: rev.at,
              by: rev.by || '本机',
              count: rev.count ?? (rev.entries?.length || 0),
              entries: (rev.entries || []).map((e) => ({
                key: e.key,
                secret: sensitive.has(e.key),
                note: e.note || '',
                masked: sensitive.has(e.key),
                value: sensitive.has(e.key) ? '••••••••' : e.value,
              })),
            })),
          };
        }
        throw fail('未知的环境配置操作。', 404);
      }

      // ── 2. Runbooks ────────────────────────────────────────────────────────
      if (module === 'runbooks') {
        if (action === 'get') return { items: runbooks };
        if (action === 'upsert') {
          if (!access.edit) throw fail('未授予运维脚本编辑权限。', 403);
          const name = String(payload.name || '').trim().slice(0, 80);
          const template = String(payload.template || '').trim();
          if (!name || !template) throw fail('请填写手册名称和脚本/命令模板。');
          const existing = payload.id ? runbooks.find((r) => r.id === payload.id) : null;
          const params = (Array.isArray(payload.params) ? payload.params : []).map((p) => ({
            name: String(p.name || '').trim(),
            label: String(p.label || p.name || '').trim().slice(0, 60),
            defaultValue: String(p.defaultValue ?? ''),
            required: p.required !== false,
          })).filter((p) => p.name);
          const item = {
            id: existing?.id || randomUUID(),
            name,
            category: String(payload.category || '常用排障').trim().slice(0, 40),
            risk: ['low', 'medium', 'high'].includes(payload.risk) ? payload.risk : 'low',
            description: String(payload.description || '').trim().slice(0, 300),
            template,
            params,
            updatedAt: new Date().toISOString(),
            updatedBy: actor,
          };
          if (existing) Object.assign(existing, item);
          else runbooks.unshift(item);
          await atomicFile(runbookFile, JSON.stringify({ items: runbooks }, null, 2));
          await recordAudit(actor, 'runbooks', 'upsert', name);
          return { items: runbooks };
        }
        if (action === 'remove') {
          if (!access.edit) throw fail('未授予运维脚本删除权限。', 403);
          const removed = runbooks.find(r => r.id === payload.id);
          if (!removed) throw fail('未找到运维脚本。', 404);
          runbooks = runbooks.filter(r => r !== removed);
          await atomicFile(runbookFile, JSON.stringify({ items: runbooks }, null, 2));
          await recordAudit(actor, 'runbooks', 'remove', removed.name);
          return { items: runbooks };
        }
        const owner = context.session || 'local';
        if (action === 'cancel-run') {
          if (!access.run) throw fail('未授予执行运维脚本权限。', 403);
          const entry = runningScripts.get(payload.runId);
          if (!entry || entry.owner !== owner) throw fail('找不到当前会话正在执行的脚本。', 404);
          entry.stop('cancelled');
          return { cancelled: true };
        }
        if (action === 'run') {
          if (!access.run) throw fail('未授予执行运维脚本权限。', 403);
          const item = runbooks.find((r) => r.id === payload.id);
          if (!item) throw fail('未找到运维脚本。', 404);
          const values = payload.values && typeof payload.values === 'object' ? payload.values : {};
          const missing = (item.params || []).filter((p) => p.required !== false && !String(Object.hasOwn(values, p.name) ? values[p.name] ?? '' : '').trim());
          if (missing.length) throw fail(`缺少必填参数：${missing.map((p) => p.label || p.name).join('、')}`);
          const runId = /^[a-f0-9-]{36}$/.test(String(payload.runId || '')) ? payload.runId : randomUUID();
          if (runningScripts.has(runId) || runningScripts.size >= 8) throw fail('已有脚本正在执行，请稍后重试。', 409);
          const shell = runbookCommand(item.template, values);
          const started = Date.now();
          const execution = new Promise((resolve) => {
            const child = spawn(shell.bin, shell.args, { env: shell.env, windowsHide: true, detached: process.platform !== 'win32' });
            const chunks = [];
            let bytes = 0;
            const MAX_BYTES = 96_000;
            let settled = false;
            const formatOutput = (suffix = '') => {
              const text = decodeShellOutput(chunks).slice(0, 32_000);
              return (text + suffix).trim();
            };
            let termination = '', forced;
            const done = (val) => {
              if (settled) return;
              settled = true; clearTimeout(timer); clearTimeout(forced);
              runningScripts.delete(runId);
              resolve({ ...val, cancelled: termination === 'cancelled' });
            };
            const stop = (reason) => {
              if (settled || termination) return;
              termination = reason;
              killProcessTree(child);
              forced = setTimeout(() => done({ exitCode: -1, output: formatOutput('\n[终止返回超时]'), durationMs: Date.now() - started }), 5000);
            };
            const add = (c) => {
              if (bytes >= MAX_BYTES) return;
              const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
              const slice = bytes + buf.length > MAX_BYTES ? buf.subarray(0, MAX_BYTES - bytes) : buf;
              chunks.push(slice);
              bytes += slice.length;
            };
            child.stdout?.on('data', add);
            child.stderr?.on('data', add);
            const timer = setTimeout(() => stop('timeout'), 30_000);
            runningScripts.set(runId, { owner, stop });
            child.once('error', (err) => done({ exitCode: -1, output: err.message, durationMs: Date.now() - started }));
            child.once('close', (code) => done({
              exitCode: termination ? -1 : code ?? -1,
              output: formatOutput(termination === 'cancelled' ? '\n[已停止]' : termination === 'timeout' ? '\n[运行超时，已终止]' : ''),
              durationMs: Date.now() - started,
            }));
          });
          scriptResults.add(execution);
          const result = await execution.finally(() => scriptResults.delete(execution));
          await recordAudit(actor, 'runbooks', 'run', `${item.name} (exit ${result.exitCode})`, result.exitCode === 0 ? 'ok' : 'failed');
          return result;
        }
        throw fail('未知的运维脚本操作。', 404);
      }

      // ── 3. Audit & Release Center ──────────────────────────────────────────
      if (module === 'audit-release') {
        if (action === 'get') {
          const audit = await readCombinedAudit(payload.query || '');
          return { releases, audit };
        }
        if (action === 'upsert') {
          if (!access.edit) throw fail('未授予发布单编辑权限。', 403);
          const title = String(payload.title || '').trim().slice(0, 120);
          if (!title) throw fail('请填写发布单标题。');
          const existing = payload.id ? releases.find((r) => r.id === payload.id) : null;
          const checklist = (Array.isArray(payload.checklist) ? payload.checklist : []).map((c) => ({
            id: c.id || randomUUID(),
            label: String(c.label || '').trim(),
            module: String(c.module || ''),
            done: c.done === true,
          })).filter((c) => c.label);
          const item = {
            id: existing?.id || randomUUID(),
            title,
            version: String(payload.version || '').trim().slice(0, 40),
            project: String(payload.project || '').trim().slice(0, 80),
            gitRef: String(payload.gitRef || '').trim().slice(0, 80),
            status: ['draft', 'ready', 'released', 'rolled-back'].includes(payload.status) ? payload.status : 'draft',
            rollbackPlan: String(payload.rollbackPlan || '').trim().slice(0, 2000),
            notes: String(payload.notes || '').trim().slice(0, 4000),
            checklist,
            updatedAt: new Date().toISOString(),
            updatedBy: actor,
          };
          if (existing) Object.assign(existing, item);
          else releases.unshift(item);
          await atomicFile(releaseFile, JSON.stringify({ items: releases }, null, 2));
          await recordAudit(actor, 'audit-release', 'upsert', `${title} [${item.status}]`);
          return { releases, audit: await readCombinedAudit() };
        }
        if (action === 'remove') {
          if (!access.edit) throw fail('未授予发布单删除权限。', 403);
          const removed = releases.find(r => r.id === payload.id);
          if (!removed) throw fail('未找到发布单。', 404);
          releases = releases.filter(r => r !== removed);
          await atomicFile(releaseFile, JSON.stringify({ items: releases }, null, 2));
          await recordAudit(actor, 'audit-release', 'remove', removed.title);
          return { releases, audit: await readCombinedAudit() };
        }
        throw fail('未知的发布审计操作。', 404);
      }

      // ── 4. Network & Local Environment Diagnostics (Hosts + Ports) ─────────
      if (module === 'net-diag') {
        if (action === 'get') {
          const [systemHosts, ports] = await Promise.all([
            readFile(hostsPath, 'utf8').catch(() => ''),
            listListeningPorts().catch(() => []),
          ]);
          return { hostsPath, systemHosts, profiles: hostProfiles, ports, platform: process.platform };
        }
        if (action === 'save-profile') {
          if (!access.edit) throw fail('未授予 Hosts 方案编辑权限。', 403);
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
          if (!access.edit) throw fail('未授予 Hosts 方案编辑权限。', 403);
          hostProfiles = hostProfiles.filter((p) => p.id !== payload.id);
          await atomicFile(hostsFile, JSON.stringify({ profiles: hostProfiles }, null, 2));
          return { profiles: hostProfiles };
        }
        if (action === 'preview-hosts' || action === 'apply-hosts') {
          if (!access.control) throw fail('应用系统 Hosts 需要运行控制权限。', 403);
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
          if (!access.control) throw fail('终止占用进程需要运行控制权限。', 403);
          const pid = Number(payload.pid);
          if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) throw fail('拒绝终止系统关键进程或 DevKit 自身进程。');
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
          return { killed: pid, exited, ports: await listListeningPorts() };
        }
        throw fail('未知的网络诊断操作。', 404);
      }

      throw fail('未知的工作台模块。', 404);
    },
    async close() {
      for (const run of runningScripts.values()) run.stop('cancelled');
      await Promise.allSettled(scriptResults);
    },
  };
}
