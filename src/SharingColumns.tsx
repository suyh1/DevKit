import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, Search } from 'lucide-react';
import { emptySharingServices, type SharingServices } from '../shared/sharing.mjs';
import { useActiveCatalog } from './active-catalog';
import { useConfirmation } from './Confirmation';
import type { Sharing } from './project-api';
import { allowPreset, scopedServiceUpdate, serviceAudience, sharingChanges, type SharingService } from './sharing-grants';
import { TextInput } from './TextControl';

type Props = {
  draft: Sharing;
  saved: Sharing;
  catalog: SharingService[];
  filter: string | SharingService;
  active: number;
  visitor?: string;
  change: (next: SharingServices) => void;
  toggle: (item: SharingService, enabled: boolean) => void;
  preset: (mode: 'readonly' | 'collab' | 'edit' | 'full', range: SharingService[]) => SharingServices;
};

const base: Record<string, string> = {
  projects: '项目与档案', nginx: '配置和备份，日志在日志中心授权', logs: '日志中心及原页面的日志读取权限，按类别授权',
  monitor: '监控配置、状态、检测历史及故障恢复记录', jar: '应用状态和自启状态，日志在日志中心授权',
  http: '接口文档与环境', 'lan-hosts': '主机名称、地址、分组与标签', transfer: '收件箱中的条目，受保护内容须凭取件密码领取',
  'file-shares': '查看和下载已发布的文件与文件夹', 'net-diag': 'Hosts 方案和监听端口',
};

export default function SharingColumns({ draft, saved, catalog, filter, active, visitor, change, toggle, preset }: Props) {
  const confirm = useConfirmation();
  // Direct links select exactly one workspace, even when another description mentions it.
  const [selection, setQuery] = useState(filter);
  const query = typeof selection === 'string' ? selection : selection.name;
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [batch, setBatch] = useState(false);
  const { sharedModuleGroups, workspaceModules } = useActiveCatalog();
  const [group, setGroup] = useState('');
  const [currentId, choose] = useState(typeof filter === 'string' ? '' : filter.id);
  const [notice, setNotice] = useState('');
  function update(services: SharingServices) {
    setNotice('');
    change(services);
  }
  const groupIds = sharedModuleGroups.find(item => item.id === group)?.ids;
  const desktopOnly = workspaceModules.filter(item => !catalog.some(service => service.id === item.id));
  const current = draft.services;
  const search = query.trim().toLowerCase();
  const searchable = useMemo(() => new Map(catalog.map(s => [s.id,
    [s.name, s.description, ...s.permissions.flatMap(p => [p.label, p.detail])].join(' ').toLowerCase()])), [catalog]);
  const offlineRows = desktopOnly.filter(item => !onlyOpen && (!groupIds || groupIds.includes(item.id))
    && (typeof selection === 'string' && (!search || item.name.toLowerCase().includes(search))));
  const rows = catalog.filter(({ id }) => (!groupIds || groupIds.includes(id)) && (!onlyOpen || current[id]?.enabled) &&
    (typeof selection === 'string' ? !search || searchable.get(id)?.includes(search) : id === selection.id));
  const opened = rows.filter(s => current[s.id]?.enabled);
  const changed = new Set(sharingChanges(catalog, saved.services, current).map(s => s.id));
  const restorable = rows.filter(item => changed.has(item.id));
  function restore() {
    const next = { ...current };
    for (const { id } of restorable) next[id] = saved.services[id];
    update(next);
    setBatch(false);
  }
  const clearFilter = () => { setOnlyOpen(false); setQuery(''); setGroup(''); setNotice(''); };
  const selected = rows.find(s => s.id === currentId) ?? rows[0];
  function pick(id: string) {
    choose(id);
    setNotice('');
  }
  const readonly = () => {
    const next = emptySharingServices(catalog);
    for (const { id } of opened) next[id].enabled = true;
    return next;
  };
  async function review(next: SharingServices, range = rows) {
    const result = scopedServiceUpdate(current, next, range);
    const changes = sharingChanges(range, current, result);
    if (!changes.length) {
      setNotice('无需调整，当前范围已符合所选设置。');
      return;
    }
    if (!await confirm({
      title: '更新 ' + changes.length + ' 个栏目的开放权限？',
      detail: <div className="sharing-changes">
        {draft.allowDefault === false ? '访客只能使用各自获准的操作。' :
          draft.passwordRemoteAdmin ? '所有通用口令持有者均可在开放范围内完整远程管理，无需逐个授权目录。' : '通用口令可使用所有开放的操作。'}
        主机重新开放后会恢复原有访客授权。保存后生效。
        <ul>{changes.map(row => <li key={row.id}><strong>{row.name}</strong>
          {!!row.added.length && <div className="sharing-add">新增 {row.added.join('、')}</div>}
          {!!row.removed.length && <div className="sharing-revoke">撤销 {row.removed.join('、')}</div>}
        </li>)}</ul>
      </div>, primary: true, confirm: '更新草稿',
    })) return;
    setNotice('');
    change(result);
    setBatch(false);
  }
  return <>
    <div className="sharing-column-context">
      <span>{visitor ? '正在为「' + visitor + '」调整主机范围。' : ''}
        {draft.allowDefault === false ? '仅限访客登录，' + active + ' 人已获授权。' :
          draft.passwordRemoteAdmin ? '通用口令持有者可在下方开放范围内完整远程管理。' : '通用口令可使用下方开放的全部操作。'}
        {visitor && '返回后再核对个人权限。'}</span>
      {!!restorable.length && <button type="button" className="text-button" title={'还原当前结果中的 ' + restorable.length + ' 栏，保留其他设置'}
        onClick={restore}><RotateCcw size={13} />还原栏目</button>}
    </div>
    <div className="sharing-batch-bar" role="group" aria-label="快捷批量授权">
      <div className="sharing-batch-filter">
        <div className="sharing-filter-input">
          <Search size={14} aria-hidden />
          <TextInput embedded type="search" aria-label="筛选共享栏目" placeholder="搜索栏目或操作"
            onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
            value={query} onChange={event => { setQuery(event.target.value); setNotice(''); }} />
        </div>
        <select aria-label="栏目分组" value={group} onChange={e => { setGroup(e.target.value); setNotice(''); }}>
          <option value="">全部分组</option>
          {sharedModuleGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <button type="button" className={'text-button' + (onlyOpen ? ' is-active' : '')} aria-pressed={onlyOpen}
          onClick={() => { setOnlyOpen(!onlyOpen); setNotice(''); }}>只看已开放</button>
        <button type="button" className="text-button" aria-expanded={batch} onClick={() => setBatch(!batch)}>
          批量设置 <ChevronDown size={14} /></button>
      </div>
      {batch && <div className="sharing-batch-presets">
        <span>{onlyOpen || search || group ? '筛选结果' : '全部'} {rows.length} 栏</span>
        <button type="button" disabled={!rows.length} className="secondary-button" onClick={() => void review(preset('readonly', rows))}>全部只读</button>
        <button type="button" disabled={!rows.length} className="secondary-button" title="开放常用协作栏目，关闭本范围内的其他栏目"
          onClick={() => void review(preset('collab', rows))}>常用协作</button>
        <button type="button" disabled={!rows.length} className="secondary-button" title="授予编辑和常规诊断权限，不含启停、终端与原始日志"
          onClick={() => void review(preset('edit', rows))}>{opened.length ? '已开放栏目可编辑' : '全部可编辑'}</button>
        <button type="button" disabled={!rows.length} className="secondary-button sharing-batch-full"
          title="包括主机运行和终端等敏感权限" onClick={() => void review(preset('full', rows))}>开放全部权限</button>
        <button type="button" disabled={!opened.length} className="text-button" onClick={() => void review(readonly(), opened)}>清除操作权限</button>
        <button type="button" disabled={!opened.length} className="text-button sharing-revoke"
          onClick={() => void review(emptySharingServices(catalog), opened)}>关闭栏目</button>
      </div>}
    </div>
    {notice && <p className="pc-hint" role="status">{notice}</p>}
    {draft.legacyAccess && <p className="pc-hint">已从旧设置转换栏目权限，未配置的栏目默认关闭。应用后保存为新设置。</p>}
    <div className="sharing-column-count">
      <span>{search || onlyOpen || group ? '筛选结果' : '全部'} {rows.length} 栏，已开放 {opened.length} 栏
        {!!restorable.length && '，' + restorable.length + ' 栏待保存'}</span>
      {offlineRows.length > 0 && <span>{offlineRows.length} 个仅限桌面的栏目不可授权</span>}
    </div>
    {!!(rows.length || offlineRows.length) && <div className="sharing-services">
      <nav aria-label="选择要设置的栏目" className="sharing-directory" onKeyDown={event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || !rows.length) return;
        event.preventDefault();
        const list = event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-column]');
        const index = [...list].indexOf(document.activeElement as HTMLButtonElement);
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 :
          Math.max(0, Math.min(list.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        list[target]?.focus();
        if (rows[target]) pick(rows[target].id);
      }}>
        {rows.map(item => <div className="sharing-directory-row" key={item.id} data-current={selected?.id === item.id}>
          <input className="form-check" type="checkbox" aria-label={'允许查看' + item.name} data-quick-service={item.id}
            checked={!!current[item.id]?.enabled} onChange={e => { pick(item.id); toggle(item, e.target.checked); }} />
          <button type="button" data-column={item.id} aria-current={selected?.id === item.id ? 'true' : undefined}
            onClick={() => pick(item.id)}>
            <span>{item.name}</span>
            {changed.has(item.id) && <small className="sharing-pending">待保存</small>}
            <ChevronRight size={14} />
          </button>
        </div>)}
        {offlineRows.map(item => <div key={item.id} className="sharing-desktop-only">{item.name}<small>仅限桌面</small></div>)}
      </nav>
      <select className="sharing-directory-select" aria-label="查看栏目权限" value={selected?.id ?? ''} onChange={e => pick(e.target.value)}>
        {rows.map(item => <option key={item.id} value={item.id}>{item.name}{current[item.id]?.enabled ? ' · 已开放' : ''}</option>)}
        {offlineRows.map(item => <option key={item.id} disabled>{item.name} · 仅限桌面</option>)}
      </select>
      {rows.filter(item => item.id === selected?.id).map(item => {
        const { id, permissions, name } = item;
        const policy = current[id];
        const on = !!policy?.enabled;
        const audience = serviceAudience(draft.visitors ?? [], current, item);
        const available = permissions.filter(p => allowPreset(p, true));
        const granted = on ? available.filter(p => policy[p.key]).length : 0;
        const live = saved.running && saved.services[id]?.enabled;
        return <section className="sharing-service" key={id} data-service={id} data-enabled={on}>
          <div className="sharing-service-header">
            <label className="sharing-service-toggle">
              <input role="switch" className="liquid-toggle" type="checkbox" aria-label={'开放' + name} checked={on}
                onChange={event => { setNotice(''); toggle(item, event.target.checked); }} />
              <span><strong>{name}</strong><small>{item.description}</small></span>
            </label>
            <div className="sharing-service-state">
              {changed.has(id) ? <span className="sharing-pending">{!on ? '待关闭' : live ? '权限待更新' : '待保存'}</span> :
                live && <span data-live>已发布</span>}
              {!!audience.active && <span>{audience.active} 人已授权</span>}
              {!!audience.paused && <span className="sharing-pending">{audience.paused} 人已暂停</span>}
              {on ? <span>{granted ? granted + ' 项操作' : id === 'file-shares' ? '查看与下载' : '仅查看'}</span> :
                !changed.has(id) && <span>未开放</span>}
            </div>
          </div>
          {!!permissions.length && <fieldset className="sharing-service-permissions" data-expanded aria-label={name + '访问权限'}>
            <div className="sharing-service-perm-head">
              <p>{on ? '基础权限包含' + (item.readLabel || base[id] || '查看栏目内容') + '。' :
                '勾选操作时需核对栏目开放范围。'}{audience.paused ? '重新开放将恢复原有访客的访问。' : ''}</p>
              {available.length > 1 && <div className="sharing-service-perm-actions">
                <button type="button" className="text-button" disabled={granted === available.length}
                  onClick={() => void review(preset('full', [item]), [item])}>全选本项</button>
                <button type="button" className="text-button" disabled={on && !granted}
                  onClick={() => update(scopedServiceUpdate(current, preset('readonly', [item]), [item]))}>仅查看</button>
              </div>}
            </div>
            {permissions.map(p => {
              const allowed = allowPreset(p, true);
              const detail = !allowed ? '缺少有效的权限风险说明，请更新插件后再授权。' :
                (p.risk === 'destructive' ? '高风险操作。' : '') + p.detail;
              return <label key={p.key} title={detail}>
                <input className="form-check" type="checkbox" data-permission={p.key} disabled={!allowed}
                  checked={allowed && on && !!policy[p.key]} onChange={event => {
                    const initial = on ? policy : emptySharingServices(catalog)[id];
                    const next = { ...current, [id]: { ...initial, enabled: true, [p.key]: event.target.checked } };
                    if (!on) void review(next, [item]);
                    else update(next);
                  }} />
                <span><strong>{p.label}</strong><small>{detail}</small></span>
              </label>;
            })}
          </fieldset>}
        </section>;
      })}
    </div>}
    {!rows.length && !offlineRows.length && <div className="sharing-filter-empty">
        没有匹配的栏目<button type="button" className="text-button" onClick={clearFilter}>清除筛选</button>
    </div>}
  </>;
}
