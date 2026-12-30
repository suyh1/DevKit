import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, List, Play, RefreshCw, RotateCcw, Terminal, X } from 'lucide-react';
import { jarRequest, type JarInstance, type JarState, type JarStatus } from './jar-api';
import { runtimeLabels } from './jar-presentation';
import { groupInstances } from './lan-api';
import { Modal } from './project-components';
import { MotionButton } from './Motion';
import ResultPager from './ResultPager';
import { useConfirmation } from './Confirmation';
import { remoteAccess } from './workspace-remote';

const labels = { queued: '排队中', starting: '启动中', success: '成功', failed: '失败', skipped: '跳过', unknown: '待核对' };
type Phase = keyof typeof labels;
type Target = { id: string; revision: number; profile: string; running: boolean };
type PreviewRow = { id: string; skip?: string };
type Preview = { token: string; rows: PreviewRow[] };
type Result = { id: string; phase: Phase; detail: string; attempts: number; previous?: string };
type Page = { token: string; rows: Result[]; cursor: number; more: boolean; active: boolean; counts: Record<Phase, number>; total: number };
type Batch = Omit<Page, 'rows'> & { rows: Map<string, Result> };
type Props = {
  state: JarState | null; statuses: Map<string, JarStatus>;
  filtered: JarInstance[]; page: JarInstance[]; canControl: (item: JarInstance) => boolean;
  control: boolean; readLogs: boolean; output: (id: string) => void; refresh: () => Promise<void>;
  active: boolean; busy: boolean; performance: boolean;
};

function Summary({ batch }: { batch: Batch }) {
  const { total, counts, active } = batch;
  const done = total - counts.queued - counts.starting;
  return <>
    <strong>{active ? '正在启动' : counts.unknown ? '待核对' : '已处理'} {done} / {total}</strong>
    <span data-phase="success">成功 {counts.success}</span>
    <span data-phase={counts.failed ? 'failed' : undefined}>失败 {counts.failed}</span>
    <span>跳过 {counts.skipped}</span>
    {!!counts.unknown && <span data-phase="unknown">待核对 {counts.unknown}</span>}
    {active && <progress value={done} max={total} aria-label="批量启动进度" />}
  </>;
}

// Keep selection and attempt receipts separate from the periodically refreshed
// process readings. Scope membership is frozen at selection and again at preview.
export function useJarBatchStart({ state, statuses, filtered, page, canControl, control, readLogs, output, refresh, active, busy, performance }: Props) {
  const confirm = useConfirmation();
  const [chosen, select] = useState(new Map<string, Target>());
  const [panel, show] = useState<'scope' | 'preview' | 'report' | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [failedOnly, setFailedOnly] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [task, setTask] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false), generation = useRef(0), polling = useRef(false);
  const latest = useRef<Batch | null>(null);
  const enabled = control && !!state?.guardedStart;
  const groups = useMemo(() => new Map(state?.groups?.map(group => [group.id, group])), [state?.groups]);
  const byId = useMemo(() => new Map(state?.instances.map(item => [item.id, item])), [state?.instances]);
  const all = useMemo(() => groupInstances(state?.instances || [], state?.groups).flatMap(group => group.items), [state]);
  const matches = new Set(filtered.map(item => item.id));
  const workspace = remoteAccess()?.draftIdentity;
  const allowed = (item: JarInstance) => {
    const group = groups.get(item.hostId || '');
    if (item.hostId && (!group || group.phase && group.phase !== 'ready')) return '请先连接目标主机。';
    if (!canControl(item)) return '未授予运行管理权限。';
    if (item.hostId && !group?.guardedStart) return '目标主机未支持批量启动，可单独操作。';
    const status = statuses.get(item.id);
    if (!status || status.state === 'unknown' || status.canStopGroup) return '进程身份待核实，请先刷新状态。';
    if (status.state !== 'running' && status.supervision?.active) return '守护正在执行或等待重试。';
    return '';
  };
  const eligible = (item: JarInstance) => !allowed(item);
  function target(item: JarInstance): Target {
    const group = groups.get(item.hostId || '');
    return { id: item.id, profile: group?.hostRevision || '', revision: group?.revision ?? state!.revision, running: statuses.get(item.id)?.state === 'running' };
  }
  const selected = all.filter(item => chosen.has(item.id));
  const pageItems = page.filter(eligible);
  const selectedOnPage = pageItems.filter(item => chosen.has(item.id)).length;
  const hidden = selected.filter(item => !matches.has(item.id)).length;
  const unavailable = selected.filter(item => !eligible(item));
  const removed = useMemo(() => [...chosen.keys()].filter(id => {
    const item = byId.get(id);
    if (!item) return true;
    const group = groups.get(item.hostId || '');
    if (group?.phase && group.phase !== 'ready') return false;
    const previous = chosen.get(id)!;
    return !canControl(item) || previous.revision !== (group?.revision ?? state?.revision) || previous.profile !== (group?.hostRevision || '');
  }), [byId, groups, chosen, canControl, state?.revision]);
  useEffect(() => {
    if (!removed.length) return;
    select(previous => {
      const next = new Map(previous);
      for (const id of removed) next.delete(id);
      return next;
    });
    setNotice('登记或授权已变化，已移除 ' + removed.length + ' 项，请重新核对选择。');
    setPreview(null);
    show(current => current === 'preview' ? null : current);
  }, [removed]);
  function change(items: JarInstance[], checked: boolean) {
    setNotice('');
    setError('');
    select(before => {
      const next = new Map(before);
      for (const item of items) {
        if (!checked) next.delete(item.id);
        else if (eligible(item) && !next.has(item.id)) next.set(item.id, target(item));
      }
      return next;
    });
  }
  function clear() { select(new Map()); setNotice(''); setError(''); }
  function close() {
    if (lock.current) return;
    show(null);
    setPreview(null);
  }
  const readLimits = useRef({ refresh, active });
  readLimits.current = { refresh, active };
  async function merge(first: Page | null, version: number, previous: Batch | null) {
    if (generation.current !== version) return;
    let current = first;
    let snapshot: Batch | null = null;
    if (current) {
      const rows = new Map(previous?.token === current.token ? previous.rows : []);
      while (true) {
        for (const row of current.rows) rows.set(row.id, row);
        if (!current.more) break;
        current = await jarRequest<Page>('batch-status', { token: current.token, cursor: current.cursor });
        if (generation.current !== version) return;
      }
      snapshot = { ...current, rows };
    }
    latest.current = snapshot;
    setBatch(snapshot);
    setUncertain(false);
    if (!snapshot) {
      show(current => current === 'report' ? null : current);
      setFailedOnly(false);
    } else {
      select(old => old.size ? new Map() : old);
      if (!snapshot.active && (previous?.active || snapshot.token !== previous?.token) && readLimits.current.active)
        void readLimits.current.refresh().catch(() => setNotice('服务状态未更新，请手动刷新。'));
    }
  }
  async function poll(recover = false) {
    if (lock.current || polling.current || document.hidden) return;
    const version = generation.current;
    const previous = recover ? null : latest.current;
    polling.current = true;
    try {
      const page = await jarRequest<Page | null>('batch-status', { token: previous?.token, cursor: previous?.cursor });
      await merge(page, version, previous);
      if (generation.current === version) setError('');
    } catch (failure) {
      if (generation.current === version) {
        setError((failure as Error).message);
        setUncertain(true);
      }
    } finally { polling.current = false; }
  }
  useEffect(() => {
    generation.current++;
    latest.current = null;
    setBatch(null); select(new Map()); setPreview(null); show(null);
    setTask(''); setError(''); setUncertain(false); setNotice('');
    lock.current = false;
    return () => { generation.current++; };
  }, [workspace, enabled]);
  useEffect(() => {
    if (!enabled || !active) return;
    const resume = () => { if (!document.hidden) void poll(true); };
    // StrictMode may dispose the first mount before issuing a request.
    let disposed = false;
    queueMicrotask(() => { if (!disposed) resume(); });
    const timer = window.setInterval(() => {
      if (latest.current?.active) void poll();
    }, performance ? 3000 : 1000);
    document.addEventListener('visibilitychange', resume);
    return () => { disposed = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', resume); };
  }, [enabled, active, performance, workspace]);

  async function act(label: string, fn: (version: number) => Promise<void>) {
    if (lock.current || !enabled) return;
    lock.current = true;
    const version = ++generation.current;
    setTask(label); setError(''); setNotice('');
    try { await fn(version); }
    catch (failure) { if (generation.current === version) setError((failure as Error).message); }
    finally {
      if (generation.current === version) { setTask(''); lock.current = false; }
    }
  }
  const failures = batch && [...batch.rows.values()].filter(row => row.phase === 'failed');
  function prepare(retry = false) {
    const candidates = retry ? (failures || []).map(row => byId.get(row.id)).filter((item): item is JarInstance => !!item && eligible(item)) : selected;
    if (!candidates.length) { setError('没有可启动的服务，请核对连接、运行状态和授权后刷新。'); return; }
    const items = candidates.map(item => retry ? target(item) : chosen.get(item.id)!);
    void act('正在核对服务…', async version => {
      let token: string | undefined;
      const rows: PreviewRow[] = [];
      for (let offset = 0; offset < items.length; offset += 128) {
        const part: Preview = await jarRequest<Preview>('batch-preview', {
          token, offset, items: items.slice(offset, offset + 128), final: offset + 128 >= items.length,
          retryOf: retry ? batch?.token : undefined,
        });
        if (generation.current !== version) return;
        token = part.token;
        rows.push(...part.rows);
        setTask('正在核对 ' + rows.length + ' / ' + items.length);
      }
      setPreview({ token: token!, rows });
      show('preview'); setPageIndex(0);
    });
  }
  function run() {
    if (!preview) return;
    void act('正在提交…', async version => {
      try {
        const first = await jarRequest<Page>('batch-start', { token: preview.token });
        await merge(first, version, null);
      } catch (failure) {
        if (generation.current === version) setUncertain(true);
        throw failure;
      } finally {
        if (generation.current === version) { show(null); setPreview(null); }
      }
    });
  }
  function update(action: 'batch-cancel' | 'batch-reconcile' | 'batch-dismiss') {
    if (!batch) return;
    const label = action === 'batch-cancel' ? '正在取消排队…' : action === 'batch-dismiss' ? '正在关闭…' : '正在核对回执…';
    void act(label, async version => {
      const result = await jarRequest<Page | null>(action, { token: batch.token, cursor: batch.cursor }).catch(failure => {
        if (generation.current === version) setUncertain(true);
        throw failure;
      });
      await merge(result, version, batch);
      if (generation.current !== version) return;
      if (!result) { show(null); setFailedOnly(false); }
      if (action === 'batch-reconcile' && result?.counts.unknown) setNotice('仍有无法确认的回执，请核对目标进程，勿重复启动。');
    });
  }
  async function dismiss() {
    if (!batch || batch.active) return;
    const count = batch.counts.unknown;
    if (count && !await confirm({
      title: '关闭待核对的批次？', confirm: '关闭批次结果', cancel: '保留结果',
      detail: count + ' 项尚未取得回执。关闭后无法再按本次请求核对。服务不会停止，请在重新启动前确认实际进程与日志。',
    })) return;
    if (latest.current?.token === batch.token) update('batch-dismiss');
  }
  const disabled = busy || !!task || uncertain;
  function selection(item: JarInstance) {
    if (!enabled || batch) return null;
    const why = allowed(item);
    return <input type="checkbox" data-batch-pick={item.id} aria-label={'选择 ' + item.name}
      title={why || '选择 ' + item.name} disabled={disabled || !!why && !chosen.has(item.id)} checked={chosen.has(item.id)}
      onChange={event => change([item], event.target.checked)} />;
  }
  function locked(id: string) {
    const phase = batch?.rows.get(id)?.phase;
    return (uncertain && chosen.has(id)) || phase === 'queued' || phase === 'starting' || phase === 'unknown';
  }
  function outcome(id: string) {
    const row = batch?.rows.get(id);
    if (!row) return null;
    return <div className="jar-batch-outcome" data-phase={row.phase}>
      <strong>{labels[row.phase]}</strong><span>{row.detail}</span>
    </div>;
  }
  const resultActions = batch && <>
    {batch.counts.queued > 0 && <button type="button" className="secondary-button" disabled={!!task} title="仅取消尚未下发的服务，已启动的进程继续运行" onClick={() => update('batch-cancel')}>取消排队</button>}
    {!batch.active && batch.counts.unknown > 0 && <button type="button" className="secondary-button" disabled={disabled} onClick={() => update('batch-reconcile')}><RefreshCw size={14}/>核对状态</button>}
    {!batch.active && !!batch.counts.failed && <button type="button" className="secondary-button" disabled={disabled} onClick={() => prepare(true)}><RotateCcw size={14}/>重试失败项</button>}
  </>;
  const scope = (name: string, items: JarInstance[]) => {
    const count = items.filter(eligible).length;
    return <button type="button" className="jar-batch-option" disabled={!count} onClick={() => { change(items, true); close(); }}>
      <span>{name}</span><b>{count} / {items.length} 项</b>
    </button>;
  };
  const report = panel === 'report' && batch;
  const details = report ? failedOnly ? failures! : [...report.rows.values()] : [];
  const pages = Math.max(1, Math.ceil((preview?.rows.length ?? details.length) / 20));
  const pos = Math.min(pageIndex, pages - 1);
  const pager = <ResultPager page={pos} pages={pages} onPage={setPageIndex} label="批量服务明细分页" jumpLabel="跳转到明细页"/>;
  const ready = preview?.rows.filter(row => !row.skip).length || 0;
  const outside = preview?.rows.filter(row => !matches.has(row.id)).length;
  const name = (id: string) => {
    const item = byId.get(id);
    return item ? <div><b>{item.name}</b><small>{groups.get(item.hostId || '')?.name || (item.hostId ? '目标主机' : '本机')} · {runtimeLabels[item.kind || 'jar']}</small></div>
      : <span>服务已移除或不可见</span>;
  };
  const feedback = <>
    {task && <span role="status" className="jar-batch-feedback">{task}</span>}
    {notice && <span role="status" className="jar-batch-feedback">{notice}</span>}
    {error && <span role="alert" className="jar-batch-feedback jar-danger">{error}</span>}
    {uncertain && <button className="text-button" type="button" disabled={!!task} onClick={() => void poll(true)}>重新查询本次结果</button>}
  </>;
  const controls = enabled && !batch && !!all.length && <div className="jar-batch-scope">
    <label><input type="checkbox" checked={!!pageItems.length && selectedOnPage === pageItems.length}
      ref={el => { if (el) el.indeterminate = !!selectedOnPage && selectedOnPage < pageItems.length; }}
      disabled={disabled || !pageItems.length} onChange={e => change(pageItems, e.target.checked)}/>本页 {pageItems.length}</label>
    <button type="button" className="text-button" disabled={disabled} aria-haspopup="dialog" onClick={() => show('scope')}><ChevronDown size={15}/>选择范围</button>
  </div>;
  const toolbar = enabled && <>
    {!panel && (error || task || notice || uncertain) && <div className="jar-batch-notice">{feedback}</div>}
    {!batch && chosen.size > 0 && <div className="jar-batch-bar">
      <strong>已选 {chosen.size} 项</strong><span>{new Set(selected.map(item => item.hostId || '')).size} 台主机</span>
      {!!hidden && <span>{hidden} 项不在筛选内</span>}
      {!!unavailable.length && <button className="text-button" type="button" disabled={disabled} onClick={() => change(unavailable, false)}>移除 {unavailable.length} 项不可用选择</button>}
      <button type="button" className="text-button jar-batch-end" disabled={!!task || uncertain} onClick={clear}>清空选择</button>
      <button type="button" className="run-button" disabled={disabled || !!unavailable.length || !!removed.length} onClick={() => prepare()}><Play size={15}/>批量启动</button>
    </div>}
    {batch && <div className="jar-batch-bar" role="status">
      <Summary batch={batch}/>
      <button type="button" className="text-button jar-batch-end" onClick={() => { setPageIndex(0); setFailedOnly(false); show('report'); }}><List size={15}/>明细</button>
      {resultActions}
      {!batch.active && <button type="button" className="icon-button" aria-label="关闭批次结果" title="关闭批次结果" disabled={!!task} onClick={() => void dismiss()}><X size={15}/></button>}
    </div>}
    {panel === 'scope' && <Modal active={active} className="jar-batch-dialog" title="选择服务" closeLabel="关闭选择范围" close={close}
      description={'已选 ' + chosen.size + ' 项 · 仅合并当前清单中可操作的服务'}>
      <div className="jar-batch-options">
        {scope('全选本页（含折叠组）', page)}
        {scope('全选当前筛选结果（跨页）', filtered)}
        {scope('全选全部主机（忽略筛选）', all)}
        <button className="jar-batch-option" type="button" disabled={!chosen.size} onClick={() => { clear(); close(); }}>取消全选（含其他页面）</button>
        <small>已运行项将跳过。无运行权限、连接未就绪、进程待核实或不支持批量启动的服务不会选中。</small>
      </div>
    </Modal>}
    {panel === 'preview' && preview && <Modal active={active} className="jar-batch-dialog" closeLabel="取消批量启动"
      title={batch ? '重试失败项？' : '批量启动服务？'} close={close} busy={!!task}
      description={preview.rows.length + ' 项 · ' + new Set(preview.rows.map(row => byId.get(row.id)?.hostId || '')).size + ' 台主机 · 预计跳过 ' + (preview.rows.length - ready) + ' 项'}
      footer={<footer className="pc-actions">{pager}<button className="text-button" data-modal-focus type="button" onClick={close}>取消</button>
        <MotionButton className="run-button" busy={!!task} disabled={!ready} onClick={run}><Play size={15}/>{batch ? '确认重试' : '确认启动'} {ready} 项</MotionButton></footer>}>
      <p>同一台主机逐项启动，最多同时处理 3 台主机。个别失败时，其余服务继续。</p>
      {!!outside && <p className="jar-warning">包含当前筛选结果外的 {outside} 项，请核对下列服务。</p>}
      {batch && failures && failures.length > preview.rows.length && <p>已排除 {failures.length - preview.rows.length} 项当前不可操作的服务。</p>}
      <div className="jar-batch-rows" key={pos}>
        {preview.rows.slice(pos * 20, pos * 20 + 20).map(row => <div key={row.id}>
          {name(row.id)}<span data-phase={row.skip ? 'skipped' : 'starting'}>{row.skip || (batch ? '重试' : '启动')}</span>
        </div>)}
      </div>
      <p>启动前会再次核对授权和状态。成功表示进程已运行，业务就绪请查看健康检查。</p>
      {feedback}
    </Modal>}
    {report && <Modal active={active} className="jar-batch-dialog" title="批量启动明细" closeLabel="收起批量启动明细"
      close={close} description="取消排队仅影响未下发项，已启动的进程继续运行。"
      footer={<footer className="pc-actions">{pager}<button className="text-button" data-modal-focus type="button" onClick={close}>收起</button>{resultActions}</footer>}>
      <div className="jar-batch-bar"><Summary batch={report}/></div>
      {feedback}
      <p>{report.counts.unknown ? '回执中断，请先核对状态。不要重复启动。' : '成功只说明进程在核验时存活，业务就绪请查看健康检查。'}</p>
      {!!report.counts.failed && <button className="text-button" type="button" onClick={() => { setFailedOnly(!failedOnly); setPageIndex(0); }}>{failedOnly ? '显示全部' : '只看失败'}</button>}
      <div className="jar-batch-rows" key={pos}>
        {details.slice(pos * 20, pos * 20 + 20).map(row => <div key={row.id}>
          {name(row.id)}
          <span data-phase={row.phase}>{labels[row.phase]}{row.attempts > 1 && ' · 第 ' + row.attempts + ' 次'}</span>
          {readLogs && byId.has(row.id) && byId.get(row.id)?.logMode !== 'silent' && <button className="text-button" type="button" onClick={() => output(row.id)}><Terminal size={14}/>输出</button>}
          <small>{row.detail}{row.previous && ' 上次结果 · ' + row.previous}</small>
        </div>)}
      </div>
    </Modal>}
  </>;
  return { toolbar, controls, locked, selection, outcome };
}
