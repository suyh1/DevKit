import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Play, Plus, Radio, RefreshCw, Save, Search, ShieldAlert, Square, Trash2, Workflow } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { Modal } from './project-components';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { saveText } from './files';
import { JsonViewer } from './JsonViewer';
import { jsonTree } from './result-model';
import { formatJson } from './tools';
import { opsRequest } from './ops-api';
import './ops-workspaces.css';

type ProxyConfig = { listenHost: string; port: number; targetOrigin: string; stripPrefix: string };
type ChaosRule = {
  id: string; name: string; enabled: boolean; pathPattern: string; methods: string[];
  rate: number; kind: 'delay' | 'status' | 'throttle' | 'reset' | 'patch-json';
  delayMs: number; jitterMs: number; statusCode: number; responseBody: string;
  throttleKbps: number; jsonPatch: string;
};
type CaptureEntry = {
  id: string; startedAt: string; method: string; path: string; targetUrl: string;
  status: number; statusText: string; durationMs: number; reqBytes: number; resBytes: number;
  reqHeaders: Record<string, string | string[]>; resHeaders: Record<string, string | string[]>;
  reqBodyNote?: string; resBodyNote?: string; reqBodyIncomplete?: boolean; reqBodyBase64?: string;
  reqBody: string; resBody: string; fault: string; error: string;
};
type ProxyState = {
  running: boolean; listenHost: string; port: number; addresses: string[];
  config: ProxyConfig; rules: ChaosRule[]; captures: CaptureEntry[];
};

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
  const [tab, setTab] = useState<'captures' | 'rules'>('captures');
  const [state, setState] = useState<ProxyState | null>(null);
  const [configDraft, setConfigDraft] = useState<ProxyConfig>({ listenHost: '127.0.0.1', port: 18080, targetOrigin: 'http://127.0.0.1:8080', stripPrefix: '' });
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState('');
  const [editingRule, setEditingRule] = useState<ChaosRule | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const detailPane = useRef<HTMLDivElement>(null);
  const directory = useDirectoryDetail('抓包记录');
  const confirm = useConfirmation();

  const applyState = useCallback((next: ProxyState, syncConfig = false) => {
    setState(next);
    if (syncConfig) setConfigDraft(next.config);
    setSelectedId((prev) => (prev && next.captures.some((c) => c.id === prev) ? prev : next.captures[0]?.id || ''));
  }, []);

  const load = useCallback(async (syncConfig = false) => {
    try {
      const data = await opsRequest<ProxyState>('traffic-proxy', 'get');
      applyState(data, syncConfig);
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [applyState]);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    void load(true);
  }, [active, load]);

  useEffect(() => {
    if (!active || !state?.running) return;
    const timer = window.setInterval(() => { void load(false); }, 2500);
    return () => window.clearInterval(timer);
  }, [active, state?.running, load]);

  async function saveConfig() {
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'save-config', configDraft);
      applyState(next, true);
      setNotice('代理监听与上游目标配置已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function toggleProxy(start: boolean) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (start && canEdit) {
        await opsRequest<ProxyState>('traffic-proxy', 'save-config', configDraft);
      }
      const next = await opsRequest<ProxyState>('traffic-proxy', start ? 'start' : 'stop');
      applyState(next, false);
      setNotice(start ? `流量代理已启动（端口 ${next.port}）。` : '流量代理已停止。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveRule() {
    if (!editingRule) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'upsert-rule', editingRule);
      applyState(next, false);
      setEditingRule(null);
      setNotice('混沌故障规则已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeRule(rule: ChaosRule) {
    if (!await confirm({ title: `删除混沌规则「${rule.name}」？`, detail: '删除后该路径不再触发此故障注入。', confirm: '删除规则', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const next = await opsRequest<ProxyState>('traffic-proxy', 'remove-rule', { id: rule.id });
      applyState(next, false);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportHar(id?: string) {
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string; count: number }>('traffic-proxy', 'export-har', id ? { id } : {});
      await saveText(res.text, `devkit-traffic-${Date.now()}.har`);
      setNotice(`已导出 ${res.count} 条记录为 HAR 文件。`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveToMock(cap: CaptureEntry) {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ savedToMock: boolean; mockDraft: { name: string; body: string } }>('traffic-proxy', 'save-to-mock', { id: cap.id });
      setNotice(res.savedToMock ? `已将「${res.mockDraft.name}」固化到接口模拟服务。` : '已生成 Mock 规则草案，可前往接口模拟服务导入。');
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

  const captures = state?.captures || [];
  const rules = state?.rules || [];
  const visibleCaptures = captures.filter((c) => `${c.method} ${c.path} ${c.status} ${c.fault}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const selected = captures.find((c) => c.id === selectedId);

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
          <span className="ops-badge" data-tone={state?.running ? 'ok' : undefined}>{state?.running ? `运行中 :${state.port}` : '已停止'}</span>
          <button className="secondary-button" onClick={() => void load(false)} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canControl && (
            state?.running
              ? <MotionButton className="secondary-button" busy={busy} onClick={() => void toggleProxy(false)}><Square size={14} />停止代理</MotionButton>
              : <MotionButton className="run-button" busy={busy} onClick={() => void toggleProxy(true)}><Play size={14} />启动代理</MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="traffic-connection">
        <details className="traffic-config">
          <summary>代理设置 <code title={state?.config.targetOrigin}>{state?.config.targetOrigin}</code></summary>
          <div className="ops-form-grid">
            <label className="ops-field">上游目标地址
              <input readOnly={!canEdit} value={configDraft.targetOrigin} onChange={(e) => setConfigDraft({ ...configDraft, targetOrigin: e.target.value })} placeholder="http://127.0.0.1:8080" />
            </label>
            <label className="ops-field">监听网卡
              <select disabled={!canEdit} value={configDraft.listenHost} onChange={(e) => setConfigDraft({ ...configDraft, listenHost: e.target.value })}>
                <option value="127.0.0.1">仅本机 (127.0.0.1)</option>
                <option value="0.0.0.0">局域网开放 (0.0.0.0 · 手机/测试机可连)</option>
              </select>
            </label>
            <label className="ops-field">代理端口
              <input type="number" min="0" max="65535" readOnly={!canEdit} value={configDraft.port} onChange={(e) => setConfigDraft({ ...configDraft, port: Number(e.target.value) })} />
            </label>
            <div className="ops-row-actions" style={{ alignSelf: 'end' }}>
              {canEdit && <button className="secondary-button" disabled={busy} onClick={() => void saveConfig()}><Save size={14} />保存设置</button>}
            </div>
          </div>
        </details>
        {state?.running && state.addresses.length > 0 && (
          <div className="ops-toolbar traffic-addresses">
            <small>联调接入地址：{state.addresses.map((a) => <code key={a} style={{ marginRight: 8 }}>{a}</code>)}</small>
            <button className="text-button" onClick={() => void copyText(state.addresses[state.addresses.length - 1]).then(() => setNotice('代理接入地址已复制。'))}><Copy size={13} />复制地址</button>
          </div>
        )}
      </div>

      <SegmentedControl label="流量代理视图" value={tab}
        options={[{ value: 'captures', label: `实时流量 (${captures.length})` }, { value: 'rules', label: `混沌故障规则 (${rules.length})` }]}
        onChange={(v) => setTab(v as 'captures' | 'rules')} />

      {loading ? <Skeleton kind="list" label="读取代理状态" /> : tab === 'captures' ? (
        <div className="ops-split" {...directory.split}>
          <aside className="ops-card">
            <div className="ops-toolbar">
              <div className="ops-search" style={{ flex: 1 }}><Search size={14} /><input placeholder="按方法、路径、状态码筛选…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
              {captures.length > 0 && <button className="secondary-button" onClick={() => void exportHar()}><Download size={13} />HAR</button>}
              {canControl && captures.length > 0 && <button className="text-button" onClick={() => void opsRequest<ProxyState>('traffic-proxy', 'clear').then((s) => applyState(s, false))}>清空</button>}
            </div>
            {visibleCaptures.length ? (
              <div className="ops-list">
                {visibleCaptures.map((c) => (
                  <button key={c.id} className="ops-list-item" aria-current={c.id === selectedId} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(c.id); detailPane.current?.scrollTo(0, 0); }}>
                    <div className="ops-list-item-head">
                      <strong><code>{c.method}</code> {c.path}</strong>
                      <span className="ops-badge" data-tone={c.status >= 500 || c.status === 0 ? 'danger' : c.status >= 400 ? 'warn' : 'ok'}>{c.status || 'RST'}</span>
                    </div>
                    <small>{c.durationMs} ms · {c.resBytes} B{c.fault ? ` · 混沌:${c.fault}` : ''}</small>
                  </button>
                ))}
              </div>
            ) : <div className="ops-empty">启动代理后将请求发往上方代理地址，即可实时查看联调流量。</div>}
          </aside>

          <div className="ops-card traffic-detail" ref={detailPane}>
            {directory.back}
            {!selected ? <div className="ops-empty">选择一条抓包记录查看完整请求/响应头、正文与混沌注入详情。</div> : (
              <>
                <div className="ops-toolbar">
                  <div>
                    <strong><code>{selected.method}</code> {selected.path}</strong>{' '}
                    <span className="ops-badge" data-tone={selected.status >= 400 || !selected.status ? 'danger' : 'ok'}>{selected.status || 'TCP_RESET'}</span>{' '}
                    <span className="ops-badge">{selected.durationMs} ms</span>
                    {selected.fault && <span className="ops-badge" data-tone="warn"><ShieldAlert size={12} />{selected.fault}</span>}
                  </div>
                  <div className="ops-row-actions">
                    <button className="secondary-button" disabled={selected.reqBodyIncomplete} title={selected.reqBodyIncomplete ? '请求正文超出采集范围' : undefined} onClick={() => void copyText(toCurl(selected)).then(() => setNotice('cURL 已复制。'))}><Copy size={13} />复制 cURL</button>
                    <button className="secondary-button" onClick={() => void exportHar(selected.id)}><Download size={13} />导出 HAR</button>
                    {canEdit && <button className="run-button" disabled={busy || !!selected.resBodyNote} title={selected.resBodyNote} onClick={() => void saveToMock(selected)}><Workflow size={13} />一键转存 Mock</button>}
                  </div>
                </div>
                <small style={{ color: 'var(--muted)' }}>上游：{selected.targetUrl} · 时间：{new Date(selected.startedAt).toLocaleString('zh-CN', { hour12: false })}</small>
                {selected.error && <div className="ops-banner-note" data-tone="error">{selected.error}</div>}
                <CaptureMessage key={selected.id} capture={selected} />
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

      {editingRule && (
        <Modal title={editingRule.id ? '编辑混沌故障规则' : '新增混沌故障规则'} closeLabel="关闭" close={() => setEditingRule(null)} wide
          footer={<footer><button className="secondary-button" onClick={() => setEditingRule(null)}>取消</button><MotionButton className="run-button" busy={busy} onClick={() => void saveRule()}>保存规则</MotionButton></footer>}>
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
