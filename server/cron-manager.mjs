import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';
import { jobRunner } from './backend-launch.mjs';
import { officialPlugins } from './official-plugins.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function parseCronField(field, min, max, wrapSunday = false) {
  const values = new Set();
  for (const part of field.split(',')) {
    if (!/^(?:\*|\d+(?:-\d+)?)(?:\/\d+)?$/.test(part)) throw new Error(`字段无效：${part}`);
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number.parseInt(stepPart, 10);
    if (!Number.isInteger(step) || step < 1) throw new Error(`步长无效：${part}`);
    let start = min, end = max;
    if (rangePart !== '*') {
      const bounds = rangePart.split('-');
      if (bounds.length > 2) throw new Error(`范围无效：${part}`);
      start = Number.parseInt(bounds[0], 10);
      end = bounds.length === 2 ? Number.parseInt(bounds[1], 10) : stepPart === undefined ? start : max;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > (wrapSunday ? 7 : max) || start > end) {
        throw new Error(`字段超出范围：${part}`);
      }
    }
    for (let v = start; v <= end; v += step) values.add(wrapSunday && v === 7 ? 0 : v);
  }
  if (!values.size) throw new Error(`字段为空：${field}`);
  return values;
}

function zonedParts(date, tz) {
  if (!tz) return { min: date.getMinutes(), hour: date.getHours(), dom: date.getDate(), mon: date.getMonth() + 1, dow: date.getDay() };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false, minute: 'numeric', hour: 'numeric', day: 'numeric', month: 'numeric', weekday: 'short',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { min: Number(parts.minute), hour: Number(parts.hour) % 24, dom: Number(parts.day), mon: Number(parts.month), dow: dowMap[parts.weekday] ?? 0 };
}

export function computeNextRuns(expr, tz = '', count = 5, fromMs = Date.now()) {
  const tokens = expr.trim().split(/\s+/);
  if (tokens.length !== 5 && tokens.length !== 6) throw new Error('支持 5 字段或 6 字段 Cron 表达式');
  const [minF, hourF, domF, monF, dowF] = tokens.length === 6 ? tokens.slice(1) : tokens;
  const seconds = [...parseCronField(tokens.length === 6 ? tokens[0] : '0', 0, 59)].sort((a, b) => a - b);
  const mins = parseCronField(minF, 0, 59);
  const hours = parseCronField(hourF, 0, 23);
  const doms = parseCronField(domF, 1, 31);
  const mons = parseCronField(monF, 1, 12);
  const dows = parseCronField(dowF, 0, 6, true);
  const domAny = domF === '*';
  const dowAny = dowF === '*';
  if (tz) new Intl.DateTimeFormat('en-US', { timeZone: tz });
  const runs = [];
  const cursor = new Date(Math.floor(fromMs / 60_000) * 60_000);
  const maxSteps = 525_600; // up to 1 year minute scan
  for (let step = 0; step < maxSteps && runs.length < count; step++) {
    const p = zonedParts(cursor, tz);
    if (!mons.has(p.mon)) {
      // Advance to the start of the next day (00:00 in target timezone, conservative for DST).
      const skip = Math.max(1, 24 * 60 - (p.hour * 60 + p.min) - 60);
      cursor.setUTCMinutes(cursor.getUTCMinutes() + (p.hour < 23 ? skip : 60 - p.min));
      continue;
    }
    const dayMatch = domAny && dowAny ? true : domAny ? dows.has(p.dow) : dowAny ? doms.has(p.dom) : (doms.has(p.dom) || dows.has(p.dow));
    if (!dayMatch) {
      const skip = Math.max(1, 24 * 60 - (p.hour * 60 + p.min) - 60);
      cursor.setUTCMinutes(cursor.getUTCMinutes() + (p.hour < 23 ? skip : 60 - p.min));
      continue;
    }
    if (!hours.has(p.hour)) { cursor.setUTCMinutes(cursor.getUTCMinutes() + Math.max(1, 60 - p.min)); continue; }
    if (mins.has(p.min)) {
      for (const second of seconds) {
        const time = cursor.getTime() + second * 1000;
        if (time > fromMs) runs.push(new Date(time).toISOString());
        if (runs.length >= count) break;
      }
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  if (!runs.length) throw new Error('未来一年内无匹配触发时间');
  return runs;
}

function escapeXml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function scheduleFields(expr) {
  const tokens = expr.trim().split(/\s+/);
  return (tokens.length === 6 ? tokens : ['0', ...tokens]).map((field, index) => {
    const [min, max] = [[0, 59], [0, 59], [0, 23], [1, 31], [1, 12], [0, 6]][index];
    return { any: field === '*', values: [...parseCronField(field, min, max, index === 5)].sort((a, b) => a - b) };
  });
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const padTime = value => String(value).padStart(2, '0');
const onlyZero = ({ values }) => values.length === 1 && values[0] === 0;

function scheduleVariants(fields) {
  const [second, minute, hour, day, month, weekday] = fields;
  const any = { any: true, values: [] };
  return day.any || weekday.any ? [fields] : [
    [second, minute, hour, day, month, any], [second, minute, hour, any, month, weekday],
  ];
}

function launchdCalendar(fields) {
  const keys = ['Minute', 'Hour', 'Day', 'Month', 'Weekday'];
  const calendar = new Set();
  for (const variant of scheduleVariants(fields)) {
    const dates = variant.slice(1);
    if (dates.every(field => field.any)) dates[0] = { ...dates[0], any: false };
    if (dates.reduce((count, field) => count * (field.any ? 1 : field.values.length), 1) + calendar.size > 1000) return '';
    const rows = dates.reduce((rows, field, index) => field.any ? rows : rows.flatMap(row =>
      field.values.map(value => row + `<key>${keys[index]}</key><integer>${value}</integer>`)), ['']);
    rows.forEach(row => calendar.add(`    <dict>${row}</dict>`));
  }
  return `  <key>StartCalendarInterval</key>\n  <array>\n${[...calendar].join('\n')}\n  </array>\n`;
}

function windowsSchedules(fields) {
  const [, minute, hour, day, month, weekday] = fields;
  if (!month.any || (!day.any && !weekday.any)) return [];
  if (hour.any && day.any && weekday.any) {
    const gap = minute.values[1] - minute.values[0];
    if (minute.values[0] === 0 && gap > 0 && minute.values.length * gap === 60 &&
        minute.values.every((value, index) => value === index * gap)) return [`/SC MINUTE /MO ${gap} /ST 00:00`];
  }
  if (minute.values.length * hour.values.length > 120) return [];
  const kind = !day.any ? `/SC MONTHLY /D ${day.values.join(',')}` : weekday.any ? '/SC DAILY'
    : `/SC WEEKLY /D ${weekday.values.map(value => weekdays[value].toUpperCase()).join(',')}`;
  return hour.values.flatMap(h => minute.values.map(m => `${kind} /ST ${padTime(h)}:${padTime(m)}`));
}

function quoteShell(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function buildPlatformSnippets(job) {
  const name = job.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'devkit-job';
  const fields = scheduleFields(job.schedule);
  const cwd = job.cwd || '';
  const tz = job.timezone || '';
  const description = job.name.replace(/[\r\n]/g, ' ').replaceAll('%', '%%');
  const shell = cwd ? `cd ${quoteShell(cwd)} && (\n${job.command}\n)` : job.command;
  const cronCommand = /[\r\n%]/.test(shell)
    ? `printf \%s '${Buffer.from(shell).toString('base64')}' | base64 -d | /bin/sh`.replace('printf %', 'printf \\%')
    : shell;
  const minutePlan = onlyZero(fields[0]);
  const calendar = minutePlan && !tz ? launchdCalendar(fields) : '';
  const encoded = Buffer.from(`${cwd ? "Set-Location -LiteralPath '" + cwd.replaceAll("'", "''") + "' -ErrorAction Stop; " : ''}${job.command}`, 'utf16le').toString('base64');
  const schedules = minutePlan && !tz ? windowsSchedules(fields) : [];
  const joined = (field, format = String) => field.any ? '*' : field.values.map(format).join(',');
  const onCalendar = scheduleVariants(fields).map(([second, minute, hour, day, month, weekday]) =>
    `OnCalendar=${weekday.any ? '' : joined(weekday, value => weekdays[value]) + ' '}*-${joined(month, padTime)}-${joined(day, padTime)} ${joined(hour, padTime)}:${joined(minute, padTime)}:${joined(second, padTime)}${tz ? ' ' + tz : ''}`).join('\n');
  return {
    linuxCron: minutePlan
      ? `${tz ? 'CRON_TZ=' + tz + '\n' : ''}${job.schedule.trim().split(/\s+/).slice(-5).join(' ')} ${cronCommand}`
      : '此计划包含秒级触发。可使用下方 systemd 定时器和服务单元。',
    systemdTimer: `# ${name}.timer\n[Unit]\nDescription=${description}\n\n[Timer]\n${onCalendar}\nAccuracySec=1s\nUnit=${name}.service\n\n[Install]\nWantedBy=timers.target`,
    systemdService: `# ${name}.service\n[Unit]\nDescription=${description}\n\n[Service]\nType=oneshot\nExecStart=/bin/sh -c "${shell.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('%', '%%').replaceAll('$', () => '$$')}"`,
    windowsSchtasks: schedules.length && encoded.length <= 200
      ? schedules.map((schedule, index) => `schtasks /Create /TN "DevKit-${name}${schedules.length > 1 ? '-' + (index + 1) : ''}" /TR "powershell.exe -NoProfile -EncodedCommand ${encoded}" ${schedule} /F`).join('\n')
      : '此计划或命令超出 schtasks 能完整表达的范围。可在 DevKit 内运行，或将较长命令保存为脚本后重新导出。',
    macosLaunchd: calendar
      ? `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>com.devkit.${escapeXml(name)}</string>\n${cwd ? `  <key>WorkingDirectory</key><string>${escapeXml(cwd)}</string>\n` : ''}  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>${escapeXml(job.command)}</string></array>\n${calendar}</dict></plist>`
      : '此计划包含指定时区、秒级触发或超过 1,000 个日历组合。可在 DevKit 内运行。',
  };
}

export async function createCronManager(directory, plugins = officialPlugins) {
  const folder = path.join(directory, 'cron-jobs');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });
  let state = { jobs: [], history: [] };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(parsed?.jobs) || parsed.jobs.some(job => !job || typeof job.id !== 'string' || typeof job.command !== 'string' || typeof job.schedule !== 'string') ||
        (parsed.history !== undefined && (!Array.isArray(parsed.history) || parsed.history.some(row => !row || typeof row.startedAt !== 'string')))) {
      throw new Error('定时任务配置格式错误。');
    }
    state = { jobs: parsed.jobs, history: parsed.history ?? [] };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const running = new Map();
  let closed = false;
  let saveChain = Promise.resolve();
  // Keep the rejection on this request. Only the queue tail swallows errors
  // so the next attempt can use the last *committed* configuration.
  function enqueue(operation) {
    const result = saveChain.then(operation);
    saveChain = result.catch(() => {});
    return result;
  }

  // Runtime state never publishes an uncommitted change as a saved choice.
  const nextTimes = new Map();
  const pendingPauses = new Set();
  const unsavedRuns = new Map();
  const nextTime = job => nextTimes.get(job.id) ?? job.nextRunAt;
  const byTime = (a, b) => b.startedAt.localeCompare(a.startedAt);
  const pauseWarning = '任务已临时停调，但暂停尚未保存。重启后可能恢复调度，请检查配置目录并重试暂停。';
  const historyWarning = '执行历史尚未保存，重启后可能丢失。请检查配置目录并重试保存，无需重新执行任务。';
  function snapshot() {
    const active = [...running.values()].flatMap(run => run.record?.status === 'running' ? [run.record] : []);
    return {
      jobs: state.jobs.map(job => ({ ...job, nextRunAt: nextTime(job), running: running.has(job.id), pausePending: pendingPauses.has(job.id) })),
      history: [...active, ...unsavedRuns.values(), ...state.history].sort(byTime).slice(0, 100).map(row => ({ ...row })),
      pauseWarning: pendingPauses.size ? pauseWarning : '',
      historyWarning: unsavedRuns.size ? historyWarning : '',
    };
  }
  async function persist(candidate, resetId) {
    const jobs = candidate.jobs.map(job => job.id === resetId ? job : { ...job, nextRunAt: nextTime(job) });
    await atomicFile(file, JSON.stringify({ ...candidate, jobs }, null, 2));
    state = candidate;
    if (resetId) nextTimes.delete(resetId);
  }
  async function saveJob(id, replacement) {
    const existing = state.jobs.find(job => job.id === id);
    const pausing = existing?.enabled && replacement?.enabled === false;
    if (pausing) pendingPauses.add(id);
    if (replacement?.enabled && pendingPauses.has(id)) throw fail(pauseWarning, 409);
    const jobs = !replacement ? state.jobs.filter(job => job.id !== id)
      : existing ? state.jobs.map(job => job.id === id ? replacement : job) : [replacement, ...state.jobs];
    try { await persist({ ...state, jobs }, id); }
    catch { throw fail(pausing ? pauseWarning : '定时任务变更未保存。请检查配置目录并重试。', 503); }
    pendingPauses.delete(id);
    return snapshot();
  }
  async function saveHistory() {
    if (!unsavedRuns.size) return;
    const completed = [...unsavedRuns.values()].reverse().sort(byTime);
    const jobs = state.jobs.map(job => {
      const record = completed.find(row => row.jobId === job.id);
      return record ? { ...job, lastRunAt: record.startedAt, lastStatus: record.status } : job;
    });
    const history = [...completed, ...state.history].sort(byTime).slice(0, 200);
    try { await persist({ jobs, history }); }
    catch { throw fail(historyWarning, 503); }
    for (const row of completed) unsavedRuns.delete(row.id);
  }

  // Keep one host-owned timer. Disabled or missing plugins pause the entire
  // schedule without changing individual jobs or replaying missed times.
  let enabled;
  const pausedCount = () => enabled ? 0 : state.jobs.filter(job => job.enabled).length;
  function refreshSchedule() {
    if (closed) return;
    let active;
    try { active = !plugins || plugins.has('cron-jobs'); }
    catch { active = false; }
    if (active === enabled) return;
    enabled = active;
    if (!enabled) {
      const count = pausedCount();
      if (count) console.warn(`已有 ${count} 个定时任务暂停。安装并启用「定时任务」后将从下次计划时间恢复，不补跑错过的任务。`);
      return;
    }
    const now = Date.now();
    let changed = false;
    for (const job of state.jobs) {
      if (!job.enabled || Date.parse(nextTime(job)) > now) continue;
      try {
        nextTimes.set(job.id, computeNextRuns(job.schedule, job.timezone, 1, now)[0]);
        changed = true;
      } catch { /* keep invalid schedules for editing */ }
    }
    if (changed) void enqueue(() => persist(state)).catch(() => console.error('下次计划时间未保存，将按当前计划重新计算。'));
  }
  const unsubscribe = plugins?.onChange(refreshSchedule);
  refreshSchedule();

  function runJob(job, trigger) {
    if (closed) throw fail('定时任务中心已经停止。', 503);
    if (running.has(job.id)) throw fail('该任务正在执行中，请等待完成或先停止。', 409);
    // Reserve the job synchronously, before the store acquires its file lock.
    const due = nextTime(job);
    const ready = Promise.withResolvers();
    const run = { stop() { this.cancelled = true; } };
    running.set(job.id, run);
    run.done = (async () => {
      const release = await acquireWorkspaceLease('cron-jobs', plugins);
      try {
        if (closed || run.cancelled || !state.jobs.includes(job)) throw fail('任务启动已取消。', 409);
        if (trigger === 'schedule') {
          if (!enabled || !job.enabled || pendingPauses.has(job.id) || nextTime(job) !== due) throw fail('计划已变更。', 409);
          nextTimes.set(job.id, computeNextRuns(job.schedule, job.timezone, 1)[0]);
        }
        const child = launch(job, trigger);
        run.record = child.record;
        run.stop = child.stop;
        ready.resolve({ record: child.record, done: run.done });
        await child.done;
      } finally { await release(); }
    })().finally(() => running.delete(job.id));
    run.done.catch(ready.reject);
    return ready.promise;
  }

  function launch(job, trigger) {
    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const shell = buildShellCommand(job.command);
    const windows = process.platform === 'win32';
    const child = spawn(windows ? process.execPath : shell.bin, windows ? [jobRunner, job.id, shell.bin, ...shell.args] : shell.args, {
      cwd: job.cwd || process.cwd(),
      windowsHide: true,
      detached: !windows,
      env: { ...process.env, ...(job.env || {}), ...(windows ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    });
    const chunks = [];
    let bytes = 0;
    const MAX_BYTES = 72_000;
    const append = (chunk) => {
      if (bytes >= MAX_BYTES) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const slice = bytes + buf.length > MAX_BYTES ? buf.subarray(0, MAX_BYTES - bytes) : buf;
      chunks.push(slice);
      bytes += slice.length;
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timeoutMs = Math.min(600_000, Math.max(5_000, (Number(job.timeoutSec) || 60) * 1000));
    let timedOut = false;
    let stopped = false;
    function kill() {
      if (!child.pid) return;
      try {
        if (windows) child.kill();
        else process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);

    const record = { id: runId, jobId: job.id, jobName: job.name, trigger, startedAt, status: 'running', exitCode: null, durationMs: 0, output: '' };
    const done = new Promise((resolve) => {
      let settled = false;
      const finalize = (code, errMsg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        record.durationMs = Date.now() - t0;
        record.exitCode = code ?? -1;
        record.status = timedOut ? 'timeout' : stopped ? 'cancelled' : code === 0 ? 'success' : 'failed';
        const decoded = decodeShellOutput(chunks).slice(0, 24_000).trim();
        record.output = (errMsg ? `[error] ${errMsg}\n` : '') + decoded;
        // Report the actual execution result even when persisting it fails.
        // A retry must only write history, never launch the command twice.
        unsavedRuns.set(record.id, record);
        if (unsavedRuns.size > 200) unsavedRuns.delete(unsavedRuns.keys().next().value);
        enqueue(saveHistory).catch(() => console.error(historyWarning)).then(() => resolve(record));
      };
      child.once('error', (err) => finalize(-1, err.message));
      if (!windows) child.once('exit', kill);
      child.once('close', (code) => finalize(code));
    });
    return { record, done, stop() { stopped = true; kill(); } };
  }

  // Lightweight background scheduler
  const ticker = setInterval(() => {
    if (!enabled) return;
    const now = Date.now();
    for (const job of state.jobs) {
      if (!job.enabled || pendingPauses.has(job.id) || running.has(job.id)) continue;
      try {
        const nextTs = Date.parse(nextTime(job));
        if (nextTs && nextTs <= now) {
          void runJob(job, 'schedule').catch(() => refreshSchedule());
        } else if (!nextTs) {
          nextTimes.set(job.id, computeNextRuns(job.schedule, job.timezone, 1)[0]);
        }
      } catch { /* invalid expression skipped */ }
    }
  }, 1000);
  ticker.unref?.();

  return {
    get pausedJobCount() { return pausedCount(); },
    async request(action, payload = {}, access = { edit: true, control: true }) {
      if (action === 'get') return snapshot();
      if (action === 'retry-history') {
        if (!access.control) throw fail('未授予任务运行控制权限。', 403);
        return enqueue(async () => { await saveHistory(); return snapshot(); });
      }
      if (action === 'preview') {
        const schedule = String(payload.schedule || '').trim();
        if (!schedule) throw fail('请输入 Cron 表达式。');
        try {
          return { nextRuns: computeNextRuns(schedule, payload.timezone || '', 6) };
        } catch (err) {
          throw fail(`Cron 表达式无效：${err.message}`);
        }
      }
      if (action === 'snippet') {
        const job = state.jobs.find((j) => j.id === payload.id);
        if (!job) throw fail('未找到定时任务。', 404);
        return buildPlatformSnippets(job);
      }
      if (action === 'upsert') return enqueue(() => {
        if (!access.edit) throw fail('未授予定时任务编辑权限。', 403);
        const name = String(payload.name || '').trim().slice(0, 80);
        const schedule = String(payload.schedule || '').trim();
        const command = String(payload.command || '').trim();
        if (!name || !schedule || !command) throw fail('请填写任务名称、Cron 表达式与执行命令。');
        let nextRunAt = '';
        try { nextRunAt = computeNextRuns(schedule, payload.timezone || '', 1)[0]; }
        catch (err) { throw fail(`Cron 表达式无效：${err.message}`); }
        const existing = payload.id ? state.jobs.find((j) => j.id === payload.id) : null;
        if (payload.id && !existing) throw fail('任务已移除，请刷新后重试。', 409);
        const enabled = payload.enabled === true;
        if ((enabled || existing?.enabled) && existing?.enabled !== enabled && !access.control) {
          throw fail('启用或停用定时调度需要运行控制权限。', 403);
        }
        const job = {
          id: existing?.id || randomUUID(),
          name,
          schedule,
          timezone: String(payload.timezone || '').trim(),
          command,
          cwd: String(payload.cwd || '').trim(),
          project: String(payload.project || '').trim().slice(0, 80),
          timeoutSec: Math.min(600, Math.max(5, Number(payload.timeoutSec) || 60)),
          enabled,
          nextRunAt,
          lastRunAt: existing?.lastRunAt || '',
          lastStatus: existing?.lastStatus || 'idle',
          updatedAt: new Date().toISOString(),
        };
        return saveJob(job.id, job);
      });
      if (action === 'remove') return enqueue(() => {
        if (!access.edit) throw fail('未授予定时任务编辑权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (job?.enabled && !access.control) throw fail('删除启用中的任务需要运行控制权限。', 403);
        return saveJob(payload.id, null);
      });
      if (action === 'toggle') return enqueue(() => {
        if (!access.control) throw fail('未授予任务启停权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (!job) throw fail('未找到定时任务。', 404);
        const enabled = typeof payload.targetEnabled === 'boolean' ? payload.targetEnabled : !job.enabled;
        const nextRunAt = enabled ? computeNextRuns(job.schedule, job.timezone, 1)[0] : nextTime(job);
        return saveJob(job.id, { ...job, enabled, nextRunAt });
      });
      if (action === 'run-now') {
        if (!access.control) throw fail('未授予立即执行权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (!job) throw fail('未找到定时任务。', 404);
        const { record, done } = await runJob(job, 'manual');
        if (payload.background !== true) await done;
        return { record: { ...record }, ...snapshot() };
      }
      if (action === 'stop-run') {
        if (!access.control) throw fail('未授予停止任务权限。', 403);
        const active = running.get(payload.id);
        if (active) { active.stop(); await Promise.allSettled([active.done]); }
        return { stopped: !!active };
      }
      throw fail('未知的定时任务操作。', 404);
    },
    async close() {
      closed = true;
      unsubscribe?.();
      clearInterval(ticker);
      const active = [...running.values()];
      for (const job of active) job.stop();
      await Promise.allSettled(active.map(job => job.done));
      await saveChain;
    },
  };
}
