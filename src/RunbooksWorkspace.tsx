import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { useCallback, useEffect, useState } from 'react';
import { Copy, Play, Plus, RefreshCw, Search, TerminalSquare, Trash2 } from 'lucide-react';
import { MotionButton } from './Motion';
import { OpsEditor, EditorInput, EditorTextArea } from './OpsEditor';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { opsRequest } from './ops-api';
import './ops-workspaces.css';

type RunbookParam = { name: string; label: string; defaultValue: string; required: boolean };
type Runbook = { id: string; name: string; category: string; risk: 'low' | 'medium' | 'high'; description: string; template: string; params: RunbookParam[]; updatedAt: string };

function extractTemplateParams(tpl: string): string[] {
  const names = new Set<string>();
  const re = /\{\{\s*([\w.-]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tpl))) names.add(m[1]);
  return [...names];
}

export default function RunbooksWorkspace({ active, canEdit = true, canRun = true }: { active: boolean; canEdit?: boolean; canRun?: boolean }) {
  const [items, setItems] = useState<Runbook[]>([]);
  const directory = useDirectoryDetail('手册列表');
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [execResult, setExecResult] = useState<{ exitCode: number; durationMs: number; output: string; cancelled?: boolean } | null>(null);
  const [editing, setEditing] = useState<Runbook | null>(null);
  const [loading, setLoading] = useState(true);
  const confirm = useConfirmation();
  const [busy, setBusy] = useState(false);
  const [runId, setRunId] = useState('');
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await opsRequest<{ items: Runbook[] }>('runbooks', 'get');
      setItems(res.items);
      setSelectedId((prev) => (prev && res.items.some((i) => i.id === prev) ? prev : res.items[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) void load(); }, [active, load]);

  const current = items.find((i) => i.id === selectedId);
  useEffect(() => {
    if (!current) { setValues({}); setExecResult(null); return; }
    setValues(Object.fromEntries(current.params.map((p) => [p.name, p.defaultValue])));
    setExecResult(null);
  }, [current]);

  const missing = current?.params.filter(p => p.required && !values[p.name]?.trim()) ?? [];
  const visible = items.filter((i) => `${i.name} ${i.category} ${i.description}`.toLowerCase().includes(filter.trim().toLowerCase()));

  async function saveRunbook() {
    if (!editing) return;
    const detected = extractTemplateParams(editing.template);
    const params = detected.map((name) => {
      const existing = editing.params.find((p) => p.name === name);
      return existing || { name, label: name, defaultValue: '', required: true };
    });
    const res = await opsRequest<{ items: Runbook[] }>('runbooks', 'upsert', { ...editing, params });
    setItems(res.items);
    setEditing(null);
    if (!selectedId && res.items[0]) setSelectedId(res.items[0].id);
    setNotice('运维手册模板已保存。');
  }

  async function runOnHost() {
    if (!current) return;
    if (current.risk === 'high') {
      const ok = await confirm({
        title: `确认执行高风险运维脚本「${current.name}」？`,
        detail: `将在主机上用当前填写的参数执行「${current.name}」。`,
        confirm: '确认执行',
        cancel: '取消',
        context: '运维脚本库与参数化手册',
      });
      if (!ok) return;
    }
    const runId = crypto.randomUUID();
    setRunId(runId); setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ exitCode: number; durationMs: number; output: string; cancelled?: boolean }>('runbooks', 'run', { id: current.id, values, runId });
      setExecResult(res);
      setNotice(res.cancelled ? '执行已停止。' : `执行结束（退出码 ${res.exitCode}，耗时 ${res.durationMs} ms）`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); setRunId(''); setStopping(false); }
  }

  async function stopRun() {
    setStopping(true); setError('');
    try { await opsRequest('runbooks', 'cancel-run', { runId }); }
    catch (failure) { setError((failure as Error).message); setStopping(false); }
  }

  const riskBadge = (risk: Runbook['risk']) => ({ low: { label: '低风险', tone: 'ok' }, medium: { label: '中风险', tone: 'warn' }, high: { label: '高风险', tone: 'danger' } }[risk]);

  async function removeItem(item: Runbook) {
    if (!await confirm({ title: "移除手册模板「" + item.name + "」？", detail: "将从手册库移除模板及其参数定义。", confirm: "移除手册模板", cancel: "取消" })) return;
    try {
      const r = await opsRequest<{ items: Runbook[] }>('runbooks', 'remove', { id: item.id });
      setItems(r.items);
      setSelectedId(prev => r.items.some(entry => entry.id === prev) ? prev : r.items[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><TerminalSquare size={20} /></span>
          <div>
            <h1>运维脚本库与参数化手册</h1>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && (
            <MotionButton className="run-button" onClick={() => setEditing({
              id: '', name: '', category: '日常排障', risk: 'low', description: '', template: 'echo "检查服务 {{service}} 端口 {{port}}"', params: [], updatedAt: '',
            })}><Plus size={14} />新建手册模板</MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <div className="ops-search"><Search size={14} /><input placeholder="筛选脚本或分类…" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
          {loading ? <Skeleton kind="list" label="加载运维脚本库" /> : visible.length ? (
            <div className="ops-list">
              {visible.map((item) => {
                const badge = riskBadge(item.risk);
                return (
                  <button key={item.id} className="ops-list-item" disabled={busy} aria-current={item.id === selectedId} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(item.id); }}>
                    <div className="ops-list-item-head">
                      <strong>{item.name}</strong>
                      <span className="ops-badge" data-tone={badge.tone}>{badge.label}</span>
                    </div>
                    <small>{item.category} · {item.params.length} 个参数</small>
                  </button>
                );
              })}
            </div>
          ) : <div className="ops-empty">{filter.trim() ? <>没有匹配的模板。<button type="button" className="text-button" onClick={() => setFilter('')}>清除筛选</button></> : '暂无运维脚本模板。'}</div>}
        </aside>

        <div className="ops-card">
            {directory.back}
          {!current ? <div className="ops-empty">{canEdit ? '新建手册模板后，可填写参数并预览命令。' : '主机添加手册后，可在这里查看模板与命令预览。'}</div> : (
            <>
              <div className="ops-toolbar">
                <div>
                  <strong>{current.name}</strong>{' '}
                  <span className="ops-badge">{current.category}</span>{' '}
                  <span className="ops-badge" data-tone={riskBadge(current.risk).tone}>{riskBadge(current.risk).label}</span>
                </div>
                <div className="ops-row-actions">
                  {canEdit && <button className="secondary-button" onClick={() => setEditing({ ...current })}>编辑模板</button>}
                  {canEdit && <button className="text-button" onClick={() => void removeItem(current)}><Trash2 size={14} />移除手册模板</button>}
                </div>
              </div>
              {current.description && <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{current.description}</p>}

              {current.params.length > 0 && (
                <div className="ops-form-grid">
                  {current.params.map((p) => (
                    <label key={p.name} className="ops-field">
                      {p.label} ({p.name})
                      <input required={p.required} aria-invalid={p.required && !values[p.name]?.trim() || undefined} value={values[p.name] ?? ''} onChange={(e) => setValues((old) => ({ ...old, [p.name]: e.target.value }))} />
                    </label>
                  ))}
                </div>
              )}

              <div className="ops-toolbar">
                <strong>脚本模板</strong>{missing.length > 0 && <small>待填参数：{missing.map(p => p.label || p.name).join('、')}</small>}
                <div className="ops-row-actions">
                  <MotionButton className="secondary-button" variant="copy" onClick={() => void copyText(current.template).then(() => setNotice('脚本模板已复制。')).catch(e => setError((e as Error).message))}><Copy size={14} />复制模板</MotionButton>
                  {canRun && <MotionButton className="run-button" busy={busy} disabled={missing.length > 0} onClick={() => void runOnHost()}><Play size={14} />在主机执行</MotionButton>}
                  {runId && <button className="secondary-button" disabled={stopping} onClick={() => void stopRun()}>{stopping ? '正在停止…' : '停止执行'}</button>}
                </div>
              </div>
              <pre className="ops-pre">{current.template}</pre>

              {execResult && (
                <div className="ops-card" style={{ background: 'var(--soft)' }}>
                  <div className="ops-toolbar">
                    <strong>{current.name} · 执行输出</strong>
                    <span className="ops-badge" data-tone={execResult.exitCode === 0 ? 'ok' : 'danger'}>exit {execResult.exitCode} · {execResult.durationMs} ms</span>
                  </div>
                  <pre className="ops-pre">{execResult.output || '(无输出)'}</pre>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {editing && (
        <OpsEditor title={editing.id ? '编辑运维手册模板' : '新建运维手册模板'} draft={editing} save={saveRunbook} saveLabel="保存模板" close={() => setEditing(null)} wide>
          {!editing.id && <p>团队共享排障脚本与巡检命令，使用 {'{{参数}}'} 自动生成参数表单并支持授权执行留痕</p>}
          <div className="ops-form-grid">
            <EditorInput label="模板名称" name="name" required data-required="请填写模板名称。" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <label className="ops-field">分类<input value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })} /></label>
            <label className="ops-field">风险等级
              <select value={editing.risk} onChange={(e) => setEditing({ ...editing, risk: e.target.value as Runbook['risk'] })}>
                <option value="low">低风险（只读巡检）</option>
                <option value="medium">中风险（配置重载）</option>
                <option value="high">高风险（变更/清理）</option>
              </select>
            </label>
            <label className="ops-field">用途说明<input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>
            <EditorTextArea label="命令/脚本模板（使用 {{变量名}} 自动生成参数输入框）" full name="template" required data-required="请填写命令或脚本模板。" style={{ minHeight: 160 }} value={editing.template} onChange={(e) => setEditing({ ...editing, template: e.target.value })} />
            {extractTemplateParams(editing.template).map(name => {
              const parameter = editing.params.find(item => item.name === name) ?? { name, label: name, defaultValue: '', required: true };
              const patch = (change: Partial<RunbookParam>) => setEditing({ ...editing, params: [
                ...editing.params.filter(item => item.name !== name), { ...parameter, ...change },
              ] });
              return <fieldset key={name} className="ops-field full">
                <legend>{name}</legend>
                <label>显示名称<input value={parameter.label} onChange={event => patch({ label: event.target.value })} /></label>
                <label>默认值<input value={parameter.defaultValue} onChange={event => patch({ defaultValue: event.target.value })} /></label>
                <label><input type="checkbox" checked={parameter.required} onChange={event => patch({ required: event.target.checked })} />必填</label>
              </fieldset>;
            })}
          </div>
        </OpsEditor>
      )}
    </section>
  );
}
