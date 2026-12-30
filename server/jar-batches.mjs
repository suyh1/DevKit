import { randomUUID } from 'node:crypto';

// The coordinator lives alongside one registry, outside its serial write queue.
// One item is admitted at a time per target. No promises are created for queued rows.
export const batchActions = ['batch-preview', 'batch-start', 'batch-status', 'batch-reconcile', 'batch-cancel', 'batch-dismiss'];
export const guardedActions = ['guarded-plan', 'guarded-start', 'guarded-result'];
const identity = /^[a-f0-9-]{36}$/;
const chunk = 128; // wire window only, not a selection limit
const previewLifetime = 120_000;
const receiptLifetime = 15 * 60_000;
const reasons = {
  running: '已在运行，保留原进程。',
  supervised: '守护正在启动或等待重试，未重复启动。',
  uncertain: '进程身份待核实，已阻止启动。',
  changed: '主机、登记或操作状态已变化，请刷新后重新选择。',
  replacing: '正在替换服务文件，请稍后重选。',
  denied: '目标不可用或运行权限已变更，请重新核对。',
  missing: '服务入口文件缺失，请核对登记路径。',
  failed: '启动失败，请核对运行时、启动配置与输出。',
  exited: '进程启动后退出，请检查服务输出。',
  permission: '目标账号无文件访问或执行权限。',
  runtime: '缺少运行环境或工作目录，请核对目标机的启动设置。',
  success: '进程已运行，业务就绪请另行核对。',
  lost: '没有取得可验证的回执。请核对状态，勿重复启动。',
  paused: '同一主机有未核实的操作，本项未下发。',
  cancelled: '已取消排队，未启动。',
  queued: '等待启动',
  starting: '正在核对并启动…',
};
const outcomes = {
  running: 'skipped', supervised: 'skipped', uncertain: 'skipped', changed: 'skipped',
  replacing: 'skipped', denied: 'skipped', paused: 'skipped', cancelled: 'skipped',
  missing: 'failed', failed: 'failed', exited: 'failed', permission: 'failed', runtime: 'failed',
  success: 'success', lost: 'unknown', queued: 'queued', starting: 'starting',
};
function blocked(current) {
  if (current.state === 'running') return 'running';
  if (current.supervision?.active) return 'supervised';
  if (current.canStopGroup || !['stopped', 'exited'].includes(current.state)) return 'uncertain';
}
const denied = () => Object.assign(new Error('服务管理未授予运行权限。'), { status: 403 });
const invalid = () => new Error('批次信息无效或已过期，请刷新后重新核对。');
function validId(id) { return typeof id === 'string' && identity.test(id); }
function checkChunk(values) {
  if (!Array.isArray(values) || !values.length || values.length > chunk) throw new Error('请按窗口分段提交服务清单。');
}

// Target side. Calls are serialized by jar-manager, including normal commands,
// replacement and registry edits. The opaque generation is single-use and never
// substitutes for authorization. A lost response is looked up, never replayed.
export function createStartGuard({ revision, find, busy, statuses, status, start }) {
  const generations = new Map(), receipts = new Map();
  let cleanup;
  function prune() {
    const now = Date.now();
    for (const [key, entry] of receipts) {
      if (entry.until > now) break;
      receipts.delete(key);
    }
    if (!cleanup && receipts.size) {
      const next = receipts.values().next().value;
      cleanup = setTimeout(() => { cleanup = undefined; prune(); }, Math.max(1, next.until - now));
      cleanup.unref?.();
    }
  }
  function generation(id) {
    if (!generations.has(id)) generations.set(id, randomUUID());
    return generations.get(id);
  }
  const lookup = (id, options) => {
    if (!validId(id)) throw invalid();
    const item = find(id);
    if (options.allowBackend === false && item.kind && item.kind !== 'jar') throw denied();
    return item;
  };
  async function launch(item, value, options) {
    if (value.revision !== revision() || generation(item.id) !== value.guard) return 'changed';
    generations.delete(item.id);
    if (busy(item.id)) return 'replacing';
    const current = await status(item);
    const reason = blocked(current);
    if (reason) return reason;
    if (current.fileMissing) return 'missing';
    try { options.ensureCurrent?.(); } catch { return 'denied'; }
    try {
      const result = await start(item, options.ensureCurrent);
      if (result.status?.state === 'running') return 'success';
      if (result.status?.state === 'unknown') return 'lost';
      if (result.status?.supervision?.active) return 'supervised';
      return 'exited';
    } catch (error) {
      if (error.status === 401 || error.status === 403) return 'denied';
      const after = await status(item).catch(() => null);
      if (!after || after.state === 'unknown' || after.state === 'running') return 'lost';
      if (after.supervision?.active) return 'supervised';
      if (error.code === 'ENOENT' && !after.fileMissing) return 'runtime';
      if (error.code === 'EACCES' || error.code === 'EPERM') return 'permission';
      return after.fileMissing ? 'missing' : after.state === 'exited' ? 'exited' : 'failed';
    }
  }
  return {
    invalidate(id) { generations.delete(id); },
    edited() { generations.clear(); },
    close() { clearTimeout(cleanup); receipts.clear(); generations.clear(); },
    release(session) {
      for (const [key, entry] of receipts) if (entry.session === session) receipts.delete(key);
    },
    async request(action, value, options) {
      if (options.allowControl === false) throw denied();
      options.ensureCurrent?.();
      if (action === 'guarded-plan') {
        checkChunk(value.ids);
        if (value.revision !== revision()) throw invalid();
        const rows = value.ids.map(id => lookup(id, options));
        const current = await statuses(rows);
        return rows.map((item, i) => ({
          id: item.id, guard: generation(item.id),
          skip: busy(item.id) ? 'replacing' : blocked(current[i]),
        }));
      }
      if (!validId(value.key) || !validId(value.guard) || !validId(value.id)) throw invalid();
      prune();
      const existing = receipts.get(value.key);
      // A removed registration is a stale plan, not an ambiguous network failure.
      if (action === 'guarded-start' && !existing && value.revision !== revision()) return { reason: 'changed' };
      const item = lookup(value.id, options);
      if (existing) {
        if (existing.session !== options.session || item.id !== existing.id || value.guard !== existing.guard || value.revision !== existing.revision) throw invalid();
        return { reason: existing.reason };
      }
      if (action === 'guarded-result') return { reason: 'lost' };
      const reason = await launch(item, value, options);
      if (reason !== 'changed') {
        receipts.set(value.key, { id: item.id, guard: value.guard, revision: value.revision, session: options.session, reason, until: Date.now() + receiptLifetime });
        prune();
      }
      return { reason };
    },
  };
}

function expose(row) {
  return { id: row.id, phase: row.phase, detail: reasons[row.reason], attempts: row.attempts, previous: reasons[row.previous] };
}
function statusPage(batch, cursor = 0) {
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > batch.events.length) throw invalid();
  const changes = batch.events.slice(cursor, cursor + chunk);
  const next = cursor + changes.length;
  return {
    token: batch.token, counts: { ...batch.counts }, total: batch.rows.size,
    rows: changes.map(expose), cursor: next, more: next < batch.events.length,
    active: !!(batch.counts.queued || batch.counts.starting),
  };
}
function mark(batch, row, reason) {
  if (row.phase) batch.counts[row.phase]--;
  row.phase = outcomes[reason];
  row.reason = reason;
  batch.counts[row.phase]++;
  // Entries refer to the latest state of each changed row. Clients merge by ID.
  batch.events.push(row);
  if (!batch.counts.queued && !batch.counts.starting) batch.until = Date.now() + receiptLifetime;
}
function cancel(batch, reason) {
  if (!batch) return;
  for (const row of batch.rows.values()) if (row.phase === 'queued') mark(batch, row, reason);
}
function targetId(id) {
  if (typeof id !== 'string') throw invalid();
  const parts = id.split(':');
  if (parts.length > 2 || !parts.every(validId)) throw invalid();
  return parts.length === 1 ? ['', id] : parts;
}

export function createJarBatches() {
  const sessions = new Map(), waiting = [], activeHosts = new Set();
  let closed = false;
  const current = (owner, entry) => !closed && sessions.get(owner) === entry;
  function release(owner) {
    const entry = sessions.get(owner);
    if (!entry) return;
    cancel(entry.batch, 'denied');
    sessions.delete(owner);
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].owner === owner) waiting.splice(i, 1);
  }
  function sweep() {
    const now = Date.now();
    for (const [owner, entry] of sessions) {
      if (entry.batch?.until <= now) entry.batch = undefined;
      if (entry.preview?.until <= now && !entry.preview.reading) entry.preview = undefined;
      if (!entry.batch && !entry.preview) release(owner);
    }
  }
  // A manager also exists in each supervisor. Do not start timers there.
  let timer;
  function scheduleSweep() {
    if (!timer) {
      timer = setTimeout(() => { timer = undefined; sweep(); if (sessions.size) scheduleSweep(); }, 60_000);
      timer.unref?.();
    }
  }
  async function plan(entry, value, context) {
    const { owner, resolve, ensureCurrent } = context;
    checkChunk(value.items);
    if (entry.batch?.counts.queued || entry.batch?.counts.starting) throw new Error('当前批次正在执行，请先查看进度。');
    const previous = value.retryOf ? entry.batch : null;
    if (value.retryOf && previous?.token !== value.retryOf) throw invalid();
    if (!value.token) {
      if (entry.preview?.reading) throw new Error('正在核对服务，请稍后再试。');
      entry.preview = { token: randomUUID(), rows: new Map(), previous, targets: new Map(), until: Date.now() + previewLifetime };
    }
    const draft = entry.preview;
    if (!draft || draft.reading || draft.ready || (value.token && value.token !== draft.token) ||
        draft.previous !== previous || value.offset !== draft.rows.size) throw invalid();
    draft.reading = true;
    try {
      const groups = new Map(), pending = [];
      for (const input of value.items) {
        const [host, id] = targetId(input?.id);
        if (draft.rows.has(input.id) || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
            (previous && previous.rows.get(input.id)?.phase !== 'failed')) throw invalid();
        if (!draft.targets.has(host)) draft.targets.set(host, resolve(host));
        const target = draft.targets.get(host);
        if (!target || target.profile !== (input.profile ?? '') || !target.current()) throw invalid();
        const group = groups.get(host) || { revision: input.revision, rows: [] };
        if (group.revision !== input.revision) throw invalid();
        const row = { host, localId: id, id: input.id, revision: input.revision, target, running: input.running === true };
        group.rows.push(row);
        groups.set(host, group);
        pending.push(row);
        draft.rows.set(input.id, row);
      }
      for (const [host, group] of groups) {
        ensureCurrent?.();
        if (!current(owner, entry)) throw denied();
        const response = await draft.targets.get(host).request('guarded-plan', { revision: group.revision, ids: group.rows.map(row => row.localId) });
        if (!Array.isArray(response) || response.length !== group.rows.length) throw invalid();
        group.rows.forEach((row, i) => {
          const result = response[i];
          if (result?.id !== row.localId || !validId(result.guard) || (result.skip && outcomes[result.skip] !== 'skipped')) throw invalid();
          row.guard = result.guard;
          row.skip = row.running ? 'running' : result.skip;
        });
      }
      ensureCurrent?.();
      if (!current(owner, entry)) throw denied();
      draft.ready = value.final === true;
      draft.until = Date.now() + previewLifetime;
      return { token: draft.token, rows: pending.map(row => ({ id: row.id, skip: row.skip && reasons[row.skip] })) };
    } catch (error) {
      entry.preview = undefined;
      throw error;
    } finally { draft.reading = false; }
  }
  async function execute(lane, row) {
    const { batch, owner, entry } = lane;
    let reason;
    try {
      batch.ensureCurrent?.();
      if (!current(owner, entry)) throw denied();
      if (!row.target.current()) reason = 'changed';
      else {
        const answer = await row.target.request('guarded-start', row.payload);
        reason = ['success', 'failed', 'exited', 'permission', 'runtime', 'missing', 'running', 'uncertain', 'replacing', 'supervised', 'lost', 'denied', 'changed'].includes(answer?.reason) ? answer.reason : 'lost';
      }
    } catch (error) {
      reason = error.status === 403 || error.status === 401 ? 'denied' : 'lost';
    }
    mark(batch, row, reason);
    if (['lost', 'denied'].includes(reason)) {
      for (; lane.index < lane.rows.length; lane.index++) {
        const next = lane.rows[lane.index];
        if (next.phase === 'queued') mark(batch, next, reason === 'lost' ? 'paused' : reason);
      }
    }
  }
  function drain() {
    while (!closed && activeHosts.size < 3) {
      const index = waiting.findIndex(lane => !activeHosts.has(lane.host));
      if (index < 0) break;
      const [lane] = waiting.splice(index, 1);
      const row = lane.rows[lane.index++];
      if (row.phase !== 'queued') continue;
      activeHosts.add(lane.host);
      mark(lane.batch, row, 'starting');
      void execute(lane, row).finally(() => {
        activeHosts.delete(lane.host);
        if (lane.rows[lane.index]?.phase === 'queued') waiting.push(lane);
        drain();
      });
    }
  }
  function start(entry, value, context) {
    if (entry.batch?.token === value.token && entry.batch) return statusPage(entry.batch);
    const draft = entry.preview;
    if (!draft?.ready || draft.token !== value.token || draft.reading) throw invalid();
    const batch = {
      token: draft.token, ensureCurrent: context.ensureCurrent, rows: new Map(), events: [],
      counts: { queued: 0, starting: 0, success: 0, failed: 0, skipped: 0, unknown: 0 },
    };
    const lanes = new Map();
    const source = draft.previous?.rows || draft.rows;
    for (const [id, old] of source) {
      const row = draft.rows.get(id);
      if (!row) {
        const saved = { ...old, phase: undefined };
        batch.rows.set(id, saved);
        mark(batch, saved, saved.reason);
        continue;
      }
      row.payload = { id: row.localId, revision: row.revision, guard: row.guard, key: randomUUID() };
      row.attempts = (old.attempts || 0) + 1;
      if (draft.previous) row.previous = old.reason;
      batch.rows.set(id, row);
      mark(batch, row, row.skip || 'queued');
      if (!row.skip) {
        if (!lanes.has(row.host)) lanes.set(row.host, { host: row.host, batch, rows: [], index: 0, entry, owner: context.owner });
        lanes.get(row.host).rows.push(row);
      }
    }
    if (batch.counts.queued) batch.until = undefined;
    entry.batch = batch;
    entry.preview = undefined;
    for (const lane of lanes.values()) waiting.push(lane);
    drain();
    return statusPage(batch);
  }
  async function reconcile(batch, context) {
    if (batch.counts.queued || batch.counts.starting) throw new Error('请等待本批次执行结束。');
    for (const row of batch.rows.values()) if (row.phase === 'unknown' && row.target.current()) {
      context.ensureCurrent?.();
      const answer = await row.target.request('guarded-result', row.payload).catch(() => null);
      if (['success', 'failed', 'missing', 'exited', 'permission', 'runtime', 'running', 'supervised', 'uncertain', 'replacing', 'denied', 'changed'].includes(answer?.reason)) mark(batch, row, answer.reason);
    }
  }
  return {
    release,
    close() {
      closed = true;
      clearTimeout(timer);
      for (const owner of sessions.keys()) release(owner);
    },
    async request(action, value, context) {
      if (closed || !context.control) throw denied();
      context.ensureCurrent?.();
      sweep();
      const { owner } = context;
      const entry = sessions.get(owner) || {};
      if (action === 'batch-preview') {
        sessions.set(owner, entry);
        scheduleSweep();
        return plan(entry, value, context);
      }
      if (action === 'batch-start') return start(entry, value, context);
      const batch = entry.batch;
      if (!batch || (value.token && batch.token !== value.token)) {
        if (action === 'batch-status' && !value.token) return null;
        throw invalid();
      }
      if (action === 'batch-cancel') {
        if (value.token !== batch.token) throw invalid();
        cancel(batch, 'cancelled');
        // Busy slots may belong to other sessions. Drop idle lanes now without
        // releasing an in-flight host or interrupting a command already sent.
        for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].batch === batch) waiting.splice(i, 1);
      } else if (action === 'batch-reconcile') {
        if (value.token !== batch.token) throw invalid();
        await reconcile(batch, context);
      } else if (action === 'batch-dismiss') {
        if (value.token !== batch.token || batch.counts.queued || batch.counts.starting) throw invalid();
        entry.batch = undefined;
        return null;
      } else if (action !== 'batch-status') throw invalid();
      return statusPage(batch, value.cursor);
    },
  };
}
