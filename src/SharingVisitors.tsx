import { useImperativeHandle, type Ref, useLayoutEffect, useRef, useState } from 'react';
import { Copy, KeyRound, Plus, RotateCcw, Search, UserRoundPlus } from 'lucide-react';
import { emptySharingServices } from '../shared/sharing.mjs';
import { Field } from './project-components';
import { TextInput } from './TextControl';
import type { Sharing, SharingVisitor } from './project-api';
import SharingPassword from './SharingPassword';
import { copyVisitorAccess, sameVisitor, type SharingService, type visitorProblem } from './sharing-grants';
import VisitorPermissions from './VisitorPermissions';

type Props = {
  ref?: Ref<{ add: () => void; locate: (index: number) => void }>;
  draft: Sharing;
  saved: Sharing | null;
  catalog: SharingService[];
  issue: ReturnType<typeof visitorProblem>;
  change: (visitors: SharingVisitor[]) => void;
  undo?: () => void;
  openServices: (filter: string | SharingService, visitor: string) => void;
  setDefault: (allow: boolean) => void;
};

function VisitorCredentials({ visitor, issue, update }: Pick<Props, 'issue'> & {
  visitor: SharingVisitor; update: (visitor: SharingVisitor) => void;
}) {
  const existing = !!visitor.hasPassword;
  return <div className="visitor-credentials">
    <div className="pc-form-grid">
      <Field label="访客名称">
        <TextInput data-visitor-field="name" aria-required maxLength={48} readOnly={existing} value={visitor.name}
          aria-invalid={issue?.field === 'name'} placeholder="唯一名称，不含空格" onChange={e => update({ ...visitor, name: e.target.value })} />
      </Field>
      <SharingPassword visitor existing={existing} label={existing ? '新口令（留空保留原口令）' : '访问口令'}
        value={visitor.password || ''} invalid={issue?.field === 'password'}
        onChange={value => update({ ...visitor, password: value || (existing ? undefined : '') })} />
    </div>
    {issue && <p role="alert" className="pc-error">{issue.message}</p>}
  </div>;
}

export default function SharingVisitors({ ref, draft, saved, catalog, issue, change, undo, openServices, setDefault }: Props) {
  const visitors = draft.visitors || [];
  const [selected, setSelected] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [credentials, setCredentials] = useState(false);
  const [removed, setRemoved] = useState<{ row: SharingVisitor; index: number } | null>(null);
  const [generation, reset] = useState(0);
  const section = useRef<HTMLElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const index = Math.min(selected, Math.max(0, visitors.length - 1));
  const visitor = visitors[index];
  const original = new Map(saved?.visitors?.map(row => [row.name, row]));
  const initial = visitor?.hasPassword ? original.get(visitor.name) : undefined;
  const choices = visitors.map((row, i) => ({
    i, row, edited: !sameVisitor(row, original.get(row.name)),
    count: catalog.filter(({ id }) => draft.services[id]?.enabled && row.services[id]?.enabled).length,
  }));
  const matches = choices.filter(({ row }) => row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const current = choices[index];
  const existing = !!visitor?.hasPassword;
  const hasIssue = issue?.index === index;
  const hostChanged = !!saved && draft.services !== saved.services && JSON.stringify(draft.services) !== JSON.stringify(saved.services);
  const defaultChanged = saved && (draft.allowDefault !== false) !== (saved.allowDefault !== false);
  const manage = (filter: string | SharingService) => openServices(filter, visitor?.name || '新访客');

  function focus(selector: string) {
    requestAnimationFrame(() => section.current?.querySelector<HTMLElement>(selector)?.focus());
  }
  function select(i: number, reveal = false) {
    if (reveal) setSearch('');
    setSelected(i);
    setCredentials(false);
    if (editor.current) editor.current.scrollTop = 0;
  }
  function focusSelection() {
    requestAnimationFrame(() => {
      // Returning to history can happen before this frame. Never take focus
      // back from an already reopened audit record.
      if (section.current?.closest('dialog')?.querySelector('.sharing-history[open]')) return;
      const button = section.current?.querySelector<HTMLElement>('.sharing-visitor-list [aria-pressed=true]');
      const select = section.current?.querySelector('select');
      const target = button?.offsetWidth ? button : select?.offsetWidth ? select : section.current?.querySelector<HTMLElement>('.sharing-add-visitor');
      target?.focus();
    });
  }
  useLayoutEffect(() => {
    // An emergency stop updates the baseline but leaves visitor drafts in place.
    if (draft.visitors !== saved?.visitors) return;
    setRemoved(null);
    setCredentials(false);
    setQuery('');
    reset(value => value + 1);
  }, [saved]);
  useLayoutEffect(() => {
    if (!issue) return;
    select(issue.index, true);
    setCredentials(true);
    focus('[data-visitor-field="' + issue.field + '"]');
  }, [issue]);
  useLayoutEffect(() => {
    const row = section.current?.querySelector<HTMLElement>('.sharing-visitor-list [aria-pressed=true]');
    if (row?.offsetWidth) row.scrollIntoView({ block: 'nearest' });
  }, [index, generation, search]);
  useImperativeHandle(ref, () => ({ add: () => add(false), locate: index => {
    setQuery('');
    select(index, true);
    focusSelection();
  } }));
  function add(copy: boolean) {
    const next = copy ? copyVisitorAccess(visitor, draft.services, catalog) : {
      name: '', password: '', services: emptySharingServices(catalog), projectScope: { version: 1, mode: 'inherit' } as const,
    };
    change([...visitors, { ...next, hasPassword: false }]);
    setQuery('');
    select(visitors.length, true);
    focus('[data-visitor-field="name"]');
  }
  function update(next: SharingVisitor) {
    change(visitors.map((row, i) => i === index ? next : row));
  }
  function remove() {
    setRemoved({ row: visitor, index });
    change(visitors.filter((_, i) => i !== index));
    select(Math.max(0, Math.min(index, visitors.length - 2)), true);
    reset(value => value + 1);
    focusSelection();
  }
  function restoreRemoved() {
    if (!removed || visitors.length >= 30) return;
    const next = [...visitors];
    next.splice(removed.index, 0, removed.row);
    change(next);
    select(removed.index, true);
    setRemoved(null);
    reset(value => value + 1);
    focusSelection();
  }
  const full = visitors.length >= 30;
  return <section className="sharing-visitors" data-empty={!visitors.length || undefined} ref={section} aria-label="访客权限" onKeyDown={event => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (event.target.dataset.visitorField === 'name') focus('[data-visitor-field="password"]');
    if (event.target.dataset.visitorField === 'password') focus('[aria-label=筛选访客栏目]');
  }}>
    {!!visitors.length && <aside className="sharing-visitor-picker" aria-label="访客列表">
      <div className="visitor-picker-head">
        <strong>访客 <small>{visitors.length} / 30</small></strong>
        {visitor && <select aria-label="选择访客" value={index} title={visitor.name} onChange={e => select(Number(e.target.value))}>
          {choices.map(({ i, row, edited }) => <option key={i} value={i}>{i + 1}. {row.name || '新访客'}{edited ? ' · 待保存' : ''}</option>)}
        </select>}
        <button type="button" className="secondary-button sharing-add-visitor" disabled={full} onClick={() => add(false)}>
          <Plus size={14} />添加访客
        </button>
      </div>
      {visitors.length > 1 && <div className="sharing-filter-input visitor-search">
        <Search size={14} aria-hidden />
        <TextInput embedded type="search" aria-label="搜索访客" placeholder="搜索访客" value={search}
          onChange={e => setSearch(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length) {
              select(matches[0].i); focusSelection();
            }
          }} />
      </div>}
      <div className="sharing-visitor-list" onKeyDown={event => {
        const pos = matches.findIndex(item => item.i === index);
        const next = { ArrowDown: pos + 1, ArrowUp: Math.max(0, pos - 1), Home: 0, End: matches.length - 1 }[event.key];
        if (next === undefined || !matches.length) return;
        event.preventDefault();
        select(matches[Math.min(next, matches.length - 1)].i);
        focusSelection();
      }}>
        {matches.map(({ i, row, count, edited }) =>
          <button key={i} type="button" data-visitor-index={i} aria-pressed={i === index} onClick={() => select(i)}
            tabIndex={i === index || (i === matches[0].i && !matches.includes(current)) ? 0 : -1}>
            <strong>{row.name || '新访客'}</strong>
            <span>{row.remoteAdmin && '管理 · '}{count ? count + ' 个栏目' : '未分配'}{edited && <em>{row.hasPassword ? '已修改' : '新增'}</em>}</span>
          </button>)}
        {!matches.length && !!visitors.length && <p>找不到该访客。<button type="button" className="text-button"
          onClick={() => setSearch('')}>清除搜索</button></p>}
      </div>
    </aside>}
    <div className="visitor-editor" ref={editor}>
      {removed && <div className="visitor-removed" role="status">
        <span>已移除「{removed.row.name || '新访客'}」</span>
        <button type="button" className="text-button" disabled={full} onClick={restoreRemoved}>撤销移除</button>
      </div>}
      {!visitor ? <div className="visitor-empty">
        <UserRoundPlus size={26} aria-hidden />
        <strong>给访客单独分配访问权限</strong>
        <p>添加账号后，选择这位访客能查看的栏目和能执行的操作。</p>
        <button type="button" className="run-button sharing-add-visitor" onClick={() => add(false)}>添加第一位访客</button>
      </div> : <fieldset className="sharing-visitor" key={generation + ':' + index} aria-label={visitor.name || '新访客'}>
        <div className="sharing-account-actions">
          <h3>{existing ? visitor.name : '新访客'}</h3>
          {existing && <button type="button" className="text-button" aria-expanded={credentials}
            onClick={() => { setCredentials(!credentials); if (!credentials) focus('[data-visitor-field="password"]'); }}>
            <KeyRound size={13} />{credentials ? '收起口令' : visitor.password ? '已填写新口令' : '更换口令'}</button>}
          {initial && current.edited && <button type="button" className="text-button" onClick={() => {
            update(initial); setCredentials(false); reset(value => value + 1);
          }}>还原此人</button>}
          <button type="button" className="text-button" disabled={full || !current.count} title="仅复制当前有效的栏目、操作和项目范围，另设名称与口令"
            onClick={() => add(true)}><Copy size={13} />复制新建</button>
          <button type="button" className="text-button sharing-revoke" onClick={remove}>移除访客</button>
        </div>
        <div hidden={existing && !credentials && !hasIssue}>
          <VisitorCredentials visitor={visitor} issue={hasIssue ? issue : undefined} update={update} />
        </div>
        {draft.allowDefault !== false && <div className="visitor-default">
          <span>{draft.passwordRemoteAdmin ? '通用口令已勾选完整远程管理，独立访客仍按各自权限访问。' : '通用口令可访问主机开放的所有栏目。'}</span>
          <button type="button" className="text-button" onClick={() => setDefault(false)}>仅允许访客登录</button>
        </div>}
        <label className="visitor-remote-admin">
          <input type="checkbox" checked={visitor.remoteAdmin === true}
            onChange={event => update({ ...visitor, remoteAdmin: event.target.checked })} />
          <span><strong>完整远程管理</strong>
            <small>仅授予可信管理员。在已开放的栏目和操作范围内，可直接访问主机目录、未发布仓库或维护文件共享。保存后该账号需重新登录。</small>
          </span>
        </label>
        <VisitorPermissions visitor={visitor} draft={draft} catalog={catalog} update={update}
          openServices={manage} query={query} setQuery={setQuery} />
      </fieldset>}
    </div>
    {(undo || hostChanged || defaultChanged) && <div className="visitor-edits">
      {defaultChanged && <span>通用口令将{draft.allowDefault === false ? '停用' : '启用'}
        <button type="button" className="text-button" onClick={() => setDefault(saved.allowDefault !== false)}>撤回</button></span>}
      {hostChanged && <button type="button" className="text-button" onClick={() => manage('')}>核对主机栏目更改</button>}
      {undo && <button type="button" className="text-button" onClick={() => {
        undo(); reset(value => value + 1); setRemoved(null); setQuery(''); select(0, true); focusSelection();
      }}><RotateCcw size={13} />撤销全部访客更改</button>}
    </div>}
  </section>;
}
