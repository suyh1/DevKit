import { JsonValuePreview } from './JsonViewer';
import { useCallback, useEffect, useState } from 'react';
import { Cable, Play, Plus, RefreshCw, Send, Square, Trash2 } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { Modal, ModalCancel } from './project-components';
import Skeleton from './Skeleton';
import { opsRequest } from './ops-api';
import { useInputSeed, type InputSeed } from './useInputSeed';
import './ops-workspaces.css';

type AutoReply = { id: string; enabled: boolean; matchMode: 'text' | 'hex'; match: string; replyMode: 'text' | 'hex'; reply: string; delayMs: number };
type ProtocolProfile = {
  id: string; name: string; protocol: 'ws' | 'sse' | 'tcp-client' | 'tcp-server' | 'udp' | 'serial';
  url: string; host: string; port: number; localPort: number;
  serialPath: string; baudRate: number; dataBits: number; stopBits: number; parity: 'none' | 'even' | 'odd';
  specId: string; autoReplies: AutoReply[];
  status?: string; error?: string; peers?: number; frameCount?: number;
};
type FrameSpec = { id: string; name: string; fields: { name: string; type: string; length?: number; bits?: string[] }[] };
type FrameEntry = {
  id: string; at: string; dir: 'tx' | 'rx'; peer: string; bytes: number; hex: string; text: string; truncated?: boolean;
  decoded: { name: string; offset: number; value: string; hex: string }[];
};

const protocolLabels: Record<ProtocolProfile['protocol'], string> = {
  ws: 'WebSocket', sse: 'SSE 事件流', 'tcp-client': 'TCP 客户端', 'tcp-server': 'TCP 模拟服务端', udp: 'UDP 数据报', serial: '串口 (Serial)',
};

const emptyProfile: ProtocolProfile = {
  id: '', name: '', protocol: 'ws', url: 'ws://127.0.0.1:8080/ws', host: '127.0.0.1', port: 9000, localPort: 0,
  serialPath: '', baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', specId: '', autoReplies: [],
};

export default function ProtocolLabWorkspace({ active, seed, canEdit = true, canConnect = true }: {
  active: boolean; seed?: InputSeed; canEdit?: boolean; canConnect?: boolean;
}) {
  const [profiles, setProfiles] = useState<ProtocolProfile[]>([]);
  const [specs, setSpecs] = useState<FrameSpec[]>([]);
  const [serialPorts, setSerialPorts] = useState<{ path: string; manufacturer: string }[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [frames, setFrames] = useState<FrameEntry[]>([]);
  const [viewMode, setViewMode] = useState<'text' | 'hex'>('text');
  const [sendMode, setSendMode] = useState<'text' | 'hex'>('text');
  const [payloadText, setPayloadText] = useState('');
  const [editing, setEditing] = useState<ProtocolProfile | null>(null);
  const [editingSpec, setEditingSpec] = useState<{ id?: string; name: string; json: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const directory = useDirectoryDetail('端点列表');
  const confirm = useConfirmation();

  const load = useCallback(async () => {
    try {
      const data = await opsRequest<{ profiles: ProtocolProfile[]; specs: FrameSpec[] }>('protocol-lab', 'get');
      setProfiles(data.profiles);
      setSpecs(data.specs);
      setSelectedId((prev) => (prev && data.profiles.some((p) => p.id === prev) ? prev : data.profiles[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    void load();
  }, [active, load]);

  const current = profiles.find((p) => p.id === selectedId);
  const [listQuery, setListQuery] = useState('');
  const filtered = profiles.filter(p => (`${p.name} ${p.url} ${p.host} ${p.serialPath}`).toLowerCase().includes(listQuery.trim().toLowerCase()));
  useInputSeed(active && canEdit && !editing, seed, text => {
    try {
      const url = new URL(text);
      const profile = { ...emptyProfile, name: url.hostname };
      if (url.protocol === 'udp:') setEditing({ ...profile, protocol: 'udp', host: url.hostname, port: Number(url.port) || 0 });
      else setEditing({ ...profile, protocol: 'ws', url: text });
    } catch { setError('无法解析连接地址，请核对协议和端口。'); }
  });

  const pollFrames = useCallback(async (id: string) => {
    try {
      const res = await opsRequest<{ profile: ProtocolProfile | null; frames: FrameEntry[] }>('protocol-lab', 'frames', { id });
      setFrames(res.frames);
      if (res.profile) {
        setProfiles((old) => old.map((p) => (p.id === id ? res.profile! : p)));
      }
    } catch { /* ignore transient poll errors */ }
  }, []);

  useEffect(() => {
    if (!active || !selectedId) { setFrames([]); return; }
    void pollFrames(selectedId);
    const timer = window.setInterval(() => { void pollFrames(selectedId); }, 1500);
    return () => window.clearInterval(timer);
  }, [active, selectedId, pollFrames]);

  async function openEditor(draft: ProtocolProfile) {
    setEditing({ ...draft, autoReplies: (draft.autoReplies || []).map((r) => ({ ...r })) });
    try {
      const res = await opsRequest<{ ports: { path: string; manufacturer: string }[] }>('protocol-lab', 'list-serial-ports');
      setSerialPorts(res.ports);
    } catch { setSerialPorts([]); }
  }

  async function saveProfile() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ profiles: ProtocolProfile[]; specs: FrameSpec[]; reconfigured: boolean }>('protocol-lab', 'save-profile', editing);
      setProfiles(res.profiles);
      setSpecs(res.specs);
      if (!selectedId && res.profiles[0]) setSelectedId(res.profiles[0].id);
      setEditing(null);
      setNotice(res.reconfigured ? '端点已保存，旧连接已断开。点击连接可使用新参数。' : '协议端点档案已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeProfile(p: ProtocolProfile) {
    if (!await confirm({ title: `移除协议端点「${p.name}」？`, detail: '将断开当前连接并删除该端点档案及自动应答规则。', confirm: '移除端点', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ profiles: ProtocolProfile[]; specs: FrameSpec[] }>('protocol-lab', 'remove-profile', { id: p.id });
      setProfiles(res.profiles);
      setSelectedId(res.profiles[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function toggleConnect(connect: boolean) {
    if (!current) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ profiles: ProtocolProfile[]; frames?: FrameEntry[] }>('protocol-lab', connect ? 'connect' : 'disconnect', { id: current.id });
      setProfiles(res.profiles);
      if (res.frames) setFrames(res.frames);
      setNotice(connect ? `「${current.name}」已建立连接。` : `「${current.name}」已断开。`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function sendPayload() {
    if (!current || !payloadText.trim()) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ frames: FrameEntry[] }>('protocol-lab', 'send', { id: current.id, mode: sendMode, data: payloadText });
      setFrames(res.frames);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeSpec(spec: FrameSpec) {
    if (!await confirm({ title: `删除帧模板「${spec.name}」？`, detail: '使用它的端点将显示原始报文。', confirm: '删除模板', cancel: '取消' })) return;
    setBusy(true);
    try {
      const data = await opsRequest<{ specs: FrameSpec[]; profiles: ProtocolProfile[] }>('protocol-lab', 'remove-spec', { id: spec.id });
      setSpecs(data.specs); setProfiles(data.profiles); setNotice('帧模板已删除。');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function saveSpec() {
    if (!editingSpec) return;
    setBusy(true); setError('');
    try {
      const fields = JSON.parse(editingSpec.json);
      const res = await opsRequest<{ specs: FrameSpec[] }>('protocol-lab', 'save-spec', { id: editingSpec.id, name: editingSpec.name, fields });
      setSpecs(res.specs);
      setEditingSpec(null);
      setNotice('二进制帧解码模板已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Cable size={20} /></span>
          <div>
            <h1>网络与串口协议调试</h1>
            <p>统一调试非 HTTP 实时连接与本机串口，内置声明式二进制帧位域解码与自动应答 Mock 引擎。</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && (<>
            <button className="secondary-button" onClick={() => setEditingSpec({
              name: '', json: JSON.stringify([{ name: 'head', type: 'u16be' }, { name: 'cmd', type: 'u8' }, { name: 'len', type: 'u8' }, { name: 'crc', type: 'crc16-modbus' }], null, 2),
            })}>新建帧模板</button>
            {!!specs.length && <details className="ops-intro"><summary>管理帧模板</summary>
              <div className="ops-list">{specs.map(spec => <div className="ops-row-actions" key={spec.id}>
                <span>{spec.name}</span>
                <button disabled={busy} className="text-button" onClick={() => setEditingSpec({ id: spec.id, name: spec.name, json: JSON.stringify(spec.fields, null, 2) })}>编辑</button>
                <button disabled={busy} className="text-button" onClick={() => void removeSpec(spec)}>删除</button>
              </div>)}</div>
            </details>}
          </>)}
          {canEdit && <MotionButton className="run-button" onClick={() => void openEditor(emptyProfile)}><Plus size={14} />新建端点</MotionButton>}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <label className="ops-field">筛选端点<input value={listQuery} onChange={event => setListQuery(event.target.value)} /></label>
          {loading ? <Skeleton kind="list" label="读取协议端点" /> : filtered.length ? (
            <div className="ops-list">
              {filtered.map((p) => (
                <button key={p.id} className="ops-list-item" aria-current={p.id === selectedId} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(p.id); }}>
                  <div className="ops-list-item-head">
                    <strong>{p.name}</strong>
                    <span className="ops-badge" data-tone={p.status === 'connected' ? 'ok' : p.status === 'error' ? 'danger' : 'accent'}>
                      {p.status === 'connected' ? '在线' : protocolLabels[p.protocol]}
                    </span>
                  </div>
                  <small>{p.protocol === 'ws' || p.protocol === 'sse' ? p.url : p.protocol === 'serial' ? `${p.serialPath} @ ${p.baudRate}` : `${p.host}:${p.port}`}</small>
                </button>
              ))}
            </div>
          ) : <div className="ops-empty">{listQuery.trim() ? "没有匹配项。" : "暂无协议端点。可新建 WebSocket、TCP 模拟服务端、UDP 或串口连接。"}</div>}
        </aside>

        <div className="ops-card">
          {directory.back}
          {!current ? <div className="ops-empty">选择一个协议端点建立连接并实时查看收发报文与字段解码。</div> : (
            <>
              <div className="ops-toolbar">
                <div>
                  <strong>{current.name}</strong>{' '}
                  <span className="ops-badge" data-tone="accent">{protocolLabels[current.protocol]}</span>{' '}
                  <span className="ops-badge" data-tone={current.status === 'connected' ? 'ok' : undefined}>
                    {current.status === 'connected' ? `已连接${current.protocol === 'tcp-server' ? ` (${current.peers || 0} 客户端)` : ''}` : '未连接'}
                  </span>
                </div>
                <div className="ops-row-actions">
                  {canConnect && (
                    current.status === 'connected'
                      ? <MotionButton className="secondary-button" busy={busy} onClick={() => void toggleConnect(false)}><Square size={14} />断开</MotionButton>
                      : <MotionButton className="run-button" busy={busy} onClick={() => void toggleConnect(true)}><Play size={14} />连接 / 监听</MotionButton>
                  )}
                  {canEdit && <button className="secondary-button" onClick={() => void openEditor(current)}>配置与自动应答</button>}
                  {canEdit && <button className="text-button" onClick={() => void removeProfile(current)}><Trash2 size={14} />移除</button>}
                </div>
              </div>

              {current.protocol !== 'sse' && canConnect && (
                <div className="ops-card" style={{ background: 'var(--soft)' }}>
                  <div className="ops-toolbar">
                    <SegmentedControl label="发送格式" value={sendMode}
                      options={[{ value: 'text', label: 'UTF-8 文本' }, { value: 'hex', label: '十六进制 HEX' }]}
                      onChange={(v) => setSendMode(v as 'text' | 'hex')} />
                    <MotionButton className="run-button" busy={busy} disabled={current.status !== 'connected' || !payloadText.trim()} onClick={() => void sendPayload()}>
                      <Send size={14} />发送帧
                    </MotionButton>
                  </div>
                  <textarea rows={2} placeholder={sendMode === 'hex' ? '输入 HEX 字节，例如：01 03 00 00 00 02 C4 0B' : '输入文本或 JSON 载荷…'} value={payloadText} onChange={(e) => setPayloadText(e.target.value)} />
                </div>
              )}

              <div className="ops-toolbar">
                <SegmentedControl label="报文视图" value={viewMode}
                  options={[{ value: 'text', label: '文本视图' }, { value: 'hex', label: 'HEX 字节流' }]}
                  onChange={(v) => setViewMode(v as 'text' | 'hex')} />
                {canConnect && frames.length > 0 && (
                  <button className="text-button" onClick={() => void opsRequest<{ frames: FrameEntry[] }>('protocol-lab', 'clear-frames', { id: current.id }).then((r) => setFrames(r.frames))}>清空记录</button>
                )}
              </div>

              {frames.length ? (
                <div className="ops-list" style={{ maxHeight: 420 }}>
                  {frames.map((f) => (
                    <div key={f.id} className="ops-list-item">
                      <div className="ops-list-item-head">
                        <span>
                          <span className="ops-badge" data-tone={f.dir === 'tx' ? 'accent' : 'ok'}>{f.dir === 'tx' ? '发送 TX' : '接收 RX'}</span>{' '}
                          <small>{new Date(f.at).toLocaleTimeString('zh-CN', { hour12: false })} · {f.bytes} B · {f.peer}{f.truncated && (viewMode === 'hex' || f.bytes > 4096) && ' · 预览已截断'}</small>
                        </span>
                      </div>
                      {viewMode === 'hex' || f.bytes > 4096 ? <pre className="ops-pre" style={{ marginTop: 6 }}>{viewMode === 'hex' ? f.hex : f.text}</pre>
                        : <JsonValuePreview text={f.text}><pre className="ops-pre">{f.text}</pre></JsonValuePreview>}
                      {f.decoded.length > 0 && (
                        <div className="ops-row-actions" style={{ flexWrap: 'wrap', marginTop: 6 }}>
                          {f.decoded.map((d, i) => (
                            <span key={i} className="ops-badge">{d.name}: <strong>{d.value}</strong></span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : <div className="ops-empty">暂无收发帧。建立连接后发送数据或等待对端推送即可实时展示。</div>}
            </>
          )}
        </div>
      </div>

      {editing && (
        <Modal title={editing.id ? '编辑协议端点' : '新建协议端点'} closeLabel="关闭" close={() => setEditing(null)} draft={editing} busy={busy} feedback={error} wide
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} onClick={() => void saveProfile()}>保存端点</MotionButton></footer>}>
          <div className="ops-form-grid">
            <label className="ops-field">端点名称<input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="例如：物联网传感器模拟服务端" /></label>
            <label className="ops-field">协议类型
              <select value={editing.protocol} onChange={(e) => setEditing({ ...editing, protocol: e.target.value as ProtocolProfile['protocol'] })}>
                <option value="ws">WebSocket 客户端</option>
                <option value="sse">SSE 事件流客户端</option>
                <option value="tcp-client">TCP 客户端</option>
                <option value="tcp-server">TCP 模拟服务端 (Mock)</option>
                <option value="udp">UDP 数据报</option>
                <option value="serial">本机串口 (Serial)</option>
              </select>
            </label>
            {(editing.protocol === 'ws' || editing.protocol === 'sse') && (
              <label className="ops-field full">目标 URL<input value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} placeholder={editing.protocol === 'ws' ? 'ws://127.0.0.1:8080/ws' : 'http://127.0.0.1:8080/events'} /></label>
            )}
            {['tcp-client', 'tcp-server', 'udp'].includes(editing.protocol) && (
              <>
                <label className="ops-field">{editing.protocol === 'tcp-server' ? '监听网卡' : '目标主机'}<input value={editing.host} onChange={(e) => setEditing({ ...editing, host: e.target.value })} /></label>
                <label className="ops-field">{editing.protocol === 'tcp-server' ? '监听端口 (0 为自动)' : '目标端口'}<input type="number" value={editing.port} onChange={(e) => setEditing({ ...editing, port: Number(e.target.value) })} /></label>
              </>
            )}
            {editing.protocol === 'udp' && <label className="ops-field">本地端口 (0 为自动)<input type="number" min="0" max="65535" value={editing.localPort} onChange={event => setEditing({ ...editing, localPort: Number(event.target.value) })} /></label>}
            {editing.protocol === 'serial' && (
              <>
                <label className="ops-field">串口设备
                  <input list="devkit-serial-list" value={editing.serialPath} onChange={(e) => setEditing({ ...editing, serialPath: e.target.value })} placeholder="COM3 / /dev/ttyUSB0 / /dev/cu.usbserial-*" />
                  <datalist id="devkit-serial-list">{serialPorts.map((sp) => <option key={sp.path} value={sp.path}>{sp.manufacturer}</option>)}</datalist>
                </label>
                <label className="ops-field">波特率<input type="number" value={editing.baudRate} onChange={(e) => setEditing({ ...editing, baudRate: Number(e.target.value) })} /></label>
                <label className="ops-field">数据位<select value={editing.dataBits} onChange={event => setEditing({ ...editing, dataBits: Number(event.target.value) })}>
                  {[5, 6, 7, 8].map(value => <option key={value}>{value}</option>)}
                </select></label>
                <label className="ops-field">停止位<select value={editing.stopBits} onChange={event => setEditing({ ...editing, stopBits: Number(event.target.value) })}>
                  <option>1</option><option>2</option>
                </select></label>
                <label className="ops-field">校验位<select value={editing.parity} onChange={event => setEditing({ ...editing, parity: event.target.value as ProtocolProfile['parity'] })}>
                  <option value="none">无校验</option><option value="even">偶校验</option><option value="odd">奇校验</option>
                </select></label>
              </>
            )}
            <label className="ops-field full">二进制帧解码模板（可选）
              <select value={editing.specId} onChange={(e) => setEditing({ ...editing, specId: e.target.value })}>
                <option value="">不自动解码（仅展示原始文本/HEX）</option>
                {specs.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.fields.length} 字段)</option>)}
              </select>
            </label>
            <div className="ops-field full">
              <div className="ops-toolbar">
                <strong>自动应答 Mock 规则 ({editing.autoReplies.length})</strong>
                <button type="button" className="secondary-button" onClick={() => setEditing({
                  ...editing,
                  autoReplies: [...editing.autoReplies, { id: `r-${Date.now()}`, enabled: true, matchMode: 'text', match: 'PING', replyMode: 'text', reply: 'PONG', delayMs: 20 }],
                })}><Plus size={13} />添加应答规则</button>
              </div>
              {editing.autoReplies.map((rule, idx) => (
                <div key={rule.id || idx} className="ops-row-actions" style={{ flexWrap: 'wrap' }}>
                  <label><input type="checkbox" checked={rule.enabled} onChange={event => setEditing({
                    ...editing, autoReplies: editing.autoReplies.map((row, i) => i === idx ? { ...row, enabled: event.target.checked } : row),
                  })} />启用应答</label>
                  <select aria-label="匹配格式" value={rule.matchMode} onChange={(e) => setEditing({ ...editing, autoReplies: editing.autoReplies.map((r, i) => i === idx ? { ...r, matchMode: e.target.value as 'text' | 'hex' } : r) })}>
                    <option value="text">匹配文本</option><option value="hex">匹配 HEX</option>
                  </select>
                  <input style={{ flex: 1 }} placeholder="收到内容包含" value={rule.match} onChange={(e) => setEditing({ ...editing, autoReplies: editing.autoReplies.map((r, i) => i === idx ? { ...r, match: e.target.value } : r) })} />
                  <select value={rule.replyMode} onChange={(e) => setEditing({ ...editing, autoReplies: editing.autoReplies.map((r, i) => i === idx ? { ...r, replyMode: e.target.value as 'text' | 'hex' } : r) })}>
                    <option value="text">回复文本</option><option value="hex">回复 HEX</option>
                  </select>
                  <input style={{ flex: 1 }} placeholder="自动回复内容" value={rule.reply} onChange={(e) => setEditing({ ...editing, autoReplies: editing.autoReplies.map((r, i) => i === idx ? { ...r, reply: e.target.value } : r) })} />
                  <button type="button" className="icon-button" aria-label="删除应答规则" onClick={() => setEditing({ ...editing, autoReplies: editing.autoReplies.filter((_, i) => i !== idx) })}><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )}

      {editingSpec && (
        <Modal title="定义二进制帧解码模板" closeLabel="关闭" close={() => setEditingSpec(null)} draft={editingSpec} busy={busy} feedback={error} wide
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} onClick={() => void saveSpec()}>保存模板</MotionButton></footer>}>
          <div className="ops-form-grid">
            <label className="ops-field full">模板名称<input value={editingSpec.name} onChange={(e) => setEditingSpec({ ...editingSpec, name: e.target.value })} placeholder="例如：自定义传感器上报帧" /></label>
            <label className="ops-field full">字段数组 JSON（支持 u8/i8/u16be/u16le/u32be/u32le/f32le/ascii/utf8/bytes/bits/crc16-modbus）
              <textarea rows={8} value={editingSpec.json} onChange={(e) => setEditingSpec({ ...editingSpec, json: e.target.value })} />
            </label>
          </div>
        </Modal>
      )}
    </section>
  );
}
