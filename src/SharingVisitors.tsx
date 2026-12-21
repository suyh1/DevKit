import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, RotateCcw, Search } from 'lucide-react';
import { emptySharingServices, visitorServices } from '../shared/sharing.mjs';
import { Field } from './project-components';
import { TextInput } from './TextControl';
import type { Sharing, SharingVisitor } from './project-api';
import type { ProjectState } from '../shared/projects.mjs';
import { projectRequest } from './project-api';
import { allowPreset, batchVisitorGrants, changeVisitorGrant, type SharingService, type visitorProblem } from './sharing-grants';
import VisitorProjectScope, { projectScopeRows } from './VisitorProjectScope';

type Props = {
  draft: Sharing;
  catalog: SharingService[];
  issue: ReturnType<typeof visitorProblem>;
  change: (visitors: SharingVisitor[]) => void;
  undo?: () => void;
  openServices: (filter: string) => void;
};

export default function SharingVisitors({ draft, catalog, issue, change, undo, openServices }: Props) {
  const visitors = draft.visitors || [];
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, Math.max(0, visitors.length - 1));
  const visitor = visitors[index];
  const section = useRef<HTMLElement>(null);
  const [generation, reset] = useState(0);
  const [rows, setRows] = useState<ReturnType<typeof projectScopeRows> | null>(null);
  const [error, setError] = useState('');
  const projectRequestId = useRef(0);
  async function loadProjects() {
    const request = ++projectRequestId.current;
    setRows(null); setError('');
    try {
      const data = await projectRequest<ProjectState>('get');
      if (request === projectRequestId.current) setRows(projectScopeRows(data));
    } catch (error) {
      if (request === projectRequestId.current) setError((error as Error).message);
    }
  }
  function focus(selector: string) {
    requestAnimationFrame(() => section.current?.querySelector<HTMLElement>(selector)?.focus());
  }
  useLayoutEffect(() => {
    if (!issue) return;
    setSelected(issue.index);
    focus('[data-visitor-field="' + issue.field + '"]');
  }, [issue]);
  function add() {
    change([...visitors, { name: '', password: '', services: emptySharingServices(catalog),
      projectScope: { version: 1, mode: 'inherit' } }]);
    setSelected(visitors.length);
    focus('[data-visitor-field="name"]');
  }
  function remove() {
    change(visitors.filter((_, i) => i !== index));
    setSelected(Math.max(0, Math.min(index, visitors.length - 2)));
    reset(value => value + 1);
    focus(visitors.length === 1 ? '.sharing-add-visitor' : 'select');
  }

  return <section className="sharing-visitors" ref={section} aria-label="访客权限">
    <div className="sharing-visitor-picker">
      {visitor ? <select aria-label="选择访客" value={index} title={visitor.name} onChange={e => setSelected(Number(e.target.value))}>
        {visitors.map((row, i) => <option key={i} value={i}>{i + 1}. {row.name || '新访客'}</option>)}
      </select> : <strong>暂无访客</strong>}
      <button type="button" className="secondary-button sharing-add-visitor" disabled={visitors.length >= 30} onClick={add}>
        <Plus size={14} />添加访客
      </button>
      {undo && <button type="button" className="text-button" onClick={() => {
        undo(); reset(value => value + 1); setSelected(0); focus('select, .sharing-add-visitor');
      }}><RotateCcw size={13} />撤销全部访客更改</button>}
    </div>
    {!visitor ? <p className="pc-hint">添加访客，为每个人设置独立口令和可访问的栏目。保存后生效。</p> :
      <VisitorEditor key={generation + ':' + index} visitor={visitor} draft={draft} catalog={catalog}
        issue={issue?.index === index ? issue : undefined} remove={remove} openServices={openServices}
        rows={rows} error={error} refresh={() => void loadProjects()}
        update={next => change(visitors.map((row, i) => i === index ? next : row))} />}
  </section>;
}

function VisitorEditor({ visitor, draft, catalog, issue, update, remove, openServices, rows, error, refresh }:
  Pick<Props, 'draft' | 'catalog' | 'issue' | 'openServices'> & {
    visitor: SharingVisitor; update: (visitor: SharingVisitor) => void; remove: () => void;
    rows: ReturnType<typeof projectScopeRows> | null; error: string; refresh: () => void;
  }) {
  const [query, setQuery] = useState('');
  const [onlyGranted, setOnlyGranted] = useState(false);
  const [expanded, setExpanded] = useState('');
  const [credentials, setCredentials] = useState(false);
  const existing = visitor.hasPassword === true;
  const showCredentials = !existing || credentials;
  useLayoutEffect(() => { if (issue) setCredentials(true); }, [issue]);
  const effective = visitorServices(draft.services, visitor.services);
  const count = catalog.filter(({ id }) => effective[id]?.enabled).length;
  const enabled = catalog.filter(({ id }) => draft.services[id]?.enabled);
  const search = query.trim().toLowerCase();
  const shown = catalog.filter(({ id, name, permissions }) =>
    (visitor.services[id]?.enabled || (!onlyGranted && draft.services[id]?.enabled)) &&
    (!search || [name, ...permissions.map(p => p.label)].join(' ').toLowerCase().includes(search)));
  const canGrant = shown.some(({ id }) => draft.services[id]?.enabled);
  const batch = (mode: 'readonly' | 'mirror' | 'clear') => update(batchVisitorGrants(visitor, draft.services, shown, mode));

  return <fieldset className="sharing-visitor" aria-label={visitor.name || '新访客'}>
    <div className="sharing-account-actions">
      {existing && <button type="button" className="text-button" aria-expanded={showCredentials}
        onClick={() => setCredentials(!showCredentials)}>{showCredentials ? '收起账号信息' : visitor.password ? '已填写新口令' : '更换口令'}</button>}
      <button type="button" className="text-button sharing-revoke" onClick={remove}>移除访客</button>
    </div>
    <div className="pc-form-grid" hidden={!showCredentials}>
      <Field label="访客名称">
        <TextInput data-visitor-field="name" aria-required maxLength={48} readOnly={existing} value={visitor.name}
          aria-invalid={issue?.field === 'name'} placeholder="姓名或账号" onChange={e => update({ ...visitor, name: e.target.value })} />
      </Field>
      <Field label={existing ? '更换口令' : '访问口令'}>
        <TextInput data-visitor-field="password" type="password" autoComplete="new-password" maxLength={128}
          placeholder={existing ? '留空保留原口令' : '至少 8 位'} aria-required={!existing} aria-invalid={issue?.field === 'password'}
          value={visitor.password || ''} onChange={e => update({ ...visitor, password: e.target.value || (existing ? undefined : '') })} />
        {visitor.password && <small aria-live="polite">{visitor.password.length}/128 位 · {visitor.password.length >= 8 ? '已满足长度要求' : '至少需要 8 位'}</small>}
      </Field>
    </div>
    {issue && <p role="alert" className="pc-error">{issue.message}</p>}
    <div className="sharing-services-title">
      <h3>可访问栏目 <span className="sharing-summary-pill">{count} / {enabled.length}</span></h3>
      <button type="button" className="text-button" onClick={() => openServices(search)}>管理开放栏目</button>
    </div>
    <p className="pc-hint">{!enabled.length ? '请先选择主机开放的栏目。' : existing && !count
      ? '没有可访问的栏目。要停用该账号，请移除访客。' : '勾选即授予查看权限。'}{draft.allowDefault !== false && '通用口令仍可访问全部开放栏目。'}</p>
    {(enabled.length > 0 || shown.length > 0 || !!search || onlyGranted) && <>
      <div className="sharing-batch-filter">
        <div className="sharing-filter-input">
          <Search size={14} aria-hidden />
          <TextInput embedded type="search" aria-label="筛选访客栏目" placeholder="搜索栏目或权限" value={query}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} onChange={e => setQuery(e.target.value)} />
        </div>
        <button type="button" className={'text-button' + (onlyGranted ? ' is-active' : '')} aria-pressed={onlyGranted}
          onClick={() => setOnlyGranted(value => !value)}>只看已授权</button>
      </div>
      <div className="sharing-visitor-batch" role="group" aria-label="访客快捷授权">
        <span>{search || onlyGranted ? '筛选结果' : '下方'} {shown.length} 栏</span>
        <button type="button" className="text-button" disabled={!canGrant} onClick={() => batch('readonly')}>全选只读</button>
        <button type="button" className="text-button" disabled={!canGrant} onClick={() => batch('mirror')}
          title="授予主机已开放的全部操作，包括编辑和运行。保留项目范围限制。">与主机同权</button>
        <button type="button" className="text-button sharing-revoke" disabled={!shown.some(s => visitor.services[s.id]?.enabled)}
          onClick={() => batch('clear')}>清空权限</button>
      </div>
      {!shown.length && (search || onlyGranted) && <div className="sharing-filter-empty">没有匹配的栏目
        <button type="button" className="text-button" onClick={() => { setQuery(''); setOnlyGranted(false); }}>清除筛选</button>
      </div>}
    </>}
    {shown.map(item => {
      const { id, name } = item;
      const global = draft.services[id], service = visitor.services[id];
      const granted = service?.enabled === true;
      const selection = id === 'projects' && visitor.projectScope?.mode === 'selected' ? visitor.projectScope.allow : undefined;
      const permissions = selection ? [] : item.permissions;
      const available = (p: typeof permissions[number]) => global?.enabled && global[p.key] && allowPreset(p, true);
      const active = permissions.filter(p => effective[id]?.[p.key]);
      const paused = permissions.some(p => service?.[p.key] && !available(p));
      const open = granted && expanded === id;
      const label = !global?.enabled ? '主机已关闭，授权暂停' : selection
        ? (selection.length ? '仅已选项目' : '尚未分配项目') :
        active.length ? active.map(p => p.label).join('、') : id === 'file-shares' ? '查看与下载' : '仅查看';
      return <div key={id} data-service={id} className="sharing-visitor-service">
        <div className="sharing-grant-row">
          <label>
            <input className="form-check" type="checkbox" checked={granted} disabled={!global?.enabled && !granted}
              onChange={e => {
                update(changeVisitorGrant(visitor, id, 'enabled', e.target.checked));
                if (!e.target.checked && open) setExpanded('');
              }} />
            <span><strong>{name}</strong>
              {granted && <small>{label}{global?.enabled && paused ? ' · 有暂停的权限' : ''}</small>}
            </span>
          </label>
          {granted && (permissions.length > 0 || id === 'projects') &&
            <button type="button" className="text-button" aria-expanded={open} aria-label={name + '权限设置'} onClick={() => {
              setExpanded(open ? '' : id);
              if (!open && id === 'projects' && !rows && !error) refresh();
            }}>{open ? '收起' : id === 'projects' ? '项目范围与权限' : '设置权限'}<ChevronDown size={14} /></button>}
        </div>
        {open && <div className="sharing-grant-options">
          {(!global?.enabled || paused) && <p className="sharing-scope-warning">暂停的授权会在主机重新开放时恢复。取消勾选可撤销授权。</p>}
          {permissions.map(p => <label key={p.key} title={p.detail}>
            <input type="checkbox" className="form-check" checked={!!service[p.key]} disabled={!available(p) && !service[p.key]}
              onChange={e => update(changeVisitorGrant(visitor, id, p.key, e.target.checked))} />
            {p.label}{!available(p) && (service[p.key] ? '（已暂停）' : '（主机未开放）')}
          </label>)}
          {id === 'projects' && <VisitorProjectScope visitor={visitor} rows={rows} error={error}
            refresh={refresh} globalEnabled={!!global?.enabled} sharedPassword={draft.allowDefault !== false} change={update} />}
        </div>}
      </div>;
    })}
  </fieldset>;
}
