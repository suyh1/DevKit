import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import { TextInput } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Download, File as FileIcon, Folder, RefreshCw, Upload, X } from 'lucide-react';
import { downloadSftp, lanRequest, uploadSftp } from './lan-api';
import { transferSummary, useSessionTransfers } from './session-transfers';
import './transfer-review.css';

type Listing = { directory: string; parent: string; truncated: boolean; entries: { name: string; path: string; kind: string; size?: number }[] };
export type PendingFile = { action: 'file-upload'; path: string; file?: File } | { action: 'file-download'; path: string; name: string };
export const queueLimit = 100;

export function appendTransfers(previous: PendingFile[], additions: PendingFile[]) {
  const result = [...previous];
  for (const item of additions) {
    const duplicate = result.some(other => other.path === item.path && (item.action === 'file-download'
      ? other.action === 'file-download'
      : other.action === 'file-upload' && item.file?.name === other.file?.name));
    if (duplicate) throw new Error('已有相同的来源或上传目标。请先移除重复项。');
    if (result.length >= queueLimit) throw new Error(`一次最多安排 ${queueLimit} 个文件。请分批加入。`);
    result.push(item);
  }
  return result;
}

function routeOf(item: PendingFile, portal: boolean) {
  if (item.action === 'file-download') return [item.path, portal ? '浏览器下载位置' : '本机 · 开始时选择保存位置'];
  return [item.file?.name || '本机 · 开始时选取一个文件', item.path];
}

export function TransferReview({ label, queue, portal, busy, remove }: {
  label: string; queue: PendingFile[]; portal: boolean; busy: boolean; remove: (index: number) => void;
}) {
  return <ol className="transfer-review-list">{queue.map((item, index) => {
    const [source, target] = routeOf(item, portal);
    const upload = item.action === 'file-upload';
    return <li key={index}>
      <header>
        <strong>{label} · {upload ? '上传' : '下载'} · {index + 1}/{queue.length}</strong>
        <button type="button" className="icon-button" disabled={busy} aria-label={`移除第 ${index + 1} 项`} onClick={() => remove(index)}><X size={14}/></button>
      </header>
      <div className="transfer-review-route">
        <div><small>来源</small><code>{source}</code></div>
        <div><small>目标</small><code>{target}</code>
        {!upload && !portal && <span>建议文件名 <bdi>{item.name}</bdi></span>}</div>
      </div>
    </li>;
  })}</ol>;
}

export default function SftpPanel({ session, portal,name, label = 'SFTP' }: {name?:string; label?: string; session: string; portal: boolean }) {
  const [listing, setListing] = useState<Listing>(), [directory, setDirectory] = useState('.');
  const files = usePageSlice(listing?.entries ?? [], JSON.stringify([session, listing?.directory]), 50);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [queue, setQueue] = useState<PendingFile[]>([]), [review, setReview] = useState(false);
  const [progress, setProgress] = useState(''), [stopping, setStopping] = useState(false);
  const [completed, setCompleted] = useState<string[]>([]);
  const running = Number(!!progress && queue.length > 0);
  useSessionTransfers(transferSummary(running, queue.length - running, 0, 0));
  const picker = useRef<HTMLInputElement>(null), transferController = useRef<AbortController | null>(null);
  const sequence = useRef(0), paused = useRef(false);
  const source = useRef<HTMLElement | null>(null), reviewButton = useRef<HTMLButtonElement>(null);

  async function list(path: string) {
    const task = sequence.current;
    const result = await lanRequest<Listing>('file-list', { id: session, path });
    if (task !== sequence.current) return;
    setListing(result); setDirectory(result.directory);
  }
  async function run(action: () => Promise<void>) {
    const task = ++sequence.current;
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (failure) {
      if (task === sequence.current) setError((failure as Error).message);
    } finally {
      if (task === sequence.current) { setBusy(false); setProgress(''); setStopping(false); }
    }
  }
  useEffect(() => {
    setQueue([]); setReview(false); setListing(undefined); setDirectory('.'); setCompleted([]);
    void run(() => list('.'));
    return () => {
      sequence.current++;
      paused.current = true;
      transferController.current?.abort();
    };
  }, [session]);

  function stage(items: PendingFile[]) {
    if (!items.length || busy) return;
    setError(''); setNotice('');
    try {
      setQueue(appendTransfers(queue, items));
      setReview(true);
      requestAnimationFrame(() => reviewButton.current?.focus());
    } catch (failure) { setError((failure as Error).message); }
  }

  function closeReview() {
    setReview(false);
    source.current?.focus();
  }

  async function transfer(item: PendingFile) {
    if (!portal) {
      const result = await lanRequest<{ name: string; localPath?:string } | null>(item.action, { id: session, path: item.path });
      if (!result) return '';
      return item.action === 'file-upload' ? `已上传 ${result.name} 至 ${item.path}` : `已下载 ${result.name}${result.localPath?' · '+result.localPath:''}`;
    }
    const controller = new AbortController();
    transferController.current = controller;
    try {
      if (item.action === 'file-download') return await downloadSftp(session, item.path, item.name, controller.signal);
      if (!item.file) throw new Error('请重新选择上传文件。');
      const result = await uploadSftp(session, item.path, item.file, controller.signal);
      return `已上传 ${result.name} 至 ${item.path}`;
    } finally { transferController.current = null; }
  }

  async function send() {
    const task = sequence.current;
    paused.current = false;
    setCompleted([]);
    let uploaded = false;
    const results: string[] = [];
    for (const item of queue) {
      if (task !== sequence.current) return;
      if (paused.current) { setNotice('已暂停，未完成的文件保留在队列中。'); break; }
      setProgress(`${label} 正在传输第 ${results.length + 1} / ${queue.length} 项`);
      const result = await transfer(item);
      if (task !== sequence.current) return;
      if (!result) {
        setNotice('未选择文件或位置，其余项目已保留。');
        requestAnimationFrame(()=>reviewButton.current?.focus());break;
      }
      results.push(result);
      setCompleted([...results]);
      if (item.action === 'file-upload' && item.path === listing?.directory) uploaded = true;
      setQueue(current => current.slice(1));
      setNotice(results.length === 1 ? result : `已完成 ${results.length} 项，最近一项为 ${result}`);
    }
    if (uploaded && listing && task === sequence.current) await list(listing.directory);
    if(task===sequence.current && results.length===queue.length)requestAnimationFrame(()=>source.current?.focus());
  }

  return <aside className="lan-sftp transfer-review" aria-label={label + ' 文件'}>
    <header><h3>{name && name+' · '}{label} 文件</h3>
    {listing && <code className="sftp-upload-to" title={listing.directory}>{listing.directory}</code>}{portal && <input hidden multiple type="file" ref={picker} onChange={event => {
      const input = event.currentTarget, files = Array.from(input.files || []); input.value = '';
      if (listing) stage(files.map(file => ({ action: 'file-upload', path: listing.directory, file })));
    }} />}<button className="secondary-button" disabled={busy || !listing} onClick={event => {
      source.current = event.currentTarget;
      if (portal) picker.current?.click();
      else stage([{action: 'file-upload', path: listing!.directory}]);
    }}><Upload size={14} />上传</button></header>
    <form className="lan-sftp-path" onSubmit={event => { event.preventDefault(); if (!busy) void run(() => list(directory)); }}>
      <button type="button" className="icon-button" aria-label="上级目录" disabled={busy || !listing || listing.directory === listing.parent} onClick={() => void run(() => list(listing!.parent))}><ArrowUp size={15} /></button>
      <TextInput aria-label={label + ' 远程目录'} value={directory} disabled={busy} spellCheck={false} onChange={event => setDirectory(event.target.value)} />
      <button className="icon-button" aria-label="打开或刷新目录" disabled={busy || !directory.trim()}><RefreshCw size={14} /></button>
    </form>
    {!!queue.length && <section aria-label="传输队列">
      <header>
        <button type="button" ref={reviewButton} className="text-button" aria-expanded={review}
          onClick={() => review ? closeReview() : setReview(true)}>{review ? '收起队列' : '核对队列'} · {queue.length} 项</button>
        {progress ? <button type="button" className="secondary-button transfer-pause" disabled={stopping} onClick={() => {
          paused.current = true; setStopping(true);
        }}>{stopping ? '等待当前项完成' : '暂停后续传输'}</button>
          : review && <button className="run-button" disabled={busy} onClick={() => void run(send)}>开始传输 {queue.length} 项</button>}
      </header>
      {review && <TransferReview label={label} portal={portal} queue={queue} busy={busy} remove={index => {
        setQueue(current => current.filter((_,i) => i !== index));
        if (queue.length === 1) closeReview();
      }}/>}
    </section>}
    {busy && <p className="lan-note" role="status">{progress || '正在读取目录…'}</p>}
    {notice && <p className="lan-note" role="status">{notice}</p>}
    {error && <p className="lan-sftp-error" role="alert">{error}</p>}
    {completed.length > 1 && <details><summary>本批已完成 {completed.length} 项</summary>
      <ol className="transfer-review-list">{completed.map((result,index) => <li key={index}>{result}</li>)}</ol>
    </details>}
    <ResultPager page={files.page} pages={files.pages} onPage={files.onPage} label="会话文件分页" jumpLabel="跳转到文件页" />
    <ul key={files.page}>{files.items.map(({ name, path, kind, size }) => <li key={path}>
      {kind === 'directory' ? <button className="text-button" title={name} disabled={busy} onClick={() => void run(() => list(path))}><Folder size={14} /><span>{name}</span></button> :
        <><span className="lan-sftp-entry" title={name}><FileIcon size={14} /><span>{name}</span></span>{kind === 'file' && <button className="icon-button" title={size === undefined ? '加入下载队列' : `${size.toLocaleString()} 字节`} aria-label={`下载 ${name}`} disabled={busy} onClick={event => {
          source.current = event.currentTarget;
          stage([{action: 'file-download', path, name}]);
        }}><Download size={14} /></button>}</>}
    </li>)}</ul>
    {listing?.truncated && <p className="lan-note">显示目录中的前 1000 项。</p>}
    {listing && !listing.entries.length && !busy && <p className="lan-note">此目录为空。</p>}
  </aside>;
}
