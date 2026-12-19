import { remoteResponse } from './workspace-remote';
import { fileBase64 as base64 } from './file-base64';
import './transfer-tasks.css';
import FloatingDetails from './FloatingDetails';
import { TextArea, TextInput } from './TextControl';
import { fileDigest, uploadIdentity } from './file-digest';
import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import SegmentedControl from './SegmentedControl';
import { useMemo, memo, useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react';
import { progressReporter } from './transfer-progress';
import {
  Upload,
  Download,
  Inbox,
  Send,
  File,
  Link2,
  AlignLeft,
  LockKeyhole,
  Copy,
  Trash2,
  X,
  Paperclip,
} from 'lucide-react';
import { collab, useCollabList, useOperation, type PageProps } from './collab-api';
import { copyText } from './motion-primitives';
import { useConfirmation } from './Confirmation';
import { RelatedLink, useRelatedCreation } from './related-workspaces';
import { parseWorkspaceLink } from './workspace-links';
import { DirectSender, receiveDirect } from './direct-transfer';
import PublisherPickup from './PublisherPickup';
import { publisherPickups, type PublishedTransfer } from './publisher-pickups';

type Entry = {
  id: string;
  kind: 'file' | 'text' | 'link';
  name?: string;
  text?: string;
  sender: string;
  locked: boolean;
  direct?: boolean;
  size: number;
  expires: number;
};
function sizeOf(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return bytes.toFixed(unit ? 1 : 0) + ' ' + units[unit];
}
function sharedDestination(text: string | undefined, origin: string | undefined) {
  if (!text || !origin) return;
  try {
    const url = new URL(text);
    if (url.origin === new URL(origin).origin && url.pathname === '/' && !url.search && !url.username && !url.password) return parseWorkspaceLink(url.hash);
  } catch { /* Other links can still be copied. */ }
}
type Reporter = ReturnType<typeof progressReporter>;
function TransferProgress({ ref, receive, onCancel }: { ref: Ref<Reporter>; receive?: boolean; onCancel: () => void }) {
  const [value, setValue] = useState('');
  useImperativeHandle(ref, () => progressReporter(setValue), []);
  return value ? <p role="status">{value}{' '}
    <button type="button" onClick={() => {
      setValue(receive ? '正在取消接收…' : '正在暂停上传…');
      onCancel();
    }}>{receive ? '取消接收' : '暂停上传'}</button>
  </p> : null;
}

const expiryFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function QuickTransfer({ active, edit, directory, origin, quickLink = false }: PageProps & { directory?: string; origin?: string; quickLink?: boolean }) {
  const feed = useCollabList<Entry>('transfer', active);
  const [pickups] = useState(() => publisherPickups(!window.devkitCollab && !quickLink));
  const op = useOperation(),
    upload = useRef<Reporter>(null),
    picker = useRef<HTMLInputElement>(null),
    cancelled = useRef(false);
  const [pane, setPane] = useState<'send' | 'receive'>('receive');
  const [together, setTogether] = useState(true);
  const toolbar = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const bar = toolbar.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => setCompact(bar.clientWidth <= 640));
    observer.observe(bar);
    return () => observer.disconnect();
  }, [edit]);
  const [text, setText] = useState(''),
    [hours, setHours] = useState(24);
  useEffect(
    () => () => {
      cancelled.current = true;
    },
    [],
  );
  const [password, setPassword] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [queuePage, setQueuePage] = useState(0);
  const pageSize = 30;
  const queuePages = Math.ceil(files.length / pageSize);
  const page = Math.min(queuePage, Math.max(0, queuePages - 1));
  const [dragging, setDragging] = useState(false);
  const [fileIssue, setFileIssue] = useState<{ file: File; message: string }>();
  const [direct, setDirect] = useState(false);
  const stagedInvite = useRef('');
  const finishInvite = useRelatedCreation('transfer', active && edit && !quickLink && !op.busy, (_from, invite) => {
    if (!invite) return;
    setPane('send');
    if (files.length || text.trim()) {
      void op.run(async () => '快传已有待发送的内容。处理完成后可从邀请入口再次加入链接。');
      return;
    }
    stagedInvite.current = invite;
    setDirect(false);
    setText(invite);
  });
  const [sender] = useState(() => new DirectSender());
  const receiver = useRef<AbortController | null>(null);
  useEffect(() => {
    const protectTransfer = (event: BeforeUnloadEvent) => {
      if (!op.busy && !sender.hasFiles && !receiver.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protectTransfer);
    return () => window.removeEventListener('beforeunload', protectTransfer);
  }, [op.busy, sender]);
  useEffect(() => {
    const close = () => {
      sender.close();
      receiver.current?.abort();
    };
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('pagehide', close);
      close();
    };
  }, [sender]);
  function choose(selected: File[]) {
    if (!edit || op.busy) return;
    if (!files.length || fileIssue) setQueuePage(0);
    setFiles(current => {
      const remaining = [...selected];
      const next = current.map(file => {
        if (fileIssue?.file !== file) return file;
        const index = remaining.findIndex(item => item.name === file.name && item.size === file.size);
        return index < 0 ? file : remaining.splice(index, 1)[0];
      });
      return [...next, ...remaining];
    });
  }
  function send() {
    if (!edit || (!files.length && !text.trim())) return;
    void op.run(async () => {
      cancelled.current = false;
      let sent = 0;
      const total = files.length + Number(!direct && !!text.trim());
      let currentFile: File | undefined;
      setFileIssue(undefined);
      let detail = '';
      try {
        for (const file of files) {
          if (cancelled.current) break;
          currentFile = file;
          upload.current?.(`正在发送第 ${sent + 1} / ${total} 项`, true);
          if (direct) {
            if (typeof RTCPeerConnection === 'undefined') throw new Error('当前浏览器不支持 WebRTC 直传。');
            const published = await collab<PublishedTransfer>('transfer', 'publish', {
              rememberPickup: true,
              name: file.name,
              size: file.size,
              hours,
              password,
            });
            const { id } = published;
            if (cancelled.current) {
              await collab('transfer', 'remove', { id });
              break;
            }
            sender.add(id, file);
            pickups.remember(published);
            setFiles((current) => current.slice(1));
            sent++;
            continue;
          }
          const digest = await fileDigest(file, bytes => upload.current?.('核对源文件 · ' + sizeOf(bytes), bytes === file.size), () => cancelled.current);
          if (cancelled.current) break;
          const resume = uploadIdentity(file, digest, hours);
          const published = await collab<PublishedTransfer & { offset?: number; complete?: boolean; binary?: boolean }>('transfer', 'begin', {
            binary: true, resumeToken: resume.token, sha256: digest,
            rememberPickup: true,
            name: file.name,
            size: file.size,
            hours,
            password,
          });
          const { id } = published;
          if (published.complete) {
            pickups.remember(published); resume.clear(); sent++;
            setFiles(current => current.slice(1));
            continue;
          }
          for (let offset = published.offset || 0; offset < file.size; offset += 1048576) {
            if (cancelled.current) break;
            upload.current?.(file.name + ' · ' + sizeOf(offset) + ' / ' + sizeOf(file.size), offset === (published.offset || 0));
            const chunk = file.slice(offset, offset + 1048576);
            if (published.binary && !window.devkitCollab) {
              const response = await remoteResponse('api/transfer/part', {
                method: 'POST', body: chunk, headers: {
                  'Content-Type': 'application/octet-stream',
                  'X-DevKit-Upload': id, 'X-DevKit-Offset': String(offset),
                },
              });
              const receipt = await response.json();
              if (receipt.offset !== offset + chunk.size) throw new Error('上传位置已变化，请重新发送。');
            } else {
              const data = published.binary ? new Uint8Array(await chunk.arrayBuffer()) : await base64(chunk);
              if (cancelled.current) break;
              await collab('transfer', 'part', { id, offset, data });
            }
          }
          if (cancelled.current) {
            setQueuePage(0);
            setFileIssue({file, message: '已暂停，再次发送可续传。'});
            break;
          }
          upload.current?.(file.name + ' · 正在确认接收…', true);
          const finished = await collab<PublishedTransfer>('transfer', 'finish', { id });
          resume.clear();
          pickups.remember({ ...published, ...finished });
          sent++;
          setFiles((current) => current.slice(1));
        }
        currentFile = undefined;
        if (!direct && !cancelled.current && text.trim()) {
          const published = await collab<PublishedTransfer>('transfer', 'send', { text, hours, password, rememberPickup: true });
          pickups.remember(published);
          setText('');
          sent++;
        }
        if (!cancelled.current) {
          setPassword('');
          setPane('receive');
          if (stagedInvite.current && text === stagedInvite.current && !files.length) finishInvite();
          stagedInvite.current = '';
        }
        if (cancelled.current) detail = '已暂停后续发送。';
        else if (direct) detail = '请保持此页面在线。';
      } catch (failure) {
        const reason = failure instanceof Error ? failure.message : String(failure);
        if (currentFile && !cancelled.current) {
          setQueuePage(0);
          setFileIssue({ file: currentFile, message: reason });
        }
        detail = cancelled.current ? '已暂停后续发送。' : currentFile ? `${currentFile.name}：${reason}` : reason;
      } finally {
        upload.current?.('');
        await feed.refresh();
      }
      return `本次${direct ? '已发布直传' : '已发送'} ${sent} 项，剩余 ${total - sent} 项。${detail}`;
    });
  }
  return (
    <div className="collab-transfer transfer-tasks" data-together={edit && together} data-pane={edit ? pane : 'receive'}>
      {edit && (
        <nav ref={toolbar} className="transfer-switch" aria-label="收发视图">
          <button aria-pressed={(compact || !together) && pane === 'receive'} onClick={() => { setTogether(false); setPane('receive'); }}>
            <Inbox />
            收件箱
          </button>
          <button aria-pressed={(compact || !together) && pane === 'send'} onClick={() => { setTogether(false); setPane('send'); }}>
            <Send />
            发送内容
          </button>
          <button className="transfer-together" aria-pressed={together} onClick={() => setTogether(true)}>同时显示</button>
        </nav>
      )}
      {edit && (
        <section
          className="collab-compose" data-dragging={dragging}
          onDragEnter={e => { if (!op.busy && e.dataTransfer.types.includes('Files')) setDragging(true); }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false); choose(Array.from(e.dataTransfer.files));
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (files.length) {
              e.preventDefault();
              choose(files);
            }
          }}
        >
          <h2 className="section-title">
            <Send />
            发送内容
          </h2>
          <div className="choice-field">
            <span>发送方式</span>
            <SegmentedControl label="发送方式" value={direct ? 'direct' : 'stored'} disabled={op.busy}
              options={[{ value: 'direct', label: '在线直传' }, { value: 'stored', label: '主机暂存' }]} onChange={value => setDirect(value === 'direct')} />
            {!direct && <small>暂存 {hours === 168 ? '7 天' : hours + ' 小时'}。中断后 10 分钟内，在同一标签页用原文件、有效期和密码再次发送即可续传。</small>}
            {direct && <small>文件从你的设备直接发给取件人。请保持页面在线，手机保持亮屏。</small>}
          </div>
          <button className="collab-drop" disabled={op.busy} onClick={() => picker.current?.click()}>
            <span className="transfer-upload-icon">
              <Upload size={25} />
            </span>
            <strong>选择或拖入文件</strong>
            <small>可多选文件，也可粘贴截图</small>
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              choose(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          {!direct && (
            <label className="transfer-note">
              文字或链接
              <TextArea
                disabled={op.busy}
                aria-label="待发送内容"
                maxLength={64000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="粘贴文字或网址，可随文件一起发送"
              />
            </label>
          )}
          <div className="transfer-options">
            <label>
              <span>
                <LockKeyhole size={14} />
                取件密码 <small>{direct ? '必填' : '可选'}</small>
              </span>
              <TextInput
                disabled={op.busy}
                type="password"
                maxLength={128}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={direct ? '为直传设置密码' : '留空可直接取件'}
              />
            </label>
            <div className="choice-field">
              <span>有效期</span>
              <SegmentedControl label="有效期" value={String(hours)} disabled={op.busy}
                options={[{ value: '1', label: '1 小时' }, { value: '24', label: '24 小时' }, { value: '168', label: '7 天' }]} onChange={value => setHours(Number(value))} />
            </div>
          </div>
          <footer className="transfer-controls">
          <div className="transfer-submit">
            <button
              className="primary-button"
              disabled={op.busy || (direct ? !password.trim() || !files.length : !text.trim() && !files.length)}
              onClick={send}
            >
              <Send size={16} />
              {direct
                ? '发布直传文件（' + files.length + '）'
                : files.length
                  ? '发送所选内容（' + (files.length + Number(!!text.trim())) + '）'
                  : '发送文字或链接'}
            </button>
          </div>
          <p className="send-summary">{files.length} 个文件 · {sizeOf(files.reduce((sum,file) => sum + file.size,0) + (!direct ? new Blob([text]).size : 0))}{!direct && text.trim() ? ' · 含文字或链接' : ''} · {direct ? '在线直传' : '主机暂存'}{queuePages > 1 && ' · 一次发送所有页'}</p>
          {fileIssue && files.includes(fileIssue.file) && !op.busy && <small>待发送队列已保留。核对文件、有效期与密码后，再次点击发送即可重试。</small>}
          <TransferProgress ref={upload} onCancel={() => { cancelled.current = true; }} />
          </footer>
          {!!files.length && (
            <section aria-label="待发送文件">
              {queuePages > 1 && <p className="transfer-page-total">本页 {page * pageSize + 1}–{Math.min(files.length, (page + 1) * pageSize)} 项，共 {files.length} 项</p>}
              <ResultPager label="待发送文件分页" page={page} pages={queuePages} onPage={setQueuePage} />
              <div className="collab-pending" key={page}>
                {files.slice(page * pageSize, (page + 1) * pageSize).map((file, i) => (
                  <div key={i}>
                    <span>
                      <Paperclip size={15} /> {file.name} · {sizeOf(file.size)}{fileIssue?.file === file && <small>{fileIssue.message}</small>}
                    </span>
                    <button
                      disabled={op.busy}
                      aria-label={'取消选择 ' + file.name}
                      onClick={() => setFiles((current) => current.filter((_, index) => index !== page * pageSize + i))}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </section>
      )}
      <TransferInbox active={active} edit={edit} directory={directory} origin={origin} quickLink={quickLink}
        sender={sender} receiver={receiver} op={op} feed={feed} pickups={pickups} />
    </div>
  );
}

const TransferInbox = memo(function TransferInbox({
  active, edit, directory, origin, quickLink, sender, receiver, op, feed, pickups,
}: PageProps & {
  directory?: string; origin?: string; quickLink: boolean; sender: DirectSender;
  receiver: RefObject<AbortController | null>; op: ReturnType<typeof useOperation>;
  feed: ReturnType<typeof useCollabList<Entry>>; pickups: ReturnType<typeof publisherPickups>;
}) {
  const confirm = useConfirmation();
  const downloadProgress = useRef<Reporter>(null);
  const [filter, setFilter] = useState('all');
  const [now, setNow] = useState(Date.now);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [pickupId, setPickupId] = useState(''),
    [pickup, setPickup] = useState('');
  const [revealed, setRevealed] = useState<{ id: string; text: string }>();
  const [ready, setReady] = useState<{ id: string; ticket: string }>();
  useEffect(() => {
    if (!active) {
      setReady(undefined);
      setRevealed(undefined);
      setPickupId('');
      setPickup('');
    }
  }, [active]);
  const closePickup = () => {
    setPickupId('');
    setPickup('');
    op.clear();
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!active) return;
    const stamp = Date.now();
    const expiry = feed.value?.reduce((at, item) => item.expires > stamp ? Math.min(item.expires, at) : at, Infinity);
    if (feed.value?.some(item => item.expires > now && item.expires <= stamp)) setNow(stamp);
    const lost = (id: string) => feed.value && !feed.value.some(item => item.id === id && item.expires > stamp);
    if (pickupId && lost(pickupId)) { setPickupId(''); setPickup(''); op.clear(); }
    if (revealed && lost(revealed.id)) setRevealed(undefined);
    if (ready && lost(ready.id)) setReady(undefined);
    const tick = () => setNow(Date.now());
    const timer = expiry && Number.isFinite(expiry) ? setTimeout(tick, Math.max(1, expiry - stamp)) : undefined;
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [active, feed.value, now, pickupId, revealed, ready]);
  async function download(item: Entry, ticket?: string) {
    if (item.expires <= Date.now()) throw new Error('该项已过期，请联系发送方重新发送。');
    if (window.devkitCollab) return collab<string>('transfer', 'save-file', { id: item.id, ticket });
    const url = new URL('api/transfer/download/' + item.id, document.baseURI);
    if (ticket) url.searchParams.set('ticket', ticket);
    const link = document.createElement('a');
    link.href = url.href;
    link.download = item.name!;
    link.click();
    return '已请求下载 ' + item.name + '，可在浏览器下载列表查看进度';
  }
  const storedBytes = feed.value?.reduce(
    (sum, item) => sum + (item.kind === 'file' && !item.direct ? item.size : 0),
    0,
  );
  const entries = useMemo(() => (feed.value || []).filter(row => filter === 'all' || filter === row.kind), [feed.value, filter]);
  const inbox = usePageSlice(entries, filter, 20);
  function forgetPickup() {
    setPickupId(''); setPickup(''); setRevealed(undefined); setReady(undefined);
  }
  return (
      <section className="collab-inbox">
        <div className="collab-bar">
          <h2 className="section-title">
            <Inbox />
            共享收件箱 <span className="collab-count">{feed.value?.length ?? '—'}</span>
          </h2>
          <SegmentedControl label="筛选收件箱" value={filter}
            options={[{ value: 'all', label: '全部类型' }, { value: 'file', label: '文件' }, { value: 'text', label: '文字' }, { value: 'link', label: '链接' }]} onChange={kind => { forgetPickup(); setFilter(kind); }} />
        </div>
        <FloatingDetails className="transfer-storage">
          <summary>主机存储{storedBytes !== undefined && ' · 暂存文件 ' + sizeOf(storedBytes)}</summary>
          {!!storedBytes && <><div className="storage-meter" aria-hidden="true">{feed.value?.filter(item => item.kind === 'file' && !item.direct && item.size).map((item,index) => <i key={item.id} style={{flexGrow:item.size,backgroundColor:`hsl(${(index * 61 + 158) % 360} 45% 45%)`}} />)}</div><ul>{feed.value?.filter(item => item.kind === 'file' && !item.direct).map(item => <li key={item.id}>{item.name} · {sizeOf(item.size)} · {(item.size * 100 / storedBytes).toFixed(1)}%</li>)}</ul></>}
          <p>主机暂存的文件在移除或到期时释放空间。在线直传的文件保留在发送设备，由收件人直接下载。</p>
          <small>
            存放位置{' '}
            <code>
              {directory ? directory + (directory.includes('\\') ? '\\' : '/') : '主机数据目录/'}collaboration
            </code>
          </small>
        </FloatingDetails>
        {!pickupId && op.message && <p role="status">{op.message}</p>}
        {feed.error && <p role="status">{feed.value ? '收件箱刷新失败，显示上次读取的内容。' : '收件箱读取失败。'}{feed.error} <button onClick={() => void feed.refresh()}>重试</button></p>}
        <TransferProgress receive ref={downloadProgress} onCancel={() => receiver.current?.abort()} />
        <ResultPager label="收件箱分页" jumpLabel="跳转到收件箱页" page={inbox.page} pages={inbox.pages}
          onPage={number => { forgetPickup(); inbox.onPage(number); }} />
        {inbox.items.map(item => {
          if (item.expires <= now) return <article className="collab-entry" key={item.id}>
            <div className="entry-glyph"><Inbox /></div>
            <div className="entry-content"><strong>已过期</strong><p>请联系发送方重新发送。</p></div>
          </article>;
          const receipt = active && edit && item.locked ? pickups.key(item.id) : undefined;
          const visibleText = item.locked ? (revealed?.id === item.id ? revealed.text : undefined) : item.text;
          const destination = !quickLink && item.kind === 'link' ? sharedDestination(visibleText, origin) : undefined;
          return <article className="collab-entry" key={item.id}>
            <div className="entry-glyph" aria-hidden="true">
              {item.kind === 'file' ? <File /> : item.kind === 'link' ? <Link2 /> : <AlignLeft />}
            </div>
            <div className="entry-content">
              {item.kind === 'file' ? (
                <strong>{item.name}</strong>
              ) : (
                <pre>
                  {item.locked
                    ? revealed?.id === item.id
                      ? visibleText
                      : '需密码领取的' + (item.kind === 'link' ? '链接' : '文字')
                    : item.text}
                </pre>
              )}
              <div className="entry-meta">
                {item.direct && <strong>在线直传</strong>}
                <span>{item.sender}</span>
                <span>{sizeOf(item.size)}</span>
                <time dateTime={new Date(item.expires).toISOString()} title={new Date(item.expires).toLocaleString()}>
                  {expiryFormat.format(item.expires)}{' '}
                  到期
                </time>
              </div>
            </div>
            <div className="collab-actions">
              {item.direct && ready?.id === item.id ? (
                <button
                  disabled={op.busy}
                  onClick={() =>
                    void op.run(async () => {
                      const controller = new AbortController();
                      receiver.current = controller;
                      try {
                        if (item.expires <= Date.now()) throw new Error('该直传已过期。');
                        return await receiveDirect(item, ready.ticket, controller.signal, text => { if (!controller.signal.aborted) downloadProgress.current?.(text); });
                      } finally {
                        receiver.current = null;
                        setReady(undefined);
                        downloadProgress.current?.('');
                      }
                    })
                  }
                >
                  <Download size={15} />
                  保存直传文件
                </button>
              ) : item.locked && revealed?.id !== item.id ? (
                <button
                  disabled={op.busy}
                  aria-expanded={pickupId === item.id}
                  onClick={event => {
                    trigger.current = event.currentTarget;
                    op.clear();
                    setPickupId(item.id);
                    setPickup('');
                  }}
                >
                  <LockKeyhole size={15} />
                  凭密码取件
                </button>
              ) : item.kind === 'file' ? (
                <button disabled={op.busy} onClick={() => void op.run(() => download(item))}>
                  <Download size={14} />
                  下载
                </button>
              ) : (
                <button
                  disabled={op.busy}
                  onClick={() =>
                    void op.run(async () => {
                      await copyText(item.locked ? revealed!.text : item.text!);
                      return '已复制';
                    })
                  }
                >
                  <Copy size={15} />
                  复制{item.kind === 'link' ? '链接' : '文字'}
                </button>
              )}
              {edit && (!quickLink || sender.owns(item.id)) && (
                <button
                  className="icon-action"
                  title={item.direct ? '撤回直传' : '移除'}
                  aria-label={item.direct ? '撤回直传文件' : '从收件箱移除'}
                  disabled={op.busy}
                  onClick={() =>
                    void op.run(async () => {
                      if (
                        !(await confirm({
                          title: '从共享收件箱移除？',
                          detail: '所有设备都将失去此项的访问入口。',
                          confirm: '移除',
                        }))
                      )
                        return;
                      await collab('transfer', 'remove', { id: item.id });
                      pickups.forget(item.id);
                      if (item.direct) sender.remove(item.id);
                      await feed.refresh();
                    })
                  }
                >
                  <Trash2 size={16} />
                  {item.direct && '撤回'}
                </button>
              )}
            </div>
            {receipt && <PublisherPickup id={item.id} receipt={receipt} />}
            {pickupId === item.id && (
              <form
                className="collab-bar transfer-pickup"
                aria-label="输入取件密码"
                onKeyDown={event => { if (event.key === 'Escape' && !op.busy) { event.preventDefault(); closePickup(); } }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void op.run(async () => {
                    if (item.expires <= Date.now()) throw new Error('该项已过期。');
                    const result = await collab<{ ticket?: string; text?: string }>('transfer', 'unlock', {
                      id: item.id,
                      password: pickup,
                    });
                    setPickup('');
                    setPickupId('');
                    const article = trigger.current?.closest('article');
                    requestAnimationFrame(() => article?.querySelector<HTMLButtonElement>('.collab-actions button')?.focus());
                    if (item.direct && result.ticket) {
                      setReady({ id: item.id, ticket: result.ticket });
                      return '密码正确，请选择保存直传文件。';
                    }
                    if (item.kind === 'file') return download(item, result.ticket);
                    setRevealed({ id: item.id, text: result.text! });
                  });
                }}
              >
                <TextInput
                  autoFocus
                  required
                  type="password"
                  autoComplete="off"
                  aria-label="输入取件密码"
                  placeholder="输入取件密码"
                  maxLength={128}
                  value={pickup}
                  onChange={(e) => setPickup(e.target.value)}
                />
                <button disabled={op.busy}>确认取件</button>
                <button
                  type="button"
                  disabled={op.busy}
                  onClick={closePickup}
                >
                  取消
                </button>
                {op.message && <p role="alert">{op.message}</p>}
              </form>
            )}
            {destination && <RelatedLink {...destination}>打开共享资源</RelatedLink>}
            {revealed?.id === item.id && <button onClick={() => setRevealed(undefined)}>隐藏内容</button>}
          </article>;
        })}
        {!feed.error && !entries.length && (
          <div className="collab-empty">
            <Inbox size={32} />
            <strong>{!feed.value ? '正在读取收件箱…' : filter === 'all' ? '收件箱是空的' : '没有这类内容'}</strong>
            {feed.value && filter === 'all' && <p>已发送的文件、文字和链接会出现在这里。</p>}
          </div>
        )}
      </section>
  );
});
