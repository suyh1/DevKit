import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { ProjectState } from '../shared/projects.mjs';
import { useConfirmation } from './Confirmation';
import { TextInput } from './TextControl';
import { projectRequest, type Sharing, type SharingVisitor } from './project-api';
import { batchVisitorGrants, changeVisitorGrant, effectiveVisitorAccess, sharingChanges, toggleVisitorAction, visitorGrantState, type SharingService } from './sharing-grants';
import VisitorProjectScope, { projectScopeRows } from './VisitorProjectScope';

type Props = {
  draft: Sharing;
  visitor: SharingVisitor;
  catalog: SharingService[];
  update: (next: SharingVisitor) => void;
  openServices: (filter: string | SharingService) => void;
  query: string;
  setQuery: (query: string) => void;
};

function ProjectAccess({ visitor, draft, update }: Pick<Props, 'visitor' | 'draft' | 'update'>) {
  const [rows, setRows] = useState<ReturnType<typeof projectScopeRows> | null>(null);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const enabled = draft.services.projects.enabled;
  async function refresh() {
    const request = ++requestId.current;
    setRows(null); setError('');
    try {
      const data = await projectRequest<ProjectState>('get');
      if (request === requestId.current) setRows(projectScopeRows(data));
    } catch (error) {
      if (request === requestId.current) setError((error as Error).message);
    }
  }
  useEffect(() => {
    if (enabled) void refresh();
    return () => { requestId.current++; };
  }, [enabled]);
  return <VisitorProjectScope visitor={visitor} rows={rows} error={error} refresh={() => void refresh()}
    globalEnabled={!!draft.services.projects.enabled} sharedPassword={draft.allowDefault !== false} change={update} />;
}

export default function VisitorPermissions({ visitor, draft, catalog, update, openServices, query, setQuery }: Props) {
  const [onlyGranted, setOnlyGranted] = useState(false);
  const projectRow = useRef<HTMLDivElement>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const confirm = useConfirmation();
  const host = draft.services;
  const search = query.trim().toLowerCase();
  const enabled = catalog.filter(({ id }) => host[id]?.enabled);
  const preview = effectiveVisitorAccess(visitor, host, catalog);
  const count = preview.filter(row => row.active).length;
  const scope = visitor.projectScope;
  const [review, setReview] = useState(false);
  const [projects, setProjects] = useState<Set<string> | null>();
  useEffect(() => {
    if (!review || scope?.mode !== 'selected' || !host.projects.enabled || !visitor.services.projects.enabled) return;
    let disposed = false;
    setProjects(undefined);
    void projectRequest<ProjectState>('get').then(value => {
      if (!disposed) setProjects(new Set(projectScopeRows(value).map(row => row.id)));
    }, () => { if (!disposed) setProjects(null); });
    return () => { disposed = true; };
  }, [review, scope?.mode, host.projects.enabled, visitor.services.projects.enabled]);
  const matching = catalog.filter(({ name, permissions }) => !search ||
    [name, ...permissions.map(p => p.label)].join(' ').toLowerCase().includes(search));
  const shown = matching.filter(({ id }) => visitor.services[id]?.enabled || (!onlyGranted && host[id]?.enabled));
  const granted = shown.filter(({ id }) => visitor.services[id]?.enabled);
  const unassigned = shown.filter(({ id }) => !visitor.services[id]?.enabled && host[id]?.enabled &&
    (id !== 'projects' || visitor.projectScope?.mode !== 'closed'));
  const closed = matching.filter(({ id }) => !host[id]?.enabled && !visitor.services[id]?.enabled);
  const needsHost = !shown.length && !onlyGranted && !!closed.length;
  const openClosed = () => openServices(closed.length === 1 ? closed[0] : search);
  const mirrored = batchVisitorGrants(visitor, host, shown, 'mirror');
  const changes = sharingChanges(shown, visitor.services, mirrored.services);
  const filtered = !!search || onlyGranted;
  const resetSearch = () => { setQuery(''); setOnlyGranted(false); };

  async function mirror() {
    if (!changes.length) return;
    if (await confirm({
      title: '按主机权限更新「' + (visitor.name || '新访客') + '」？',
      detail: <div className="sharing-changes">
        下列 {changes.length} 个栏目将调整权限。项目范围保持不变，保存后生效。
        <ul>{changes.map(row => <li key={row.id}><strong>{row.name}</strong>
          {!!row.added.length && <div className="sharing-add">新增 {row.added.join('、')}</div>}
          {!!row.removed.length && <div className="sharing-revoke">撤销 {row.removed.join('、')}</div>}
        </li>)}</ul>
      </div>, primary: true, confirm: '更新草稿',
    })) update(mirrored);
  }
  function expandProjects(open: boolean) {
    setProjectsOpen(open);
    if (open) requestAnimationFrame(() => {
      projectRow.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  async function toggleAction(item: SharingService, key: string, label: string) {
    if (!visitor.services[item.id]?.enabled && !await confirm({
      title: '同时授予栏目查看权限？',
      detail: <>「{visitor.name || '新访客'}」需要先获得「{item.name}」的{item.readLabel || '查看权限'}才能使用「{label}」。只添加这两项，其他操作保持关闭。</>,
      confirm: '授予查看与该操作', cancel: '取消', primary: true,
    })) return;
    update(toggleVisitorAction(visitor, host, item, key));
  }
  return <>
    <details className="visitor-effective" onToggle={event => setReview(event.currentTarget.open)}>
      <summary>按当前草稿，此访客可访问 {count} 栏 · 核对实际权限</summary>
      {review && <>
        <p>列出全部栏目，不受下方筛选影响。应用成功后生效。</p>
        <ul>{preview.map(row => <li key={row.id} data-access={row.id}>
          <strong>{row.name}</strong>
          {row.denied ? <span>{row.denied}</span> : <>
            <span>{[row.base, ...row.allowed].join('、')}</span>
            {row.restricted && scope?.mode === 'selected' && <span>{!scope.allow.length ? '尚未分配项目' :
              projects === null ? '未能读取项目，请展开项目范围重试' : !projects ? '正在核对项目…' :
              '当前有效 ' + scope.allow.filter(id => projects.has(id)).length + ' / 已选 ' + scope.allow.length + ' 个项目'}。不可编辑、探测或下载配置备份。</span>}
            {!!row.missing.length && <span>访客未获准 · {row.missing.join('、')}</span>}
            {!!row.unavailable.length && <span>主机未开放 · {row.unavailable.join('、')}</span>}
          </>}
        </li>)}</ul>
      </>}
    </details>
    <div className="sharing-services-title">
      <h3>可访问栏目 <span className="sharing-summary-pill">{count} / {enabled.length}</span></h3>
      {!!shown.length && <small>首次授予操作需确认查看权限</small>}
      {needsHost ? <button type="button" className="secondary-button visitor-closed" onClick={openClosed}>选择开放栏目</button> :
        <button type="button" className="text-button" onClick={() => openServices(search)}>管理开放栏目</button>}
    </div>
    <div className="sharing-batch-filter">
      <div className="sharing-filter-input">
        <Search size={14} aria-hidden />
        <TextInput embedded type="search" aria-label="筛选访客栏目" placeholder="搜索栏目或操作" value={query}
          onChange={e => setQuery(e.target.value)} />
      </div>
      <button type="button" className={'text-button' + (onlyGranted ? ' is-active' : '')} aria-pressed={onlyGranted}
        onClick={() => setOnlyGranted(value => !value)}>只看已授权</button>
    </div>
    {!!shown.length && <div className="sharing-visitor-batch" role="group" aria-label="访客快捷授权">
      <span>{filtered ? '筛选结果' : '当前'} {shown.length} 栏</span>
      <button type="button" className="text-button" disabled={!unassigned.length} title="仅补充查看权限，保留已有的操作和项目范围"
        onClick={() => update(batchVisitorGrants(visitor, host, unassigned, 'readonly'))}>全选查看</button>
      <button type="button" className="text-button" disabled={!granted.some(({ id, permissions }) =>
        host[id]?.enabled && permissions.some(p => visitor.services[id][p.key]))} title="移除已授权栏目中的操作权限"
        onClick={() => update(batchVisitorGrants(visitor, host, granted, 'readonly'))}>改为只读</button>
      <button type="button" className="text-button" disabled={!changes.length}
        title="预览所有可授予的操作，项目范围不变" onClick={() => void mirror()}>与主机同权</button>
      <button type="button" className="text-button sharing-revoke" disabled={!granted.length}
        onClick={() => update(batchVisitorGrants(visitor, host, granted, 'clear'))}>清空权限</button>
    </div>}
    {!shown.length && <div className="sharing-filter-empty">
      {onlyGranted ? '没有匹配的已授权栏目' : !closed.length ? '没有匹配的栏目' :
        search ? '主机尚未开放匹配的栏目' : '请先选择主机开放的栏目，再返回为此人授权。'}
      {filtered && <button type="button" className="text-button" onClick={resetSearch}>清除筛选</button>}
    </div>}
    {shown.map(item => {
      const { id, name } = item;
      const state = visitorGrantState(visitor, host, item);
      const projects = id === 'projects';
      const scope = projects ? visitor.projectScope : undefined;
      const limited = scope?.mode === 'selected';
      const service = visitor.services[id];
      const options = item.permissions.filter(p => state.available.includes(p) || (state.granted && service[p.key]));
      const blocked = item.permissions.filter(p => !state.available.includes(p));
      const base = !host[id]?.enabled ? '主机已关闭，授权暂停' :
        limited ? (scope.allow.length ? (state.granted ? '已选 ' : '未授权，保留 ') + scope.allow.length + ' 个项目' : '尚未分配项目') :
        projects ? (scope?.mode === 'closed' ? '未开放' : '查看全部项目') :
        item.readLabel || (id === 'file-shares' ? '查看与下载' : '查看');
      return <div key={id} data-service={id} className="sharing-visitor-service" data-granted={state.active}
        ref={projects ? projectRow : null}>
        <div className="sharing-grant-row">
          <label title={item.description}>
            <input className="form-check" type="checkbox" checked={state.granted}
              onChange={e => {
                update(changeVisitorGrant(visitor, id, 'enabled', e.target.checked));
                if (projects && e.target.checked && (limited || scope?.mode === 'closed')) expandProjects(true);
              }} />
            <span><strong>{name}</strong><small>{base}</small></span>
          </label>
          <div className="sharing-grant-options">
            {projects && <button type="button" className="text-button" aria-expanded={projectsOpen} aria-label="项目范围"
              onClick={() => expandProjects(!projectsOpen)}>{projectsOpen ? '收起' : '项目范围'}<ChevronDown size={14} /></button>}
            {options.map(p => <label key={p.key} title={p.detail}>
              <input type="checkbox" className="form-check" data-permission={p.key} checked={state.granted && !!service[p.key]}
                onChange={() => void toggleAction(item, p.key, p.label)} />
              {p.label}{!state.available.includes(p) && '（已暂停）'}
            </label>)}
            {(!host[id]?.enabled || (blocked.length > 0 && !limited && scope?.mode !== 'closed')) &&
              <button type="button" className="text-button visitor-blocked" title={blocked.map(p => p.label).join('、')}
                onClick={() => openServices(item)}>{host[id]?.enabled ? blocked.length + ' 项未开放' : '管理开放栏目'}</button>}
          </div>
        </div>
        {state.paused && <p className="sharing-scope-warning">主机重新开放后会恢复暂停的授权。取消勾选可撤销。</p>}
        {projects && projectsOpen && <ProjectAccess visitor={visitor} draft={draft} update={update} />}
      </div>;
    })}
    {!onlyGranted && !!shown.length && !!closed.length && <button type="button" className="text-button visitor-closed" onClick={openClosed}>
      {closed.length === 1 ? '前往开放「' + closed[0].name + '」' : '还有 ' + closed.length + ' 个栏目未开放，前往设置'}</button>}
  </>;
}
