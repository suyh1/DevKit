import { useEffect, useRef, useState } from 'react';
import { Copy, Radio, RefreshCw, Square } from 'lucide-react';
import { copyText } from './motion-primitives';
import type { PluginIntent, PluginShareStatus } from './official-plugins';
import type { Notify } from './ToastStack';

type ShareRequest = ['share-status' | 'share-refresh' | 'share-stop'] | ['share-start', { host: string; port: number; folder: string }];

// The sidebar and every plugin source control the same host process. Only a
// user action can start it. Reading local status never contacts another host.
export function usePluginShare(active: boolean, notify: Notify) {
  const [status, setStatus] = useState<PluginShareStatus>();
  const [busy, setBusy] = useState<ShareRequest[0]>();
  const [error, setError] = useState('');
  const pending = useRef(false);
  const readAfterAction = useRef(false);
  async function run(...[action, options]: ShareRequest) {
    const bridge = window.devkitPlugins;
    if (!bridge) return;
    if (pending.current) {
      if (action === 'share-status') readAfterAction.current = true;
      return;
    }
    pending.current = true;
    setBusy(action);
    setError('');
    try {
      const next = action === 'share-start' ? await bridge.request(action, options) : await bridge.request(action);
      setStatus(next);
      if (action === 'share-stop') notify('已停止共享插件库。', 'success');
      if (action === 'share-refresh') notify('已刷新共享库，共 ' + next.count + ' 个插件包。', 'success');
      if (action === 'share-start') notify('已开始共享插件库。', 'success');
    } catch (failure) {
      const message = (failure as Error).message || '暂时无法操作插件共享，请重试。';
      setError(message);
      if (action !== 'share-status') notify(message, 'error');
    } finally {
      pending.current = false;
      setBusy(undefined);
      if (readAfterAction.current) {
        readAfterAction.current = false;
        void run('share-status');
      }
    }
  }
  useEffect(() => { if (active || !status) void run('share-status'); }, [active]);
  return { status, busy, error, run };
}

export type PluginShare = ReturnType<typeof usePluginShare>;

export function PluginShareNavigation({ share }: { share: PluginShare }) {
  if (!share.status?.running) return null;
  return <button className="nav-item plugin-share-nav" title="停止共享插件库" data-share="stop-nav"
    disabled={!!share.busy} onClick={() => void share.run('share-stop')}>
    <Square size={16} /><span>停止共享插件库</span><small>{share.status.count} 个</small>
  </button>;
}

export function PluginShareBanner({ share }: { share: PluginShare }) {
  const { status, busy, error } = share;
  const [feedback, setFeedback] = useState('');
  if (!status?.running) return null;
  const address = status.addresses[0];
  const refreshed = status.refreshedAt ? new Date(status.refreshedAt) : null;
  async function copy() {
    try { await copyText(address); setFeedback('已复制共享地址。'); }
    catch { setFeedback('复制失败，请选中地址手动复制。'); }
  }
  return <section className="plugin-share-banner" aria-label="正在共享的插件库">
    <div className="plugin-share-location">
      <span className="plugin-share-state">
        <Radio size={16} aria-hidden="true" />
        <strong data-share="count">{status.needsRefresh ? '正在共享旧版' : '插件库共享中'} · {status.count} 个包</strong>
        {refreshed && Number.isFinite(refreshed.getTime()) && <time dateTime={refreshed.toISOString()}>生效于 {refreshed.toLocaleString()}</time>}
      </span>
      <code data-share="address">{address}</code>
      <button className="text-button" data-share="copy" onClick={() => void copy()}><Copy size={14}/>复制地址</button>
      {status.needsRefresh && <p role="status" data-share="stale">离线库已更新。刷新共享后，其他设备才能看到已校验的新版本。</p>}
    </div>
    <div className="official-plugin-actions">
      <button className="text-button" data-share="refresh" disabled={!!busy} onClick={() => void share.run('share-refresh')}>
        <RefreshCw size={14} />{busy === 'share-refresh' ? '正在刷新…' : '刷新共享'}
      </button>
      <button className="secondary-button" data-share="stop" disabled={!!busy} onClick={() => void share.run('share-stop')}>
        <Square size={13}/>{busy === 'share-stop' ? '正在停止…' : '停止共享'}
      </button>
    </div>
    <details><summary>共享范围</summary><code>{status.folder}</code>
      <p>{status.hosts.find(item => item.address === status.host)?.name || status.host} · {status.host === '127.0.0.1' ? '仅本机可以访问。' : '同一局域网内能访问此地址的设备均可读取已校验的官方插件包和签名清单。'}</p>
      <p>插件库共享独立于工作台共享。更换地址或文件夹前请先停止共享，退出 DevKit 后共享自动停止。</p>
    </details>
    {feedback && <span role="status">{feedback}</span>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function PluginShareSetup({ share, folder, locked, intent }: {
  share: PluginShare; folder: string; locked: boolean; intent?: PluginIntent;
}) {
  const [open, setOpen] = useState(!!intent?.share);
  const [selected, setSelected] = useState('');
  const [port, setPort] = useState('48731');
  const [invalid, setInvalid] = useState(false);
  const hostInput = useRef<HTMLSelectElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  function cancel() {
    setOpen(false);
    setInvalid(false);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }
  const help = useRef<HTMLParagraphElement>(null);
  const focusOnOpen = useRef(true);
  const { status, busy, error } = share;
  const hosts = status?.hosts || [];
  const host = selected ? hosts.find(h => h.address === selected)?.address : (hosts.find(h => h.address !== '127.0.0.1') || hosts[0])?.address;
  useEffect(() => { if (intent?.share) setOpen(true); }, [intent]);
  useEffect(() => {
    if (!open) { focusOnOpen.current = true; return; }
    if (busy || locked) return;
    if (error || invalid) help.current?.scrollIntoView({ block: 'nearest' });
    else if (focusOnOpen.current) {
      hostInput.current?.focus({ preventScroll: true });
      hostInput.current?.form?.scrollIntoView({ block: 'nearest' });
    }
    focusOnOpen.current = false;
  }, [open, busy, locked, error, invalid]);
  function start() {
    if (!host || !folder || locked || busy) return;
    if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) { setInvalid(true); return; }
    void share.run('share-start', { host, port: Number(port), folder });
  }
  if (!folder) return intent?.share ? <p className="plugin-share-hint">请先选择要共享的离线插件文件夹。</p> : null;
  if (!open) return <button className="secondary-button" data-share="open" ref={opener} disabled={locked || !!busy}
    onClick={() => { setOpen(true); void share.run('share-status'); }}><Radio size={15}/>共享此库</button>;
  return <form className="plugin-share-setup" aria-label="共享此库" noValidate
      onKeyDown={event => {
        if (event.key === 'Escape' && busy !== 'share-start') {
          event.stopPropagation();
          // Escape dismisses the address picker before it dismisses this form.
          if (CSS.supports('selector(select:open)') && hostInput.current?.matches(':open')) return;
          event.preventDefault();
          cancel();
        }
      }} onSubmit={event => { event.preventDefault(); start(); }}>
    <p>插件库共享独立于工作台共享。HTTP 只读提供已校验的官方插件包和签名清单。{host === '127.0.0.1'
      ? '仅供本机测试。' : '同网免密可读，仅限可信网络。'}退出 DevKit 后停止。</p>
    <label>本机 IPv4
      <select data-share="host" ref={hostInput} value={host || ''} disabled={!!busy || locked} onChange={e => setSelected(e.target.value)}>
        {!host && <option value="">请选择可用的本机地址</option>}
        {hosts.map(h => <option key={h.address} value={h.address}>{h.address} · {h.address === '127.0.0.1' ? '仅本机测试' : h.name}</option>)}
      </select>
    </label>
    <label>端口<input data-share="port" type="text" inputMode="numeric" value={port} aria-invalid={invalid}
      disabled={!!busy || locked} onChange={e => { setPort(e.target.value); setInvalid(false); }} /></label>
    <div className="official-plugin-actions">
      <button type="button" className="text-button" data-share="cancel" disabled={busy === 'share-start'} onClick={cancel}>取消</button>
      <button className="run-button" data-share="start" disabled={!host || !!busy || locked}>{busy === 'share-start' ? '正在校验…' : '开始共享'}</button>
    </div>
    {invalid ? <p role="alert" ref={help}>请输入 1 至 65535 之间的整数端口。</p>
      : !busy && (error || !host) && <p role="alert" ref={help}>{error || '本机地址已变更，请重新选择。'} <button className="text-button" type="button" onClick={() => void share.run('share-status')}>重新读取地址</button></p>}
  </form>;
}
