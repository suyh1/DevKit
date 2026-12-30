import { useState, useRef, useMemo, useEffect, useLayoutEffect, memo, type RefObject } from 'react';
import { AlignLeft, Copy, Download, Inbox, Link2, LockKeyhole, Trash2, RefreshCw } from 'lucide-react';
import { collab, type useCollabList, type useOperation, type PageProps } from './collab-api';
import { copyText } from './motion-primitives';
import { RelatedLink } from './related-workspaces';
import { parseWorkspaceLink } from './workspace-links';
import { Modal } from './project-components';
import { type DirectSender, receiveDirect, directDestination, directBlocker } from './direct-transfer';
import PublisherPickup from './PublisherPickup';
import type { publisherPickups } from './publisher-pickups';
import { TextInput } from './TextControl';
import { useNarrowWorkspace } from './useNarrowWorkspace';
import { measureDirectoryRoom } from './directory-room';
import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import FloatingDetails from './FloatingDetails';
import { TransferFileGlyph, TransferFileName } from './TransferCards';
import { sizeOf, expiryFormat, transferSource, type TransferEntry as Entry } from './transfer-presentation';
import TransferProgress, { type Reporter } from './TransferProgress';
function sharedDestination(text: string | undefined, origin: string | undefined) {
  if (!text || !origin) return;
  try {
    const url = new URL(text);
    if (url.origin === new URL(origin).origin && url.pathname === '/' && !url.search && !url.username && !url.password)
      return parseWorkspaceLink(url.hash);
  } catch {
    /* Other links can still be copied. */
  }
}
const TransferInbox = memo(function TransferInbox({
  active,
  edit,
  directory,
  origin,
  quickLink,
  sender,
  receiver,
  op,
  feed,
  pickups,
  source,
  query,
  clearQuery,
  filter,
  setFilter,
  onRemove,
  visible,
  target,
  setTarget,
}: PageProps & {
  source: string;
  query: string;
  clearQuery: () => void;
  filter: string;
  setFilter: (value: string) => void;
  onRemove: (item: Entry) => Promise<void>;
  visible: boolean;
  target: string;
  setTarget: (id: string) => void;
  directory?: string;
  origin?: string;
  quickLink: boolean;
  sender: DirectSender;
  receiver: RefObject<AbortController | null>;
  op: ReturnType<typeof useOperation>;
  feed: ReturnType<typeof useCollabList<Entry>>;
  pickups: ReturnType<typeof publisherPickups>;
}) {
  const downloadProgress = useRef<Reporter>(null);
  const [downloading, setDownloading] = useState<Entry>();
  const [progressSlot, setProgressSlot] = useState<HTMLDivElement | null>(null);
  const [saveAs, setSaveAs] = useState('');
  const narrow = useNarrowWorkspace();
  const generation = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [pickupId, setPickupId] = useState(''),
    [pickup, setPickup] = useState('');
  const [revealed, setRevealed] = useState<{ id: string; text: string }>();
  const [ready, setReady] = useState<{ id: string; ticket: string }>();
  useEffect(() => {
    if (!active || !visible) {
      generation.current++;
      setReady(undefined);
      setRevealed(undefined);
      setPickupId('');
      setPickup('');
    }
  }, [active, visible]);
  const closePickup = () => {
    setPickupId('');
    setPickup('');
    op.clear();
    generation.current++;
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!active) return;
    const stamp = Date.now();
    const expiry = feed.value?.reduce((at, item) => (item.expires > stamp ? Math.min(item.expires, at) : at), Infinity);
    if (feed.value?.some((item) => item.expires > now && item.expires <= stamp)) setNow(stamp);
    const lost = (id: string) => feed.value && !feed.value.some((item) => item.id === id && item.expires > stamp);
    if (pickupId && lost(pickupId)) {
      generation.current++;
      setPickupId('');
      setPickup('');
      op.clear();
    }
    if (revealed && lost(revealed.id)) setRevealed(undefined);
    if (ready && lost(ready.id)) setReady(undefined);
    const tick = () => setNow(Date.now());
    const timer = expiry && Number.isFinite(expiry) ? setTimeout(tick, Math.max(1, expiry - stamp)) : undefined;
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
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
    (sum, item) => sum + (item.kind === 'file' && !item.direct && item.expires > now ? item.size : 0),
    0,
  );
  const entries = useMemo(
    () => transferSource(feed.value || [], source, filter, (id) => !!pickups.key(id), query),
    [feed.value, source, filter, pickups, query],
  );
  const inbox = usePageSlice(entries, JSON.stringify([source, filter, query]), 10);
  const [returnTo, setReturnTo] = useState<{ id: string; generation: number }>();
  // The async result can arrive before React has re-enabled the row button.
  // Restore focus after that commit, without taking it from a different task.
  useLayoutEffect(() => {
    if (!returnTo || op.busy) return;
    setReturnTo(undefined);
    if (!active || !visible || returnTo.generation !== generation.current || returnTo.id !== target) return;
    const article = [...(list.current?.querySelectorAll<HTMLElement>('article') || [])].find(
      (row) => row.dataset.id === returnTo.id,
    );
    if (!article || (document.activeElement !== document.body && !article.contains(document.activeElement))) return;
    const control = article.querySelector<HTMLElement>('.transfer-pickup input') ??
      article.querySelector<HTMLElement>('.collab-actions button');
    control?.focus({ preventScroll: true });
  }, [returnTo, op.busy, active, visible, target]);
  function run(item: Entry, job: () => Promise<string | void>) {
    if (op.busy) return;
    setTarget(item.id);
    const origin = { id: item.id, generation: generation.current };
    void op.run(job).then(() => setReturnTo(origin));
  }
  useEffect(() => {
    forgetPickup();
    if (list.current) list.current.scrollTop = 0;
  }, [filter, source, inbox.page, query]);
  function forgetPickup() {
    generation.current++;
    setPickupId('');
    setPickup('');
    setRevealed(undefined);
    setReady(undefined);
  }
  return (
    <section className="collab-inbox" ref={measureDirectoryRoom}>
      <div className="collab-bar">
        <h2 className="section-title" tabIndex={-1}>
          收件 <span className="collab-count">{feed.value ? entries.length : '—'}</span>
        </h2>
        {source && (
          <span className="transfer-source-name" title={source}>
            {source}
          </span>
        )}
        <select aria-label="筛选收件箱" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">全部类型</option>
          <option value="file">文件</option>
          <option value="text">文字</option>
          <option value="link">链接</option>
          {edit && <option value="mine">我的取件密码</option>}
        </select>
        <FloatingDetails className="transfer-storage" panelTitle="主机存储">
          <summary>主机存储</summary>
          <strong>暂存文件合计 {storedBytes === undefined ? '—' : sizeOf(storedBytes)}</strong>
          {!!storedBytes && (
            <>
              <div className="storage-meter" aria-hidden="true">
                {feed.value
                  ?.filter((item) => item.expires > now && item.kind === 'file' && !item.direct && item.size)
                  .map((item, index) => (
                    <i key={item.id} style={{ flexGrow: item.size, backgroundColor: `hsl(${(index * 61 + 158) % 360} 45% 45%)` }} />
                  ))}
              </div>
              <ul>
                {feed.value
                  ?.filter((item) => item.expires > now && item.kind === 'file' && !item.direct)
                  .map((item) => (
                    <li key={item.id}>
                      {item.name} · {sizeOf(item.size)} · {((item.size * 100) / storedBytes).toFixed(1)}%
                    </li>
                  ))}
              </ul>
            </>
          )}
          <p>主机暂存的文件在移除或到期时释放空间。在线直传的文件保留在发送设备，由收件人直接下载。</p>
          {directory && !quickLink && (
            <small>
              存放位置 <code>{directory + (directory.includes('\\') ? '\\' : '/')}collaboration</code>
            </small>
          )}
        </FloatingDetails>
        <button type="button" className="icon-button" aria-label="刷新收件箱" onClick={() => void feed.refresh()}>
          <RefreshCw size={14} />
        </button>
      </div>
      {target && op.message && !inbox.items.some((row) => row.id === target) && <p role="status">{op.message}</p>}
      {feed.error && (
        <p role="status">
          {feed.value ? '收件箱刷新失败，显示上次读取的内容。' : '收件箱读取失败。'}
          {feed.error} <button onClick={() => void feed.refresh()}>重试</button>
        </p>
      )}
      <div className="transfer-receiving" hidden={!downloading || !!progressSlot}>
        {downloading && (
          <strong>
            {downloading.name} · {sizeOf(downloading.size)} · {downloading.sender}
            {saveAs && ' → ' + saveAs}
          </strong>
        )}
        <TransferProgress receive slot={progressSlot} ref={downloadProgress} onCancel={() => receiver.current?.abort()} />
      </div>
      <div className="transfer-inbox-rows" ref={list}>
        {inbox.items.map((item) => {
          if (item.expires <= now)
            return (
              <article className="collab-entry" data-id={item.id} key={item.id}>
                <div className="entry-glyph">
                  <Inbox />
                </div>
                <div className="entry-content">
                  <strong>已过期</strong>
                  <p>请联系发送方重新发送。</p>
                </div>
              </article>
            );
          const receipt = visible && active && edit && item.locked ? pickups.key(item.id) : undefined;
          const blocked = item.direct && directBlocker(item.size);
          const visibleText = item.locked ? (revealed?.id === item.id ? revealed.text : undefined) : item.text;
          const removeButton = edit && (!quickLink || sender.owns(item.id)) && (
            <button
              className="icon-action"
              title={item.direct ? '撤回直传' : '移除'}
              aria-label={item.direct ? '撤回直传文件' : '从收件箱移除'}
              disabled={op.busy}
              onClick={(event) => {
                const article = event.currentTarget.closest('article');
                const row = article?.nextElementSibling || article?.previousElementSibling;
                void onRemove(item).then(() => {
                  if (!article?.isConnected)
                    requestAnimationFrame(() => {
                      const next = row?.isConnected ? row.querySelector<HTMLElement>('.collab-actions button') : null;
                      (next ?? list.current?.closest('section')?.querySelector<HTMLElement>('.section-title'))?.focus({
                        preventScroll: true,
                      });
                    });
                });
              }}
            >
              <Trash2 size={16} />
              <span>{item.direct ? '撤回' : '移除'}</span>
            </button>
          );
          const record = (
            <div className="entry-content">
              {item.kind === 'file' ? (
                <strong>
                  <TransferFileName name={item.name!} />
                </strong>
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
                <span className="transfer-bytes" title={item.size + ' 字节'}>
                  {sizeOf(item.size)}
                </span>
                <time dateTime={new Date(item.expires).toISOString()} title={new Date(item.expires).toLocaleString()}>
                  {expiryFormat.format(item.expires)} 到期
                </time>
                <span title={item.sender}>{item.sender}</span>
                {item.kind === 'file' && <span>{item.direct ? '在线直传' : '主机暂存'}</span>}
                {item.kind === 'file' && ['.', '..'].includes(item.name!) && <span>另存为 download</span>}
                {item.direct && !window.devkitCollab && !blocked && <small className="transfer-capability">{directDestination(item.size)}</small>}
              </div>
            </div>
          );
          const pickupForm = pickupId === item.id && (
                <form
                  className="collab-bar transfer-pickup"
                  aria-label="输入取件密码"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !op.busy) {
                      event.preventDefault();
                      closePickup();
                    }
                  }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const current = generation.current;
                    run(item, async () => {
                      if (item.expires <= Date.now()) throw new Error('该项已过期。');
                      const result = await collab<{ ticket?: string; text?: string }>('transfer', 'unlock', {
                        id: item.id,
                        password: pickup,
                      });
                      if (current !== generation.current || item.expires <= Date.now()) return;
                      setPickup('');
                      setPickupId('');
                      if (item.direct && result.ticket) {
                        setReady({ id: item.id, ticket: result.ticket });
                        return '密码正确，请选择保存直传文件。';
                      }
                      if (item.kind === 'file') return download(item, result.ticket);
                      setRevealed({ id: item.id, text: result.text! });
                    });
                  }}
                >
                  {quickLink && <strong className="transfer-pickup-entry">
                    {item.name || (item.kind === 'link' ? '共享链接' : '共享文字')} · {item.sender}
                  </strong>}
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
                  <button type="button" disabled={op.busy} onClick={closePickup}>
                    取消
                  </button>
                  {target === item.id && op.message && <p role="alert">{op.message}</p>}
                </form>
          );
          const destination = !quickLink && item.kind === 'link' ? sharedDestination(visibleText, origin) : undefined;
          return (
            <article className="collab-entry" data-id={item.id} key={item.id}>
              {item.kind === 'file' ? (
                <TransferFileGlyph name={item.name!} />
              ) : (
                <div className="entry-glyph" aria-hidden="true">
                  {item.kind === 'link' ? <Link2 size={17} /> : <AlignLeft size={17} />}
                </div>
              )}
              {narrow && (removeButton || receipt) ? (
                <details className="transfer-item-details">
                  <summary>{record}</summary>
                  <div>
                    {receipt && <PublisherPickup id={item.id} receipt={receipt} />}
                    {removeButton}
                  </div>
                </details>
              ) : (
                record
              )}
              <div className="collab-actions">
                {blocked ? <span className="transfer-unavailable">无法直收</span> : item.direct && ready?.id === item.id ? (
                  <button
                    disabled={op.busy}
                    onClick={() =>
                      run(item, async () => {
                        const controller = new AbortController();
                        receiver.current = controller;
                        setDownloading(item);
                        setSaveAs('');
                        try {
                          if (item.expires <= Date.now()) throw new Error('该直传已过期。');
                          return await receiveDirect(
                            item,
                            ready.ticket,
                            controller.signal,
                            (text) => {
                              if (!controller.signal.aborted) downloadProgress.current?.(text);
                            },
                            setSaveAs,
                          );
                        } catch (failure) {
                          if (controller.signal.aborted) return '已取消直传。可重新凭密码取件。';
                          throw new Error((failure as Error).message + ' 可重新凭密码取件，或请发送方改用主机暂存。');
                        } finally {
                          receiver.current = null;
                          setDownloading(undefined);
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
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      generation.current++;
                      setTarget(item.id);
                      op.clear();
                      setPickupId(item.id);
                      setPickup('');
                    }}
                  >
                    <LockKeyhole size={15} />
                    凭密码取件
                  </button>
                ) : item.kind === 'file' ? (
                  <button disabled={op.busy} onClick={() => run(item, () => download(item))}>
                    <Download size={14} />
                    下载
                  </button>
                ) : (
                  <button
                    disabled={op.busy}
                    onClick={() =>
                      run(item, async () => {
                        await copyText(item.locked ? revealed!.text : item.text!);
                        return '已复制';
                      })
                    }
                  >
                    <Copy size={15} />
                    复制{item.kind === 'link' ? '链接' : '文字'}
                  </button>
                )}
                {!narrow && removeButton}
              </div>
              {quickLink && downloading?.id === item.id && (
                <div className="transfer-receiving" ref={setProgressSlot}>
                  {saveAs && <strong>另存为 {saveAs}</strong>}
                </div>
              )}
              {target === item.id && op.message && pickupId !== item.id && (
                <p className="transfer-outcome" role="status">
                  {op.message}
                </p>
              )}
              {!narrow && receipt && <PublisherPickup id={item.id} receipt={receipt} />}
              {blocked && <p className="transfer-outcome" role="status">{blocked}</p>}
              {!blocked && pickupForm && (quickLink ? (
                <Modal title="凭密码取件" className="transfer-unlock" closeLabel="关闭取件" busy={op.busy} close={closePickup}>
                  {pickupForm}
                </Modal>
              ) : pickupForm)}
              {destination && <RelatedLink {...destination}>打开共享资源</RelatedLink>}
              {revealed?.id === item.id && <button onClick={() => setRevealed(undefined)}>隐藏内容</button>}
            </article>
          );
        })}
      </div>
      {inbox.pages > 1 && (
        <div className="transfer-pager">
          <span>
            第 {inbox.start + 1}–{inbox.start + inbox.items.length} 项，共 {entries.length} 项
          </span>
          <ResultPager
            label="收件箱分页"
            jumpLabel="跳转到收件箱页"
            {...inbox}
            onPage={(number) => {
              forgetPickup();
              inbox.onPage(number);
            }}
          />
        </div>
      )}
      {!feed.error && !entries.length && (
        <div className="collab-empty">
          <Inbox size={32} />
          <strong>
            {!feed.value
              ? '正在读取收件箱…'
              : query.trim() ? '没有匹配的收件'
              : filter === 'mine'
                ? '没有可查看的已发布密码'
                : source
                  ? '该发送者暂无匹配项'
                  : filter === 'all'
                    ? '收件箱是空的'
                    : '没有这类内容'}
          </strong>
          {feed.value && query.trim() && <button type="button" className="text-button" onClick={clearQuery}>清除搜索</button>}
          {feed.value && !query.trim() && filter === 'all' && !source && <p>已发送的文件、文字和链接会出现在这里。</p>}
        </div>
      )}
    </section>
  );
});

export default TransferInbox;
