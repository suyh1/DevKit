import { remoteResponse } from './workspace-remote';
import { fileBase64 as base64 } from './file-base64';
import './transfer-tasks.css';
import { TextArea, TextInput } from './TextControl';
import ResultPager from './ResultPager';
import SegmentedControl from './SegmentedControl';
import { useState, useRef, useImperativeHandle, useCallback, useEffect, type Ref, type ReactNode } from 'react';
import { Upload, Send, X, Eye, EyeOff, Undo2, Search } from 'lucide-react';
import { TransferCards, TransferFileGlyph, TransferFileName, ResumeHint, removeDescription, type SendIssue } from './TransferCards';
import { sizeOf, expiryFormat, transferBatch, transferMethodText, type TransferEntry as Entry } from './transfer-presentation';
import TransferInbox from './TransferInbox';
import TransferProgress, { type Reporter } from './TransferProgress';
import { collab, useCollabList, useOperation, type PageProps } from './collab-api';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { useRelatedCreation } from './related-workspaces';
import { browserLimit, DirectSender } from './direct-transfer';
import PublisherPickup from './PublisherPickup';
import { publisherPickups, type PublishedTransfer } from './publisher-pickups';

type Props = PageProps & {
  directory?: string;
  origin?: string;
  quickLink?: boolean;
  actions?: ReactNode;
  addresses?: string[];
  onAddress?: (address: string) => void;
  inviteRef?: Ref<(href: string) => boolean>;
};
export function QuickTransfer({
  active,
  edit,
  directory,
  origin,
  quickLink = false,
  actions,
  addresses,
  onAddress,
  inviteRef,
}: Props) {
  const feed = useCollabList<Entry>('transfer', active);
  const [pickups] = useState(() => publisherPickups(!window.devkitCollab && !quickLink));
  const op = useOperation(),
    upload = useRef<Reporter>(null),
    picker = useRef<HTMLInputElement>(null),
    cancelled = useRef(false);
  const [pane, setPane] = useState<'send' | 'receive'>(() => {
    try {
      if (quickLink && localStorage.getItem('devkit:transfer-pane') === 'send') return 'send';
    } catch { /* Browsing with storage disabled. */ }
    return 'receive';
  });
  const [query, setQuery] = useState('');
  function selectPane(next: 'send' | 'receive') {
    setTogether(false);
    setPane(next);
    if (next === 'receive') show(false);
    if (quickLink) {
      try { localStorage.setItem('devkit:transfer-pane', next); }
      catch { /* This tab still remembers the choice. */ }
    }
  }
  const [together, setTogether] = useState(true);
  const toolbar = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(() => quickLink && window.innerWidth <= 740);
  useEffect(() => {
    const bar = toolbar.current?.closest<HTMLElement>('.collab-page');
    if (!bar) return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width <= (quickLink ? 720 : 640)));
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
  const [fileIssue, setFileIssue] = useState<SendIssue>();
  const [interrupted, setInterrupted] = useState(false);
  const [sending, setSending] = useState(false);
  const [progressSlot, setProgressSlot] = useState<HTMLDivElement | null>(null);
  useBeforeUnload(!!files.length || !!text.trim());
  useEffect(() => {
    if (!edit) cancelled.current = true;
  }, [edit]);
  useEffect(() => {
    if (!files.length && !text.trim()) setInterrupted(false);
  }, [files, text]);
  const [visible, show] = useState(false);
  const [source, setSource] = useState('');
  const [filter, setFilter] = useState('all');
  const [target, setTarget] = useState('');
  const confirm = useConfirmation();
  const textInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!active || ((!together || compact) && pane === 'receive')) show(false);
  }, [active, pane, together, compact]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) show(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  useImperativeHandle(inviteRef, () => (href) => {
    if (!edit || op.busy || files.length || text.trim()) return false;
    setPane('send');
    setDirect(false);
    setText(href);
    requestAnimationFrame(() => textInput.current?.focus());
    return true;
  });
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
  const republished = useRef(new WeakSet<File>());
  const needsPassword = direct || files.some(file => republished.current.has(file));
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
    if (!edit || op.busy || !selected.length) return;
    if (!files.length || fileIssue) setQueuePage(0);
    const failed = fileIssue?.file;
    const index = failed && files[0] === failed
      ? selected.findIndex((item) => item.name === failed.name && item.size === failed.size)
      : -1;
    if (index >= 0 && fileIssue) {
      const replacement = selected[index];
      setFileIssue({ ...fileIssue, file: replacement });
      setFiles([replacement, ...files.slice(1), ...selected.filter((_, i) => i !== index)]);
    } else setFiles((current) => [...current, ...selected]);
  }
  const remove = useCallback(
    async (item: Entry) => {
      const title = item.direct ? '撤回直传' : '从共享收件箱移除';
      if (
        !(await confirm({
          title: title + '？',
          context: '局域网快传',
          detail: (
            <>
              <strong>{removeDescription(item)}</strong>
              <p>
                {item.sender} · {expiryFormat.format(item.expires)} 到期
              </p>
              所有设备都将失去此项的访问入口。{item.direct && '正在进行的直传将中断。'}
            </>
          ),
          confirm: item.direct ? '撤回直传' : '移除',
          cancel: '取消',
        }))
      )
        return;
      setTarget('');
      await op.run(async () => {
        await collab('transfer', 'remove', { id: item.id });
        pickups.forget(item.id);
        if (item.direct) sender.remove(item.id);
        await feed.refresh();
        return item.direct ? '已撤回直传。' : '已从共享收件箱移除。';
      });
    },
    [confirm, pickups, sender, op.run, feed.refresh],
  );

  function send(only?: File) {
    const batch = transferBatch(files, text, direct, only);
    if (!edit || op.busy || !batch.total || (needsPassword && !password.trim())) return;
    setTarget('');
    show(false);
    setQueuePage(0);
    void op.run(async () => {
      cancelled.current = false;
      setSending(true);
      let sent = 0;
      let lastPart: number | undefined;
      const total = batch.total;
      let currentFile: File | undefined;
      setFileIssue(undefined);
      let detail = '';
      try {
        for (const file of batch.files) {
          if (cancelled.current) break;
          currentFile = file;
          lastPart = undefined;
          upload.current?.(`正在发送第 ${sent + 1} / ${total} 项`, true);
          if (direct) {
            if (typeof RTCPeerConnection !== 'function') throw new Error('当前浏览器不支持 WebRTC 直传。');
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
          // Receiving and direct transfers do not need the staging digest worker.
          const { fileDigest, uploadIdentity } = await import('./file-digest');
          if (cancelled.current) break;
          const digest = await fileDigest(
            file,
            (bytes) => upload.current?.('核对源文件 · ' + sizeOf(bytes), bytes === file.size),
            () => cancelled.current,
          );
          if (cancelled.current) break;
          const resume = uploadIdentity(file, digest, hours);
          const published = await collab<PublishedTransfer & { offset?: number; complete?: boolean; binary?: boolean }>(
            'transfer',
            'begin',
            {
              binary: true,
              resumeToken: resume.token,
              sha256: digest,
              rememberPickup: true,
              name: file.name,
              size: file.size,
              hours,
              password,
            },
          );
          const { id } = published;
          lastPart = Date.now();
          if (published.complete) {
            pickups.remember(published);
            resume.clear();
            sent++;
            setFiles((current) => current.slice(1));
            continue;
          }
          for (let offset = published.offset || 0; offset < file.size; offset += 1048576) {
            if (cancelled.current) break;
            upload.current?.(file.name + ' · ' + sizeOf(offset) + ' / ' + sizeOf(file.size), offset === (published.offset || 0));
            const chunk = file.slice(offset, offset + 1048576);
            if (published.binary && !window.devkitCollab) {
              const response = await remoteResponse('api/transfer/part', {
                method: 'POST',
                body: chunk,
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'X-DevKit-Upload': id,
                  'X-DevKit-Offset': String(offset),
                },
              });
              const receipt = await response.json();
              if (receipt.offset !== offset + chunk.size) throw new Error('上传位置已变化，请重新发送。');
            } else {
              const data = published.binary ? new Uint8Array(await chunk.arrayBuffer()) : await base64(chunk);
              if (cancelled.current) break;
              await collab('transfer', 'part', { id, offset, data });
            }
            lastPart = Date.now();
          }
          if (cancelled.current) {
            setQueuePage(0);
            setFileIssue({ file, paused: true, message: '上传已暂停。', until: lastPart + 600000 });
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
        if (batch.sendText && !cancelled.current) {
          upload.current?.('正在发送文字或链接…', true);
          const published = await collab<PublishedTransfer>('transfer', 'send', { text, hours, password, rememberPickup: true });
          pickups.remember(published);
          setText('');
          sent++;
        }
        if (!cancelled.current && sent === quantity) {
          setPassword('');
          setPane('receive');
          if (batch.sendText) {
            if (stagedInvite.current && text === stagedInvite.current && !files.length) finishInvite();
            stagedInvite.current = '';
          }
        }
        if (cancelled.current) detail = '已暂停后续发送。';
        else if (direct) detail = '请保持此页面在线。';
      } catch (failure) {
        const reason = failure instanceof Error ? failure.message : String(failure);
        if (currentFile && !cancelled.current) {
          setQueuePage(0);
          setFileIssue({ file: currentFile, message: reason, until: lastPart && lastPart + 600000 });
        }
        detail = cancelled.current ? '已暂停后续发送。' : currentFile ? `${currentFile.name}：${reason}` : reason;
      } finally {
        if (cancelled.current && sent < batch.files.length) {
          setFileIssue((previous) =>
            previous?.file === files[sent]
              ? previous
              : {
                  file: files[sent],
                  message: '后续发送已暂停。',
                  paused: true,
                  until: files[sent] === currentFile && lastPart ? lastPart + 600000 : undefined,
                },
          );
        }
        upload.current?.('');
        setSending(false);
        setInterrupted(sent < quantity);
        await feed.refresh();
      }
      return `本次${direct ? '已发布直传' : '已暂存'} ${sent} 项，剩余 ${quantity - sent} 项。${detail}`;
    });
  }
  const items = feed.value ?? [];
  const sources = Array.from(
    new Set(
      items
        .filter((item) => item.expires > Date.now())
        .map((item) => item.sender)
        .filter(Boolean),
    ),
  );
  const published = items.filter((item) => item.direct && sender.owns(item.id) && item.expires > Date.now());
  const issue = fileIssue && files.includes(fileIssue.file) ? fileIssue : undefined;
  const showingBoth = edit && together && !compact;
  const selected = showingBoth ? 'both' : edit ? pane : 'receive';
  function switchMode(mode: boolean) {
    if (op.busy || !edit) return;
    setDirect(mode);
    setPane('send');
    show(false);
  }
  const canPublish = !direct || typeof RTCPeerConnection === 'function';
  const large = direct && files.some(file => file.size > browserLimit);
  function stageOriginal(id: string) {
    const file = sender.original(id);
    if (!file || !edit || op.busy) return;
    // Keep both the direct publication and all other drafts untouched. This
    // action does not authorize an upload or recover the original password.
    republished.current.add(file);
    setFiles(current => current.includes(file) ? current : [...current, file]);
    switchMode(false);
    setTarget('');
    void op.run(async () => '已加入暂存待发列表，原直传仍有效。请核对所有待发内容并设置取件密码，再点击发送。');
    requestAnimationFrame(() => picker.current?.previousElementSibling?.scrollIntoView({ block: 'nearest' }));
  }
  const quantity = files.length + Number(!direct && !!text.trim());
  const canSend = edit && canPublish && !op.busy && !!quantity && (!needsPassword || !!password.trim());
  const totalSize = sizeOf(files.reduce((sum, file) => sum + file.size, 0) + (!direct ? new Blob([text]).size : 0));
  const pending = files.length > 0 && (
    <section aria-label="待发送文件" className="transfer-selected">
      {queuePages > 1 && (
        <p className="transfer-page-total">
          本页 {page * pageSize + 1}–{Math.min(files.length, (page + 1) * pageSize)} 项，共 {files.length} 项
        </p>
      )}
      <ResultPager label="待发送文件分页" page={page} pages={queuePages} onPage={setQueuePage} />
      <div className="collab-pending" key={page} tabIndex={files.length > 5 ? 0 : undefined}>
        {files.slice(page * pageSize, (page + 1) * pageSize).map((file, i) => (
          <div key={i}>
            <TransferFileGlyph name={file.name} />
            <TransferFileName name={file.name} />
            <span className="transfer-bytes">{sizeOf(file.size)}</span>
            <button
              disabled={op.busy}
              aria-label={'取消选择 ' + file.name}
              onClick={(e) => {
                const list = e.currentTarget.parentElement?.parentElement;
                if (issue?.file === file) setFileIssue(undefined);
                setFiles((current) => current.filter((_, index) => index !== page * pageSize + i));
                requestAnimationFrame(() => {
                  const rest = list?.querySelectorAll('button');
                  (rest?.[Math.min(i, rest.length - 1)] ?? (picker.current?.previousElementSibling as HTMLElement | null))?.focus();
                });
              }}
            >
              <X size={15} />
            </button>
            {issue?.file === file && !op.busy && (
              <small>
                {issue.message}
                {issue.until && !direct && <ResumeHint until={issue.until} />}
                <button type="button" disabled={!canSend} onClick={() => send(file)}>
                  {issue.paused ? '仅继续此文件' : '仅重试此文件'}
                </button>
              </small>
            )}
          </div>
        ))}
      </div>
    </section>
  );
  return (
    <div className="collab-transfer transfer-tasks" data-together={showingBoth} data-pane={selected} data-edit={edit}>
      {(edit || actions) && (
        <div className="transfer-top">
          {edit && (
            <nav ref={toolbar} className="transfer-switch" aria-label="收发视图">
              <button
                aria-pressed={selected === 'receive'}
                onClick={() => selectPane('receive')}
              >
                收件箱{quickLink && <span className="transfer-total">{feed.value?.length ?? '—'}</span>}
              </button>
              <button
                aria-pressed={selected === 'send'}
                onClick={() => selectPane('send')}
              >
                发送内容
              </button>
              <button hidden={compact} className="transfer-together" aria-pressed={showingBoth} onClick={() => setTogether(true)}>
                同时显示
              </button>
            </nav>
          )}
          {quickLink && selected !== 'send' && <div className="transfer-link-lookup">
            {(sources.length > 1 || source) && (
              <select aria-label="筛选收件来源" value={source} onChange={event => setSource(event.target.value)}>
                <option value="">所有来源</option>
                {source && !sources.includes(source) && <option value={source}>{source}</option>}
                {sources.map(item => <option key={item}>{item}</option>)}
              </select>
            )}
            <label><Search size={15} aria-hidden />
              <TextInput embedded type="search" value={query} aria-label="搜索收件内容" placeholder="搜索收件内容"
                onChange={event => setQuery(event.target.value)} />
            </label>
          </div>}
          {actions}
        </div>
      )}
      {!quickLink && <TransferCards
        origin={origin}
        quickLink={quickLink}
        addresses={addresses}
        onAddress={onAddress}
        direct={direct}
        edit={edit}
        busy={op.busy}
        onMode={switchMode}
        sources={sources}
        source={source}
        onSource={(value) => {
          setSource(value);
          setPane('receive');
        }}
        selected={filter === 'mine'}
        onReceipts={() => {
          setFilter(filter === 'mine' ? 'all' : 'mine');
          setSource('');
          setPane('receive');
        }}
        pending={files.length}
        draft={!!text.trim()}
      />}
      {op.message && !target && (
        <p role="status" className="transfer-operation">
          {op.message}
        </p>
      )}
      {!edit && (files.length > 0 || text.trim()) && (
        <p role="status" className="transfer-operation">发送权限已收回。待发内容保留在当前页面，恢复权限后可继续。</p>
      )}
      {edit && (
        <div className="transfer-outbound">
          <section
            className="collab-compose"
            data-dragging={dragging}
            onDragEnter={(e) => {
              if (!op.busy && e.dataTransfer.types.includes('Files')) setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              choose(Array.from(e.dataTransfer.files));
            }}
            onPaste={(e) => {
              const images = Array.from(e.clipboardData.files);
              if (images.length) {
                e.preventDefault();
                choose(images);
              }
            }}
          >
            <div className="transfer-send-mode">
              <h2 className="section-title">发送内容</h2>
              <SegmentedControl
                label="发送方式"
                value={direct ? 'direct' : 'stored'}
                disabled={op.busy}
                options={[
                  { value: 'direct', label: '在线直传' },
                  { value: 'stored', label: '主机暂存' },
                ]}
                onChange={(value) => switchMode(value === 'direct')}
              />
            </div>
            {direct && <div className="transfer-direct-notice" role="status" data-warning={!canPublish || large || undefined}>
              <span>{!canPublish ? '当前浏览器不支持在线直传。' :
                large ? '已有文件超过 64 MiB。无法选择保存位置的浏览器不能直收这些文件，可用桌面端接收。'
                  : '接收端浏览器若不能选择保存位置，单个直传文件最多 64 MiB。'}</span>
              {(!canPublish || large || issue) && <button type="button" disabled={op.busy} className="text-button"
                onClick={() => switchMode(false)}>改用主机暂存</button>}
            </div>}
            <button
              className="collab-drop"
              disabled={op.busy}
              onClick={() => picker.current?.click()}
              title="可多选文件，也可粘贴截图"
            >
              <Upload size={22} />
              选择或拖入文件
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="选择快传文件"
              onChange={(e) => {
                choose(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
            {files.length <= 5 && pending}
            {!direct && (
              <label className="transfer-note">
                <span>
                  文字或链接 <small>可随文件一起发送</small>
                </span>
                <TextArea
                  ref={textInput}
                  disabled={op.busy}
                  aria-label="待发送内容"
                  maxLength={64000}
                  value={text}
                  rows={2}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="粘贴文字或网址"
                />
              </label>
            )}
            {direct && text.trim() && <small>文字草稿已保留，切回主机暂存可发送。</small>}
            <div className="transfer-options">
              <div className="transfer-password">
                <label>
                  <span>
                    {quickLink ? '本次取件密码' : '取件密码'} <small>{needsPassword ? '必填' : '可选'}</small>
                  </span>
                  <TextInput
                    disabled={op.busy}
                    type={visible ? 'text' : 'password'}
                    required={needsPassword}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsPassword ? '请设置取件密码' : '留空可直接取件'}
                  />
                </label>
                <button
                  type="button"
                  aria-label={visible ? '隐藏取件密码' : '显示取件密码'}
                  aria-pressed={visible}
                  onClick={() => show(!visible)}
                >
                  {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <div className="choice-field">
                <span>有效期</span>
                <SegmentedControl
                  label="有效期"
                  value={String(hours)}
                  disabled={op.busy}
                  options={[
                    { value: '1', label: '1 小时' },
                    { value: '24', label: '24 小时' },
                    { value: '168', label: '7 天' },
                  ]}
                  onChange={(value) => setHours(Number(value))}
                />
              </div>
            </div>
            <small className="transfer-condition">
              {transferMethodText(direct, hours)}
              {password.trim() ? '已设置取件密码。' : direct ? '直传需设置取件密码。'
                : needsPassword ? '重新暂存已发布的直传文件需设置取件密码。' : '未设密码，有收件权限的用户可直接领取。'}
              {direct && issue?.until && '切换为直传会重新发布文件，无法接续暂存进度。'}
            </small>
            <footer className="transfer-controls">
              <p className="send-summary">
                {files.length} 个文件 · {totalSize}
                {!direct && text.trim() ? ' · 1 段文字或链接' : ''}
                {queuePages > 1 && ' · 一次发送所有页'}
              </p>
              <div className="transfer-submit" hidden={sending}>
                <button className="primary-button" disabled={!canSend} onClick={() => send()}>
                  <Send size={15} />
                  {interrupted && quantity
                    ? '继续剩余 ' + quantity + ' 项'
                    : direct
                    ? '发布直传文件（' + files.length + '）'
                    : files.length
                      ? '发送所选内容（' + quantity + '）'
                      : '发送文字或链接'}
                </button>
              </div>
              <div className="transfer-queue" ref={setProgressSlot} />
            </footer>
            {files.length > 5 && pending}
          </section>
          <div className="transfer-queue">
            <TransferProgress
              ref={upload}
              slot={selected === 'receive' ? null : progressSlot}
              onCancel={() => {
                cancelled.current = true;
              }}
            />
          </div>
          {!!published.length && (
            <div className="transfer-published" aria-label="我发布的直传">
              {published.map((item) => {
                const key = active ? pickups.key(item.id) : undefined;
                return (
                  <div key={item.id}>
                    <TransferFileGlyph name={item.name!} />
                    <TransferFileName name={item.name!} />
                    <div className="transfer-published-actions">
                      <button type="button" className="text-button" disabled={op.busy || files.includes(sender.original(item.id)!)}
                        title="仅加入当前待发列表，原直传仍有效，核对后再发送" onClick={() => stageOriginal(item.id)}>
                        加入暂存待发
                      </button>
                      <button className="text-button" disabled={op.busy} onClick={() => void remove(item)}>
                        <Undo2 size={14} />
                        撤回直传
                      </button>
                    </div>
                    {key && <PublisherPickup id={item.id} receipt={key} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      <TransferInbox
        active={active}
        edit={edit}
        directory={directory}
        origin={origin}
        quickLink={quickLink}
        query={query}
        clearQuery={() => setQuery('')}
        sender={sender}
        receiver={receiver}
        op={op}
        feed={feed}
        pickups={pickups}
        source={source}
        filter={filter}
        setFilter={setFilter}
        onRemove={remove}
        visible={selected !== 'send'}
        target={target}
        setTarget={setTarget}
      />
    </div>
  );
}
