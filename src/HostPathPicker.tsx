import { TextInput } from './TextControl';
import { useEffect, useId, useRef, useState } from 'react';
import Skeleton from './Skeleton';
import { ArrowUp, File, FolderOpen, ChevronRight } from 'lucide-react';
import { Field, Modal } from './project-components';
import type { HostGroup, RemoteDirectory } from './lan-api';
import { hostAccessLabel, hostRole } from './lan-api';
import { CreateRelated, RelatedLink } from './related-workspaces';
import './lan-hosts.css';

export type RemotePickKind = 'file' | 'jar' | 'directory';
export function HostSelect({ module, groups, id, change, locked }: { module: 'jar' | 'nginx'; groups?: HostGroup[]; id: string; change: (id: string) => void; locked: boolean }) {
  const hint = useId();
  return <><label>目标主机<select value={id} aria-describedby={hint} onChange={event => change(event.target.value)} disabled={locked}>
    {(groups?.length ? groups : [{ id: '', name: '本机', edit: true }]).map(group => <option key={group.id} value={group.id} disabled={!group.edit}>{group.name}{'error' in group && group.error ? '（连接不可用）' : !group.edit ? '（只读）' : ''}</option>)}
  </select></label>{id && <RelatedLink page="lan-hosts" id={id}>查看主机档案</RelatedLink>}{!locked && <CreateRelated from={module} page="lan-hosts">新建主机</CreateRelated>}<span id={hint} className="sr-only">文件路径和运行操作均指向所选主机。</span>{groups?.filter(group => group.id === id).map(group => <p className="jar-help" key={group.id}>{hostRole(group)} · {hostAccessLabel(group)}{group.error && ` · ${group.error}`}</p>)}</>;
}

export default function HostPathPicker({ name, kind, request, close, select, systemPicker, purpose, hint }: { purpose?: string; hint?: string; systemPicker?: () => void; name: string; kind: RemotePickKind; request: (directory: string) => Promise<RemoteDirectory>; close: () => void; select: (path: string) => void }) {
  const [directory, setDirectory] = useState(''), [listing, setListing] = useState<RemoteDirectory>();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [filter, setFilter] = useState(''), [page, setPage] = useState(0);
  const pageSize = 100;
  const query = filter.trim().toLowerCase();
  const rows = listing?.entries ?? [];
  const matching = query ? rows.filter(entry => entry.name.toLowerCase().includes(query)) : rows;
  const pathInput = useRef<HTMLInputElement>(null);
  async function load(value: string) {
    setBusy(true); setError('');
    try {
      const next = await request(value.trim());
      setListing(next);
      setFilter(''); setPage(0);
      setDirectory(next.directory);
      if (listing && listing.directory !== next.directory) pathInput.current?.focus();
    }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(''); }, []);
  const actions = systemPicker && <footer>
    <button type="button" className="file-pick-button" onClick={systemPicker}><FolderOpen size={15} />系统选择…</button>
  </footer>;
  return <Modal className="host-directory" footer={actions} title={purpose ? '选择' + (purpose.startsWith('JAR') ? ' ' : '') + purpose : kind === 'directory' ? '选择目录' : kind === 'jar' ? '选择 JAR 文件' : '选择文件'} description={hint ? name + ' · ' + hint : name} closeLabel="关闭文件选择" close={close} wide>
    <div className="host-directory-path pc-field-action">
      <Field label="目标主机目录">
        <TextInput ref={pathInput} placeholder="输入绝对目录" value={directory} readOnly={busy} spellCheck={false} onChange={event => setDirectory(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!busy) void load(directory); } }} />
      </Field>
      <div className="host-directory-actions">
        <button type="button" className="text-button" aria-label="返回上级目录" disabled={busy || !listing?.parent} onClick={() => void load(listing!.parent)}><ArrowUp size={16} />上级</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void load(directory)}>打开</button>
      </div>
    </div>
    {busy && <Skeleton kind="list" label="正在读取目录…" />}
    {error && <p className="pc-error" role="alert">{error}</p>}
    {listing && <section className="host-directory-results">
      <div className="host-directory-current"><FolderOpen size={15} aria-hidden="true" /><code>{listing.directory}</code>
        {kind === 'directory' && <button type="button" className="run-button" disabled={busy || directory.trim() !== listing.directory}
          onClick={() => select(listing.directory)}>选择当前目录</button>}
      </div>
      {listing.truncated && <p className="lan-note">结果已截断，可直接输入下级目录。</p>}
      {rows.length > pageSize && <div className="host-directory-filter">
        <TextInput type="search" aria-label="筛选当前目录" placeholder="筛选当前目录" value={filter}
          onChange={event => { setFilter(event.target.value); setPage(0); }} />
        <span aria-live="polite">{matching.length} 项{matching.length > pageSize && ` · ${page + 1} / ${Math.ceil(matching.length / pageSize)}`}</span>
        {matching.length > pageSize && <>
          <button type="button" className="text-button" disabled={!page || busy} onClick={() => setPage(page - 1)}>上一页</button>
          <button type="button" className="text-button" disabled={(page + 1) * pageSize >= matching.length || busy} onClick={() => setPage(page + 1)}>下一页</button>
        </>}
      </div>}
      {matching.length > 0
        ? <ul className="host-directory-list" key={JSON.stringify([listing.directory, page, query])}>{matching.slice(page * pageSize, (page + 1) * pageSize).map(entry => <li key={entry.path}>
            <button type="button" className="text-button" disabled={busy} onClick={() => entry.directory ? void load(entry.path) : select(entry.path)}>
              {entry.directory ? <FolderOpen size={16} /> : <File size={16} />}<span>{entry.name}</span>{entry.directory && <ChevronRight size={14} className="path-next" aria-hidden="true" />}
            </button>
          </li>)}</ul>
        : <p className="lan-note">没有匹配的文件或目录。</p>}
    </section>}
  </Modal>;
}
