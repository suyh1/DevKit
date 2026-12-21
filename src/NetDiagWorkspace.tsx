import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import PathSummary from './PathSummary';
import { useDirectoryDetail } from './useDirectoryDetail';
import { useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Plus, Radar, RefreshCw, Save, Search, Skull, Trash2 } from 'lucide-react';
import ChangePreview from './ChangePreview';
import { Modal } from './project-components';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { opsRequest } from './ops-api';
import { parseWorkspaceLink } from './workspace-link-format';
import { isOpsDesktop } from './ops-api';
import { useInputSeed, type InputSeed } from './useInputSeed';
import './ops-workspaces.css';
import './operation-views.css';

type HostProfile = { id: string; name: string; enabled: boolean; content: string; updatedAt: string };
type HostsPreview = { current: string; merged: string; hostsPath: string; names: string[] };
type PortRow = { protocol: string; address: string; port: number; pid: number; process: string };

export default function NetDiagWorkspace({ active, seed, canEdit = true, canControl = true }: { active: boolean; seed?: InputSeed; canEdit?: boolean; canControl?: boolean }) {
  const confirm = useConfirmation();
  const [collapsed, collapse] = useState(false);
  const [tab, setTab] = useState<'hosts' | 'ports'>('hosts');
  const [hostsPath, setHostsPath] = useState('');
  const [systemHosts, setSystemHosts] = useState('');
  const [profiles, setProfiles] = useState<HostProfile[]>([]);
  const [ports, setPorts] = useState<PortRow[]>([]);
  const directory = useDirectoryDetail('方案列表');
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<HostProfile | null>(null);
  const [sampledAt, setSampledAt] = useState('');
  const [preview, setPreview] = useState<HostsPreview | null>(null);
  const [portFilter, setPortFilter] = useState('');
  const [exactPort, setExactPort] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inFlight.current?.abort();
    const request = new AbortController();
    inFlight.current = request;
    setLoading(true);
    try {
      const data = await opsRequest<{ hostsPath: string; systemHosts: string; profiles: HostProfile[]; ports: PortRow[] }>(
        'net-diag', 'get', { section: tab }, request.signal);
      if (request.signal.aborted) return;
      if (tab === 'hosts') {
        setHostsPath(data.hostsPath);
        setSystemHosts(data.systemHosts);
        setProfiles(data.profiles);
        setSelectedId(prev => {
          if (!prev && draftRef.current?.id === '') return '';
          return prev && data.profiles.some(p => p.id === prev) ? prev : data.profiles[0]?.id || '';
        });
      } else {
        setPorts(data.ports);
        setSampledAt(new Date().toLocaleTimeString());
      }
      setError('');
    } catch (e) { if (!request.signal.aborted) setError((e as Error).message); }
    finally { if (!request.signal.aborted) setLoading(false); }
  }, [tab]);

  useEffect(() => {
    if (active) void load();
    return () => inFlight.current?.abort();
  }, [active, load]);
  useEffect(() => {
    if (!active) return;
    function followPortLink() {
      const link = parseWorkspaceLink(location.hash);
      const target = link?.page === 'net-diag' && /^ports(?::(\d{1,5}))?$/.exec(link.id ?? '');
      if (!target) return;
      const port = Number(target[1]);
      const valid = port > 0 && port <= 65535;
      setExactPort(valid ? port : undefined);
      setPortFilter(valid ? String(port) : '');
      setTab('ports');
    }
    followPortLink();
    window.addEventListener('hashchange', followPortLink);
    return () => window.removeEventListener('hashchange', followPortLink);
  }, [active]);

  const current = profiles.find((p) => p.id === selectedId);
  const dirty = !!draft && (!current || draft.name !== current.name || draft.content !== current.content || draft.enabled !== current.enabled);
  useBeforeUnload(canEdit && dirty);
  const allowSwitch = () => !dirty || confirm({
    title: '放弃 Hosts 方案草稿？', detail: '当前方案有未保存的更改。', confirm: '放弃并继续', cancel: '返回编辑',
  });
  useEffect(() => {
    setDraft((previous) => {
      if (!current) return previous?.id ? null : previous;
      if (previous?.id === current.id) return previous;
      return { ...current };
    });
  }, [current]);
  useInputSeed(active && canEdit && !loading, seed, text => {
    void Promise.resolve(allowSwitch()).then(allow => {
      if (!allow) return;
      setTab('hosts');
    setSelectedId('');
    setDraft({ id: '', name: '从总览带入', enabled: false, content: text, updatedAt: '' });
    });
  });

  async function removeProfile(profile: HostProfile) {
    if (!await confirm({ title: `删除 Hosts 方案「${profile.name}」？`, detail: '将从 DevKit 移除此方案配置，系统当前 hosts 文件保持不变直到重新应用。', confirm: '删除方案', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const data = await opsRequest<{ profiles: HostProfile[] }>('net-diag', 'remove-profile', { id: profile.id });
      setProfiles(data.profiles);
      const next = data.profiles[0] || null;
      setSelectedId(next?.id ?? '');
      setDraft(next ? { ...next } : null);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function saveProfile(item = draft, toggleOnly = false) {
    if (!item) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ profiles: HostProfile[] }>('net-diag', 'save-profile', item);
      setProfiles(res.profiles);
      if (toggleOnly) {
        setDraft((prev) => (prev && prev.id === item.id ? { ...prev, enabled: item.enabled } : prev));
      } else {
        const saved = res.profiles.find((p) => p.id === (item.id || res.profiles[0]?.id)) || res.profiles[0];
        if (saved) { setSelectedId(saved.id); setDraft({ ...saved }); }
      }
      setNotice('Hosts 方案已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function previewHosts() {
    setBusy(true); setError('');
    try { setPreview(await opsRequest<HostsPreview>('net-diag', 'preview-hosts')); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function applyHosts() {
    if (!preview) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ systemHosts: string }>('net-diag', 'apply-hosts', { expected: preview.merged, before: preview.current });
      setPreview(null);
      setSystemHosts(res.systemHosts);
      setNotice(`已自动备份原文件并应用已启用的 Hosts 方案至 ${hostsPath}`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function killPort(row: PortRow) {
    const ok = await confirm({
      title: `终止 ${row.process || '进程'}（PID ${row.pid}，端口 ${row.port}）？`,
      detail: `将在 ${isOpsDesktop() ? '桌面本机' : location.host} 核对 ${row.protocol} ${row.address} 端口 ${row.port} 后请求停止 PID ${row.pid}（${row.process || '未知进程'}）。该进程的连接可能中断。`,
      confirm: '终止进程',
      context: 'Hosts 与端口进程管理',
    });
    if (!ok) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ ports: PortRow[]; exited: boolean }>('net-diag', 'kill-port', row);
      setPorts(res.ports);
      setSampledAt(new Date().toLocaleTimeString());
      setNotice(res.exited ? `PID ${row.pid} 已退出。` : `已请求终止 PID ${row.pid}，进程仍未退出。`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const ruleCounts = useMemo(() => new Map(profiles.map(p => [p.id, p.content.split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).length])), [profiles]);
  const portIndex = useMemo(() => {
    const byPort = new Map<number, PortRow[]>();
    const entries = ports.map(row => {
      const group = byPort.get(row.port) ?? [];
      group.push(row);
      byPort.set(row.port, group);
      return { row, text: [row.port, row.pid, row.process, row.address, row.protocol].join(' ').toLowerCase() };
    });
    return { byPort, entries };
  }, [ports]);
  const visiblePorts = useMemo(() => {
    if (exactPort !== undefined) return portIndex.byPort.get(exactPort) ?? [];
    const term = portFilter.trim().toLowerCase();
    return portIndex.entries.filter(entry => entry.text.includes(term)).map(entry => entry.row);
  }, [portIndex, portFilter, exactPort]);
  const results = usePageSlice(visiblePorts, JSON.stringify([exactPort, portFilter]), 30);

  return (
    <section className="ops-workspace network-operations">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Radar size={20} /></span>
          <div>
            <h1>Hosts 与端口进程管理</h1>
            <p>{tab === 'hosts' ? '管理 Hosts 方案，写入前可预览变更。' : '查看本机监听端口及占用进程。'}</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新状态</button>
          {tab === 'hosts' && canEdit && (
            <MotionButton className="secondary-button" onClick={async (event) => {
              const button = event.currentTarget;
              if (!await allowSwitch()) return;
              directory.open(button);
              setSelectedId('');
              setDraft({ id: '', name: '', enabled: true, content: '127.0.0.1 api.dev.local\n127.0.0.1 admin.dev.local', updatedAt: '' });
            }}><Plus size={14} />新建 Hosts 方案</MotionButton>
          )}
          {tab === 'hosts' && canControl && (
            <MotionButton className="run-button" busy={busy} onClick={() => void previewHosts()}><Check size={14} />预览系统 Hosts 变更</MotionButton>
          )}
        </div>
      </header>

      {preview && <Modal title="核对系统 Hosts 变更" closeLabel="关闭变更预览" close={() => setPreview(null)} busy={busy}
        footer={<footer><button className="text-button" onClick={() => setPreview(null)}>取消</button>
          <MotionButton className="run-button" busy={busy} disabled={preview.current === preview.merged}
            onClick={() => void applyHosts()}>备份并写入系统</MotionButton></footer>}>
        <p className="network-preview-host">{isOpsDesktop() ? '本机' : window.location.hostname} · <code>{preview.hostsPath}</code></p>
        <button className="secondary-button" onClick={() => void copyText(preview.merged).then(() => setNotice('已复制合并后的 Hosts 内容。'), failure => setError(failure.message))}><Copy size={14} />复制合并内容</button>
        <p>已启用 {preview.names.length} 个方案{preview.names.length > 0 && ' · ' + preview.names.join('、')}。写入前会备份当前文件。</p>
        <ChangePreview before={preview.current} after={preview.merged} />
        {error && <p role="alert">{error}</p>}
      </Modal>}
      {error && !preview && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <SegmentedControl label="网络诊断功能" value={tab}
        options={[{ value: 'hosts', label: `Hosts 方案管理 (${profiles.length})` }, { value: 'ports', label: sampledAt ? `端口占用排查 (${ports.length})` : '端口占用排查' }]}
        onChange={(v) => setTab(v as 'hosts' | 'ports')} />

      {loading ? <Skeleton kind="list" label={tab === 'hosts' ? '读取系统 Hosts' : '读取监听端口'} /> : tab === 'hosts' ? (
        <div className="ops-split" data-collapsed={collapsed} {...directory.split}>
          <aside className="ops-card">
            <PathSummary label="系统路径" path={hostsPath} />
            {profiles.length ? (
              <div className="ops-list">
                {profiles.map((p) => (
                  <div key={p.id} className="ops-list-item" aria-current={p.id === selectedId} data-enabled={p.enabled}>
                    <div className="ops-list-item-head">
                      <button type="button" className="text-button" onClick={async (event) => {
                        const button = event.currentTarget;
                        if (p.id !== selectedId && !await allowSwitch()) return;
                        directory.open(button); setSelectedId(p.id);
                      }}>{p.name}</button>
                      <label onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                        <input type="checkbox" className="form-check" disabled={!canEdit} checked={p.enabled}
                          onChange={(e) => void saveProfile({ ...p, enabled: e.target.checked }, true)} />
                        {p.enabled ? '启用' : '停用'}
                      </label>
                    </div>
                    <small>{ruleCounts.get(p.id)} 条映射规则</small>
                  </div>
                ))}
              </div>
            ) : <div className="ops-empty">{canEdit ? '暂无 Hosts 方案，可新建域名映射方案。' : '当前没有可查看的 Hosts 方案。'}</div>}
          </aside>
          <div className="ops-card">
            {directory.back}
            <div className="network-title">
              <button className="text-button network-fold" aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>{collapsed?'显示方案列表':'收起方案列表'}</button>
              {draft && <strong>{draft.name || '未命名方案'}{dirty && <span className="network-unsaved"> · 未保存</span>}</strong>}
            </div>
            {draft ? (
              <>
                <div className="ops-form-grid">
                  <label className="ops-field">方案名称<input readOnly={!canEdit} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="例如：测试环境内网域名" /></label>
                  <label className="ops-check-row" style={{ alignSelf: 'end' }}>
                    <input type="checkbox" className="form-check" disabled={!canEdit} checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
                    <span>加入系统应用清单</span>
                  </label>
                </div>
                <label className="ops-field">Hosts 映射规则（每行一条：IP 域名）
                  <textarea style={{ minHeight: 160 }} readOnly={!canEdit} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
                </label>
                {canEdit && (
                  <div className="ops-toolbar">
                    <MotionButton className="run-button" busy={busy} onClick={() => void saveProfile()}><Save size={14} />保存方案</MotionButton>
                    {current && <button className="text-button" disabled={busy} onClick={() => void removeProfile(current)}><Trash2 size={14} />删除方案</button>}
                  </div>
                )}
              </>
            ) : <div className="ops-empty">{canEdit ? '选择已有的 Hosts 方案，或新建方案。' : '可以在此查看系统 Hosts 内容。'}</div>}
            <div className="ops-toolbar">
              <strong>当前系统 Hosts 内容</strong>
              <button className="secondary-button" onClick={() => void copyText(systemHosts).then(() => setNotice('系统 Hosts 已复制。')).catch(e => setError((e as Error).message))}><Copy size={13} />复制</button>
            </div>
            <pre className="ops-pre">{systemHosts || '(空或无读取权限)'}</pre>
          </div>
        </div>
      ) : (
        <div className="ops-card">
          <div className="ops-toolbar">
            <div className="ops-search"><Search size={14} /><input placeholder="按端口号、PID 或进程名搜索（如 8080、node、nginx）…" value={portFilter} onChange={(e) => { setExactPort(undefined); setPortFilter(e.target.value); }} /></div>
            <span className="ops-badge">{window.devkitOps ? '桌面本机' : location.host} · 采样 {sampledAt} · {visiblePorts.length} 个监听端口</span>
          </div>
          <ResultPager label="端口结果分页" jumpLabel="跳转到端口页" page={results.page} pages={results.pages} onPage={results.onPage} />
          {visiblePorts.length ? (
            <div key={results.page} className="ops-table-wrap port-results" tabIndex={0} aria-label="端口与进程查询结果">
              <table className="ops-table">
                <thead><tr><th>端口</th><th>协议</th><th>监听地址</th><th>PID</th><th>进程名</th><th>操作</th></tr></thead>
                <tbody>
                  {results.items.map((row) => (
                    <tr key={`${row.protocol}-${row.address}-${row.port}-${row.pid}`}>
                      <td><strong>{row.port}</strong></td>
                      <td><span className="ops-badge">{row.protocol}</span></td>
                      <td className="port-address"><code>{row.address}</code></td>
                      <td className="port-pid"><code>{row.pid || '-'}</code></td>
                      <td className="port-name">{row.process || '-'}</td>
                      <td className="port-actions">
                        <details>
                          <summary>查看进程</summary>
                          <p>{isOpsDesktop()?'桌面本机':location.host} · {row.protocol} · {row.address} · 端口 {row.port}</p>
                          <strong>{row.process || '进程名未知'} · PID {row.pid || '未知'}</strong>
                          {canControl && row.pid > 4 ? (
                            <button className="text-button" disabled={busy} onClick={() => void killPort(row)}><Skull size={13} />终止进程</button>
                          ) : <p>{canControl?'系统进程或无法获取进程标识。':'终止进程需要运行控制权限。'}</p>}
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !error && <div className="ops-empty">{exactPort === undefined ? '未找到匹配的监听端口。' : `当前未发现监听 ${exactPort} 的进程。`}</div>}
        </div>
      )}
    </section>
  );
}
