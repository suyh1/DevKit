import { useRetainWorkspace } from './WorkspacePane';
import { TextInput } from './TextControl';
import Skeleton from './Skeleton';
import FileShareCollection, { ShareRoots, ShareViewPicker } from './FileShareCollection';
import FileShareEditor, { type EditShare } from './FileShareEditor';
import { emptySearch, filterShares, localLink, sharesPerPage, scopeLabel, visitorAvailability } from './share-presentation';
import { useVerifiedSharingStatus } from './sharing-status';
export { ShareRoots };
import { measureDirectoryRoom } from './directory-room';
import { useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Folder, FolderOpen, Plus, RefreshCw, Search } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { WorkspaceShortcuts } from './related-workspaces';
import { fileShareRequest, managesHostShares, publishedShares } from './planning-share-api';
import type { FileShare, FileShareState, PublishedShare } from './planning-share-api';
import { copyText } from './motion-primitives';
import { missingResourceLink, useWorkspaceResource } from './workspace-links';
import './planning-share.css';
import './share-directory.css';

import './file-shares.css';

function revealSelection(panel: HTMLElement | null) {
  const node = panel?.closest('li');
  if (!node) return;
  const list = node.closest('.file-share-list');
  if (!list) return;
  const box = list.getBoundingClientRect(),
    row = node.getBoundingClientRect();
  if (row.bottom > box.bottom || row.top < box.top) list.scrollTop += row.top - box.top;
}

function CloseScope({ close }: { close: () => void }) {
  return (
    <button
      className="pl-button pl-share-close"
      type="button"
      onClick={(event) => {
        const trigger = event.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('.pl-share-row');
        close();
        trigger?.focus();
      }}
    >
      收起详情
    </button>
  );
}

function ShareSearch({ query, change, guest }: { guest?: boolean; query: string; change: (value: string) => void }) {
  return (
    <label className="pl-search">
      <Search size={16} />
      <TextInput
        embedded
        type="search"
        aria-label="搜索共享"
        placeholder={guest ? '共享名称或内容' : '共享名称或端口'}
        value={query}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  );
}

export function PublishedFileShares({ active }: { active: boolean }) {
  return managesHostShares() ? <FileShares active={active} /> : <GuestFileShares active={active} />;
}

function GuestFileShares({ active }: { active: boolean }) {
  const [shares, setShares] = useState<PublishedShare[] | null>(null),
    [selected, setSelected] = useState(''),
    [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const resource = useWorkspaceResource('file-shares');
  const refresh = useCallback(() => {
    setError('');
    const job = ++sequence.current;
    void publishedShares().then(
      (result) => {
        if (job === sequence.current) setShares(result.shares);
      },
      (failure) => {
        if (job !== sequence.current) return;
        setShares(null);
        setError(failure.message);
      },
    );
  }, []);
  useEffect(() => {
    if (active) refresh();
    return () => {
      sequence.current++;
    };
  }, [active, refresh]);
  useEffect(() => {
    if (active && resource) {
      setQuery('');
      setSelected(resource);
    }
  }, [active, resource]);
  const needle = query.trim().toLowerCase();
  const labels = useMemo(
    () =>
      shares?.map((share) => ({
        share,
        text: [share.name, ...share.roots.map((root) => root.label)].join('\n').toLowerCase(),
      })) ?? [],
    [shares],
  );
  const visible = labels.filter((row) => row.text.includes(needle)).map((row) => row.share);
  const share = shares?.find((item) => item.id === selected);
  return (
    <section className="planning-workspace pl-files-workspace">
      <header className="pl-page-head workspace-banner">
        <h1>共享文件</h1>
        <button className="pl-icon" type="button" aria-label="刷新共享" title="刷新共享" onClick={refresh}>
          <RefreshCw size={16} />
        </button>
      </header>
      {error && (
        <p className="pl-message pc-error" role="alert">
          {error}
        </p>
      )}
      {resource && selected === resource && shares && !shares.some((item) => item.id === resource) && (
        <p className="pl-message" role="status">
          {missingResourceLink('文件共享')}
        </p>
      )}
      {!error && !shares && <Skeleton kind="list" label="正在读取文件共享…" />}
      {shares && (
        <>
          <div className="pl-share-summary">
            <FolderOpen size={16} aria-hidden="true" />
            <div>
              <strong>{shares.length}</strong>
              <span>项可访问共享</span>
            </div>
            <span className="pl-state pl-summary-access" data-tone="doing">
              <i />
              只读下载
            </span>
          </div>
          <div ref={measureDirectoryRoom} className="pl-share-shell pl-directory">
            <section className="pl-surface pl-share-inventory">
              <header>
                <h2>共享目录</h2>
                {shares.length > 0 && <ShareSearch guest query={query} change={setQuery} />}
              </header>
              {visible.length > 0 ? (
                <ul className="pl-lines file-share-list">
                  {visible.map((item) => (
                    <li key={item.id}>
                      <button
                        className="pl-share-row"
                        type="button"
                        aria-pressed={item.id === share?.id}
                        aria-expanded={item.id === share?.id}
                        onClick={() => setSelected(item.id === share?.id ? '' : item.id)}
                      >
                        <Folder size={16} />
                        <strong title={item.name}>{item.name}</strong>
                        <span>{scopeLabel(item.roots)}</span>
                      </button>
                      <a className="pl-button pl-download" href={item.href} aria-label={`浏览与下载 ${item.name}`}>
                        <ArrowUpRight size={15} />
                        浏览与下载
                      </a>
                      {share?.id === item.id && (
                        <section className="pl-surface pl-share-detail" ref={revealSelection}>
                          <header>
                            <div>
                              <h2>{share.name}</h2>
                              <small>共享范围 · {scopeLabel(share.roots)}</small>
                            </div>
                            <CloseScope close={() => setSelected('')} />
                          </header>
                          <div className="pl-share-detail-body">
                            <div className="pl-share-detail-title">
                              <h3>共享范围</h3>
                              <small>{scopeLabel(share.roots)}</small>
                            </div>
                            <WorkspaceShortcuts from="file-shares" resource={share.name} />
                            <ShareRoots roots={share.roots} />
                            {!visible.includes(share) && <p role="status">此共享不在当前筛选结果中。</p>}
                          </div>
                        </section>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pl-panel-empty">{shares.length ? '找不到匹配的共享。' : '主机暂无已发布的文件共享。'}</p>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}

export default function FileShares({ active }: { active: boolean }) {
  const remote = managesHostShares();
  const host = useVerifiedSharingStatus();
  const [state, setState] = useState<FileShareState | null>(null),
    [editor, setEditor] = useState<EditShare | null>(null);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(''),
    [search, setSearch] = useState(emptySearch);
  const [previousFilter, setPreviousFilter] = useState<{ search: typeof emptySearch; page: number }>();
  const [list, setList] = useState(false),
    [target, setTarget] = useState(0);
  useRetainWorkspace(!!editor || busy);
  const requestId = useRef(0);
  const confirm = useConfirmation();
  const resource = useWorkspaceResource('file-shares');
  const refresh = useCallback(() => {
    const sequence = ++requestId.current;
    setError('');
    setNotice('');
    void fileShareRequest<FileShareState>('get').then(
      (value) => {
        if (sequence === requestId.current) setState(value);
      },
      (failure) => {
        if (sequence === requestId.current) setError(failure.message);
      },
    );
  }, []);
  useEffect(() => {
    if (active && !busy) refresh();
  }, [active, refresh]);
  useEffect(() => {
    if (active && resource) {
      setSearch(emptySearch);
      setSelected(resource);
    }
  }, [active, resource]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 3000);
    return () => clearTimeout(timer);
  }, [copied]);
  const shares = state?.shares ?? [];
  const visible = useMemo(() => filterShares(shares, search), [shares, search]);
  const index = visible.findIndex((item) => item.id === selected);
  const page =
    index === -1
      ? Math.min(target, Math.max(0, Math.ceil(visible.length / sharesPerPage) - 1))
      : Math.floor(index / sharesPerPage);
  function select(id: string) {
    setTarget(page);
    setSelected(id);
  }
  function filter(changes: Partial<typeof emptySearch>) {
    const next = { ...search, ...changes };
    if (next.status === 'published' && next.scope === 'private') {
      if (changes.status) next.scope = '';
      else next.status = '';
    }
    setPreviousFilter(undefined);
    setSearch(next);
    setSelected('');
    setTarget(0);
    setNotice('');
  }

  function edit(item?: FileShare) {
    if (!state) return;
    let port = 8780;
    while (shares.some((existing) => existing.port === port)) port++;
    setEditor({
      id: item?.id,
      revision: state.revision,
      draft: item
        ? {
            name: item.name,
            port: String(item.port),
            roots: item.roots,
            enabled: item.enabled,
            lan: item.lan,
            published: item.published,
          }
        : { name: '', port: String(port), roots: [], enabled: true, lan: false, published: false },
    });
  }
  async function mutate(action: string, value: unknown, message: string) {
    const sequence = ++requestId.current;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result = await fileShareRequest<FileShareState>(action, value);
      if (sequence !== requestId.current) return;
      let receipt = message;
      if (action === 'save') {
        const added = editor?.id || result.shares.find((item) => !shares.some((existing) => existing.id === item.id))?.id;
        if (added) {
          const saved = result.shares.find((item) => item.id === added);
          if (saved)
            receipt = [
              saved.name,
              saved.running ? '已启动' : saved.error || '已保存，未启动',
              scopeLabel(saved.roots),
              saved.running ? (saved.links.some((link) => !localLink(link)) ? '局域网可直连' : '仅本机直连') : '',
              remote && saved.published && saved.running ? '获准访客可下载' : visitorAvailability(saved, host),
            ]
              .filter(Boolean)
              .join(' · ');
          if (!filterShares(result.shares, search).some((item) => item.id === added)) {
            setPreviousFilter({ search, page });
            setSearch(emptySearch);
          }
          setSelected(added);
        }
        setEditor(null);
      } else if (!filterShares(result.shares, search).some((item) => item.id === selected)) select('');
      setState(result);
      setNotice(receipt);
    } catch (failure) {
      if (action === 'save') {
        const latest = await fileShareRequest<FileShareState>('get').catch(() => undefined);
        if (latest && sequence === requestId.current) setState(latest);
        throw failure;
      }
      setError((failure as Error).message);
      void fileShareRequest<FileShareState>('get').then(
        (result) => {
          if (sequence === requestId.current) setState(result);
        },
        () => {},
      );
    } finally {
      setBusy(false);
    }
  }
  const manager = useRef<HTMLElement>(null);
  const removal = useRef<{ index: number; origin: HTMLElement | null } | null>(null);
  useLayoutEffect(() => {
    const pending = removal.current;
    if (!pending || busy) return;
    removal.current = null;
    if (!active || !manager.current) return;
    const { origin, index } = pending;
    if (document.activeElement !== document.body && document.activeElement !== origin) return;
    if (origin?.isConnected && origin.getClientRects().length) {
      origin.focus();
      return;
    }
    const rows = manager.current.querySelectorAll<HTMLButtonElement>('.fs-card .fs-open');
    // Deleting the last share on a page can move the list back one page.
    const next =
      rows[Math.min(index - page * sharesPerPage, rows.length - 1)] ??
      manager.current.querySelector<HTMLButtonElement>('.fs-empty button, .pl-panel-empty button');
    next?.focus();
  }, [busy, active, state, error, page]);
  async function remove(item: FileShare) {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (
      !state ||
      !(await confirm({
        title: '移除此文件共享？',
        context: item.name,
        detail: (
          <>
            网页链接将失效，访客将无法下载。
            <br />
            本机文件和文件夹会保留。
          </>
        ),
        confirm: '移除共享',
        cancel: '取消',
      }))
    )
      return;
    removal.current = { origin, index: visible.findIndex((entry) => entry.id === item.id) };
    await mutate('remove', { id: item.id, revision: state.revision }, '共享已移除');
  }
  const copy = (link: string) =>
    void copyText(link).then(
      () => {
        setCopied(link);
        setNotice(`已复制 ${new URL(link).host} 的${localLink(link) ? '本机' : '局域网'}链接`);
      },
      () => setError('无法复制共享链接。'),
    );
  const create = (
    <button className="pl-button pl-primary" type="button" disabled={busy || !state} onClick={() => edit()}>
      <Plus size={16} />
      新建共享
    </button>
  );
  const reload = (
    <button className="pl-button" type="button" aria-label="刷新共享" disabled={busy} onClick={refresh}>
      <RefreshCw size={15} />
      刷新
    </button>
  );
  return (
    <section ref={manager} className="planning-workspace pl-files-workspace fs-manager">
      <h1 className="sr-only">本机文件共享管理</h1>
      {remote && <p className="pl-message">管理共享主机上的文件和访问权限。「仅本机」指共享主机，直连链接不需要登录工作台。</p>}
      {error && (
        <p className="pl-message pc-error" role="alert">
          {error} {!state && reload}
        </p>
      )}
      {state && resource && selected === resource && !shares.some((item) => item.id === resource) && (
        <p className="pl-message" role="status">
          {missingResourceLink('文件共享')}
        </p>
      )}
      {!error && !state && <Skeleton kind="list" label="正在读取文件共享…" />}
      {state &&
        (shares.length === 0 ? (
          <div className="fs-empty">
            <FolderOpen size={24} />
            <p>选择要开放的文件或文件夹，访客只能浏览和下载。</p>
            {create}
          </div>
        ) : (
          <>
            <header className="fs-head">
              <div className="fs-states" role="group" aria-label="筛选共享状态">
                {[
                  ['', '全部', shares.length],
                  ['done', '运行中', shares.filter((item) => item.running).length],
                  ['published', '已设为发布', shares.filter((item) => item.published).length],
                  ['backlog', '已停止', shares.filter((item) => !item.running && !item.enabled).length],
                  ['late', '启动失败', shares.filter((item) => !item.running && item.enabled).length],
                ]
                  .filter(([id, , count]) => count || id === search.status || id === 'published' || id === 'done')
                  .map(([id, label, count]) => (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={search.status === id}
                      onClick={() => filter({ status: String(id) })}
                      title={
                        id === 'published'
                          ? '发布到访客工作台，服务运行时才能下载'
                          : id === 'done'
                            ? '独立端口正在运行，与访客发布分开设置'
                            : undefined
                      }
                    >
                      {label} <b>{count}</b>
                    </button>
                  ))}
              </div>
              <div className="pl-actions">
                {reload}
                {create}
              </div>
            </header>
            <div className="fs-tools">
              <ShareSearch query={search.query} change={(query) => filter({ query })} />
              <select
                className="pl-select"
                aria-label="访问范围"
                value={search.scope}
                onChange={(event) => filter({ scope: event.target.value })}
              >
                <option value="">访问范围</option>
                <option value="local">仅本机直连</option>
                <option value="lan">局域网直连</option>
                <option value="private">未发布</option>
              </select>
              {notice && (
                <span className="pl-meta" role="status">
                  {notice}
                </span>
              )}
              {previousFilter && (
                <button
                  className="pl-text"
                  onClick={() => {
                    setSearch(previousFilter.search);
                    setTarget(previousFilter.page);
                    setSelected('');
                    setPreviousFilter(undefined);
                    setNotice('');
                  }}
                >
                  恢复之前的筛选
                </button>
              )}
              <ShareViewPicker list={list} setList={setList} />
            </div>
            {visible.length ? (
              <FileShareCollection
                items={visible}
                list={list}
                page={page}
                onPage={(next) => {
                  setTarget(next);
                  setSelected('');
                }}
                selected={selected}
                select={select}
                actions={{
                  busy,
                  edit,
                  remove,
                  copy,
                  copied,
                  open: (item) =>
                    void fileShareRequest('open', { id: item.id }).catch((failure) => setError(failure.message)),
                  toggle: async (item) => {
                    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    if (remote && !item.running && !(await confirm({
                      title: '在共享主机上启动共享？',
                      context: item.name + ' · 端口 ' + item.port,
                      detail: <>
                        <p>{item.lan ? '持有完整链接的局域网用户可直接下载。' : '仅共享主机可直连。'}
                          {item.published ? '获准访客还可以通过工作台下载。' : '不发布到访客工作台。'}</p>
                        <div className="disclosure-scroll" style={{ overflowWrap: 'anywhere' }}>
                          {item.roots.map(root => <p key={root.path}>{root.path}</p>)}
                        </div>
                      </>,
                      confirm: '启动共享',
                    }))) return;
                    if (
                      item.running &&
                      !(await confirm({
                        title: '停止共享？',
                        context: item.name,
                        detail: '直连和访客入口将停止提供下载，正在下载的文件可能中断。再次启动后原链接可继续使用。',
                        confirm: '停止共享',
                      }))
                    )
                      return;
                    removal.current = { origin, index: visible.indexOf(item) };
                    await mutate(
                      'toggle',
                      { id: item.id, revision: state.revision, enabled: !item.running },
                      item.running ? '共享已停止' : '共享已启动',
                    );
                  },
                }}
              />
            ) : (
              <p className="pl-panel-empty">
                找不到匹配的共享。
                <button type="button" className="pl-text" onClick={() => filter(emptySearch)}>
                  清除筛选
                </button>
              </p>
            )}
          </>
        ))}
      {editor && (
        <FileShareEditor
          key={editor.id || 'new'}
          editor={editor}
          busy={busy}
          close={() => setEditor(null)}
          save={(value) => mutate('save', value, '文件共享已保存')}
        />
      )}
    </section>
  );
}
