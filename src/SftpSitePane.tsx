import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUp,
  Download,
  Ellipsis,
  File,
  Folder,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Server,
  Upload,
} from 'lucide-react';
import { lanRequest } from './lan-api';
import { useConfirmation } from './Confirmation';
import { Modal, ModalCancel } from './project-components';
import { TextInput } from './TextControl';
import LanHostMenu from './LanHostMenu';
import { browserFileError, validName, type Entry, type Listing, type Side, type Site } from './sftp-sites';

export const formatSize = (bytes = 0) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KiB'
      : (bytes / 1048576).toFixed(1) + ' MiB';
export type FileSelection = { side: Side; from: string; entries: Entry[] };
type Props = {
  side: Side;
  site: Site;
  revision: number;
  label: string;
  writable: boolean;
  toolbar?: ReactNode;
  onDirectory: (path: string) => void;
  enqueue: (source: FileSelection, hold: boolean, destination?: string) => void;
  drag: React.RefObject<FileSelection | null>;
  ready: boolean;
  connected: boolean;
  native?: boolean;
  initialPath?: string;
  emptyMessage?: string;
  sharedSource?: boolean;
};
const perPage = 100;
export default function SftpSitePane({
  side,
  site,
  revision,
  label,
  writable,
  toolbar,
  onDirectory,
  enqueue,
  drag,
  ready,
  connected,
  native,
  initialPath = '.',
  emptyMessage,
  sharedSource,
}: Props) {
  const [listing, setListing] = useState<Listing>(),
    [address, setAddress] = useState('.'),
    [error, setError] = useState('');
  const [focusName,setFocusName]=useState('');
  const [removedError,setRemovedError]=useState<string[]>([]);
  const editInput=useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false),
    [editing, setEditing] = useState<{ kind: 'mkdir' | 'rename'; parent: string; original: string }>(),
    [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]),
    [filter, setFilter] = useState(''),
    [page, setPage] = useState(0);
  const [sort, setSort] = useState<'name' | 'size' | 'modified'>('name'),
    [reverse, setReverse] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; anchor: HTMLElement }>();
  const sequence = useRef(0),
    directory = useRef('.'),
    requested = useRef(initialPath),
    anchor = useRef(''),
    confirm = useConfirmation();
  const [mutating, setMutating] = useState(false),
    [editError, setEditError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const parents = useRef(new Map<string, { filter: string; page: number; scroll: number; folder: string }>());
  const restore = useRef<{ scroll: number; folder?: string } | null>(null);
  const selectedPaths = useMemo(() => new Set(picked), [picked]);
  const selected = useMemo(
    () => listing?.entries.filter((item) => selectedPaths.has(item.path)) || [],
    [listing, selectedPaths],
  );
  const names = useMemo(() => new Intl.Collator('zh-CN', { numeric: true }), []);
  const indexedEntries = useMemo(() => (listing?.entries ?? []).map(entry => ({
    entry, text: entry.name.toLowerCase(),
  })), [listing]);
  const items = useMemo(() => {
    const term = filter.toLowerCase();
    return indexedEntries.filter(item => item.text.includes(term)).map(item => item.entry)
      .sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
        (reverse ? -1 : 1) * (sort === 'name' ? names.compare(a.name, b.name) : (a[sort] || 0) - (b[sort] || 0)));
  }, [indexedEntries, filter, names, sort, reverse]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(items.length / perPage) - 1));
  const visible = items.slice(currentPage * perPage, (currentPage + 1) * perPage);
  const verb = side === 'local' ? '上传' : '下载',
    Icon = side === 'local' ? Upload : Download;
  // File operations may move a result to another sort page. Wait for the
  // new listing instead of restoring focus to a stale file button.
  useLayoutEffect(()=>{
    if(!focusName || loading || mutating)return;
    const index=items.findIndex(item=>item.name===focusName);
    if(index>=0){
      const next=Math.floor(index/perPage);
      if(currentPage!==next){setPage(next);return}
      const file=items[index];
      anchor.current=file.path;
      setPicked([file.path]);
      listRef.current?.querySelectorAll<HTMLElement>('[role=option]')[index%perPage]?.focus();
    }
    setFocusName('');
  },[focusName,items,currentPage,mutating,loading]);
  useEffect(()=>{
    const field=editInput.current;
    if(editing && !mutating && field){
      const dot=editing.original.lastIndexOf('.');
      field.focus();
      if(!editError)field.setSelectionRange(0,dot>0?dot:editing.original.length);
    }
  },[editing,mutating,editError]);
  async function load(path: string) {
    const seq = ++sequence.current;
    requested.current = path;
    setLoading(true);
    setError('');
    try {
      const next = await site.list(path);
      if (seq !== sequence.current) return;
      if (directory.current !== next.directory) {
        setRemovedError([]);
        // A parent filter should not hide children inside the opened folder.
        const previous = listing?.parent === next.directory ? parents.current.get(next.directory) : undefined;
        if (listing && next.parent === listing.directory) {
          parents.current.set(listing.directory, { filter, page: currentPage, scroll: listRef.current?.scrollTop ?? 0, folder: next.directory });
        } else if (!previous) parents.current.clear();
        parents.current.delete(next.directory);
        const folder = previous && next.entries.some(e => e.path === previous.folder) ? previous.folder : '';
        setPicked(folder ? [folder] : []);
        setFilter(previous?.filter ?? '');
        setPage(previous?.page ?? 0);
        anchor.current = folder;
        restore.current = previous ?? { scroll: 0 };
      } else {
        const paths = new Set(next.entries.map((item) => item.path));
        setPicked((current) => current.filter((item) => paths.has(item)));
      }
      requested.current = directory.current = next.directory;
      setAddress(next.directory);
      setListing(next);
      onDirectory(next.directory);
    } catch (e) {
      if (seq === sequence.current) {
        if (sharedSource) {
          setListing(undefined);
          setPicked([]);
          onDirectory('');
        }
        setError(browserFileError(e));
      }
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }
  useLayoutEffect(() => {
    const list = listRef.current, position = restore.current;
    if (!list || !position) return;
    restore.current = null;
    list.scrollTop = position.scroll;
    if (position.folder) list.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true });
  }, [listing]);
  useEffect(() => {
    if (connected) void load(requested.current);
    return () => {
      sequence.current++;
    };
  }, [site, revision, connected]);
  function transfer(entries: Entry[], hold = false) {
    if (listing && ready) enqueue({ side, from: listing.directory, entries }, hold);
  }
  function select(entry: Entry, extend: boolean, toggle: boolean) {
    if (extend && anchor.current) {
      const first = items.findIndex((item) => item.path === anchor.current),
        last = items.indexOf(entry);
      if (first >= 0) {
        setPicked(items.slice(Math.min(first, last), Math.max(first, last) + 1).map((item) => item.path));
        return;
      }
    }
    anchor.current = entry.path;
    setPicked((current) =>
      toggle
        ? current.includes(entry.path)
          ? current.filter((path) => path !== entry.path)
          : [...current, entry.path]
        : [entry.path],
    );
  }
  function popup(el: HTMLElement, entry?: Entry, x?: number, y?: number) {
    if (entry && !picked.includes(entry.path)) select(entry, false, false);
    if (!entry && el.tagName !== 'BUTTON') { setPicked([]);anchor.current=''; }
    const rect = el.getBoundingClientRect();
    setMenu({ id: side, x: x ?? rect.left, y: y ?? rect.bottom, anchor: el });
  }
  function edit(kind: 'mkdir' | 'rename') {
    if (!listing || (kind === 'rename' && selected.length !== 1)) return;
    const original = kind === 'rename' ? selected[0].name : '';
    setName(original);
    setEditError('');
    setEditing({ kind, parent: listing.directory, original });
  }
  async function saveName() {
    if (!editing) return;
    setMutating(true);
    try {
      validName(name);
      if (editing.kind === 'mkdir') await site.mkdir(editing.parent, name);
      else if (name !== editing.original) await site.rename(editing.parent, editing.original, name);
      setEditing(undefined);
      if(!name.toLowerCase().includes(filter.toLowerCase()))setFilter('');
      await load(directory.current);
      setFocusName(name);
    } catch (e) {
      setEditError(browserFileError(e));
    } finally {
      setMutating(false);
    }
  }
  const [operation, setOperation] = useState('');
  // Keep drag feedback local to its destination. Dragover fires continuously
  // and should never trigger a render of the file table or transfer queue.
  const dropTarget = useRef<HTMLElement | null>(null);
  function highlightDrop(next: HTMLElement | null) {
    if (dropTarget.current === next) return;
    dropTarget.current?.removeAttribute('data-drop-target');
    next?.setAttribute('data-drop-target', '');
    dropTarget.current = next;
  }
  async function remove() {
    if (!listing || !selected.length) return;
    const path = listing.directory;
    if (
      !(await confirm({
        title: `删除${label}的 ${selected.length} 个项目？`,
        detail:<span className="sftp-delete-summary">
          <code>{path}</code>
          {selected.slice(0,3).map(item=><span key={item.path}>{item.name}</span>)}
          {selected.length>3 && <small>另有 {selected.length-3} 项</small>}
          <strong>所选文件夹中的内容也会删除。</strong>
        </span>,
        cancel:'取消',
        confirm: '删除',
      }))
    )
      return;
    setMutating(true);
    let problem = '',removed=0;setRemovedError([]);
    try {
      for (const [index, entry] of selected.entries()) {
        setOperation(`正在删除 ${index + 1}/${selected.length} · ${entry.name}`);
        await site.remove(path, entry.name);removed++;
      }
    } catch (e) {
      problem = browserFileError(e);
    } finally {
      await load(path);
      setOperation('');
      if (problem) {
        setError(`已删除 ${removed} / ${selected.length} 项 · ${problem}`);
        setRemovedError(selected.slice(removed).map(item=>item.name));
      }
      setMutating(false);
    }
  }
  const transferable = selected.some((e) => e.kind !== 'other') && ready;
  const directoryToOpen = selected.length === 1 && selected[0].kind === 'directory' ? selected[0].path : undefined;
  return (
    <section
      className="sftp-site"
      aria-label={label}
      onDragOver={(e) => {
        if (!sharedSource && drag.current && drag.current.side !== side) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (listing) highlightDrop((e.target as Element).closest<HTMLElement>('[data-directory]') || e.currentTarget);
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) highlightDrop(null);
      }}
      onDrop={(e) => {
        highlightDrop(null);
        const source = drag.current;
        if (!sharedSource && source && source.side !== side && listing) {
          e.preventDefault();
          const folder = (e.target as Element).closest<HTMLElement>('[data-directory]')?.dataset.directory;
          enqueue(source, false, folder || listing.directory);
          drag.current = null;
        }
      }}
    >
      <header>
        <h3>
          {side === 'local' ? <HardDrive size={16} /> : <Server size={16} />} {side === 'remote' ? '远端' : label}
        </h3>
        {native && (
          <button
            className="text-button"
            title={listing ? `本机当前目录 · ${listing.directory}` : '本机目录'}
            onClick={async () => {
              try {
                const path = await lanRequest<string | null>('pick-sftp-directory');
                if (path) await load(path);
              } catch (e) {
                setError(browserFileError(e));
              }
            }}
          >
            选择目录
          </button>
        )}
        {writable && <button
          className="icon-button"
          disabled={!writable || !listing || mutating}
          aria-label={label + '新建文件夹'}
          onClick={() => edit('mkdir')}
        >
          <FolderPlus size={16} />
        </button>}
        <button
          className="icon-button"
          disabled={!listing || mutating}
          aria-label={label + '操作'}
          onClick={(e) => popup(e.currentTarget)}
        >
          <Ellipsis size={17} />
        </button>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(address);
        }}
      >
        <button
          className="icon-button"
          type="button"
          aria-label={label + '上级目录'}
          disabled={!listing || listing.directory === listing.parent}
          onClick={() => void load(listing!.parent)}
        >
          <ArrowUp size={15} />
        </button>
        <TextInput
          value={address}
          aria-label={label + '路径'}
          title={listing?.directory}
          onBlur={e=>{e.currentTarget.scrollLeft=e.currentTarget.scrollWidth}}
          onChange={(e) => setAddress(e.target.value)}
          spellCheck={false}
        />
        <button className="icon-button" aria-label={label + '打开或刷新'}>
          <RefreshCw size={15} />
        </button>
      </form>
      {toolbar && <div className="sftp-local-tools">{toolbar}</div>}
      <div className="sftp-filter">
        <TextInput
          aria-label={label + '筛选文件名'}
          placeholder="筛选文件名"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
            setPicked([]);
          }}
        />
        <button className="text-button" aria-label={label + '打开目录'} disabled={!directoryToOpen || loading || mutating}
          onClick={() => directoryToOpen && void load(directoryToOpen)}>打开</button>
        <button className="secondary-button" disabled={!transferable || mutating} onClick={() => transfer(selected)}>
          <Icon size={14} /> {verb}
        </button>
      </div>
      <div className="sftp-cols sftp-head">
        {(['name', 'size', 'modified'] as const).map((key, i) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setReverse(sort === key && !reverse);
              setSort(key);
            }}
          >
            {['名称', '大小', '修改时间'][i]} {sort === key && (reverse ? '↓' : '↑')}
          </button>
        ))}
      </div>
      <div
        className="sftp-entries"
        ref={listRef}
        role="listbox"
        tabIndex={0}
        aria-label={label + '文件列表'}
        aria-multiselectable="true"
        aria-busy={loading}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!mutating) popup(e.currentTarget, undefined, e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey) {
            if (e.key.toLowerCase() === 'a') {
              e.preventDefault();
              setPicked(items.map((i) => i.path));
            }
            return;
          }
          if (e.key === 'F5') {
            e.preventDefault();
            void load(directory.current);
          }
          if (e.key === 'F2' && writable && selected.length === 1) {
            e.preventDefault();
            edit('rename');
          }
          if (e.key === 'Delete' && writable && !mutating) {
            e.preventDefault();
            void remove();
          }
          if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && !mutating) {
            e.preventDefault();
            popup(e.target as HTMLElement, selected[0]);
          }
        }}
      >
        {visible.map((entry) => (
          <button
            key={entry.path}
            type="button"
            role="option"
            aria-selected={picked.includes(entry.path)}
            title={entry.name}
            className="sftp-cols sftp-entry"
            data-directory={entry.kind === 'directory' ? entry.path : undefined}
            draggable={entry.kind !== 'other'}
            onDragStart={(e) => {
              if (!listing) return;
              const entries = picked.includes(entry.path) ? selected : [entry];
              setPicked(entries.map((i) => i.path));
              drag.current = { side, entries, from: listing.directory };
              e.dataTransfer.effectAllowed = 'copy';
              e.dataTransfer.setData('text/plain', entry.name);
            }}
            onDragEnd={() => {
              drag.current = null;
            }}
            onClick={(e) => select(entry, e.shiftKey, e.ctrlKey || e.metaKey)}
            onDoubleClick={() => (entry.kind === 'directory' ? void load(entry.path) : transfer([entry]))}
            onKeyDown={(e) => {
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                e.stopPropagation();
                if (!mutating) popup(e.currentTarget, entry);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (entry.kind === 'directory') void load(entry.path);
                else transfer(picked.includes(entry.path) ? selected : [entry]);
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next =
                  e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
                if (next instanceof HTMLButtonElement) {
                  next.focus();
                  const index = visible.indexOf(entry) + (e.key === 'ArrowDown' ? 1 : -1);
                  select(visible[index], e.shiftKey, false);
                }
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!mutating) popup(e.currentTarget, entry, e.clientX, e.clientY);
            }}
          >
            <span>
              {entry.kind === 'directory' ? <Folder size={15} /> : <File size={15} />}
              <span>{entry.name}</span>
            </span>
            <small>{entry.kind === 'file' ? formatSize(entry.size) : entry.kind === 'other' ? '特殊' : '—'}</small>
            <small>{entry.modified ? new Date(entry.modified).toLocaleDateString() : '—'}</small>
          </button>
        ))}
        {!visible.length && !error && (
          <p className="lan-note sftp-empty" role="status">{loading ? '正在读取…' : emptyMessage || (filter ? '没有匹配的文件' : '目录为空')}</p>
        )}
      </div>
      <footer>
        <span>
          匹配 {items.length} 项 · 本页 {visible.length} 项 · 共选 {selected.length} 项
          {!!listing?.hidden && ' · 已隐藏 ' + listing.hidden + ' 项受保护内容'}
        </span>
        {items.length > perPage && (
          <>
            <button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
              上一页
            </button>
            <span>
              {currentPage + 1}/{Math.ceil(items.length / perPage)}
            </span>
            <button disabled={(currentPage + 1) * perPage >= items.length} onClick={() => setPage(currentPage + 1)}>
              下一页
            </button>
          </>
        )}
      </footer>
      {operation && (
        <p className="lan-note" role="status">
          {operation}
        </p>
      )}
      {error && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
      {!!removedError.length && <details className="sftp-delete-errors"><summary>未删除 {removedError.length} 项</summary>
        <ul>{removedError.map(name=><li key={name}>{name}</li>)}</ul>
      </details>}
      {menu && (
        <LanHostMenu
          position={menu}
          anchorElement={menu.anchor}
          label={label + '文件操作'}
          close={() => setMenu(undefined)}
        >
          <div className="lan-menu-heading">
            <strong>{label} · 已选 {selected.length} 项</strong>
            <code>{listing?.directory}</code>
            {!writable && <small>只读，不能更改此处的文件</small>}
          </div>
          <div className="lan-menu-actions sftp-menu">
            <button role="menuitem" disabled={!transferable} onClick={() => transfer(selected)}>
              {verb}所选项目
            </button>
            <button role="menuitem" disabled={!transferable} onClick={() => transfer(selected, true)}>
              加入传输队列
            </button>
            <button
              role="menuitem"
              disabled={!directoryToOpen || loading}
              onClick={() => directoryToOpen && void load(directoryToOpen)}
            >
              打开目录
            </button>
            <button role="menuitem" disabled={!writable} onClick={() => edit('mkdir')}>
              新建文件夹
            </button>
            <button role="menuitem" disabled={!writable || selected.length !== 1} onClick={() => edit('rename')}>
              重命名
            </button>
            <button role="menuitem" onClick={() => void load(directory.current)}>刷新目录</button>
            <button role="menuitem" className="lan-menu-remove" disabled={!writable || !selected.length} onClick={() => void remove()}>
              删除所选项目
            </button>
          </div>
        </LanHostMenu>
      )}
      {editing && (
        <Modal
          title={editing.kind === 'mkdir' ? '新建文件夹' : '重命名'}
          className="sftp-edit-dialog" closeLabel="关闭文件操作"
          close={() => setEditing(undefined)}
          busy={mutating}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveName();
            }}
          >
            <div className="sftp-edit-context"><span>{label}</span><code>{editing.parent}</code></div>
            {editing.original && <div className="sftp-edit-original">原名 <bdi>{editing.original}</bdi></div>}
            <label className="lan-field">
              {editing.original?'新名称':'文件夹名称'}
              <TextInput ref={editInput}
                aria-label="名称"
                data-modal-focus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {editError && (
              <p className="pc-error" role="alert">
                {editError}
              </p>
            )}
            <footer>
              <ModalCancel />
              <button className="run-button" disabled={mutating}>
                确定
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </section>
  );
}
