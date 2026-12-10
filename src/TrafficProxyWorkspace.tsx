import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Play, Plus, Radio, RefreshCw, Settings, Search, ShieldAlert, Square, Star, Trash2, Workflow } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import ProxySettings from './TrafficProxySettings';
import { Modal, ModalCancel } from './project-components';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { saveText } from './files';
import { JsonViewer } from './JsonViewer';
import { jsonTree } from './result-model';
import { formatJson } from './tools';
import { opsRequest } from './ops-api';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';
import './ops-workspaces.css';

type ProxyConfig = { listenHost: string; port: number; targetOrigin: string; stripPrefix: string };
export type ProxyProfile = { id: string; name: string; config: ProxyConfig; running: boolean; port: number; addresses: string[] };

type ChaosRule = {
  id: string; name: string; enabled: boolean; pathPattern: string; methods: string[];
  rate: number; kind: 'delay' | 'status' | 'throttle' | 'reset' | 'patch-json';
  delayMs: number; jitterMs: number; statusCode: number; responseBody: string;
  throttleKbps: number; jsonPatch: string;
};
type CaptureRow = {
  id: string; startedAt: string; method: string; path: string;
  status: number; durationMs: number; resBytes: number; fault: string; traceIds: string[];
  mark?: { by: string; at: string };
};
type CaptureEntry = CaptureRow & {
  targetUrl: string; statusText: string; reqBytes: number;
  reqHeaders: Record<string, string | string[]>; resHeaders: Record<string, string | string[]>;
  reqBodyNote?: string; resBodyNote?: string; reqBodyIncomplete?: boolean; reqBodyBase64?: string;
  reqBody: string; resBody: string; error: string;
};
export type ProxyState = {
  proxyId: string; proxies: ProxyProfile[];
  running: boolean; listenHost: string; port: number; addresses: string[];
  config: ProxyConfig; rules: ChaosRule[]; captures: CaptureRow[]; markedCaptures: CaptureRow[];
};
type ProxyTab = 'captures' | 'marked' | 'rules';
type CaptureDetailResult = { proxyId: string; id: string } & ({ entry: CaptureEntry } | { error: string });

const captureTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false,
});
const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'connect']);

function filterCaptures(captures: CaptureRow[], query: string, statusGroup: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length && !statusGroup) return captures;
  return captures.filter(capture => {
    if (statusGroup && String(Math.floor(capture.status / 100)) !== statusGroup) return false;
    const method = capture.method.toLowerCase();
    const search = [method, capture.path, capture.status, capture.fault, capture.id, ...capture.traceIds].join(' ').toLowerCase();
    return terms.every(term => {
      if (methods.has(term)) return method === term;
      if (/^[1-5]\d{2}$/.test(term)) return String(capture.status) === term;
      if (term === 'rst') return capture.status === 0;
      return search.includes(term);
    });
  });
}

const faultLabels: Record<ChaosRule['kind'], string> = {
  delay: '延迟抖动',
  status: '自定义状态码',
  throttle: '弱网限速',
  reset: 'TCP 断流',
  'patch-json': 'JSON 响应改写',
};

const emptyRule: ChaosRule = {
  id: '', name: '', enabled: true, pathPattern: '/api/', methods: ['*'], rate: 100,
  kind: 'delay', delayMs: 800, jitterMs: 200, statusCode: 503,
  responseBody: '{"error":"chaos injected"}', throttleKbps: 16, jsonPatch: '{"debugInjected":true}',
};

function CaptureMessage({ capture }: { capture: CaptureEntry }) {
  const [side, setSide] = useState<'request' | 'response'>('response');
  const [raw, setRaw] = useState(false);
  const request = side === 'request';
  const label = request ? '请求' : '响应';
  const headers = Object.entries(request ? capture.reqHeaders : capture.resHeaders);
  const body = request ? capture.reqBody : capture.resBody;
  const note = request ? capture.reqBodyNote : capture.resBodyNote;
  const preview = useMemo(() => {
    if (!body || note) return null;
    try { return { node: jsonTree(body, { length: 65536, nodes: 1200 }) }; }
    catch {
      // Large JSON can still be indented without mounting a control for every field.
      try { return { formatted: formatJson(body, { indent: '2' }) }; }
      catch { return null; }
    }
  }, [body, note]);

  return <>
    <SegmentedControl label="抓包报文" value={side} options={[
      { value: 'response', label: `响应 (${capture.resBytes} B)` },
      { value: 'request', label: `请求 (${capture.reqBytes} B)` },
    ]} onChange={setSide} />
    <details className="traffic-headers">
      <summary>{label}头 ({headers.length})</summary>
      <dl>{headers.map(([name, value]) => <div key={name}>
        <dt>{name}</dt><dd>{Array.isArray(value) ? value.join('\n') : value}</dd>
      </div>)}</dl>
    </details>
    <div className="ops-toolbar">
      <strong>{label}正文{preview && ' · JSON'}</strong>
      {preview?.formatted && <button className="text-button" onClick={() => setRaw(!raw)}>{raw ? '结构化展示' : '查看原文'}</button>}
    </div>
    {note && <small className="traffic-body-note">{note}</small>}
    {!note && body && !preview?.node && /json/i.test(String((request ? capture.reqHeaders : capture.resHeaders)['content-type'])) &&
      <small className="traffic-body-note">{preview?.formatted ? '结构超出字段树预览范围，已显示文本。' : '无法生成字段树，已显示原文。'}</small>}
    {preview?.node ? <JsonViewer key={side} node={preview.node} text={body} />
      : body ? <pre className="ops-pre traffic-body">{raw ? body : preview?.formatted ?? body}</pre>
      : !note && <div className="ops-empty">无{label}正文</div>}
  </>;
}

export default function TrafficProxyWorkspace({ active, canEdit = true, canControl = true }: {
  active: boolean; canEdit?: boolean; canControl?: boolean;
}) {
  const [tab, setTab] = useState<ProxyTab>('captures');
  const [state, setState] = useState<ProxyState | null>(null);
  const [managing, setManaging] = useState(false);
  const proxyId = useRef('');
  const revision = useRef(0);
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState('');
  const [statusGroup, setStatusGroup] = useState('');
  const [detail, setDetail] = useState<CaptureDetailResult | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [editingRule, setEditingRule] = useState<ChaosRule | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const directory = useDirectoryDetail('抓包记录');
  const resetDirectory = directory.reset;
  const confirm = useConfirmation();

  const applyState = useCallback((next: ProxyState) => {
    revision.current++;
    if (next.proxyId !== proxyId.current) {
      setFilter('');
      setStatusGroup('');
      setSelectedId('');
      setEditingRule(null);
      setNotice('');
      resetDirectory();
    }
    proxyId.current = next.proxyId;
    setState(next);
  }, [resetDirectory]);

  const load = useCallback(async (id = proxyId.current, background = false) => {
    const version = ++revision.current;
    if (!background) { setLoading(true); setError(''); }
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'get', { proxyId: id, view: 'list' });
      if (version === revision.current) applyState(next);
    } catch (e) { if (version === revision.current) setError((e as Error).message); }
    finally { if (!background) setLoading(false); }
  }, [applyState]);

  useEffect(() => {
    if (active) void load();
    return () => { revision.current++; };
  }, [active, load]);

  useEffect(() => {
    if (!active || !state?.proxyId || !state.running || loading || busy || managing || editingRule) return;
    let cancelled = false;
    let timer = window.setTimeout(poll, 2500);
    async function poll() {
      await load(proxyId.current, true);
      if (!cancelled) timer = window.setTimeout(poll, 2500);
    }
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [active, state?.proxyId, state?.running, loading, busy, managing, editingRule, load]);

  const currentProxyId = state?.proxyId;
  const captures = state?.captures ?? [];
  const markedCaptures = state?.markedCaptures ?? [];
  const rules = state?.rules ?? [];
  const captureList = tab === 'marked' ? markedCaptures : captures;
  const visibleCaptures = filterCaptures(captureList, filter, statusGroup);
  const selectedRow = selectedId ? visibleCaptures.find(c => c.id === selectedId) : undefined;
  const firstCapture = visibleCaptures[0]?.id;
  useEffect(() => {
    if (firstCapture && !selectedId && tab !== 'rules') setSelectedId(firstCapture);
  }, [firstCapture, selectedId, tab]);
  const detailId = tab === 'rules' ? undefined : selectedRow?.id;
  const currentDetail = detail?.proxyId === currentProxyId && detail?.id === detailId ? detail : null;

  useEffect(() => {
    if (!active || !currentProxyId || !detailId) return;
    let cancelled = false;
    const identity = { proxyId: currentProxyId, id: detailId };
    setDetail(null);
    void opsRequest<CaptureEntry>('traffic-proxy', 'capture-detail', identity)
      .then(entry => { if (!cancelled) setDetail({ ...identity, entry }); })
      .catch((error: Error) => { if (!cancelled) setDetail({ ...identity, error: error.message }); });
    return () => { cancelled = true; };
  }, [active, currentProxyId, detailId, detailRetry]);

  function changeTab(next: ProxyTab) {
    if (tab === next) return;
    setTab(next);
    setSelectedId('');
    resetDirectory();
  }

  async function toggleMark(capture: CaptureRow) {
    if (busy || !currentProxyId) return;
    setBusy(true); setError('');
    try {
      const action = capture.mark ? 'unmark-capture' : 'mark-capture';
      const next = await opsRequest<ProxyState>('traffic-proxy', action, { proxyId: currentProxyId, id: capture.id, view: 'list' });
      applyState(next);
      if (tab === 'marked' && capture.id === selectedId) {
        setSelectedId('');
        directory.returnToList();
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function toggleProxy(start: boolean) {
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', start ? 'start' : 'stop', { proxyId: currentProxyId, view: 'list' });
      applyState(next);
      setNotice(start ? `流量代理已启动（端口 ${next.port}）。` : '流量代理已停止。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function clearCaptures() {
    setBusy(true); setError('');
    try { applyState(await opsRequest<ProxyState>('traffic-proxy', 'clear', { proxyId: currentProxyId, view: 'list' })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveRule() {
    if (!editingRule) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'upsert-rule', { ...editingRule, proxyId: currentProxyId, view: 'list' });
      applyState(next);
      setEditingRule(null);
      setNotice('混沌故障规则已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeRule(rule: ChaosRule) {
    if (!await confirm({ title: `删除混沌规则「${rule.name}」？`, detail: '删除后该路径不再触发此故障注入。', confirm: '删除规则', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'remove-rule', { proxyId: currentProxyId, id: rule.id, view: 'list' });
      applyState(next);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportHar(id?: string) {
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string; count: number }>('traffic-proxy', 'export-har', { id, proxyId: state?.proxyId });
      setNotice(await saveText(res.text, `devkit-traffic-${localFileTimestamp()}.har`));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveToMock(cap: CaptureEntry) {
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await opsRequest<{ name: string }>('traffic-proxy', 'save-to-mock', { proxyId: state?.proxyId, id: cap.id });
      setNotice(`已在接口模拟服务中创建「${saved.name}」。`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function toCurl(cap: CaptureEntry) {
    const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
    const hdrs = Object.entries(cap.reqHeaders || {})
      .filter(([k]) => !['host', 'content-length', 'transfer-encoding'].includes(k.toLowerCase()))
      .map(([k, v]) => `-H ${quote(k + ': ' + v)}`);
    const args = ['curl', '-X', cap.method, quote(cap.targetUrl), ...hdrs];
    if (cap.reqBodyBase64) return `printf %s ${quote(cap.reqBodyBase64)} | base64 -d | ${args.join(' ')} --data-binary @-`;
    if (cap.reqBody) args.push('--data-raw', quote(cap.reqBody));
    return args.join(' ');
  }

  const selected = currentDetail && 'entry' in currentDetail ? currentDetail.entry : undefined;

  return (
    <section className="ops-workspace traffic-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Radio size={20} /></span>
          <div>
            <h1>HTTP 代理与故障注入</h1>
          </div>
        </div>
        <div className="ops-header-actions">
          {state?.proxies.length ? <select className="traffic-switch" aria-label="当前代理" value={state.proxyId}
            disabled={busy || loading} onChange={e => void load(e.target.value)}>
            {state.proxies.map(p => <option key={p.id} value={p.id}>{p.name} · {p.running ? '运行中' : '已停止'}{p.port ? ' :' + p.port : ''}</option>)}
          </select> : null}
          <button className="secondary-button" disabled={!state || busy || loading} onClick={() => setManaging(true)}><Settings size={14} />代理管理</button>
          <button className="secondary-button" onClick={() => void load()} disabled={busy || loading}><RefreshCw size={14} />刷新</button>
          {state?.running && state.addresses.length > 0 && <button className="text-button" title={state.addresses.join(' · ')}
            onClick={() => void copyText(state.addresses[state.addresses.length - 1]).then(() => setNotice('代理接入地址已复制。'))}><Copy size={13} />复制地址</button>}
          {canControl && state?.proxyId && (
            state.running
              ? <MotionButton className="secondary-button" busy={busy} disabled={loading} onClick={() => void toggleProxy(false)}><Square size={14} />停止代理</MotionButton>
              : <MotionButton className="run-button" busy={busy} disabled={loading} onClick={() => void toggleProxy(true)}><Play size={14} />启动代理</MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <SegmentedControl<ProxyTab> label="流量代理视图" value={tab}
        options={[
          { value: 'captures', label: `实时流量 (${captures.length})` },
          { value: 'marked', label: `标记列表 (${markedCaptures.length})` },
          { value: 'rules', label: `混沌故障规则 (${rules.length})` },
        ]} onChange={changeTab} />

      {loading ? <Skeleton kind="list" label="读取代理状态" /> : !state?.proxyId ? (
        <div className="ops-empty">{state ? '暂无代理。' + (canEdit ? '打开「代理管理」即可新增代理。' : '') : '暂时无法读取代理状态。'}</div>
      ) : tab !== 'rules' ? (
        <div className="ops-split" {...directory.split}>
          <aside className="ops-card">
            <div className="ops-toolbar">
              <div className="ops-search traffic-search"><Search size={14} /><input type="search" aria-label="筛选请求" placeholder="如 POST /orders 500 或请求 ID" value={filter}
                onChange={e => { setFilter(e.target.value); setSelectedId(''); }} /></div>
              <select className="traffic-switch" aria-label="状态码范围" value={statusGroup}
                onChange={e => { setStatusGroup(e.target.value); setSelectedId(''); }}>
                <option value="">全部状态</option>
                <option value="1">1xx</option>
                <option value="2">2xx</option>
                <option value="3">3xx</option>
                <option value="4">4xx</option>
                <option value="5">5xx</option>
                <option value="0">RST</option>
              </select>
              {tab === 'captures' && captures.length > 0 && <div className="ops-row-actions">
                <button className="secondary-button" disabled={busy} onClick={() => void exportHar()} title="导出全部实时流量"><Download size={13} />HAR</button>
                {canControl && <button className="text-button" disabled={busy} onClick={() => void clearCaptures()}>清空实时</button>}
              </div>}
              {(filter.trim() || statusGroup) && <small className="traffic-list-count">{visibleCaptures.length} / {captureList.length} 条</small>}
            </div>
            {visibleCaptures.length ? (
              <div key={tab} className="ops-list">
                {visibleCaptures.map((c) => (
                  <div key={c.id} className="traffic-list-row">
                    <button type="button" className="ops-list-item" aria-current={c.id === selectedRow?.id} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(c.id); }}>
                      <div className="ops-list-item-head">
                        <strong title={`${c.method} ${c.path}`}><code>{c.method}</code> {c.path}</strong>
                        <span className="ops-badge" data-tone={c.status >= 500 || c.status === 0 ? 'danger' : c.status >= 400 ? 'warn' : 'ok'}>{c.status || 'RST'}</span>
                      </div>
                      <small><time dateTime={c.startedAt}>{captureTime.format(new Date(c.startedAt))}</time> · {c.durationMs} ms · {c.resBytes} B{c.fault ? ` · ${c.fault}` : ''}</small>
                    </button>
                    {canEdit ? <button type="button" className="secondary-button traffic-mark-button" aria-disabled={busy}
                      aria-label={c.mark ? '取消标记' : '标记请求'} title={c.mark ? `取消 ${c.mark.by} 的标记` : '加入共享标记列表'}
                      onClick={() => void toggleMark(c)}><Star size={15} fill={c.mark ? 'currentColor' : 'none'} /></button>
                      : c.mark && <span className="traffic-mark-icon" title={`${c.mark.by} 已标记`}><Star size={15} fill="currentColor" aria-label="已标记" role="img" /></span>}
                  </div>
                ))}
              </div>
            ) : <div className="ops-empty">{captureList.length ? '没有符合筛选条件的请求。' : tab === 'marked'
              ? '暂无共享标记。标记实时流量中的请求后，同事可在这里查看。'
              : '暂无抓包。将请求发往已启动代理的接入地址即可查看。'}</div>}
          </aside>

          <div className="ops-card traffic-detail">
            {directory.back}
            {!selectedRow ? <div className="ops-empty">{selectedId ? '这条请求已移出当前列表，请重新选择。' : '选择一条抓包记录查看请求和响应。'}</div> : (
              <>
                <div className="ops-toolbar">
                  <div>
                    <strong><code>{selectedRow.method}</code> {selectedRow.path}</strong>{' '}
                    <span className="ops-badge" data-tone={selectedRow.status >= 400 || !selectedRow.status ? 'danger' : 'ok'}>{selectedRow.status || 'TCP_RESET'}</span>{' '}
                    <span className="ops-badge">{selectedRow.durationMs} ms</span>
                    {selectedRow.fault && <span className="ops-badge" data-tone="warn"><ShieldAlert size={12} />{selectedRow.fault}</span>}
                  </div>
                  <div className="ops-row-actions">
                    {canEdit && <button type="button" className="secondary-button" aria-disabled={busy} onClick={() => void toggleMark(selectedRow)}>
                      <Star size={14} fill={selectedRow.mark ? 'currentColor' : 'none'} />{selectedRow.mark ? '取消标记' : '标记请求'}
                    </button>}
                    <button className="secondary-button" onClick={() => void copyText(selectedRow.id).then(() => setNotice('抓包 ID 已复制。'))}><Copy size={13} />复制抓包 ID</button>
                    {selected && <button className="secondary-button" disabled={selected.reqBodyIncomplete} title={selected.reqBodyIncomplete ? '请求正文超出采集范围' : undefined} onClick={() => void copyText(toCurl(selected)).then(() => setNotice('cURL 已复制。'))}><Copy size={13} />复制 cURL</button>}
                    <button className="secondary-button" disabled={busy} onClick={() => void exportHar(selectedRow.id)}><Download size={13} />导出 HAR</button>
                    {canEdit && selected && <button className="run-button" disabled={busy || !!selected.resBodyNote} title={selected.resBodyNote} onClick={() => void saveToMock(selected)}><Workflow size={13} />一键转存 Mock</button>}
                  </div>
                </div>
                <small className="traffic-body-note">
                  抓包时间 {new Date(selectedRow.startedAt).toLocaleDateString('zh-CN')} {captureTime.format(new Date(selectedRow.startedAt))}
                  {selectedRow.mark && ` · ${selectedRow.mark.by} 于 ${new Date(selectedRow.mark.at).toLocaleString('zh-CN', { hour12: false })} 标记`}
                  {selected && ` · 上游 ${selected.targetUrl}`}
                </small>
                {selected ? <>
                  {selected.error && <div className="ops-banner-note" data-tone="error">{selected.error}</div>}
                  <CaptureMessage key={selected.id} capture={selected} />
                </> : currentDetail && 'error' in currentDetail ? (
                  <div className="ops-banner-note" data-tone="error" role="alert">{currentDetail.error}
                    <button className="secondary-button" onClick={() => setDetailRetry(value => value + 1)}>重试</button>
                  </div>
                ) : <Skeleton kind="list" label="读取请求和响应" />}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="ops-card">
          <div className="ops-toolbar">
            <strong>按路径注入弱网延迟、随机 5xx、TCP 断流或热改写 JSON 响应</strong>
            {canEdit && <MotionButton className="run-button" onClick={() => setEditingRule({ ...emptyRule })}><Plus size={14} />新增混沌规则</MotionButton>}
          </div>
          {rules.length ? (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead><tr><th>规则名称</th><th>匹配路径</th><th>故障类型</th><th>命中率</th><th>状态</th><th>操作</th></tr></thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.name}</strong></td>
                      <td><code>{r.pathPattern || '*'}</code></td>
                      <td><span className="ops-badge" data-tone="warn">{faultLabels[r.kind]}</span></td>
                      <td>{r.rate}%</td>
                      <td><span className="ops-badge" data-tone={r.enabled ? 'ok' : undefined}>{r.enabled ? '生效中' : '已停用'}</span></td>
                      <td>
                        <div className="ops-row-actions">
                          {canEdit && <button className="text-button" onClick={() => setEditingRule({ ...r })}>编辑</button>}
                          {canEdit && <button className="text-button" onClick={() => void removeRule(r)}><Trash2 size={13} />删除</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="ops-empty">暂无混沌故障规则，点击「新增混沌规则」开始模拟弱网与异常。</div>}
        </div>
      )}

      {managing && state && <ProxySettings state={state} canEdit={canEdit} canControl={canControl} close={() => setManaging(false)}
        onSaved={(next, message) => { applyState(next); setManaging(false); setError(''); setNotice(message); }} />}

      {editingRule && (
        <Modal title={editingRule.id ? '编辑混沌故障规则' : '新增混沌故障规则'} closeLabel="关闭" close={() => setEditingRule(null)} draft={editingRule} busy={busy} feedback={error} wide
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} onClick={() => void saveRule()}>保存规则</MotionButton></footer>}>
          <div className="ops-form-grid">
            <label className="ops-field">规则名称<input value={editingRule.name} onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })} placeholder="例如：支付接口随机 503" /></label>
            <label className="ops-field">路径正则或前缀<input value={editingRule.pathPattern} onChange={(e) => setEditingRule({ ...editingRule, pathPattern: e.target.value })} placeholder="/api/pay" /></label>
            <label className="ops-field">故障类型
              <select value={editingRule.kind} onChange={(e) => setEditingRule({ ...editingRule, kind: e.target.value as ChaosRule['kind'] })}>
                <option value="delay">延迟抖动 (ms)</option>
                <option value="status">直接返回指定状态码</option>
                <option value="throttle">弱网限速 (KB/s)</option>
                <option value="reset">TCP Reset 中途断流</option>
                <option value="patch-json">热改写 JSON 响应字段</option>
              </select>
            </label>
            <label className="ops-field">触发概率 (0–100%)<input type="number" min="0" max="100" value={editingRule.rate} onChange={(e) => setEditingRule({ ...editingRule, rate: Number(e.target.value) })} /></label>
            {editingRule.kind === 'delay' && (
              <>
                <label className="ops-field">固定延迟 (ms)<input type="number" min="0" max="30000" value={editingRule.delayMs} onChange={(e) => setEditingRule({ ...editingRule, delayMs: Number(e.target.value) })} /></label>
                <label className="ops-field">随机抖动 (ms)<input type="number" min="0" max="15000" value={editingRule.jitterMs} onChange={(e) => setEditingRule({ ...editingRule, jitterMs: Number(e.target.value) })} /></label>
              </>
            )}
            {editingRule.kind === 'status' && (
              <>
                <label className="ops-field">HTTP 状态码<input type="number" min="200" max="599" value={editingRule.statusCode} onChange={(e) => setEditingRule({ ...editingRule, statusCode: Number(e.target.value) })} /></label>
                <label className="ops-field full">响应正文<textarea value={editingRule.responseBody} onChange={(e) => setEditingRule({ ...editingRule, responseBody: e.target.value })} /></label>
              </>
            )}
            {editingRule.kind === 'throttle' && (
              <label className="ops-field">限速带宽 (KB/s)<input type="number" min="1" max="10000" value={editingRule.throttleKbps} onChange={(e) => setEditingRule({ ...editingRule, throttleKbps: Number(e.target.value) })} /></label>
            )}
            {editingRule.kind === 'patch-json' && (
              <label className="ops-field full">合并到 JSON 响应的对象补丁<textarea value={editingRule.jsonPatch} onChange={(e) => setEditingRule({ ...editingRule, jsonPatch: e.target.value })} placeholder='{"balance":0,"maintenance":true}' /></label>
            )}
            <label className="ops-check-row full"><input type="checkbox" className="form-check" checked={editingRule.enabled} onChange={(e) => setEditingRule({ ...editingRule, enabled: e.target.checked })} /><span>立即启用此规则</span></label>
          </div>
        </Modal>
      )}
    </section>
  );
}
