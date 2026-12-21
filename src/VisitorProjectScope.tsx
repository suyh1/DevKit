import { useMemo, useRef, useState } from 'react';
import type { ProjectState } from '../shared/projects.mjs';
import type { SharingVisitor, ProjectScope } from './project-api';
import SegmentedControl from './SegmentedControl';
import { TextInput } from './TextControl';
import Skeleton from './Skeleton';

export function projectScopeRows(data: ProjectState) {
  return data.profiles.flatMap(profile => profile.projects.map(project => ({
    id: profile.id + ':' + project.id, name: project.name, code: project.code, profile: profile.name,
    filter: [profile.name, project.name, project.code, project.group].join(' ').toLowerCase(),
  })));
}

export function scopedVisitor(visitor: SharingVisitor, scope = visitor.projectScope): SharingVisitor {
  if (!scope || scope.mode === 'inherit') return { ...visitor, projectScope: scope };
  const enabled = scope.mode === 'selected' && visitor.services.projects.enabled;
  return { ...visitor, projectScope: scope, services: { ...visitor.services,
    projects: { enabled, edit: false, probe: false, configBackup: false } } };
}

type Rows = ReturnType<typeof projectScopeRows>;
const pageSize = 12;

export default function VisitorProjectScope({ visitor, rows, error, refresh, globalEnabled, sharedPassword, change }: {
  visitor: SharingVisitor;
  rows: Rows | null;
  error: string;
  refresh: () => void;
  globalEnabled: boolean;
  sharedPassword: boolean;
  change: (visitor: SharingVisitor) => void;
}) {
  const scope = visitor.projectScope;
  const mode = visitor.services.projects.enabled ? scope?.mode ?? 'inherit' : 'closed';
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [page, setPage] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => new Set(scope?.mode === 'selected' ? scope.allow : []), [scope]);
  const currentIds = useMemo(() => new Set(rows?.map(row => row.id)), [rows]);
  const count = mode === 'inherit' ? rows?.length ?? 0 : [...selected].filter(id => currentIds.has(id)).length;
  const restricted = mode === 'selected';
  const search = query.trim().toLowerCase();
  const matches = useMemo(() => (rows || []).filter(row => (!restricted || !onlySelected || selected.has(row.id)) && row.filter.includes(search)),
    [rows, restricted, onlySelected, selected, search]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const index = Math.min(page, pages - 1);
  const visible = matches.slice(index * pageSize, index * pageSize + pageSize);
  function move(next: number) {
    setPage(next);
    if (list.current) list.current.scrollTop = 0;
  }
  function update(next: ProjectScope) {
    const projects = { ...visitor.services.projects, enabled: next.mode !== 'closed' };
    change(scopedVisitor({ ...visitor, services: { ...visitor.services, projects } }, next));
  }
  function select(ids: string[], add: boolean) {
    const next = new Set(selected);
    for (const id of ids) if (add) next.add(id); else next.delete(id);
    update({ version: 1, mode: 'selected', allow: [...next] });
  }
  function choose(next: ProjectScope['mode']) {
    if (mode === next) return;
    setQuery(''); setOnlySelected(false); move(0);
    update(next === 'selected' ? { version: 1, mode: next, allow: [...selected] } : { version: 1, mode: next });
  }

  return <section className="sharing-scope" aria-label="可查看项目">
    <strong>可查看项目</strong>
    <SegmentedControl label="项目范围" value={mode} disabled={!globalEnabled}
      options={[{ value: 'inherit', label: '继承整栏' }, { value: 'selected', label: '只看已选' }, { value: 'closed', label: '不开放' }]}
      onChange={choose} />
    {!globalEnabled ? <p>主机未开放项目中心，当前访客无法访问。</p>
      : mode === 'closed' ? <p>当前访客无法访问项目中心。</p> : <>
        {restricted ? <p>仅可查看和导出所选项目，含实际网址和已启用的参数。编辑、检测、快照与整机备份均已关闭。其他栏目单独授权。</p>
          : <p>{!scope && visitor.hasPassword ? '原授权覆盖整栏。' : ''}可查看全部档案、变量及今后新增的项目。</p>}
        {restricted && sharedPassword && <p className="sharing-scope-warning">通用口令仍可查看整栏。只允许具名访客时，请关闭通用口令。</p>}
        {error ? <p role="alert">{error} <button type="button" className="text-button" onClick={refresh}>重新读取</button></p>
          : !rows ? <Skeleton kind="list" label="正在读取主机项目…" /> : <>
            <div className="scope-tools">
              <strong role="status">可见 {count} / {rows.length} 项</strong>
              <button className="text-button" type="button" onClick={refresh}>刷新清单</button>
              {restricted && <label><input className="form-check" type="checkbox" checked={onlySelected} onChange={e => {
                setOnlySelected(e.target.checked); move(0);
              }} />仅看已选</label>}
            </div>
            {restricted && !count && <p>尚未分配项目，访客将看到空清单。</p>}
            {restricted && selected.size > count && <p className="sharing-scope-warning">{selected.size - count} 项已失效。恢复同一标识的项目会重新生效。
              <button type="button" className="text-button" onClick={() => select([...selected].filter(id => !currentIds.has(id)), false)}>移除失效授权</button></p>}
            {!!rows.length && <details key={mode} open={restricted}>
              <summary>{restricted ? '选择档案中的项目' : '预览整栏项目'}</summary>
              <TextInput type="search" aria-label="筛选可查看项目" placeholder="档案、项目、编码或分组" value={query}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
                onChange={e => { setQuery(e.target.value); move(0); }} />
              {restricted && visible.length > 0 && <div className="scope-tools">
                <span>匹配 {matches.length} 项 · <strong>本页已选 {visible.filter(row => selected.has(row.id)).length} 项</strong></span>
                <button type="button" className="text-button" onClick={() => select(visible.map(row => row.id), true)}>选择本页 {visible.length} 项</button>
                <button type="button" className="text-button" onClick={() => select(visible.map(row => row.id), false)}>取消本页</button>
              </div>}
              <div ref={list} className="scope-rows" tabIndex={0} role="region" aria-label="项目清单">
                {visible.map(row => <label key={row.id}>
                  {restricted && <input className="form-check" type="checkbox" checked={selected.has(row.id)}
                    onChange={e => select([row.id], e.target.checked)} />}
                  <span>{row.name}<small>{row.profile} · {row.code}</small></span>
                </label>)}
                {!visible.length && <p>没有符合条件的项目。</p>}
              </div>
              {pages > 1 && <div className="scope-tools">
                <button type="button" className="text-button" disabled={!index} onClick={() => move(index - 1)}>上一页</button>
                <span>{index + 1} / {pages} 页</span>
                <button type="button" className="text-button" disabled={index + 1 === pages} onClick={() => move(index + 1)}>下一页</button>
              </div>}
            </details>}
          </>}
      </>}
  </section>;
}
