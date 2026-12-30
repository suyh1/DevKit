import { useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, FolderOpen, ShieldAlert } from 'lucide-react';
import { Modal } from './project-components';
import { TextInput } from './TextControl';
import SegmentedControl from './SegmentedControl';
import ResultPager from './ResultPager';
import NginxDeployCompare from './NginxDeployCompare';
import type { DeployAction, DeployChange, DeployFile, DeployPage, DeployPlan } from './nginx-api';
import type { DistFile } from './nginx-dist-source';

const pageSize = 50;
type Request = <T>(action: DeployAction, payload: object) => Promise<T>;
type View = DeployPage & { query: string; filter: string; start: number };
type Selection = {
  accepted: Set<number>;
  onAccept: (slots: Set<number>) => void;
};
export function packageCount(plan: DeployPlan) {
  return plan.count ?? plan.same + plan.changed.length;
}
export function receiptSize(bytes: number) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MiB'
    : bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : bytes + ' B';
}
export function readyToCommit(plan: DeployPlan, accepted: Set<number>) {
  return !plan.blocked && !!plan.changed.length && accepted.size === plan.takeover.length &&
    plan.takeover.every(slot => accepted.has(slot));
}
export function initialView(plan: DeployPlan, rollback: boolean): View {
  return { filter: !rollback && plan.selectionVersion === 1 && plan.preserve && plan.configs ? 'config' : '', query: '',
    start: plan.start ?? 0, files: plan.files, count: plan.matched ?? packageCount(plan) };
}
export function selectionRequest(plan: DeployPlan, view: Pick<View, 'filter' | 'query' | 'start'>, change: DeployChange) {
  // A mode switch invalidates even a filtered page containing no current hits.
  const { filter, query, start } = 'preserve' in change
    ? { filter: change.preserve && plan.configs ? 'config' : '', query: '', start: 0 } : view;
  return { token: plan.token, plan: plan.plan, filter, query, start, change };
}
export function packageFolders(files: DistFile[]) {
  const folders = new Map<string, number>();
  for (const { name } of files) {
    for (let at = name.indexOf('/'); at >= 0; at = name.indexOf('/', at + 1)) {
      const directory = name.slice(0, at + 1);
      folders.set(directory, (folders.get(directory) ?? 0) + 1);
    }
  }
  return [...folders].sort(([a], [b]) => a.localeCompare(b));
}
function Folders({ files, choose, close }: {
  files: DistFile[];
  choose: (directory: string, keep: boolean) => void;
  close: () => void;
}) {
  const [query, search] = useState('');
  const [page, jump] = useState(0);
  const folders = useMemo(() => packageFolders(files), [files]);
  const matches = folders.filter(([directory]) => directory.toLowerCase().includes(query.trim().toLowerCase()));
  return <Modal className="ngd ngd-folders" title="按目录选择" closeLabel="关闭目录选择" close={close}
    description="作用于包内该目录和所有子目录，不受清单筛选影响。取消保留后会再次核对覆盖范围。"
    footer={<footer><button className="secondary-button" onClick={close}>返回清单</button></footer>}>
    <div className="ngd-folder-search">
      <TextInput type="search" aria-label="搜索包内目录" placeholder="搜索包内目录" value={query} data-modal-focus=""
        onChange={event => { search(event.target.value); jump(0); }} />
      <ResultPager label="包内目录分页" jumpLabel="目录页码" page={page} pages={Math.ceil(matches.length / pageSize)} onPage={jump} />
    </div>
    {!matches.length && <p role="status">没有匹配的目录。</p>}
    {matches.slice(page * pageSize, (page + 1) * pageSize).map(([directory, count]) => (
      <div className="ngd-directory" key={directory}>
        <code>{directory}</code><small>{count} 项</small>
        <button className="secondary-button" onClick={() => choose(directory, true)} aria-label={'保留整个目录 ' + directory}>保留整目录</button>
        <button className="text-button" onClick={() => choose(directory, false)} aria-label={'取消目录保留 ' + directory}>取消保留</button>
      </div>
    ))}
  </Modal>;
}

function Companions({ row, editable }: { row: DeployFile; editable: boolean }) {
  const others = row.companions?.filter(name => !row.regenerate?.includes(name));
  return <>
    {editable && !!others?.length && <small>同步选择　{others.join('、')}</small>}
    {!!row.regenerate?.length && <small className="ngd-generated">同时重建　{row.regenerate.join('、')}</small>}
  </>;
}

export function FileList({ view, editable, canManage, select, compare }: {
  view: View;
  editable: boolean;
  canManage: boolean;
  select: (change: DeployChange) => void;
  compare: (file: DeployFile) => void;
}) {
  return <div className="ngd-manifest" role="list" data-editable={editable} aria-label={view.filter === 'config' ? '配置清单' : '文件清单'}>
    {view.files.map(row => (
      <div className="ngd-manifest-line" data-kind={row.kind} role="listitem" key={row.slot}>
        {editable && <label className="ngd-keep">
          <input className="form-check" type="checkbox" checked={!!row.keep} aria-label={'保留 ' + row.name}
            onChange={event => select({ slot: row.slot, keep: event.target.checked })} />
        </label>}
        <span className="ngd-kind">{row.kind}</span>
        <div className="ngd-path">
          <code dir="ltr">{row.name}</code>
          {row.config && view.filter !== 'config' && <span>配置</span>}
          {row.takeover && <span>需接管</span>}
          {row.keep && !row.exists && <small>线上不存在，本次不新增</small>}
          <Companions row={row} editable={editable} />
        </div>
        <small className="ngd-size">{receiptSize(row.size)}</small>
        {editable && canManage && row.compare && (
          <button type="button" className="text-button ngd-compare-button" onClick={() => compare(row)}
            aria-label={'对比配置 ' + row.name}><Columns2 size={14} />对比</button>
        )}
      </div>
    ))}
  </div>;
}

export function TakeoverRows({ rows, accepted, onAccept }: Selection & { rows: DeployFile[] }) {
  return <div className="ngd-files">
    {rows.map(row => <div key={row.slot}>
      <label><input className="form-check" type="checkbox" checked={accepted.has(row.slot)}
        aria-label={'接管并覆盖 ' + row.name} onChange={event => {
          const next = new Set(accepted);
          if (event.target.checked) next.add(row.slot);
          else next.delete(row.slot);
          onAccept(next);
        }} />
        <span><code dir="ltr">{row.name}</code>
          {!!row.regenerate?.length && <small>包括重建并覆盖　{row.regenerate.join('、')}</small>}
        </span>
      </label>
      <small>{receiptSize(row.size)}</small>
    </div>)}
  </div>;
}
function Takeover({ plan, request, accepted, onAccept }: Selection & { plan: DeployPlan; request: Request }) {
  const [page, jump] = useState(0);
  const [files, setFiles] = useState<DeployFile[] | undefined>(() => {
    const included = plan.files.filter(row => row.takeover);
    return included.length === plan.takeover.length ? included.slice(0, pageSize) : undefined;
  });
  const [problem, setProblem] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let stale = false;
    const start = page * pageSize;
    setProblem('');
    setFiles(undefined);
    const included = plan.files.filter(row => row.takeover);
    if (included.length === plan.takeover.length) {
      setFiles(included.slice(start, start + pageSize));
      return;
    }
    void request<DeployPage>('list', { token: plan.token, filter: 'takeover', query: '', start })
      .then(result => {
        if (stale) return;
        const expected = new Set(plan.takeover);
        if (result.count !== expected.size || !result.files.length || result.files.some(row => !row.takeover || !expected.has(row.slot)))
          throw Error('接管范围已变化，请返回上一步重新预览。');
        setFiles(result.files);
      }).catch(reason => { if (!stale) setProblem(reason.message); });
    return () => { stale = true; };
  }, [page, plan.plan, plan.token, retry]);
  return <section aria-label="接管确认" className="ngd-takeover" tabIndex={-1}>
    <div className="ngd-row">
      <strong><ShieldAlert size={16} /> 接管确认　{accepted.size} / {plan.takeover.length}</strong>
      <ResultPager page={page} pages={Math.ceil(plan.takeover.length / pageSize)} onPage={jump}
        jumpLabel="接管页码" label="接管清单分页" />
    </div>
    <small>此处勾选表示同意接管并覆盖。以下文件尚未接管或被外部修改，请逐项确认。{plan.preserve && '调整保留范围后需重新确认。'}</small>
    {problem ? <div role="alert">{problem} <button className="text-button" onClick={() => setRetry(n => n + 1)}>重试</button></div>
      : files ? <TakeoverRows rows={files} accepted={accepted} onAccept={onAccept} />
        : <small role="status">正在读取接管清单…</small>}
  </section>;
}

export default function NginxDeployReview({ plan, rollback, files, active, request, onUpdate, onBusy,
  onInvalid, accepted, onAccept }: Selection & {
  plan: DeployPlan;
  rollback: boolean;
  files: DistFile[];
  active: boolean;
  request: Request;
  onUpdate: (next: DeployPlan) => void;
  onBusy: (busy: boolean, changing?: boolean) => void;
  onInvalid: (reason: string) => void;
}) {
  const [view, setView] = useState(() => initialView(plan, rollback));
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [folders, setFolders] = useState(false);
  const [compare, setCompare] = useState<DeployFile>();
  const updating = useRef(false);
  const mounted = useRef(true);
  const selectable = !rollback && plan.selectionVersion === 1;
  const editable = selectable && plan.preserve === true;
  const hasFolders = useMemo(() => files.some(file => file.name.includes('/')), [files]);
  const count = packageCount(plan);
  const configs = view.filter === 'config';
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!active) { setCompare(undefined); setFolders(false); }
  }, [active]);

  async function refresh(filter: string, query: string, start: number, change?: DeployChange) {
    if (updating.current || (change && (!selectable || (!editable && !('preserve' in change))))) return;
    updating.current = true;
    const before = document.activeElement;
    onBusy(true, !!change);
    setError('');
    setLoading(change ? '正在重新核对变更范围…' : '正在读取文件清单…');
    try {
      const criteria = { token: plan.token, start, query, filter };
      if (change) {
        const payload = selectionRequest(plan, criteria, change);
        const next = await request<DeployPlan>('select', payload);
        if (!mounted.current) return;
        const expectedMode = 'preserve' in change ? change.preserve : editable;
        if (next.selectionVersion !== 1 || next.preserve !== expectedMode || next.token !== plan.token ||
          !next.plan || next.matched === undefined)
          throw Error('目标主机返回了不同的预览，请重新检查。');
        if ('preserve' in change) setQuery('');
        setView({ filter: payload.filter, query: payload.query, start: next.start ?? payload.start, files: next.files, count: next.matched });
        onUpdate(next);
      } else {
        const next = await request<DeployPage>('list', criteria);
        if (!mounted.current) return;
        setQuery(query);
        setView({ filter, query, start: next.start ?? start, files: next.files, count: next.count });
      }
    } catch (reason) {
      if (!mounted.current) return;
      if (change) onInvalid((reason as Error).message);
      else setError((reason as Error).message);
    } finally {
      updating.current = false;
      if (mounted.current) {
        setLoading('');
        onBusy(false);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body && before instanceof HTMLElement && before.isConnected)
            before.focus({ preventScroll: true });
        });
      }
    }
  }
  function select(change: DeployChange) {
    void refresh(view.filter, view.query, view.start, change);
  }
  function search() { void refresh(view.filter, query.trim(), 0); }
  return <>
    {!selectable && !rollback && <div className="ngd-caution">目标主机使用旧版部署清单，暂不支持选择保留、对比配置和记住规则。可按原清单部署，或升级目标端后重新预览。</div>}
    <fieldset className="ngd-review" disabled={!!loading} aria-busy={!!loading}>
      <div className="ngd-review-tools">
        {selectable && <label className="ngd-preserve">
          <input type="checkbox" className="form-check" checked={editable}
            onChange={event => select({ preserve: event.target.checked })} />
          配置文件保留
        </label>}
        {selectable && !editable && <small>默认全部替换{plan.configs ? '，包括同名配置文件' : ''}。未列出的文件不删除。</small>}
        {editable && !!plan.configs ? <SegmentedControl label="清单范围" value={configs ? 'config' : 'all'}
          options={[{ value: 'config', label: '配置清单 ' + plan.configs }, { value: 'all', label: '全部文件 ' + count }]}
          onChange={value => void refresh(value === 'config' ? 'config' : '', '', 0)} />
          : (!selectable || editable) && <strong>{rollback ? '回滚清单' : '全部文件'} · {count}</strong>}
        {editable && !!plan.configs && <>
          <button className="text-button" onClick={() => select({ preset: 'keep-configs' })}>保留全部配置</button>
          <button className="text-button" onClick={() => select({ preset: 'replace-configs' })}>替换全部配置</button>
        </>}
        {editable && <button className="text-button" onClick={() => select({ preset: 'recommended' })}>恢复推荐</button>}
        {editable && plan.saved && <button className="text-button" onClick={() => select({ preset: 'saved' })}>应用已记规则</button>}
        {editable && hasFolders && <button className="secondary-button" onClick={() => setFolders(true)}><FolderOpen size={14} />按目录选择</button>}
      </div>
      <div className="ngd-working">
      <div className="ngd-choices">
      {editable && <small><b>勾选表示保留线上文件</b>，线上没有则跳过新增。同组压缩文件联动，批量操作包含筛选外的文件。</small>}
      {(editable || count > 16) && <div className="ngd-search">
        {!configs && <select aria-label="文件类型" value={view.filter} onChange={event => void refresh(event.target.value, query.trim(), 0)}>
          <option value="">全部状态</option>
          {editable && <option value="keep">保留与跳过</option>}
          {!rollback && <option value="takeover">需接管</option>}
          <option value="replace">覆盖</option>
          <option value="add">新增</option>
          <option value="same">相同</option>
        </select>}
        <TextInput aria-label="筛选文件路径" type="search" maxLength={1024} value={query}
          placeholder={configs ? '搜索配置路径' : '搜索包内相对路径'}
          onChange={event => {
            setQuery(event.target.value);
            if (!event.target.value && view.query) void refresh(view.filter, '', 0);
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); search(); }
          }} />
        <button className="secondary-button" onClick={search}>筛选</button>
        <small role="status">{loading || '匹配 ' + view.count + ' 项'}</small>
        <ResultPager page={view.start / pageSize} pages={Math.ceil(view.count / pageSize)} label="文件清单分页" jumpLabel="文件页码"
          onPage={page => void refresh(view.filter, view.query, page * pageSize)} />
      </div>}
      {error && <div className="ngd-alert" role="alert">{error}</div>}
      {!view.files.length ? <div className="ngd-empty">没有匹配的文件。
        <button className="text-button" onClick={() => void refresh('', '', 0)}>查看全部</button>
      </div> : <FileList key={view.filter + ':' + view.start + ':' + view.query} view={view} editable={editable}
        canManage={!!plan.canManage} select={select} compare={setCompare} />}
      {editable && !!plan.configs && <small>{plan.canManage
        ? '仅支持对比线上已有、每份不超过 128 KiB 的 UTF-8 配置文本。'
        : '当前仅能调整本次保留范围。查看线上配置原文和管理站点规则需要目标主机管理员权限。'}</small>}
      </div>
      {!!plan.takeover.length && <Takeover key={plan.plan} plan={plan} request={request} accepted={accepted} onAccept={onAccept} />}
      </div>
    </fieldset>
    {active && folders && editable && <Folders files={files} close={() => setFolders(false)}
      choose={(directory, keep) => { setFolders(false); select({ directory, keep }); }} />}
    {active && compare?.compare && editable && plan.canManage && (
      <NginxDeployCompare key={plan.plan + ':' + compare.slot} row={compare} file={files[compare.slot]}
        close={() => setCompare(undefined)} change={keep => { setCompare(undefined); select({ slot: compare.slot, keep }); }}
        read={() => request('diff', { token: plan.token, plan: plan.plan, slot: compare.slot })} />
    )}
  </>;
}
