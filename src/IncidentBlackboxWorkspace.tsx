import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Camera, Download, MessageSquarePlus, RefreshCw, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { Modal, ModalCancel } from './project-components';
import Skeleton from './Skeleton';
import { saveText } from './files';
import { opsRequest } from './ops-api';
import './ops-workspaces.css';

type SnapshotMeta = {
  id: string; title: string; severity: 'P1' | 'P2' | 'P3' | 'info'; project: string;
  capturedAt: string; capturedBy: string; eventCount?: number; serviceCount: number; monitorCount: number; portCount: number;
};
type TimelineEvent = { id: string; at: string; alignedAt: string; shiftMs: number; source: string; level: string; message: string };
type SnapshotDetail = {
  id: string; title: string; severity: 'P1' | 'P2' | 'P3' | 'info'; project: string; rootCause: string;
  capturedAt: string; capturedBy: string;
  host: { hostname: string; platform: string; arch: string; node: string };
  clockOffsets: Record<string, number>;
  timeline: TimelineEvent[];
  annotations: { id: string; at: string; author: string; tag: string; text: string }[];
  sections: {
    services: { id: string; name: string; kind: string; running: boolean; pid: number }[];
    nginx: { id: string; name: string; running: boolean; mainConfig: string }[];
    monitors: { id: string; name: string; target: string; status: string; latencyMs: number | null }[];
    containers: { id: string; name: string; image: string; state: string; status: string }[];
    ports: { protocol: string; address: string; port: number; pid: number; process: string }[];
    envSets: { name: string; env: string; project: string; keys: { key: string; secret: boolean }[] }[];
    logSnippets: { source: string; text: string }[];
  };
};

export default function IncidentBlackboxWorkspace({ active, canEdit = true, canCapture = true }: {
  active: boolean; canEdit?: boolean; canCapture?: boolean;
}) {
  const [items, setItems] = useState<SnapshotMeta[]>([]);
  const [listQuery, setListQuery] = useState('');
  const filtered = items.filter(item => (`${item.title} ${item.project} ${item.severity}`).toLowerCase().includes(listQuery.trim().toLowerCase()));
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<SnapshotDetail | null>(null);
  const [subTab, setSubTab] = useState<'timeline' | 'runtime' | 'logs'>('timeline');
  const [capturing, setCapturing] = useState<{ title: string; severity: SnapshotMeta['severity']; project: string } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteTag, setNoteTag] = useState('线索');
  const [rootCauseDraft, setRootCauseDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const directory = useDirectoryDetail('快照列表');
  const confirm = useConfirmation();
  const dirty = !!detail && (rootCauseDraft !== (detail.rootCause ?? '') || !!noteText.trim());
  useBeforeUnload(canEdit && dirty);
  const allowSwitch = () => !dirty || confirm({
    title: '放弃当前故障记录草稿？', detail: '当前快照有未保存的根因或批注。', confirm: '放弃并继续', cancel: '返回编辑',
  });

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await opsRequest<{ items: SnapshotMeta[] }>('incident-blackbox', 'get');
      setItems(res.items);
      setSelectedId((prev) => (prev && res.items.some((i) => i.id === prev) ? prev : res.items[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) void loadList(); }, [active, loadList]);

  useEffect(() => {
    setNoteText(''); setRootCauseDraft(''); setDetail(null);
    if (!selectedId) return;
    let mounted = true;
    void opsRequest<{ snapshot: SnapshotDetail }>('incident-blackbox', 'detail', { id: selectedId })
      .then((res) => { if (mounted) { setDetail(res.snapshot); setRootCauseDraft(res.snapshot.rootCause || ''); } })
      .catch((e) => { if (mounted) setError((e as Error).message); });
    return () => { mounted = false; };
  }, [selectedId]);

  async function runCapture() {
    if (!capturing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ snapshot: SnapshotDetail; items: SnapshotMeta[] }>('incident-blackbox', 'capture', capturing);
      setItems(res.items);
      setSelectedId(res.snapshot.id);
      setDetail(res.snapshot);
      setRootCauseDraft(res.snapshot.rootCause || '');
      setCapturing(null);
      setNotice('故障现场黑匣子快照已冻结保存（敏感密钥已自动隔离，日志已脱敏）。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function addAnnotation() {
    if (!detail || !noteText.trim()) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ snapshot: SnapshotDetail }>('incident-blackbox', 'annotate', { id: detail.id, tag: noteTag, text: noteText });
      setDetail(res.snapshot);
      setNoteText('');
      setNotice('时间线批注已写入。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveRootCause() {
    if (!detail) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ snapshot: SnapshotDetail; items: SnapshotMeta[] }>('incident-blackbox', 'update-meta', { id: detail.id, rootCause: rootCauseDraft });
      setDetail(res.snapshot);
      setItems(res.items);
      setNotice('根因结论已更新。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function adjustOffset(source: string, shiftMs: number) {
    if (!detail) return;
    const id = detail.id;
    try {
      const res = await opsRequest<{ snapshot: SnapshotDetail }>('incident-blackbox', 'update-meta', { id, clockOffsets: { [source]: shiftMs } });
      setDetail(current => current?.id === id ? res.snapshot : current);
    } catch (e) { setError((e as Error).message); }
  }

  async function exportReport(action: 'export-markdown' | 'export-bundle') {
    if (!detail) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string; filename: string }>('incident-blackbox', action, { id: detail.id, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setNotice(await saveText(res.text, res.filename));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function pushToKnowledge() {
    if (!detail) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await opsRequest<{ title: string; folder: string }>('incident-blackbox', 'save-to-knowledge', { id: detail.id, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setNotice(`已写入团队知识库 → ${result.folder} → ${result.title}`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeSnapshot(meta: SnapshotMeta) {
    if (!await confirm({ title: `删除故障快照「${meta.title}」？`, detail: '删除后该现场快照、时间线与批注将不可恢复。', confirm: '删除快照', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ items: SnapshotMeta[] }>('incident-blackbox', 'remove', { id: meta.id });
      setItems(res.items);
      setSelectedId(res.items[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const timelineSources = detail ? [...new Set(detail.timeline.map((e) => e.source))] : [];

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><ShieldAlert size={20} /></span>
          <div>
            <h1>故障快照与复盘</h1>
            <p>一键冻结多模块现场状态（脱敏日志、服务、监控、容器、监听端口与配置键），按校准时间轴协作复盘并沉淀知识库。</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void loadList()} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canCapture && (
            <MotionButton className="run-button" onClick={async () => {
              if (!await allowSwitch()) return;
              setCapturing({ title: `故障现场 ${new Date().toLocaleString('zh-CN', { hour12: false })}`, severity: 'P2', project: '' });
            }}>
              <Camera size={14} />一键抓取现场快照
            </MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <label className="ops-field">筛选故障快照<input value={listQuery} onChange={event => setListQuery(event.target.value)} /></label>
          {loading ? <Skeleton kind="list" label="读取故障快照列表" /> : filtered.length ? (
            <div className="ops-list">
              {filtered.map((item) => (
                <button key={item.id} className="ops-list-item" aria-current={item.id === selectedId} onClick={async (event) => {
                  const button = event.currentTarget;
                  if (item.id !== selectedId && !await allowSwitch()) return;
                  directory.open(button); setSelectedId(item.id);
                }}>
                  <div className="ops-list-item-head">
                    <strong>{item.title}</strong>
                    <span className="ops-badge" data-tone={item.severity === 'P1' ? 'danger' : item.severity === 'P2' ? 'warn' : 'accent'}>{item.severity}</span>
                  </div>
                  <small>{new Date(item.capturedAt).toLocaleString('zh-CN', { hour12: false })}{item.eventCount !== undefined && ` · ${item.eventCount} 事件`} · {item.portCount} 端口</small>
                </button>
              ))}
            </div>
          ) : <div className="ops-empty">暂无故障快照。点击右上角「一键抓取现场快照」冻结当前主机现场。</div>}
        </aside>

        <div className="ops-card">
          {directory.back}
          {!detail ? <div className="ops-empty">选择一份故障快照查看统一时间线与现场状态。</div> : (
            <>
              <div className="ops-toolbar">
                <div>
                  <strong>{detail.title}</strong>{' '}
                  <span className="ops-badge" data-tone={detail.severity === 'P1' ? 'danger' : 'warn'}>{detail.severity}</span>{' '}
                  <span className="ops-badge">{detail.host.hostname} ({detail.host.platform}/{detail.host.arch})</span>
                </div>
                <div className="ops-row-actions">
                  <button className="secondary-button" disabled={busy} onClick={() => void exportReport('export-markdown')}><Download size={13} />导出复盘 MD</button>
                  <button className="secondary-button" disabled={busy} onClick={() => void exportReport('export-bundle')}><Download size={13} />导出离线包</button>
                  {canEdit && <button className="secondary-button" disabled={busy} onClick={() => void pushToKnowledge()}><BookOpen size={13} />写入知识库</button>}
                  {canEdit && <button className="text-button" disabled={busy} onClick={() => void removeSnapshot(items.find((i) => i.id === detail.id)!)}><Trash2 size={13} />删除</button>}
                </div>
              </div>

              <div className="ops-row-actions">
                <input style={{ flex: 1 }} readOnly={!canEdit} placeholder="记录初步根因与止血结论…" value={rootCauseDraft} onChange={(e) => setRootCauseDraft(e.target.value)} />
                {canEdit && <button className="secondary-button" disabled={busy} onClick={() => void saveRootCause()}><Save size={13} />保存根因</button>}
              </div>

              <SegmentedControl label="快照详情视图" value={subTab}
                options={[
                  { value: 'timeline', label: `统一时间线 (${detail.timeline.length})` },
                  { value: 'runtime', label: `现场状态 (${detail.sections.services.length}服务/${detail.sections.ports.length}端口)` },
                  { value: 'logs', label: `脱敏日志与配置键 (${detail.sections.logSnippets.length})` },
                ]}
                onChange={(v) => setSubTab(v as 'timeline' | 'runtime' | 'logs')} />

              {subTab === 'timeline' && (
                <>
                  {canEdit && timelineSources.length > 0 && (
                    <details>
                      <summary>多源时钟偏移校准（毫秒，用于对齐跨主机时间差）</summary>
                      <div className="ops-form-grid" style={{ marginTop: 8 }}>
                        {timelineSources.map((src) => (
                          <label key={src} className="ops-field">{src} 偏移 (ms)
                            <input key={detail.id} type="number" step="1" min={-86400000} max={86400000} defaultValue={detail.clockOffsets[src] || 0} onBlur={e => {
                              if (!e.currentTarget.validity.valid) {
                                setError('时钟偏移须为 ±86,400,000 毫秒以内的整数。');
                                return;
                              }
                              const value = e.currentTarget.valueAsNumber || 0;
                              if (value !== (detail.clockOffsets[src] || 0)) void adjustOffset(src, value);
                            }} />
                          </label>
                        ))}
                      </div>
                    </details>
                  )}
                  <div className="ops-table-wrap">
                    <table className="ops-table">
                      <thead><tr><th>校准时间</th><th>来源</th><th>级别</th><th>事件明细</th></tr></thead>
                      <tbody>
                        {detail.timeline.map((ev) => (
                          <tr key={ev.id}>
                            <td><small>{new Date(ev.alignedAt).toLocaleTimeString('zh-CN', { hour12: false })}{ev.shiftMs ? ` (${ev.shiftMs > 0 ? '+' : ''}${ev.shiftMs}ms)` : ''}</small></td>
                            <td><span className="ops-badge">{ev.source}</span></td>
                            <td><span className="ops-badge" data-tone={ev.level === 'error' ? 'danger' : ev.level === 'warn' ? 'warn' : undefined}>{ev.level}</span></td>
                            <td>{ev.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {canEdit && (
                    <div className="ops-row-actions">
                      <select value={noteTag} onChange={(e) => setNoteTag(e.target.value)}>
                        <option value="线索">线索</option><option value="根因">根因</option><option value="止血">止血</option><option value="待跟进">待跟进</option>
                      </select>
                      <input style={{ flex: 1 }} placeholder="向时间线追加协作排查批注…" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                      <MotionButton className="run-button" busy={busy} disabled={!noteText.trim()} onClick={() => void addAnnotation()}><MessageSquarePlus size={14} />追加批注</MotionButton>
                    </div>
                  )}
                </>
              )}

              {subTab === 'runtime' && (
                <div className="ops-list">
                  <details open><summary>应用服务 ({detail.sections.services.length})</summary>
                    <pre className="ops-pre">{detail.sections.services.length ? detail.sections.services.map((s) => `${s.name} [${s.kind}] ${s.running ? `运行中 PID=${s.pid}` : '未运行'}`).join('\n') : '无已登记服务'}</pre>
                  </details>
                  <details open><summary>监控状态 ({detail.sections.monitors.length})</summary>
                    <pre className="ops-pre">{detail.sections.monitors.length ? detail.sections.monitors.map((m) => `${m.name} (${m.target}) -> ${m.status}${m.latencyMs != null ? ` ${m.latencyMs}ms` : ''}`).join('\n') : '无监控项'}</pre>
                  </details>
                  <details><summary>容器快照 ({detail.sections.containers.length})</summary>
                    <pre className="ops-pre">{detail.sections.containers.length ? detail.sections.containers.map((c) => `${c.name} (${c.image}) · ${c.status || c.state}`).join('\n') : '无容器数据'}</pre>
                  </details>
                  <details><summary>本机监听端口 ({detail.sections.ports.length})</summary>
                    <pre className="ops-pre">{detail.sections.ports.map((p) => `${p.protocol} ${p.address}:${p.port}  PID=${p.pid}  ${p.process}`).join('\n') || '无'}</pre>
                  </details>
                </div>
              )}

              {subTab === 'logs' && (
                <div className="ops-list">
                  {detail.sections.logSnippets.map((snip, idx) => (
                    <details key={idx} open><summary>{snip.source}（已脱敏）</summary><pre className="ops-pre">{snip.text}</pre></details>
                  ))}
                  <details open><summary>环境配置键摘要（绝不包含明文密钥 · {detail.sections.envSets.length} 套）</summary>
                    <pre className="ops-pre">{detail.sections.envSets.map((s) => `[${s.env}] ${s.name}: ${s.keys.map((k) => k.key + (k.secret ? '(密钥)' : '')).join(', ')}`).join('\n') || '无配置集'}</pre>
                  </details>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {capturing && (
        <Modal title="抓取故障现场黑匣子快照" closeLabel="关闭" close={() => setCapturing(null)} draft={capturing} busy={busy} feedback={error}
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} onClick={() => void runCapture()}>立即采集现场</MotionButton></footer>}>
          <div className="ops-form-grid">
            <label className="ops-field full">故障标题<input value={capturing.title} onChange={(e) => setCapturing({ ...capturing, title: e.target.value })} /></label>
            <label className="ops-field">严重级别
              <select value={capturing.severity} onChange={(e) => setCapturing({ ...capturing, severity: e.target.value as SnapshotMeta['severity'] })}>
                <option value="P1">P1（严重故障）</option><option value="P2">P2（主要异常）</option><option value="P3">P3（一般排查）</option><option value="info">日常巡检快照</option>
              </select>
            </label>
            <label className="ops-field">关联项目<input value={capturing.project} onChange={(e) => setCapturing({ ...capturing, project: e.target.value })} placeholder="可选" /></label>
          </div>
        </Modal>
      )}
    </section>
  );
}
