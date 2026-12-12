import { useEffect, useRef, useState } from 'react';
import { Network, RefreshCw, Unplug } from 'lucide-react';
import { normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { LibraryProblems, useLibraryPackages } from './OfflinePluginLibrary';
import type { LanScan, OfficialPlugin, PluginIntent } from './official-plugins';

const remembered = 'devkit:plugin-library-address';
const empty: LanScan = { address: '', packages: [] };
function lastAddress() {
  try { return normalizePluginLibraryAddress(localStorage.getItem(remembered)) || ''; }
  catch { return ''; }
}

export function useLanLibrary(active: boolean, registered: OfficialPlugin[], intent?: PluginIntent, installing = false) {
  const [input, setInput] = useState(lastAddress);
  const [scan, setScan] = useState<LanScan>(empty);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const requested = useRef(false);
  function release() {
    ++generation.current;
    if (requested.current) void window.devkitPlugins?.request('lan-disconnect').catch(() => {});
    requested.current = false;
  }
  function disconnect() {
    release();
    setScan(empty);
    setError('');
    setLoading(false);
  }
  // A running batch owns the verified LAN selection even while the page is hidden.
  useEffect(() => {
    if (installing) return;
    if (!active) disconnect();
    else if (intent?.address && intent.address !== scan.address && intent.address !== input) {
      disconnect();
      setInput(intent.address);
    }
  }, [active, intent, installing]);
  useEffect(() => release, []);

  // A restored address or a suggestion from the overview is only a draft.
  // Never fetch it on page entry, on focus or after switching sources.
  async function connect() {
    const bridge = window.devkitPlugins;
    if (!active || !bridge || loading) return false;
    const address = normalizePluginLibraryAddress(input);
    if (!address) {
      setError('请输入私网 IPv4 地址和端口，例如 192.168.1.10:48731。本机测试可用 127.0.0.1。');
      return false;
    }
    const request = ++generation.current;
    requested.current = true;
    setLoading(true);
    setError('');
    try {
      const result = await bridge.request('lan-scan', { address });
      if (request !== generation.current) return false;
      setScan(result);
      setInput(result.address);
      try { localStorage.setItem(remembered, result.address); } catch { /* Optional on this device. */ }
      return true;
    } catch (failure) {
      if (request !== generation.current) return false;
      setScan(empty);
      setError((failure as Error).message || '连接失败，请确认对方已开启共享并检查地址和端口。');
      return false;
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }
  function edit(value: string) {
    if (!value) {
      try { localStorage.removeItem(remembered); } catch { /* No stored address. */ }
    }
    setInput(value);
    setError('');
  }
  return { ...useLibraryPackages(scan.packages, registered), input, edit, address: scan.address,
    warning: scan.warning, error, loading, connect, disconnect };
}

type Library = ReturnType<typeof useLanLibrary>;
export function LanSource({ library, locked, onConnect, onDisconnect }: {
  library: Library; locked: boolean; onConnect: () => void; onDisconnect: () => void;
}) {
  const { input, edit, address, loading, error } = library;
  return <form className="plugin-lan-source" aria-label="局域网插件库" noValidate
    onSubmit={event => { event.preventDefault(); if (!locked && !loading) onConnect(); }}>
    <Network size={17} aria-hidden="true" />
    {address ? <code data-lan="connected">{address}</code> :
      <input type="text" inputMode="url" aria-label="插件库共享地址" data-lan="address" placeholder="http://192.168.1.10:48731"
        value={input} disabled={locked || loading} autoComplete="off" spellCheck={false} onChange={e => edit(e.target.value)} />}
    <div className="official-plugin-actions">
      {address || loading ? <>
        {address && <button type="submit" className="secondary-button" data-lan="refresh" disabled={locked || loading}>
          <RefreshCw size={15}/>{loading ? '正在刷新…' : '刷新'}
        </button>}
        <button type="button" className="text-button" data-lan="disconnect" disabled={locked} onClick={onDisconnect}>
          <Unplug size={15}/>{address ? '断开' : '取消连接'}
        </button>
      </> : <button type="submit" className="run-button" data-lan={error ? 'retry' : 'connect'} disabled={locked || !input.trim()}>{error ? '重试' : '连接'}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function LanNotices({ library, missing, openCatalog }: {
  library: Library; missing?: string; openCatalog: () => void;
}) {
  const { address, warning, problems, plugins } = library;
  if (!address) return <div className="offline-help">
    <h2>{missing ? '连接共享库，查找「' + missing + '」' : '从局域网安装官方插件'}</h2>
    <p>在另一台设备的「官方插件 → 离线安装」中选择文件夹，点击「共享此库」。将共享地址粘贴到上方，或输入私网 IP 和端口，例如 <code>192.168.1.10:48731</code>。</p>
    <p>仅连接可信设备。DevKit 会校验官方签名和插件包，记住上次连接成功的地址。再次打开时需要手动连接，清空输入框可忘记地址。</p>
  </div>;
  return <>
    {warning && <p role="alert">{warning}</p>}
    <LibraryProblems problems={problems} />
    {missing ? <p role="status">此共享库没有可用的「{missing}」。请让对方添加并刷新共享，再刷新此页，或<button className="text-button" onClick={openCatalog}>前往在线安装</button>。</p>
      : !plugins.length && <p>此共享库没有适用于本机的插件包。请让对方添加插件并刷新共享，再刷新此页。</p>}
  </>;
}
