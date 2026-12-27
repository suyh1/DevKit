import { useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { HostProfile } from './hosts-comparison';
import ActionPopover from './ActionPopover';

function mappingCount(text: string) {
  return text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#')).length;
}
export default function HostsProfiles({
  profiles,
  draft,
  canEdit,
  busy,
  save,
  select,
}: {
  profiles: HostProfile[];
  draft: HostProfile | null;
  canEdit: boolean;
  busy: boolean;
  save: (profile: HostProfile) => void;
  select: (profile: HostProfile) => void;
}) {
  const [filter, setFilter] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const term = filter.toLocaleLowerCase().trim();
  const items = useMemo(
    () => profiles.filter((row) => row.name.toLocaleLowerCase().includes(term)).map((row) => ({ row, count: mappingCount(row.content) })),
    [term, profiles],
  );
  const title = draft ? draft.name || '未命名方案' : '选择方案';
  return (
    <ActionPopover
      className="network-profiles"
      label={'方案列表 · ' + title}
      triggerClassName="secondary-button"
      trigger={
        <>
          <span>{title}</span>
          <ChevronDown size={14} />
        </>
      }
    >
      {(profiles.length > 8 || filter) && (
        <label className="ops-search">
          <Search size={14} />
          <input
            type="search"
            aria-label="搜索 Hosts 方案"
            placeholder="搜索方案名称"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              if (list.current) list.current.scrollTop = 0;
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'Enter') {
                event.preventDefault();
                const first = list.current?.querySelector('button');
                if (event.key === 'Enter' && items.length === 1) first?.click();
                else first?.focus();
              }
            }}
          />
        </label>
      )}
      <div className="network-profile-list" ref={list}>
        {[true, false].map((enabled) => {
          const group = items.filter(({ row }) => row.enabled === enabled);
          return group.length ? (
            <section key={String(enabled)}>
              <strong>
                {enabled ? '已启用' : '已停用'} · {group.length}
              </strong>
              {group.map(({ row, count }) => (
                <div key={row.id} data-enabled={enabled} className="network-profile-item">
                  <button
                    type="button"
                    title={row.name}
                    aria-current={row.id === draft?.id}
                    disabled={busy}
                    onClick={() => {
                      select(row);
                      setFilter('');
                    }}
                  >
                    <span>{row.name}</span>
                    <small>{count} 条映射</small>
                  </button>
                  {canEdit && (
                    <input
                      type="checkbox"
                      className="form-check"
                      aria-label={'启用 ' + row.name}
                      disabled={busy}
                      data-host-id={row.id}
                      checked={row.enabled}
                      onChange={(e) => save({ ...row, enabled: e.target.checked })}
                    />
                  )}
                </div>
              ))}
            </section>
          ) : null;
        })}
        {!items.length && <small>{term ? '没有匹配的方案' : '暂无 Hosts 方案'}</small>}
      </div>
    </ActionPopover>
  );
}
