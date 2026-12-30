import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { copyText } from './motion-primitives';
import { FolderOpen, Pause, Play, RefreshCw, X } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { Modal, ModalCancel } from './project-components';
import { TextInput } from './TextControl';
import SftpSitePane, { formatSize, type FileSelection } from './SftpSitePane';
import { BrowserSite, browserFileError, directoryPicker, HostDiskSite, serverSite, sharedRoots, SharedSite, validName, type ShareRoot, type Side } from './sftp-sites';
import { hasRemoteAdmin } from './project-api';
import { remoteAccess } from './workspace-remote';
import { useConfirmation } from './Confirmation';
import SftpPreview from './SftpPreview';
import { SftpQueue, type Job, type Decision } from './sftp-queue';
import { transferSummary, useSessionTransfers } from './session-transfers';
import './sftp-workbench.css';

type Conflict = { name: string; target: string; resolve: (decision: Decision) => void };
type Source = 'device' | 'host' | 'disk';
const status = {
  review: '待核对',
  held: '暂存 · 待启动',
  waiting: '排队中',
  running: '传输中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
const groups = { queue: ['held', 'waiting', 'running'], failed: ['failed', 'cancelled', 'review'], done: ['done'] };
export default function SftpWorkbench({ session, portal, name,queueOnly=false,label = 'SFTP', canPreview = true }: {
  name?:string;queueOnly?:boolean;
  session: string; portal: boolean; label?: string; canPreview?: boolean;
}) {
  const [, update] = useReducer((v) => v + 1, 0);
  const [copyResult, setCopyResult] = useState<{path: string; message: string}>();
  const [selectionNote,setSelectionNote]=useState('');
  const [seekJob,setSeekJob]=useState<number>();
  const jobs=useRef<HTMLUListElement>(null);
  const [browser, setBrowser] = useState(() => (portal ? new BrowserSite() : undefined));
  const [source, setSource] = useState<Source>('device');
  const grant = portal ? remoteAccess()?.services?.['lan-hosts'] : undefined;
  const canUseDisk = grant?.enabled && grant.terminal && grant.files && hasRemoteAdmin();
  const disk = useMemo(() => canUseDisk && source === 'disk' ? new HostDiskSite(session) : undefined, [canUseDisk, source, session]);
  const diskPath = useRef('.');
  const confirm = useConfirmation();
  const host = portal && source === 'host';
  const [roots, setRoots] = useState<ShareRoot[]>(), [rootId, setRootId] = useState('');
  const [rootError, setRootError] = useState(''), [reload, setReload] = useState(0);
  const devicePath = useRef('.');
  const root = roots?.find(item => item.id === rootId) ?? roots?.[0];
  const shared = useMemo(() => root && new SharedSite(root), [root]);
  const [rootVersion, setRootVersion] = useState(0);
  const [revision, setRevision] = useState({ local: 0, remote: 0 });
  const [preview, setPreview] = useState<{session: string; local: string; remote: string; retry?: Job}>();
  const [paths, setPaths] = useState({ local: '', remote: '' });
  const [tab, setTab] = useState<keyof typeof groups>('queue'),
    [page, setPage] = useState(0);
  const [conflict, setConflict] = useState<Conflict>(),
    [newName, setNewName] = useState(''),
    [applyAll, setApplyAll] = useState(false);
  const [error, setError] = useState('');
  const files = useRef<HTMLInputElement>(null),
    folders = useRef<HTMLInputElement>(null),
    drag = useRef<FileSelection | null>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const folderButton = useRef<HTMLButtonElement>(null);
  const directoryButton = useRef<HTMLButtonElement>(null);
  const pickerOrigin = useRef<typeof fileButton | null>(null);
  const sites = useMemo(
    () => ({ local: serverSite(session, 'local'), remote: serverSite(session, 'remote') }),
    [session],
  );
  const queue = useMemo(
    () =>
      new SftpQueue(
        update,
        (side) => setRevision((current) => ({ ...current, [side]: current[side] + 1 })),
        (name, signal, target) =>
          new Promise((resolve, reject) => {
            function abort() {
              setConflict(undefined);
              reject(new Error('已取消'));
            }
            signal.throwIfAborted();
            signal.addEventListener('abort', abort, { once: true });
            setError('');
            setNewName(name);
            setApplyAll(false);
            setConflict({
              name,
              target,
              resolve: (decision) => {
                signal.removeEventListener('abort', abort);
                setConflict(undefined);
                setError('');
                resolve(decision);
              },
            });
          }),
      ),
    [],
  );
  useEffect(() => {
    setPreview(undefined);
    queue.attach(session, sites);
    return () => queue.dispose();
  }, [queue, session, sites]);
  useEffect(() => {
    if (!host || !session) return;
    const controller = new AbortController();
    setRoots(undefined);
    setRootError('');
    void sharedRoots(controller.signal).then(items => {
      if (!controller.signal.aborted) setRoots(items);
    }, (failure: Error & { status?: number }) => {
      if (!controller.signal.aborted) setRootError(failure.status === 404
        ? '请让管理员在局域网共享中为你开放「本机文件共享」。' : failure.message);
    });
    return () => controller.abort();
  }, [host, session, reload]);
  // Switching device roots remounts the local pane, including the picker.
  // Keep the original keyboard position unless focus has moved elsewhere.
  useLayoutEffect(() => {
    const origin = pickerOrigin.current;
    pickerOrigin.current = null;
    if (origin && document.activeElement === document.body) origin.current?.focus({ preventScroll: true });
  }, [rootVersion]);
  function resetLocal(origin?: typeof fileButton) {
    pickerOrigin.current = origin && origin.current === document.activeElement ? origin : null;
    drag.current = null;
    setError('');
    setPaths(current => ({ ...current, local: '' }));
    setRootVersion(v => v + 1);
  }
  async function enqueue(selection: FileSelection, hold: boolean, destination?: string) {
    const uploading = selection.side === 'local';
    if (host && uploading && !shared) return;
    const to = host && !uploading ? '/' : destination || paths[uploading ? 'remote' : 'local'];
    if (!to) return;
    if (disk && !(await confirm({
      title: uploading ? '从共享主机上传？' : '下载到共享主机磁盘？',
      context: selection.entries.length + ' 项 · ' + (name || label),
      detail: <div className="sftp-delete-summary">
        <span>{uploading ? '共享主机磁盘' : '远端'}</span><code>{selection.from}</code>
        {selection.entries.slice(0, 3).map(entry => <span key={entry.path}>{entry.name}</span>)}
        {selection.entries.length > 3 && <span>另有 {selection.entries.length - 3} 项</span>}
        <span>{uploading ? '上传到远端' : '写入共享主机磁盘'}</span><code>{to}</code>
        <span>同名目录将合并，覆盖同名文件需另行确认。</span>
      </div>,
      confirm: hold ? '加入队列' : '开始传输',
    }))) return;
    setTab('queue');
    setPage(0);
    setError('');
    const local = host ? (uploading ? shared : new BrowserSite()) : disk ?? browser;
    queue.add(selection.side, selection.entries, selection.from, to, hold, local);
  }
  async function choose() {
    try {
      const picker = directoryPicker();
      if (!picker) throw new Error('当前环境无法选择可写目录，请改用浏览器下载。');
      const root = await picker.call(window, { mode: 'readwrite' });
      setBrowser(new BrowserSite(root));
      setSelectionNote(`${root.name} · 允许读写`);
      devicePath.current = '.';
      resetLocal(directoryButton);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(browserFileError(e));
    }
  }
  function addInput(input: HTMLInputElement) {
    if (!input.files || !browser) return;
    try {
      const added=Array.from(input.files);
      const next = browser.snapshot();
      if (!added.length && input !== folders.current) return;
      devicePath.current = next.add(added, input === folders.current);
      setBrowser(next);
      const folder=added[0].webkitRelativePath?.split('/')[0];
      setSelectionNote(`${folder || added[0].name} · 已选择 ${added.length} 个文件`);
      resetLocal(input === files.current ? fileButton : folderButton);
    } catch (e) {
      setError(browserFileError(e));
    }
    input.value = '';
  }
  // Queue entries are mutated by the transfer engine. Derive all tabs from the same progress tick.
  const buckets: Record<keyof typeof groups, Array<(typeof queue.jobs)[number]>> = { queue: [], failed: [], done: [] };
  for (const job of queue.jobs) {
    const bucket = groups.queue.includes(job.state) ? 'queue' : groups.failed.includes(job.state) ? 'failed' : 'done';
    buckets[bucket].push(job);
  }
  const matching = buckets[tab];
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matching.length / 50) - 1));
  const pending = buckets.queue;
  const uploads = pending.filter(job => job.side === 'local').length;
  const activeJob = queue.jobs.find(job=>job.state==='running');
  const held = pending.filter(job => job.state === 'held').length;
  const waiting = pending.filter(job => job.state === 'waiting').length;
  const running = Number(!!activeJob);
  const retrying = queue.retryingWhilePaused;
  useSessionTransfers(transferSummary(running, waiting, held, buckets.failed.filter(job => job.state === 'failed'||job.state==='review').length));
  const reviewing = activeJob?.source.preview;
  useEffect(()=>{
    if(seekJob==null || tab!=='queue')return;
    const el=jobs.current?.querySelector<HTMLElement>(`[data-job="${seekJob}"]`);
    if(el){el.focus({preventScroll:true});el.scrollIntoView({block:'nearest'})}
    setSeekJob(undefined);
  },[seekJob,tab,currentPage]);
  const canPickFolder = typeof HTMLInputElement === 'undefined' || 'webkitdirectory' in HTMLInputElement.prototype;
  const localTools = portal && !host && !disk && (
    <>
      {!browser?.root && (
        <>
          <input hidden type="file" multiple ref={files} onChange={(e) => addInput(e.target)} />
          <input
            hidden
            type="file"
            multiple
            ref={(el) => {
              folders.current = el;
              el?.setAttribute('webkitdirectory', '');
            }}
            onChange={(e) => addInput(e.target)}
          />
          <button ref={fileButton} className="text-button" onClick={() => files.current?.click()}>
            选择文件
          </button>
          <button ref={folderButton} disabled={!canPickFolder} className={browser?.empty ? 'secondary-button' : 'text-button'} onClick={() => folders.current?.click()}>
            选择文件夹
          </button>
        </>
      )}
      {directoryPicker() && (
        <button ref={directoryButton} className="text-button" onClick={() => void choose()}>
          <FolderOpen size={14} /> 选择可写目录
        </button>
      )}
      {browser && !browser.empty && (
        <button className="text-button" onClick={() => {
          setBrowser(new BrowserSite());
          setSelectionNote(queue.jobs.length ? '已排队的任务仍使用原选区和下载位置。' : '');
          devicePath.current = '.';
          resetLocal();
        }}>{browser.root ? '恢复浏览器下载' : '清空选区'}</button>
      )}
    </>
  );
  return (
    <section className="sftp-workbench" data-queue-only={queueOnly} aria-label={label+' 文件传输'}>
      {name && <strong className="sftp-host-title" title={name}>{name} · {queueOnly?'传输队列':label+' 文件'}</strong>}
      {portal && (
        <div className="sftp-source">
          <SegmentedControl<Source>
            label="左栏文件来源"
            value={source === 'disk' && !disk ? 'device' : source}
            options={[{ value: 'device', label: '我的设备' }, { value: 'host', label: canUseDisk ? '已发布共享' : '共享主机' },
              ...(canUseDisk ? [{ value: 'disk' as const, label: '主机磁盘' }] : [])]}
            disabled={!session}
            onChange={next => {
              if (source === next) return;
              setSource(next);
              setRoots(undefined);
              setRootError('');
              resetLocal();
            }}
          />
          {host && <div className="sftp-root">
            <select aria-label="共享位置" title={root && root.share + ' / ' + root.label} disabled={!session || !root} value={root?.id ?? ''}
              onChange={e => { setRootId(e.target.value); resetLocal(); }}>
              {!root && <option value="">{roots || rootError ? '暂无共享位置' : '正在读取…'}</option>}
              {roots?.map((item, i) => <option key={item.id} value={item.id}>
                {i + 1}. {item.share} / {item.label}
              </option>)}
            </select>
            <button className="icon-button" aria-label="刷新共享位置" disabled={!session}
              onClick={() => { resetLocal(); setRoots(undefined); setReload(v => v + 1); }}>
              <RefreshCw size={15} />
            </button>
          </div>}
          {!host && !disk && selectionNote && <span className="sftp-selection" role="status">{selectionNote}</span>}
          <p className="lan-note">{disk ? '直接读写共享主机磁盘，受保护内容已隐藏。单文件最多 128 MiB。'
            : host ? '共享主机文件只读，可上传到右侧目标。浏览器下载单文件最多 128 MiB，目录打包为 ZIP（最多 256 MiB）。'
            : browser?.root ? '下载到 ' + browser.root.name + ' 内的当前目录。单文件最多 128 MiB。'
            : (canPickFolder ? '仅显示所选文件，空目录不上传。' : '此浏览器不支持文件夹选择，请改选文件。') +
              '单文件最多 128 MiB。浏览器下载目录为 ZIP（最多 256 MiB）。' +
              (directoryPicker() ? '' : '当前环境不支持指定可写目录。')}</p>
        </div>
      )}
      <div className="sftp-sites" inert={!session}>
        {(['local', 'remote'] as Side[]).map((side) => side === 'local' && host && !shared ? (
          <section key="share-status" className="sftp-site sftp-empty" aria-label="共享主机">
            <p role={rootError ? 'alert' : 'status'}>{rootError || (roots
              ? '暂无已发布的共享。请让管理员在「本机文件共享管理」中启动并发布文件或目录，再刷新共享位置。'
              : '正在读取共享位置…')}</p>
          </section>
        ) : (
          <SftpSitePane
            key={side === 'local' ? 'local-' + rootVersion : 'remote'}
            side={side}
            site={side === 'local' && browser ? (host ? shared! : disk ?? browser) : sites[side]}
            label={side === 'local' ? (host ? '共享主机' : disk ? '共享主机磁盘' : portal ? '我的设备' : '本机') : '目标'}
            initialPath={side === 'local' && !host ? disk ? diskPath.current : devicePath.current : '.'}
            sharedSource={side === 'local' && host}
            emptyMessage={side === 'local' && !host && !disk && browser?.empty
              ? canPickFolder ? '尚未选择文件。点击「选择文件夹」浏览这台设备上的文件，或点击「选择文件」添加单个文件。'
                : '尚未选择文件。请点击「选择文件」添加一个或多个文件。' : undefined}
            toolbar={side === 'local' ? localTools : undefined}
            writable={side === 'remote' || !portal || !!disk || (!host && !!browser?.root)}
            native={!portal && side === 'local'}
            connected={!!session}
            revision={revision[side]}
            drag={drag}
            ready={(side === 'remote' && host) || !!paths[side === 'local' ? 'remote' : 'local']}
            onDirectory={(path) => {
              if (side === 'local' && !host) (disk ? diskPath : devicePath).current = path;
              setPaths((current) => (current[side] === path ? current : { ...current, [side]: path }));
            }}
            enqueue={enqueue}
          />
        ))}
      </div>
      <section className="sftp-queue" aria-label="传输队列">
        <header>
          <h3>传输队列</h3>
          <span>{pending.length > 0 && `上传 ${uploads} · 下载 ${pending.length - uploads} · `}{formatSize(pending.reduce((n, j) => n + Math.max(0, j.total - j.bytes), 0))} 待处理</span>
          {!portal && canPreview && <button className="text-button"
            disabled={!session || !paths.local || !paths.remote || pending.some(j => j.state === 'running')}
            onClick={() => setPreview({session, ...paths})}>预演差异</button>}
          {queue.paused && (waiting + running > 0 || !held) && (
            <button className="text-button" disabled={!session || retrying} onClick={() => queue.process(false)}>
              <Play size={13} /> {waiting + running ? `继续 ${waiting + running - Number(retrying)} 项` : '恢复队列'}
            </button>
          )}
          {(!queue.paused || held > 0) && (
            <button className="text-button" disabled={!session || !held || retrying} onClick={() => queue.process()}>
              <Play size={13} /> {queue.paused && waiting + running ? `全部开始（含暂存 ${held} 项）` : held ? `开始暂存 ${held} 项` : '开始队列'}
            </button>
          )}
          <button className="text-button" disabled={!waiting && !running || queue.paused} onClick={() => queue.pause()}>
            <Pause size={13} /> {queue.paused ? retrying ? '仅重试此项，队列已暂停' : activeJob ? '等待当前文件结束' : '已暂停' : '暂停队列'}
          </button>
        </header>
        <div className="sftp-queue-nav">
          <SegmentedControl
            label="传输记录"
            value={tab}
            options={(['queue', 'failed', 'done'] as const).map((value, i) => ({
              value,
              label:
                ['队列', buckets.failed.some(job=>job.state==='review')?'需处理':'失败 / 取消', buckets.done.some(job=>job.notices?.length)?'完成含提醒':'成功'][i] +
                ' (' +
                buckets[value].length +
                ')',
            }))}
            onChange={(value) => {
              setTab(value);
              setPage(0);
            }}
          />
          {tab !== 'queue' && matching.length > 0 && (
            <button
              className="text-button"
              onClick={() => queue.clear(tab === 'done' ? ['done'] : ['failed', 'cancelled', 'review'])}
            >
              清除此栏记录
            </button>
          )}
        </div>
        {matching.length ? (
          <ul ref={jobs} className="sftp-jobs">
            {matching.slice(currentPage * 50, (currentPage + 1) * 50).map((job) => {
              const busy = job.state === 'running',
                percent = job.total ? Math.min(100, Math.floor((job.bytes / job.total) * 100)) : 0;
              return (
                <li key={job.id} tabIndex={-1} data-job={job.id} data-state={job.state}>
                  <div>
                    <strong>
                      {job.side === 'local' ? '上传 ↑' : '下载 ↓'} {job.source.name}
                    </strong>
                    <span>{job.state === 'waiting' && queue.paused ? '等待继续' : status[job.state]}</span>
                    {groups.queue.includes(job.state) ? (
                      <button className="text-button" onClick={() => queue.cancel(job)}>
                        <X size={13} /> 取消
                      </button>
                    ) : (
                      job.state !== 'done' && job.state !== 'review' && (
                        <button
                          className="text-button"
                          disabled={!session || !!activeJob}
                          title={!session ? '请先重新连接' : activeJob ? '请等待当前文件结束' : undefined}
                          onClick={() => {
                            const ref = job.source.preview;
                            if (ref) return setPreview({ session, local: ref.local, remote: ref.remote, retry: job });
                            queue.retry(job);
                            setTab('queue');
                            const position = queue.jobs.filter(j => groups.queue.includes(j.state)).indexOf(job);
                            setPage(Math.floor(Math.max(0, position) / 50));
                            setSeekJob(job.id);
                          }}
                        >
                          {job.source.preview ? '重新预演' : '仅重试此项'}
                        </button>
                      )
                    )}
                  </div>
                  <small title={job.source.path + ' → ' + (job.browserTarget || job.to)}>
                    {job.origin && job.origin + ' · '}{job.source.path} → {job.browserTarget || job.to}
                  </small>
                  {busy && (
                    <>
                      <progress max={100} value={percent} aria-label={job.source.name + '传输进度'} />
                      <small>
                        {percent}% · {formatSize(job.bytes)} / {formatSize(job.total)} · {formatSize(job.speed)}/s
                        {job.speed > 0 &&
                          ' · 剩余约 ' + Math.ceil(Math.max(0, job.total - job.bytes) / job.speed) + ' 秒'}{' '}
                        · {job.count}/{job.files} 个文件 · {job.current}
                        {job.source.kind === 'directory' &&
                          job.fileSize > 0 &&
                          ' · 当前文件 ' + formatSize(job.fileBytes) + ' / ' + formatSize(job.fileSize)}
                      </small>
                    </>
                  )}
                  {job.state === 'done' && (
                    <small>
                      已处理 {job.count} 个文件{job.skipped > 0 && ' · 跳过 ' + job.skipped + ' 项'}
                      {job.browserDownload && ' · ' + job.browserDownload + '，请在下载列表确认保存。'}
                    </small>
                  )}
                  {!!job.notices?.length && <details open={job.state==='review'}>
                    <summary>核对目标与备份 · {job.notices.length} 项</summary>
                    <div className="disclosure-scroll">{job.notices.map((notice,index)=>
                      <p key={index} style={{overflowWrap:'anywhere'}}>{notice.outcome==='needs-review'?'替换结果待核对':'替换已完成'} · {notice.message}
                        <br/>目标文件 {notice.destination}<br/>保留备份 {notice.backupPath}
                        <br/><button className="text-button" type="button" onClick={() => void copyText(notice.backupPath).then(
                          () => setCopyResult({ path: notice.backupPath, message: '备份位置已复制' }),
                          () => setCopyResult({ path: notice.backupPath, message: '请选中上方路径手动复制' }),
                        )}>复制备份位置</button>
                        {!queueOnly && <button type="button" className="text-button" disabled={!session} onClick={() =>
                          setRevision(old => ({...old,remote:old.remote+1}))}>刷新远端目录</button>}
                        {copyResult?.path === notice.backupPath && <span role="status">{copyResult.message}</span>}
                      </p>)}</div>
                  </details>}
                  {job.error && (
                    <small className="pc-error">
                      {job.current} · {job.error}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="lan-note">{tab === 'queue' ? '暂无待传输项目' : '暂无记录'}</p>
        )}
        {matching.length > 50 && (
          <footer>
            <button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
              上一页
            </button>{' '}
            {currentPage + 1} / {Math.ceil(matching.length / 50)}{' '}
            <button disabled={(currentPage + 1) * 50 >= matching.length} onClick={() => setPage(currentPage + 1)}>
              下一页
            </button>
          </footer>
        )}
      </section>
      {preview && !portal && canPreview && preview.session === session && (
        <SftpPreview session={session} local={preview.local} remote={preview.remote}
          only={preview.retry?.source.preview?.relative} close={() => setPreview(undefined)}
          add={entries => {
            if (preview.retry) queue.replacePreview(preview.retry, entries[0]);
            else queue.add('local', entries, preview.local, preview.remote, true);
            setPreview(undefined);
            setTab('queue');
            const pending=queue.jobs.filter(j=>groups.queue.includes(j.state));
            const position=preview.retry?pending.indexOf(preview.retry):pending.length-entries.length;
            setPage(Math.floor(Math.max(0,position)/50));
            setSeekJob(pending[position]?.id);
          }} />
      )}
      {error && !conflict && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
      {conflict && (
        <Modal
          className="sftp-conflict"
          title="目标文件已存在"
          closeLabel="取消传输"
          close={() => {
            const job = queue.jobs.find((j) => j.state === 'running');
            if (job) queue.cancel(job);
            setError('');
          }}
        >
          <div className="sftp-edit-context">
            <span>{activeJob?.side==='remote' ? activeJob.origin || '本机' : '目标'}</span>
            <code>{reviewing?.remote || conflict.target}</code>
          </div>
          <p className="sftp-edit-original">{reviewing?'相对路径':'原文件名'} <bdi>{reviewing?.relative || conflict.name}</bdi></p>
          {reviewing?<p>覆盖会替换目标文件。只对这一项生效，其他文件将分别确认。</p>:<>
            <div className="sftp-new-name">
              <label className="lan-field">另存名称
                <TextInput value={newName} onChange={event=>{setNewName(event.target.value);setError('')}}/>
              </label>
              <button className="secondary-button" disabled={!newName || newName===conflict.name} onClick={()=>{
                try{validName(newName);conflict.resolve({action:'rename',name:newName})}
                catch(error){setError((error as Error).message)}
              }}>改名传输</button>
            </div>
            {error && <p className="pc-error" role="alert">{error}</p>}
            <label className="sftp-batch"><input className="form-check" type="checkbox" checked={applyAll} onChange={event=>setApplyAll(event.target.checked)} />
              跳过或覆盖应用到本任务后续冲突
            </label>
          </>}
          <footer>
            <ModalCancel />
            <button className="secondary-button" onClick={()=>conflict.resolve({action:'skip', all:!reviewing && applyAll})}>跳过</button>
            <button className="pc-danger-button" onClick={()=>conflict.resolve({action:'overwrite',all:!reviewing && applyAll})}>覆盖</button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
