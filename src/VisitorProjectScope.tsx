import { useMemo, useRef, useState } from 'react';
import { LIMITS, type ProjectState } from '../shared/projects.mjs';
import type { SharingVisitor, ProjectScope } from './project-api';
import { useConfirmation } from './Confirmation';
import SegmentedControl from './SegmentedControl';
import { TextInput } from './TextControl';
import Skeleton from './Skeleton';

export function projectScopeRows(data: ProjectState) {
  return data.profiles.flatMap(profile => profile.projects.map(project => ({
    id: profile.id + ':' + project.id, name: project.name, code: project.code, profile: profile.name,
    filter: [profile.name, project.name, project.code, project.group].join(' ').toLowerCase(),
  })));
}

function readOnlyProjects(enabled: boolean) {
  return { enabled, edit: false, probe: false, configBackup: false };
}

export function scopedVisitor(visitor: SharingVisitor, scope = visitor.projectScope): SharingVisitor {
  if (!scope || scope.mode === 'inherit') return { ...visitor, projectScope: scope };
  const enabled = scope.mode === 'selected' && visitor.services.projects.enabled;
  return { ...visitor, projectScope: scope, services: { ...visitor.services, projects: readOnlyProjects(enabled) } };
}

type Rows = ReturnType<typeof projectScopeRows>;
const pageSize = 12;
const selectionLimit = LIMITS.profiles * LIMITS.projects;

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
  const confirmChanges = useConfirmation();
  // Only restore a selection while editing the very same draft scope. A save,
  // reset, or switch to another visitor must not revive a previous allow list.
  const previous = useRef<{ scope: ProjectScope; allow: string[] } | null>(null);
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [page, setPage] = useState(0);
  const [limitError, setLimitError] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => new Set(scope?.mode === 'selected' ? scope.allow : []), [scope]);
  const currentIds = useMemo(() => new Set(rows?.map(row => row.id)), [rows]);
  const count = useMemo(() => [...selected].filter(id => currentIds.has(id)).length, [selected, currentIds]);
  const restricted = mode === 'selected';
  const search = query.trim().toLowerCase();
  const matches = useMemo(() => (rows || []).filter(row => (!restricted || !onlySelected || selected.has(row.id)) && row.filter.includes(search)),
    [rows, restricted, onlySelected, selected, search]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const index = Math.min(page, pages - 1);
  const visible = matches.slice(index * pageSize, index * pageSize + pageSize);
  const onPage = visible.filter(row => selected.has(row.id)).length;
  const inResults = useMemo(() => matches.filter(row => selected.has(row.id)).length, [matches, selected]);
  const atLimit = selected.size >= selectionLimit;
  function move(next: number) {
    setPage(next);
    if (list.current) list.current.scrollTop = 0;
  }
  function update(next: ProjectScope) {
    setLimitError('');
    // Switching scope never reactivates a previously enabled write permission.
    const projects = readOnlyProjects(next.mode !== 'closed');
    change({ ...visitor, projectScope: next, services: { ...visitor.services, projects } });
  }
  async function select(ids: string[], add: boolean, acrossPages = false) {
    const next = new Set(selected);
    for (const id of ids) if (add) next.add(id); else next.delete(id);
    const affected = Math.abs(next.size - selected.size);
    if (!affected) return;
    if (next.size > selectionLimit) {
      setLimitError(`本次要添加 ${affected} 项，还可添加 ${selectionLimit - selected.size} 项。请移除失效授权或缩小范围。`);
      return;
    }
    const keyword = query.trim();
    const filter = keyword.length > 32 ? keyword.slice(0, 32) + '…' : keyword;
    if (acrossPages && !await confirmChanges({
      title: add ? `跨页选中 ${affected} 个项目？` : `跨页取消 ${affected} 项，保留 ${next.size} 项？`,
      detail: `${visitor.name || '新访客'} · ${filter ? '筛选“' + filter + '”' : '当前列表'}共 ${matches.length} 项，包含 ${pages} 页。仅修改匹配的项目，保存后生效。`,
      confirm: add ? '选中匹配项' : '取消匹配项',
      cancel: '返回清单', primary: true,
    })) return;
    if (onlySelected && !add) {
      if (!matches.some(row => next.has(row.id))) setOnlySelected(false);
      if (ids.length > 1) move(0);
    }
    update({ version: 1, mode: 'selected', allow: [...next].sort() });
  }
  function choose(next: ProjectScope['mode']) {
    if (mode === next || (!globalEnabled && next !== 'closed')) return;
    setQuery(''); setOnlySelected(false); move(0);
    const allow = scope?.mode === 'selected' ? scope.allow :
      previous.current && previous.current.scope === scope ? previous.current.allow : [];
    const nextScope: ProjectScope = next === 'selected' ? { version: 1, mode: next, allow } : { version: 1, mode: next };
    previous.current = next === 'selected' ? null : { scope: nextScope, allow };
    update(nextScope);
  }

  return <section className="sharing-scope" aria-label="可查看项目">
    <SegmentedControl label="项目范围" value={mode}
      options={[{ value: 'closed', label: '不开放' }, { value: 'selected', label: '指定项目', disabled: !globalEnabled },
        { value: 'inherit', label: '全部项目', disabled: !globalEnabled }]}
      onChange={choose} />
    {!globalEnabled ? <p>主机未开放项目中心，访客暂时无法访问。</p>
      : mode === 'closed' ? <p>选择「指定项目」可直接分配只读清单。</p> : <>
        {restricted ? <p>只读，可导出所选项目的实际网址和启用的参数。编辑、检测、快照与整机备份均已关闭。</p>
          : <p>可查看所有档案、变量及今后新增的项目。</p>}
        {restricted && sharedPassword && <p className="sharing-scope-warning">通用口令仍可查看全部项目。按人限制访问时请关闭通用口令。</p>}
        {error ? <p role="alert">{error} <button type="button" className="text-button" onClick={refresh}>重新读取</button></p>
          : !rows ? <Skeleton kind="list" label="正在读取主机项目…" /> : <>
            <div className="scope-tools">
              <strong role="status">{restricted ? `已选 ${count} / ${rows.length} 项` : `全部 ${rows.length} 项`}</strong>
              <button className="text-button" type="button" onClick={refresh}>刷新清单</button>
              {restricted && <label><input className="form-check" type="checkbox" checked={onlySelected} disabled={!count && !onlySelected} onChange={e => {
                setOnlySelected(e.target.checked); move(0);
              }} />仅看已选</label>}
            </div>
            {restricted && (atLimit || limitError) && <p className="sharing-scope-warning" role="status">
              {limitError || `已用完 ${selectionLimit} 个授权名额，请先移除不再需要的项目。`}
            </p>}
            {restricted && !count && <p>尚未选中有效项目，访客将看到空清单。</p>}
            {restricted && selected.size > count && <p className="sharing-scope-warning">{selected.size - count} 项已失效。恢复同一标识的项目会重新生效。
              <button type="button" className="text-button" onClick={() => void select([...selected].filter(id => !currentIds.has(id)), false)}>移除失效授权</button></p>}
            {!!rows.length && <details key={mode} open={restricted}>
              <summary>{restricted ? '选择项目' : '预览全部项目'}</summary>
              <TextInput type="search" aria-label="筛选可查看项目" placeholder="档案、项目、编码或分组" value={query}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
                onChange={e => { setQuery(e.target.value); setLimitError(''); move(0); }} />
              {restricted && visible.length > 0 && <div className="scope-tools" role="group" aria-label="本页项目">
                <strong>本页已选 {onPage} / {visible.length} 项</strong>
                {!onlySelected && <button type="button" className="text-button" disabled={onPage === visible.length || atLimit}
                  onClick={() => void select(visible.map(row => row.id), true)}>选择本页</button>}
                <button type="button" className="text-button" disabled={!onPage}
                  onClick={() => void select(visible.map(row => row.id), false)}>取消本页</button>
              </div>}
              {restricted && pages > 1 && <div className="scope-tools scope-selection-actions" role="group" aria-label="所有匹配项目">
                <span>匹配 {matches.length} 项 · 已选 {inResults} 项</span>
                {!onlySelected && <button type="button" className="text-button" disabled={inResults === matches.length || atLimit}
                  onClick={() => void select(matches.map(row => row.id), true, true)}>选择全部匹配项</button>}
                <button type="button" className="text-button" disabled={!inResults}
                  onClick={() => void select(matches.map(row => row.id), false, true)}>取消匹配项</button>
              </div>}
              <div ref={list} className="scope-rows" tabIndex={0} role="region" aria-label="项目清单">
                {visible.map(row => <label key={row.id}>
                  {restricted && <input className="form-check" type="checkbox" checked={selected.has(row.id)}
                    disabled={atLimit && !selected.has(row.id)} onChange={e => void select([row.id], e.target.checked)} />}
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
