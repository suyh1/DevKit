import { useMemo, useState } from 'react';
import { type Profile, type ProjectState, resolveProfile } from '../shared/projects.mjs';
import FloatingDetails from './FloatingDetails';

export function ProfileImpact({ original, draft }: { original?: Profile; draft: Profile }) {
  const [preview, setPreview] = useState(false);
  const before = useMemo(() => {
    if (!original) return new Map<string,string>();
    const results = resolveProfile(original);
    return new Map(original.projects.map(({id},i) => [id, results[i].url || results[i].error]));
  }, [original]);
  const results = useMemo(() => resolveProfile(draft), [draft.variables, draft.projects]);
  const changes = draft.projects.flatMap((item,index) => {
    const old = before.get(item.id);
    const result = results[index];
    return old !== undefined && (result.url || result.error) !== old ? [{ name:item.name, old, result }] : [];
  });
  if (!draft.projects.length) return null;
  return <aside className="pc-impact">
    <strong>入口预览 · {draft.projects.length}</strong>
    {before.size > 0 && <p role="status">当前修改影响 {changes.length} 个入口</p>}
    {!!changes.length && <div>
      <strong>{changes[0].name}</strong>
      <small>修改前</small><code>{changes[0].old}</code>
      <small>修改后</small><code className={changes[0].result.error ? 'pc-invalid' : ''}>
        {changes[0].result.error || changes[0].result.url}
      </code>
    </div>}
    <FloatingDetails className="pc-profile-preview" onToggle={event => setPreview(event.currentTarget.open)}>
      <summary>查看此档案的项目地址预览（{draft.projects.length}）</summary>
      {preview && draft.projects.map((item,index) => {
        const result = results[index];
        const old = before.get(item.id);
        const changed = old !== undefined && old !== (result.error || result.url);
        return <div key={item.id} className="pc-address-pair">
          <strong>{item.name}</strong>
          {changed && <><small>修改前</small><code>{old}</code><small>修改后</small></>}
          <code className={result.error ? 'pc-invalid' : ''}>{result.error || result.url}</code>
        </div>;
      })}
    </FloatingDetails>
  </aside>;
}

export function ProjectInventoryPreview({ state, label }: { state: ProjectState; label: string }) {
  const total = state.profiles.reduce((sum,item) => sum + item.projects.length,0);
  let remaining = 50;
  const preview = state.profiles.map(profile => {
    const items = profile.projects.slice(0,remaining);
    remaining -= items.length;
    return { profile,items };
  });
  return <FloatingDetails className="pc-profile-preview">
    <summary>{label}</summary>
    <div className="pc-preview-count">
      {state.profiles.length} 份档案 · 预览 {Math.min(50,total)} / {total} 个项目
      {total > 50 && <small>仅显示前 50 项，执行范围为全部内容。</small>}
    </div>
    {preview.map(({profile,items}) => <section key={profile.id}>
      <strong>{profile.name} · {profile.projects.length} 个项目</strong>
      {!!items.length && <ul>{items.map(item => <li key={item.id}>
        {item.name} · <code>{item.code}</code>{item.group && ' · ' + item.group}
      </li>)}</ul>}
    </section>)}
  </FloatingDetails>;
}
