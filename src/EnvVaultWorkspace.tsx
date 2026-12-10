import { useBeforeUnload, useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download, Eye, EyeOff, GitCompareArrows, History, KeySquare, Plus, RefreshCw, RotateCcw, Save, Search, Trash2 } from 'lucide-react';
import { MotionButton } from './Motion';
import { Modal } from './project-components';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { saveText } from './files';
import { parseEnvSide } from './developer';
import { OpsEditor, EditorTextArea } from './OpsEditor';
import { opsRequest } from './ops-api';
import { useInputSeed, type InputSeed } from './useInputSeed';
import './ops-workspaces.css';

type EnvEntry = { key: string; value: string; secret: boolean; note: string; masked?: boolean };
type EnvRevisionDetail = { index: number; at: string; by: string; count: number; entries: EnvEntry[] };
type EnvSet = { id: string; name: string; project: string; env: string; entries: EnvEntry[]; revisions?: { at: string; by: string; count: number }[]; updatedAt: string; updatedBy?: string };

export default function EnvVaultWorkspace({ active, seed, canEdit = true, canReveal = true }: { active: boolean; seed?: InputSeed; canEdit?: boolean; canReveal?: boolean }) {
  const [sets, setSets] = useState<EnvSet[]>([]);
  const directory = useDirectoryDetail('配置集列表');
  const [selectedId, setSelectedId] = useState('');
  const [shown, setShown] = useState<{ id: string; key: string; value: string } | null>(null);
  const revealRequest = useRef(0);
  const [exportSecrets, setExportSecrets] = useState(false);
  const [comparison, setComparison] = useState('全部');
  const [filter, setFilter] = useState('');
  const [compareId, setCompareId] = useState('');
  const [historyList, setHistoryList] = useState<EnvRevisionDetail[] | null>(null);
  const [draft, setDraft] = useState<EnvSet | null>(null);
  const [dotenv, setDotenv] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const confirm = useConfirmation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    revealRequest.current++; setShown(null);
    setLoading(true);
    try {
      const data = await opsRequest<{ sets: EnvSet[] }>('env-vault', 'get');
      setSets(data.sets);
      setSelectedId((prev) => (prev && data.sets.some((s) => s.id === prev) ? prev : data.sets[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) void load(); }, [active, load]);

  useEffect(() => {
    setShown(null); setExportSecrets(false);
    return () => { revealRequest.current++; };
  }, [selectedId, canReveal, active]);

  async function toggleValue(key: string, localValue?: string, id = selectedId) {
    const request = ++revealRequest.current;
    setShown(null);
    if (shown?.key === key && shown.id === id) return;
    if (localValue !== undefined) { setShown({ id, key, value: localValue }); return; }
    try {
      const data = await opsRequest<{ sets: EnvSet[] }>('env-vault', 'get', { reveal: true, setId: selectedId, key });
      const entry = data.sets.find((set) => set.id === selectedId)?.entries.find((item) => item.key === key);
      if (request === revealRequest.current && entry && !entry.masked) setShown({ id: selectedId, key, value: entry.value });
    } catch (e) { if (request === revealRequest.current) setError((e as Error).message); }
  }

  const current = sets.find((s) => s.id === selectedId);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(current);
  useBeforeUnload(canEdit && dirty);
  const allowSwitch = () => !dirty || confirm({
    title: '放弃配置集草稿？', detail: '当前配置集有未保存的变量或备注。', confirm: '放弃并继续', cancel: '返回编辑',
  });
  useEffect(() => {
    if (current) setDraft({ ...current, entries: current.entries.map((e) => ({ ...e })) });
    else setDraft((previous) => previous?.id ? null : previous);
  }, [current]);
  useInputSeed(active && canEdit && !loading && dotenv === null, seed, text => {
    if (!draft) setDraft({ id: '', name: '', project: '', env: 'dev', entries: [], updatedAt: '' });
    setDotenv(text);
  });

  const visible = sets.filter((s) => `${s.name} ${s.project} ${s.env}`.toLowerCase().includes(filter.trim().toLowerCase()));
  async function importDotenv() {
    if (!draft || dotenv === null) return;
    const imported = Object.entries(parseEnvSide(dotenv, '.env'));
    if (!imported.length) throw new Error('请粘贴至少一个 .env 变量。');
    const merged = new Map(draft.entries.filter(entry => entry.key).map(entry => [entry.key, entry]));
    for (const [key, value] of imported) {
      const existing = merged.get(key);
      merged.set(key, { key, value, secret: existing?.secret || /(?:secret|token|password|credential|key)/i.test(key), note: existing?.note || '' });
    }
    setDraft({ ...draft, entries: [...merged.values()] });
    setDotenv(null);
    setNotice(`已将 ${imported.length} 项变量加入草稿，请检查后保存。`);
  }

  async function saveDraft() {
    if (!draft) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ sets: EnvSet[] }>('env-vault', 'upsert', draft);
      setSets(res.sets);
      revealRequest.current++; setShown(null);
      if (!selectedId && res.sets[0]) setSelectedId(res.sets[0].id);
      setNotice('配置集已保存并生成历史快照。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportSet(format: 'env' | 'json', includeSecrets: boolean) {
    if (!current) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string }>('env-vault', 'export', { id: current.id, format, includeSecrets });
      setNotice(await saveText(res.text, `${current.name}-${current.env}.${format === 'json' ? 'json' : 'env'}`));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const compareTarget = sets.find((s) => s.id === compareId);
  const diffRows = current && compareTarget ? (() => {
    const left = new Map(current.entries.map((e) => [e.key, e]));
    const right = new Map(compareTarget.entries.map((e) => [e.key, e]));
    return [...new Set([...left.keys(), ...right.keys()])].sort().map((key) => {
      const a = left.get(key); const b = right.get(key);
      const status = !a ? '仅对比集' : !b ? '仅当前集' : a.masked || b.masked ? '已掩码' : a.value === b.value ? '一致' : '不同';
      return { key, a: a?.value ?? '-', b: b?.value ?? '-', status };
    });
  })() : [];

  async function openHistory() {
    if (!current) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ revisions: EnvRevisionDetail[] }>('env-vault', 'revisions', { id: current.id });
      setHistoryList(res.revisions);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function restoreRevision(rev: EnvRevisionDetail) {
    if (!current) return;
    const ok = await confirm({
      title: `恢复配置集「${current.name}」到 ${new Date(rev.at).toLocaleString('zh-CN', { hour12: false })}？`,
      detail: `将恢复该历史版本的 ${rev.count} 项变量，当前内容会自动先保存为新的历史快照。`,
      confirm: '恢复此版本',
      cancel: '取消',
    });
    if (!ok) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ sets: EnvSet[] }>('env-vault', 'restore-revision', { id: current.id, index: rev.index });
      setSets(res.sets);
      setHistoryList(null);
      revealRequest.current++; setShown(null);
      setNotice('已恢复至所选历史版本。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeItem(item: EnvSet) {
    if (!await confirm({ title: "移除配置集「" + item.name + "」？", detail: "将移除配置集、变量和它保存的历史版本。", confirm: "移除配置集", cancel: "取消" })) return;
    try {
      const r = await opsRequest<{ sets: EnvSet[] }>('env-vault', 'remove', { id: item.id });
      setSets(r.sets);
      setSelectedId(prev => r.sets.some(entry => entry.id === prev) ? prev : r.sets[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><KeySquare size={20} /></span>
          <div>
            <h1>团队环境配置与密钥中心</h1>
            <p>敏感值在界面中默认掩码。配置与密钥以明文保存在主机上，并随完整配置备份导出。</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={async () => { if (await allowSwitch()) await load(); }} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && (
            <MotionButton className="run-button" onClick={async (event) => {
              const button = event.currentTarget;
              if (!await allowSwitch()) return;
              directory.open(button);
              setSelectedId('');
              setDraft({ id: '', name: '', project: '', env: 'dev', entries: [{ key: 'APP_PORT', value: '8080', secret: false, note: '' }], updatedAt: '' });
            }}><Plus size={14} />新建配置集</MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <div className="ops-search"><Search size={14} /><input placeholder="按项目 / 环境搜索…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
          {loading ? <Skeleton kind="list" label="读取环境配置" /> : visible.length ? (
            <div className="ops-list">
              {visible.map((s) => (
                <button key={s.id} className="ops-list-item" aria-current={s.id === selectedId} onClick={async (event) => {
                  const button = event.currentTarget;
                  if (s.id !== selectedId && !await allowSwitch()) return;
                  directory.open(button); setSelectedId(s.id);
                }}>
                  <div className="ops-list-item-head env-config-name">
                    <strong>{s.name}</strong>
                    <span className="ops-badge" data-tone={s.env === 'prod' ? 'danger' : 'accent'}>{s.env}</span>
                  </div>
                  <small>{s.project || '未关联项目'} · {s.entries.length} 项变量</small>
                </button>
              ))}
            </div>
          ) : <div className="ops-empty">{filter.trim() ? <>没有匹配的配置集。<button type="button" className="text-button" onClick={() => setFilter('')}>清除筛选</button></> : '暂无环境配置集。'}</div>}
        </aside>

        <div className="ops-card">
            {directory.back}
          {!draft ? <div className="ops-empty">{canEdit ? '选择一个配置集查看或编辑，或选择「新建配置集」。' : sets.length ? '选择配置集查看变量。' : '当前没有可查看的配置集。'}</div> : (
            <>
              <h2>{draft.env} · {draft.name || '新配置集'} · {draft.project || '未关联项目'}</h2>
              <div className="ops-form-grid">
                <label className="ops-field">配置集名称<input readOnly={!canEdit} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="例如：核心后端服务" /></label>
                <label className="ops-field">所属项目<input readOnly={!canEdit} value={draft.project} onChange={(e) => setDraft({ ...draft, project: e.target.value })} placeholder="项目名称" /></label>
                <label className="ops-field">环境标识
                  <select disabled={!canEdit} value={draft.env} onChange={(e) => setDraft({ ...draft, env: e.target.value })}>
                    <option value="dev">dev (开发)</option>
                    <option value="test">test (测试)</option>
                    <option value="staging">staging (预发)</option>
                    <option value="prod">prod (生产)</option>
                  </select>
                </label>
                <div className="ops-row-actions" style={{ alignSelf: 'end' }}>
                  {current && (
                    <>
                      {canReveal && <label><input type="checkbox" checked={exportSecrets} onChange={(e) => setExportSecrets(e.target.checked)} />导出包含明文密钥</label>}
                      <button className="secondary-button" onClick={() => void exportSet('env', canReveal && exportSecrets)}><Download size={14} />导出 .env</button>
                      <button className="secondary-button" onClick={() => void exportSet('json', canReveal && exportSecrets)}><Download size={14} />导出 JSON</button>
                      {sets.length > 1 && <button className="secondary-button" onClick={() => setCompareId(sets.find((s) => s.id !== current.id)?.id || '')}><GitCompareArrows size={14} />环境对比</button>}
                      {(current.revisions?.length ?? 0) > 0 && <button className="secondary-button" disabled={busy} onClick={() => void openHistory()}><History size={14} />版本历史 ({current.revisions?.length})</button>}
                    </>
                  )}
                </div>
              </div>

              <div className="ops-toolbar">
                <strong>变量清单 ({draft.entries.length})</strong>
                {canEdit && <MotionButton className="run-button" busy={busy} onClick={() => void saveDraft()}><Save size={14} />保存配置集</MotionButton>}
                {canEdit && <button className="secondary-button" onClick={() => setDraft({ ...draft, entries: [...draft.entries, { key: '', value: '', secret: false, note: '' }] })}><Plus size={14} />添加变量</button>}
                {canEdit && <button className="secondary-button" onClick={() => setDotenv('')}>粘贴 .env</button>}
              </div>

              <div className="ops-list" style={{ maxHeight: 340 }}>
                {draft.entries.map((entry, idx) => (
                  <div key={idx} className="ops-kv-row">
                    <input style={{ padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      readOnly={!canEdit || entry.masked} title={entry.masked ? '先替换敏感值即可更名' : undefined} aria-label={'变量名称，第 ' + (idx + 1) + ' 行'} placeholder="KEY_NAME" value={entry.key}
                      onChange={(e) => setDraft({ ...draft, entries: draft.entries.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x)) })} />
                    <input style={{ padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--text)', fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      type={entry.secret && !(canReveal && active && shown?.id === draft.id && shown.key === entry.key) ? 'password' : 'text'}
                      autoComplete="off" aria-label={entry.key + ' 的值'} readOnly={!canEdit} placeholder="值"
                      value={canReveal && active && shown?.id === draft.id && shown?.key === entry.key && entry.masked ? shown.value : entry.value}
                      onChange={(e) => setDraft({ ...draft, entries: draft.entries.map((x, i) => (i === idx ? { ...x, value: e.target.value, masked: false } : x)) })} />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--muted)' }}>
                      <input type="checkbox" className="form-check" disabled={!canEdit || (entry.secret && !canReveal)} checked={entry.secret}
                        onChange={(e) => setDraft({ ...draft, entries: draft.entries.map((x, i) => (i === idx ? { ...x, secret: e.target.checked } : x)) })} />
                      敏感
                    </label>
                    {canReveal && entry.secret && <button type="button" className="icon-button" aria-label={'显示或隐藏 ' + entry.key}
                      aria-pressed={shown?.id === draft.id && shown.key === entry.key} onClick={() => void toggleValue(entry.key, entry.masked ? undefined : entry.value, draft.id)}>
                      {shown?.key === entry.key ? <EyeOff size={14} /> : <Eye size={14} />}</button>}
                    <button type="button" className="icon-button" title="复制值" disabled={entry.secret && !(active && canReveal && shown?.id === draft.id && shown.key === entry.key)}
                      onClick={() => void copyText(entry.masked && active && canReveal && shown?.id === draft.id && shown.key === entry.key ? shown.value : entry.value)}><Copy size={13} /></button>
                    {canEdit && <button type="button" className="icon-button" aria-label="删除变量" onClick={() => setDraft({ ...draft, entries: draft.entries.filter((_, i) => i !== idx) })}><Trash2 size={13} /></button>}
                    <input className="env-entry-note" aria-label={(entry.key || '新变量') + ' 的备注'} placeholder="备注" readOnly={!canEdit} maxLength={120}
                      value={entry.note} onChange={event => setDraft({ ...draft, entries: draft.entries.map((item, index) => index === idx ? { ...item, note: event.target.value } : item) })} />
                  </div>
                ))}
              </div>

              {canEdit && (
                <div className="ops-toolbar">
                  {current && <button className="text-button" onClick={() => void removeItem(current)}><Trash2 size={14} />移除配置集</button>}
                </div>
              )}
              {current?.revisions && current.revisions.length > 0 && (
                <small style={{ color: 'var(--muted)' }}>已自动保留最近 {current.revisions.length} 个历史版本 · 最近更新：{new Date(current.updatedAt).toLocaleString('zh-CN', { hour12: false })}（{current.updatedBy || '本机'}）</small>
              )}
            </>
          )}
        </div>
      </div>

      {dotenv !== null && <OpsEditor title="粘贴 .env 变量" draft={{ dotenv }} save={importDotenv} saveLabel="加入配置集草稿" close={() => setDotenv(null)}>
        <p>同名变量会更新值，保留已有备注与敏感标记。</p>
        <EditorTextArea label=".env 内容" name="dotenv" required value={dotenv} onChange={event => setDotenv(event.target.value)} />
      </OpsEditor>}
      {compareId && current && (
        <Modal title={`环境差异对比：${current.name} (${current.env})`} closeLabel="关闭" close={() => setCompareId('')} wide>
          <label className="ops-field">对比目标配置集
            <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
              {sets.filter((s) => s.id !== current.id).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.env})</option>)}
            </select>
          </label>
          <label className="ops-field">差异类型<select value={comparison} onChange={(e) => setComparison(e.target.value)}>
            {['全部', '仅当前集', '仅对比集', '不同', '一致', '已掩码'].map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead><tr><th>键名</th><th>状态</th><th>当前值</th><th>对比值</th></tr></thead>
              <tbody>
                {diffRows.filter((r) => comparison === '全部' || r.status === comparison).map((r) => (
                  <tr key={r.key}>
                    <td><code>{r.key}</code></td>
                    <td><span className="ops-badge" data-tone={r.status === '一致' ? 'ok' : 'warn'}>{r.status}</span></td>
                    <td><code>{r.a}</code></td>
                    <td><code>{r.b}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
      {historyList && current && (
        <Modal title={`版本历史：${current.name} (${current.env})`} closeLabel="关闭" close={() => setHistoryList(null)} wide>
          {historyList.length ? (
            <div className="ops-list">
              {historyList.map((rev) => (
                <details key={`${rev.index}-${rev.at}`} className="ops-list-item">
                  <summary style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span><strong>{new Date(rev.at).toLocaleString('zh-CN', { hour12: false })}</strong> · {rev.by} · {rev.count} 项变量</span>
                    {canEdit && (
                      <button type="button" className="secondary-button" disabled={busy || !canReveal && [...current.entries, ...rev.entries].some(entry => entry.secret)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); void restoreRevision(rev); }}>
                        <RotateCcw size={13} />恢复此版本
                      </button>
                    )}
                  </summary>
                  <div className="ops-table-wrap" style={{ marginTop: 8 }}>
                    <table className="ops-table">
                      <thead><tr><th>键名</th><th>值（敏感项自动掩码）</th><th>备注</th></tr></thead>
                      <tbody>
                        {rev.entries.map((entry, idx) => (
                          <tr key={`${entry.key}-${idx}`}>
                            <td><code>{entry.key}</code></td>
                            <td><code>{entry.value}</code></td>
                            <td>{entry.note || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
            </div>
          ) : <div className="ops-empty">暂无历史版本快照。</div>}
        </Modal>
      )}
    </section>
  );
}
