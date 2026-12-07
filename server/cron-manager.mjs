import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function parseCronField(field, min, max, wrapSunday = false) {
  const values = new Set();
  for (const part of field.split(',')) {
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number.parseInt(stepPart, 10);
    if (!Number.isInteger(step) || step < 1) throw new Error(`步长无效：${part}`);
    let start = min, end = max;
    if (rangePart !== '*') {
      const bounds = rangePart.split('-');
      if (bounds.length > 2) throw new Error(`范围无效：${part}`);
      start = Number.parseInt(bounds[0], 10);
      end = bounds.length === 2 ? Number.parseInt(bounds[1], 10) : start;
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
  const mins = parseCronField(minF, 0, 59);
  const hours = parseCronField(hourF, 0, 23);
  const doms = parseCronField(domF, 1, 31);
  const mons = parseCronField(monF, 1, 12);
  const dows = parseCronField(dowF, 0, 6, true);
  const domAny = domF === '*';
  const dowAny = dowF === '*';
  if (tz) new Intl.DateTimeFormat('en-US', { timeZone: tz });
  const runs = [];
  const cursor = new Date(fromMs);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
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
    if (mins.has(p.min)) runs.push(cursor.toISOString());
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  if (!runs.length) throw new Error('未来一年内无匹配触发时间');
  return runs;
}

function escapeXml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function cronToLaunchdCalendar(expr) {
  const tokens = String(expr || '').trim().split(/\s+/);
  const [minF, hourF, domF, monF, dowF] = tokens.length === 6 ? tokens.slice(1) : tokens;
  const entries = [];
  if (/^\d+$/.test(minF)) entries.push(`    <key>Minute</key><integer>${minF}</integer>`);
  if (/^\d+$/.test(hourF)) entries.push(`    <key>Hour</key><integer>${hourF}</integer>`);
  if (/^\d+$/.test(domF)) entries.push(`    <key>Day</key><integer>${domF}</integer>`);
  if (/^\d+$/.test(monF)) entries.push(`    <key>Month</key><integer>${monF}</integer>`);
  if (/^\d+$/.test(dowF)) entries.push(`    <key>Weekday</key><integer>${Number(dowF) === 7 ? 0 : Number(dowF)}</integer>`);
  return entries.length
    ? `  <key>StartCalendarInterval</key>\n  <dict>\n${entries.join('\n')}\n  </dict>\n`
    : `  <!-- 复杂 Cron 表达式 (${escapeXml(expr)}) 请按需拆分为 StartCalendarInterval 数组 -->\n`;
}

function cronToSchtasksSchedule(expr) {
  const tokens = String(expr || '').trim().split(/\s+/);
  const [minF = '0', hourF = '0', domF = '*', , dowF = '*'] = tokens.length === 6 ? tokens.slice(1) : tokens;
  const pad = (v) => String(v).padStart(2, '0');
  if (/^\*\/(\d+)$/.test(minF) && hourF === '*') {
    return `/SC MINUTE /MO ${minF.slice(2)}`;
  }
  const st = `/ST ${/^\d+$/.test(hourF) ? pad(hourF) : '02'}:${/^\d+$/.test(minF) ? pad(minF) : '00'}`;
  if (/^\d+$/.test(dowF) && domF === '*') {
    const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    return `/SC WEEKLY /D ${days[Number(dowF)] || 'MON'} ${st}`;
  }
  if (/^\d+$/.test(domF)) return `/SC MONTHLY /D ${domF} ${st}`;
  return `/SC DAILY ${st}`;
}

function buildPlatformSnippets(job) {
  const safeName = job.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'devkit-job';
  const cwd = job.cwd || '';
  const sch = cronToSchtasksSchedule(job.schedule);
  return {
    linuxCron: `${job.schedule} cd "${(cwd || '.').replace(/"/g, '\\"')}" && ${job.command}`,
    systemdTimer: `[Unit]\nDescription=${job.name}\n\n[Service]\nType=oneshot\nWorkingDirectory=${cwd || '/tmp'}\nExecStart=/bin/sh -c "${job.command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n\n# 配套 .timer 请根据 Cron "${job.schedule}" 配置 OnCalendar=`,
    windowsSchtasks: `REM 原始 Cron: ${job.schedule}\nschtasks /Create /TN "DevKit\\${safeName}" /TR "powershell.exe -NoProfile -Command \\"${job.command.replace(/"/g, '\\"')}\\"" ${sch} /F`,
    macosLaunchd: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>com.devkit.${escapeXml(safeName)}</string>\n${cwd ? `  <key>WorkingDirectory</key><string>${escapeXml(cwd)}</string>\n` : ''}  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>${escapeXml(job.command)}</string></array>\n${cronToLaunchdCalendar(job.schedule)}</dict></plist>`,
  };
}

export async function createCronManager(directory) {
  const folder = path.join(directory, 'cron-jobs');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });
  let state = { jobs: [], history: [] };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.jobs)) state.jobs = parsed.jobs;
    if (Array.isArray(parsed.history)) state.history = parsed.history;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Advance stale nextRunAt on startup so offline missed runs do not trigger a catch-up storm.
  const startupNow = Date.now();
  for (const job of state.jobs) {
    if (!job.enabled) continue;
    const nextTs = job.nextRunAt ? Date.parse(job.nextRunAt) : 0;
    if (!nextTs || nextTs <= startupNow) {
      try { job.nextRunAt = computeNextRuns(job.schedule, job.timezone, 1, startupNow)[0]; }
      catch { /* skip invalid schedule */ }
    }
  }

  const running = new Map();
  let saveChain = Promise.resolve();
  const persist = () => {
    saveChain = saveChain.then(() => atomicFile(file, JSON.stringify(state, null, 2))).catch(() => {});
    return saveChain;
  };

  function runJob(job, trigger = 'schedule') {
    if (running.has(job.id)) throw fail('该任务正在执行中，请等待完成或先停止。', 409);
    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const shell = buildShellCommand(job.command);
    const child = spawn(shell.bin, shell.args, {
      cwd: job.cwd || process.cwd(),
      windowsHide: true,
      env: { ...process.env, ...(job.env || {}) },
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
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    const record = { id: runId, jobId: job.id, jobName: job.name, trigger, startedAt, status: 'running', exitCode: null, durationMs: 0, output: '' };
    state.history.unshift(record);
    if (state.history.length > 200) state.history = state.history.slice(0, 200);
    running.set(job.id, { child, timer, runId });

    const done = new Promise((resolve) => {
      let settled = false;
      const finalize = (code, errMsg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        running.delete(job.id);
        record.durationMs = Date.now() - t0;
        record.exitCode = code ?? -1;
        record.status = timedOut ? 'timeout' : code === 0 ? 'success' : 'failed';
        const decoded = decodeShellOutput(chunks).slice(0, 24_000).trim();
        record.output = (errMsg ? `[error] ${errMsg}\n` : '') + decoded;
        job.lastRunAt = startedAt;
        job.lastStatus = record.status;
        void persist();
        resolve(record);
      };
      child.once('error', (err) => finalize(-1, err.message));
      child.once('close', (code) => finalize(code));
    });
    return { record, done };
  }

  // Lightweight background scheduler
  const ticker = setInterval(() => {
    const now = Date.now();
    for (const job of state.jobs) {
      if (!job.enabled || running.has(job.id)) continue;
      try {
        const nextTs = job.nextRunAt ? Date.parse(job.nextRunAt) : 0;
        if (nextTs && nextTs <= now) {
          const [upcoming] = computeNextRuns(job.schedule, job.timezone, 1);
          job.nextRunAt = upcoming;
          void runJob(job, 'schedule');
        } else if (!nextTs) {
          job.nextRunAt = computeNextRuns(job.schedule, job.timezone, 1)[0];
        }
      } catch { /* invalid expression skipped */ }
    }
  }, 15_000);
  ticker.unref?.();

  return {
    async request(action, payload = {}, access = { edit: true, control: true }) {
      if (action === 'get') {
        return {
          jobs: state.jobs.map((j) => ({ ...j, running: running.has(j.id) })),
          history: state.history.slice(0, 100),
        };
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
      if (action === 'upsert') {
        if (!access.edit) throw fail('未授予定时任务编辑权限。', 403);
        const name = String(payload.name || '').trim().slice(0, 80);
        const schedule = String(payload.schedule || '').trim();
        const command = String(payload.command || '').trim();
        if (!name || !schedule || !command) throw fail('请填写任务名称、Cron 表达式与执行命令。');
        let nextRunAt = '';
        try { nextRunAt = computeNextRuns(schedule, payload.timezone || '', 1)[0]; }
        catch (err) { throw fail(`Cron 表达式无效：${err.message}`); }
        const existing = payload.id ? state.jobs.find((j) => j.id === payload.id) : null;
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
        if (existing) Object.assign(existing, job);
        else state.jobs.unshift(job);
        await persist();
        return { jobs: state.jobs.map((j) => ({ ...j, running: running.has(j.id) })), history: state.history.slice(0, 100) };
      }
      if (action === 'remove') {
        if (!access.edit) throw fail('未授予定时任务编辑权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (job?.enabled && !access.control) throw fail('删除启用中的任务需要运行控制权限。', 403);
        state.jobs = state.jobs.filter((j) => j.id !== payload.id);
        await persist();
        return { jobs: state.jobs.map((j) => ({ ...j, running: running.has(j.id) })), history: state.history.slice(0, 100) };
      }
      if (action === 'toggle') {
        if (!access.control) throw fail('未授予任务启停权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (!job) throw fail('未找到定时任务。', 404);
        job.enabled = !job.enabled;
        if (job.enabled) job.nextRunAt = computeNextRuns(job.schedule, job.timezone, 1)[0];
        await persist();
        return { jobs: state.jobs.map((j) => ({ ...j, running: running.has(j.id) })), history: state.history.slice(0, 100) };
      }
      if (action === 'run-now') {
        if (!access.control) throw fail('未授予立即执行权限。', 403);
        const job = state.jobs.find((j) => j.id === payload.id);
        if (!job) throw fail('未找到定时任务。', 404);
        const { record, done } = runJob(job, 'manual');
        await done;
        return { record, jobs: state.jobs.map((j) => ({ ...j, running: running.has(j.id) })), history: state.history.slice(0, 100) };
      }
      if (action === 'stop-run') {
        if (!access.control) throw fail('未授予停止任务权限。', 403);
        const active = running.get(payload.id);
        if (active) active.child.kill();
        return { stopped: !!active };
      }
      throw fail('未知的定时任务操作。', 404);
    },
    async close() {
      clearInterval(ticker);
      for (const active of running.values()) {
        clearTimeout(active.timer);
        active.child.kill();
      }
      running.clear();
      await saveChain;
    },
  };
}
