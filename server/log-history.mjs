import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { redactLog } from './log-redaction.mjs';

const MAX_BYTES = 32 * 1024 * 1024,
  MAX_HITS = 400,
  MAX_TEXT = 1024 * 1024,
  PAGE = 25;
const rotations = /^(?:\.\d{1,4}|[.-]\d{4}-?\d\d-?\d\d(?:\.\d{1,4})?|\.devkit-\d{13}-[a-f\d-]{36}\.log)$/;
const changed = () => {
  throw Error('历史日志已轮转、截断或被改写，请重新预览。');
};
const identity = (s) => [s.dev, s.ino, s.birthtimeNs].join(':');
const denied = () => {
  throw Error('历史检索已取消或过期，请重新预览。');
};
async function fingerprint(handle, size) {
  const sum = createHash('sha256');
  for (const at of new Set([0, Math.max(0, size - 256)])) {
    const bytes = Buffer.alloc(Math.min(256, size));
    const r = await handle.read(bytes, 0, bytes.length, at);
    if (r.bytesRead !== bytes.length) changed();
    sum.update(bytes);
  }
  return sum.digest('hex');
}
// Only a server-discovered filename and its immediate numbered/date siblings may be opened.
async function checked(file) {
  const stat = await lstat(file.path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    identity(stat) !== file.identity ||
    (await realpath(file.path)) !== file.path
  )
    changed();
  const handle = await open(
    file.path,
    constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
  );
  try {
    const s = await handle.stat({ bigint: true });
    if (
      !s.isFile() ||
      s.nlink !== 1n ||
      identity(s) !== file.identity ||
      s.size < BigInt(file.size) ||
      (s.mtimeNs !== file.modified && (!file.live || s.size === BigInt(file.size)))
    )
      changed();
    const hash = await fingerprint(handle, file.size);
    if (file.hash && hash !== file.hash) changed();
    file.hash = hash;
    return handle;
  } catch (err) {
    await handle.close();
    throw err;
  }
}
async function inventory(source, check) {
  const folder = await realpath(path.dirname(source.path)),
    base = path.basename(source.path),
    files = [],
    warnings = [];
  let entries = 0,
    ignored = 0;
  for await (const item of await opendir(folder)) {
    check();
    if (++entries > 5000) {
      warnings.push('相邻目录超过 5000 项，后续目录项未检查。');
      break;
    }
    if (!item.name.startsWith(base) || item.name === base) continue;
    if (!rotations.test(item.name.slice(base.length))) {
      ignored++;
      continue;
    }
    files.push(item.name);
  }
  if (ignored) warnings.push('未检查压缩包及其他非标准后缀。');
  const candidates = [];
  for (const name of [base, ...files.slice(0, 128)]) {
    check();
    const filename = path.join(folder, name);
    let info;
    try {
      info = await lstat(filename, { bigint: true });
    } catch {
      warnings.push('有文件已移走或无法读取。');
      continue;
    }
    if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(Number.MAX_SAFE_INTEGER)) {
      warnings.push('已排除链接、特殊文件或过大文件。');
      continue;
    }
    candidates.push({
      name,
      path: filename,
      size: Number(info.size),
      identity: identity(info),
      modified: info.mtimeNs,
      live: name === base,
    });
  }
  candidates.sort(
    (a, b) => Number(b.live) - Number(a.live) || Number(b.modified - a.modified) || a.name.localeCompare(b.name),
  );
  if (files.length > 128 || candidates.length > 12)
    warnings.push('最多检查前 128 个轮转候选，选取其中最近的 12 个文件（含当前文件）。');
  const selected = candidates.slice(0, 12);
  if (!selected.length) throw Error('没有可读的本机普通日志文件。');
  for (const f of selected) {
    check();
    const fd = await checked(f);
    await fd.close();
  }
  if (selected.reduce((s, x) => s + x.size, 0) > MAX_BYTES)
    warnings.push('总量超过 32 MiB，只检查当前文件和较新轮转文件的末段。');
  return { folder, files: selected, warnings: [...new Set(warnings)] };
}
function timestamp(line) {
  const t = /^\[?(\d{4}[-/]\d\d[-/]\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d{1,9})?(?:Z|[+-]\d\d:?\d\d)?)/.exec(line)?.[1];
  if (t) return Date.parse(t.replaceAll('/', '-').replace(' ', 'T').replace(',', '.'));
  const log = /\[(\d\d)\/(\w{3})\/(\d{4}):(\d\d:\d\d:\d\d) ([+-]\d{4})\]/.exec(line);
  return log ? Date.parse(log[1] + ' ' + log[2] + ' ' + log[3] + ' ' + log[4] + ' ' + log[5]) : NaN;
}
function criteria(q) {
  const keyword = typeof q.keyword === 'string' ? q.keyword.trim().toLowerCase() : '';
  const from = q.from ? Date.parse(q.from) : -Infinity,
    to = q.to ? Date.parse(q.to) : Infinity;
  if (keyword.length > 200 || !(from <= to) || (!keyword && !q.from && !q.to))
    throw Error('请填写关键词或有效起止时间，关键词最多 200 字。');
  return { keyword, from, to };
}
async function scan(plan, check) {
  const { from, to, keyword } = plan.query,
    hits = [],
    coverage = [],
    warnings = new Set(plan.warnings);
  const until = performance.now() + 6000;
  let consumed = 0,
    output = 0,
    stopped = '',
    undated = 0;
  for (const file of plan.files) {
    check();
    const bytes = Math.min(file.size, MAX_BYTES - consumed);
    const info = { name: file.name, size: file.size, read: 0, from: null, to: null, offset: file.size - bytes };
    coverage.push(info);
    if (stopped || !bytes) continue;
    let start = info.offset,
      skip = start > 0,
      buffer = '',
      lineNo = 0,
      first = Infinity,
      last = -Infinity,
      at = NaN;
    const decoder = new TextDecoder(),
      prev = [];
    let match;
    const finish = () => {
      if (!match) return;
      const size = JSON.stringify(match).length;
      if (output + size > MAX_TEXT) stopped = '结果文本达到上限，后续内容未核对。';
      else {
        hits.push(match);
        output += size;
        if (hits.length >= MAX_HITS) stopped = '已匹配 400 组，后续内容未核对。';
      }
      match = undefined;
    };
    function line(raw) {
      lineNo++;
      if (skip) {
        skip = false;
        return;
      }
      if (raw.length > 16384) {
        warnings.add('存在超过 16 Ki 字符的行，已略过整行。');
        at = NaN;
        prev.length = 0;
        finish();
        return;
      }
      if (raw.includes('\ufffd')) warnings.add('存在无法按 UTF-8 解读的字节，已显示替代符号。');
      const text = redactLog(raw.replace(/\r$/, '')),
        ts = timestamp(text);
      if (Number.isFinite(ts)) {
        at = ts;
        first = Math.min(first, ts);
        last = Math.max(last, ts);
      }
      const dated = Number.isFinite(at);
      if (!dated) undated++;
      const eligible = dated ? at >= from && at <= to : !Number.isFinite(from) && !Number.isFinite(to);
      const hit = eligible && (!keyword || text.toLowerCase().includes(keyword));
      const stack = /^\s*(?:at\s|Caused by:|Suppressed:|\.\.\. \d+ more|File "|Traceback )/.test(text);
      if (match && ((!stack && match.after.length >= 2) || match.after.length >= 64)) {
        if (match.after.length >= 64) warnings.add('长堆栈只显示前 64 个后续行。');
        finish();
      }
      if (stopped) return;
      if (hit && match && stack) {
        match.after.push(text);
      } else if (hit) {
        if (match) {
          if (match.after.length < 2) match.after.push(text);
          finish();
        }
        if (!stopped)
          match = {
            file: file.name,
            line: lineNo,
            relative: info.offset > 0,
            time: dated ? new Date(at).toISOString() : null,
            text,
            before: prev.slice(),
            after: [],
          };
      } else if (match) match.after.push(text);
      prev.push(text);
      if (prev.length > 2) prev.shift();
    }
    const fd = await checked(file);
    try {
      const chunk = Buffer.alloc(65536);
      while (start < file.size && !stopped) {
        check();
        if (performance.now() > until) {
          stopped = '达到 6 秒检索上限，后续内容未核对。';
          break;
        }
        const { bytesRead } = await fd.read(chunk, 0, Math.min(chunk.length, file.size - start), start);
        if (!bytesRead) changed();
        start += bytesRead;
        consumed += bytesRead;
        info.read += bytesRead;
        const lines = (buffer + decoder.decode(chunk.subarray(0, bytesRead), { stream: start < file.size })).split(
          '\n',
        );
        buffer = lines.pop();
        for (const raw of lines) {
          line(raw);
          if (stopped) break;
        }
        if (buffer.length > 16384) {
          buffer = '';
          skip = true;
          at = NaN;
          prev.length = 0;
          finish();
          warnings.add('超长行已略过。');
        }
      }
      if (!stopped && buffer) line(buffer);
      finish();
      if (first !== Infinity) {
        info.from = new Date(first).toISOString();
        info.to = new Date(last).toISOString();
      }
    } finally {
      await fd.close();
    }
  }
  if (stopped) warnings.add(stopped);
  if (undated) warnings.add('有 ' + undated + ' 行无法确定时间，指定时间范围时不作为命中。');
  hits.sort((a, b) => (a.time || '~').localeCompare(b.time || '~') || a.file.localeCompare(b.file) || a.line - b.line);
  return { hits, coverage, warnings: [...warnings] };
}
export function logHistory() {
  const plans = new Map();
  function drop(key) {
    const p = plans.get(key);
    if (p) clearTimeout(p.timer);
    plans.delete(key);
  }
  function release(owner) {
    for (const [key, p] of plans) if (p.owner === owner) drop(key);
  }
  function cancel(key, owner) {
    if (key && plans.get(key)?.owner === owner) drop(key);
    return { cancelled: true };
  }
  async function request(source, q, owner, authorize, exporting) {
    if (!source || source.mode !== 'file' || source.hostId) throw Error('请选择有权限的本机文件来源。');
    if (!q || typeof q !== 'object' || q.path !== undefined || q.files !== undefined)
      throw Error('仅可按登记来源读取日志。');
    const preview = q.op === 'preview' && !exporting;
    const key = preview ? randomUUID() : q.ticket;
    const query = criteria(q);
    if (preview) {
      if (plans.size >= 16) drop(plans.keys().next().value);
      plans.set(key, { id: source.id, owner, query, timer: setTimeout(() => drop(key), 120000).unref() });
    }
    const plan = plans.get(key);
    if (!plan || plan.owner !== owner) denied();
    if (plan.id !== source.id || JSON.stringify(plan.query) !== JSON.stringify(query)) {
      drop(key);
      denied();
    }
    const check = () => {
      authorize?.();
      if (plans.get(key) !== plan) denied();
    };
    // The registered directory can be a symlink or a junction. A deployment
    // may retarget it without changing the old directory or any old file.
    const verifyFolder = async () => {
      check();
      if ((await realpath(path.dirname(source.path))) !== plan.folder) changed();
      check();
    };
    try {
      check();
      if (preview) {
        Object.assign(plan, await inventory(source, check));
        await verifyFolder();
        return { ticket: key, files: plan.files.map(({ name, size }) => ({ name, size })), warnings: plan.warnings };
      }
      await verifyFolder();
      if (q.op === 'search' && !exporting && !plan.started) {
        plan.started = true;
        plan.result = await scan(plan, check);
      } else if (q.op !== 'page' || !plan.result) denied();
      for (const f of plan.files) {
        check();
        const h = await checked(f);
        await h.close();
      }
      await verifyFolder();
      const { hits, coverage, warnings } = plan.result;
      const page = q.page ?? 0;
      if (!Number.isSafeInteger(page) || page < 0 || page * PAGE >= Math.max(1, hits.length)) denied();
      const results = hits.slice(page * PAGE, (page + 1) * PAGE);
      if (exporting)
        return {
          text: results
            .map((x) =>
              [
                x.file + ' · ' + (x.relative ? '片段' : '') + '行 ' + x.line,
                ...x.before,
                '> ' + x.text,
                ...x.after,
              ].join('\n'),
            )
            .join('\n\n'),
        };
      return { page, total: hits.length, pageSize: PAGE, results, coverage, warnings };
    } catch (error) {
      drop(key);
      if (error.code) throw Error('日志文件已更改或无法读取，请重新预览。');
      throw error;
    }
  }
  return { request, cancel, release };
}
