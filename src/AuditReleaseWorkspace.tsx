import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardCheck, Plus, RefreshCw, Search, ShieldAlert, Trash2 } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { Modal, ModalCancel } from './project-components';
import { auditAction, auditOutcome } from './audit-labels';
import { workspaceModules } from './catalog';
import { RelatedLink } from './related-workspaces';
import Skeleton from './Skeleton';
import { opsRequest } from './ops-api';
import './ops-workspaces.css';

type CheckItem = { id: string; label: string; module: string; done: boolean };
type ReleaseTicket = {
  id: string; title: string; version: string; project: string; gitRef: string;
  status: 'draft' | 'ready' | 'released' | 'rolled-back'; rollbackPlan: string; notes: string;
  checklist: CheckItem[]; updatedAt: string; updatedBy?: string;
};
type AuditEntry = { at: string; visitor?: string; action: string; detail?: string; outcome: string };

const statusMeta: Record<ReleaseTicket['status'], { label: string; tone?: string }> = {
  draft: { label: '草稿' },
  ready: { label: '待发布', tone: 'accent' },
  released: { label: '已发布', tone: 'ok' },
  'rolled-back': { label: '已回滚', tone: 'danger' },
};

export default function AuditReleaseWorkspace({ active, canEdit = true }: { active: boolean; canEdit?: boolean }) {
  const [tab, setTab] = useState<'releases' | 'audit'>('releases');
  const [releases, setReleases] = useState<ReleaseTicket[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const directory = useDirectoryDetail('发布单列表');
  const [selectedId, setSelectedId] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const [editing, setEditing] = useState<ReleaseTicket | null>(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const confirm = useConfirmation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const requestVersion = useRef(0);
  const initialized = useRef(false);
  const saving = useRef(false);
  const latestQuery = useRef('');
  latestQuery.current = auditQuery;
  const load = useCallback(async (query = '', initial = false) => {
    const version = ++requestVersion.current;
    if (initial || !initialized.current) setLoading(true);
    else setSearching(true);
    try {
      const data = await opsRequest<{ releases: ReleaseTicket[]; audit: AuditEntry[] }>('audit-release', 'get', { query });
      if (version !== requestVersion.current) return;
      initialized.current = true;
      setReleases(data.releases);
      setAudit(data.audit);
      setSelectedId((prev) => (prev && data.releases.some((r) => r.id === prev) ? prev : data.releases[0]?.id || ''));
      setError('');
    } catch (e) { if (version === requestVersion.current) setError((e as Error).message); }
    finally {
      if (version === requestVersion.current) {
        setLoading(false);
        setSearching(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const delay = initialized.current ? 180 : 0;
    const timer = window.setTimeout(() => { void load(auditQuery, !initialized.current); }, delay);
    return () => {
      window.clearTimeout(timer);
      requestVersion.current++;
    };
  }, [active, load, auditQuery]);

  const current = releases.find((r) => r.id === selectedId);

  async function removeRelease(ticket: ReleaseTicket) {
    if (!await confirm({ title: `删除发布单「${ticket.title}」？`, detail: '删除后该发布单及其核查清单无法恢复，审计日志仍会保留。', confirm: '删除发布单', cancel: '取消' })) return;
    if (saving.current) return;
    saving.current = true; requestVersion.current++; setBusy(true); setError('');
    try {
      const data = await opsRequest<{ releases: ReleaseTicket[]; audit: AuditEntry[] }>('audit-release', 'remove', { id: ticket.id });
      setReleases(data.releases); setSelectedId(data.releases[0]?.id ?? '');
      await load(latestQuery.current);
    } catch (failure) { setError((failure as Error).message); }
    finally { saving.current = false; setBusy(false); }
  }

  async function saveRelease(ticket: ReleaseTicket) {
    if (saving.current) return;
    saving.current = true; requestVersion.current++; setBusy(true); setError('');
    try {
      const data = await opsRequest<{ releases: ReleaseTicket[]; audit: AuditEntry[] }>('audit-release', 'upsert', ticket);
      setReleases(data.releases);
      setEditing(null);
      await load(latestQuery.current);
      setSelectedId(ticket.id || data.releases[0]?.id || '');
      setNotice('发布单已更新。');
    } catch (e) { setError((e as Error).message); }
    finally { saving.current = false; setBusy(false); }
  }

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><ClipboardCheck size={20} /></span>
          <div>
            <h1>发布单与操作审计中心</h1>
            <p>{tab === 'releases' ? '团队发布单' : '共享访问与运维变更记录'}</p>
            <details className="ops-intro"><summary>流程说明</summary><p>跨模块聚合共享访问与运维变更审计记录，维护带核查清单与回滚预案的团队发布单</p></details>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load(auditQuery)} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && (
            <MotionButton className="run-button" onClick={() => setEditing({
              id: '', title: '', version: '', project: '', gitRef: 'main', status: 'draft', rollbackPlan: '', notes: '',
              checklist: [
                { id: 'c1', label: '核对 Git 提交与构建产物', module: 'git', done: false },
                { id: 'c2', label: '核对环境配置与密钥变更', module: 'env-vault', done: false },
                { id: 'c3', label: '替换应用服务并验证监控健康', module: 'jar', done: false },
              ],
              updatedAt: '',
            })}><Plus size={14} />新建发布单</MotionButton>
          )}
        </div>
      </header>

      {error && !editing && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <SegmentedControl label="发布与审计视图" value={tab}
        options={[{ value: 'releases', label: `发布单 (${releases.length})` }, { value: 'audit', label: `操作审计日志 (${audit.length})` }]}
        onChange={(v) => setTab(v as 'releases' | 'audit')} />

      {loading ? <Skeleton kind="list" label="加载发布与审计数据" /> : tab === 'releases' ? (
        <div className="ops-split" {...directory.split}>
          <aside className="ops-card">
            {releases.length ? (
              <div className="ops-list">
                {releases.map((r) => (
                  <button key={r.id} className="ops-list-item" aria-current={r.id === selectedId} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(r.id); }}>
                    <div className="ops-list-item-head">
                      <strong>{r.title}</strong>
                      <span className="ops-badge" data-tone={statusMeta[r.status].tone}>{statusMeta[r.status].label}</span>
                    </div>
                    <small>{[r.version, r.project, r.gitRef].filter(Boolean).join(' · ') || '未填写版本'}</small>
                  </button>
                ))}
              </div>
            ) : <div className="ops-empty">尚未创建发布单。</div>}
          </aside>
          <div className="ops-card">
            {directory.back}
            {!current ? <div className="ops-empty">{canEdit ? '新建发布单可记录版本、核查项和回滚预案。' : '主机创建发布单后，可在这里核对版本和发布进度。'}</div> : (
              <>
                <div className="ops-toolbar">
                  <div>
                    <strong>{current.title}</strong>{' '}
                    <span className="ops-badge" data-tone={statusMeta[current.status].tone}>{statusMeta[current.status].label}</span>{' '}
                    {current.version && <span className="ops-badge">{current.version}</span>}
                  </div>
                  <div className="ops-row-actions">
                    {canEdit && <button className="secondary-button" onClick={() => setEditing({ ...current, checklist: current.checklist.map((c) => ({ ...c })) })}>编辑发布单</button>}
                    {canEdit && <button className="text-button" disabled={busy} onClick={() => void removeRelease(current)}><Trash2 size={14} />删除</button>}
                  </div>
                </div>
                <small style={{ color: 'var(--muted)' }}>
                  项目：{current.project || '-'} · Git 引用：{current.gitRef || '-'} · 更新：{new Date(current.updatedAt).toLocaleString('zh-CN', { hour12: false })}（{current.updatedBy || '本机'}）
                </small>
                <strong>发版核查清单 ({current.checklist.filter((c) => c.done).length}/{current.checklist.length})</strong>
                <div className="ops-list">
                  {current.checklist.map((item) => {
                    const module = workspaceModules.find(entry => entry.id === item.module || entry.name === item.module);
                    return <div key={item.id} className="ops-check-row">
                      <label className="ops-check-row">
                      <input type="checkbox" className="form-check" disabled={!canEdit || busy || searching} checked={item.done} onChange={(e) => {
                        const updated = { ...current, checklist: current.checklist.map((c) => (c.id === item.id ? { ...c, done: e.target.checked } : c)) };
                        void saveRelease(updated);
                      }} />
                      <span style={{ textDecoration: item.done ? 'line-through' : undefined, opacity: item.done ? 0.65 : 1 }}>{item.label}</span>
                      </label>
                      {module && <RelatedLink page={module.id}>{module.name}</RelatedLink>}
                    </div>;
                  })}
                </div>
                {current.rollbackPlan && (
                  <details><summary>回滚预案</summary>
                    <pre className="ops-pre">{current.rollbackPlan}</pre>
                  </details>
                )}
                {current.notes && (
                  <>
                    <strong>发布说明</strong>
                    <pre className="ops-pre">{current.notes}</pre>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="ops-card">
          <div className="ops-toolbar">
            <div className="ops-search"><Search size={14} /><input placeholder="按操作人、模块、动作或状态筛选…" value={auditQuery} onChange={(e) => setAuditQuery(e.target.value)} /></div>
            <span className="ops-badge"><ShieldAlert size={12} />{searching ? '筛选中…' : '显示最近最多 250 条审计事件'}</span>
          </div>
          {audit.length ? (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead><tr><th>时间</th><th>操作者</th><th>模块与动作</th><th>详情</th><th>结果</th></tr></thead>
                <tbody>
                  {audit.map((entry, idx) => (
                    <tr key={idx}>
                      <td><small>{entry.at ? new Date(entry.at).toLocaleString('zh-CN', { hour12: false }) : '-'}</small></td>
                      <td>{entry.visitor || '共享口令 / 本机'}</td>
                      <td>{auditAction(entry.action)}</td>
                      <td>{(entry.detail?.length ?? 0) > 64 ? <details><summary>查看操作详情</summary><pre className="ops-pre">{entry.detail}</pre></details> : entry.detail || '-'}</td>
                      <td><span className="ops-badge" data-tone={entry.outcome === 'ok' ? 'ok' : 'danger'}>{auditOutcome(entry.outcome)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="ops-empty">暂无匹配的审计记录。</div>}
        </div>
      )}

      {editing && (
        <Modal title={editing.id ? '编辑发布单' : '新建发布单'} closeLabel="关闭" close={() => setEditing(null)} draft={editing} busy={busy} feedback={error} wide footer={<footer>
          <ModalCancel />
          <MotionButton className="run-button" busy={busy} onClick={() => void saveRelease(editing)}>保存发布单</MotionButton>
        </footer>}>
           <div className="ops-form-grid">
            <label className="ops-field full">发布单标题<input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="例如：订单中心 v3.2.0 生产发版" /></label>
            <label className="ops-field">版本号<input value={editing.version} onChange={(e) => setEditing({ ...editing, version: e.target.value })} placeholder="v3.2.0" /></label>
            <label className="ops-field">关联项目<input value={editing.project} onChange={(e) => setEditing({ ...editing, project: e.target.value })} /></label>
            <label className="ops-field">Git 分支 / Tag<input value={editing.gitRef} onChange={(e) => setEditing({ ...editing, gitRef: e.target.value })} /></label>
            <label className="ops-field">当前状态
              <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as ReleaseTicket['status'] })}>
                <option value="draft">草稿</option>
                <option value="ready">待发布</option>
                <option value="released">已发布</option>
                <option value="rolled-back">已回滚</option>
              </select>
            </label>
            <label className="ops-field full">回滚预案<textarea value={editing.rollbackPlan} onChange={(e) => setEditing({ ...editing, rollbackPlan: e.target.value })} placeholder="服务备份回退步骤与 Nginx 恢复说明…" /></label>
            <label className="ops-field full">变更备注<textarea value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></label>
            <div className="ops-field full">
              <div className="ops-toolbar">
                <strong>发版核查清单 ({editing.checklist.length})</strong>
                <button type="button" className="secondary-button" onClick={() => setEditing({
                  ...editing,
                  checklist: [...editing.checklist, { id: `c-${Date.now()}-${editing.checklist.length}`, label: '', module: '', done: false }],
                })}><Plus size={13} />添加核查项</button>
              </div>
              <div className="ops-list">
                {editing.checklist.map((item, idx) => (
                  <div key={item.id || idx} className="ops-row-actions">
                    <input style={{ flex: 2 }} placeholder="核查项说明" value={item.label} onChange={(e) => setEditing({
                      ...editing,
                      checklist: editing.checklist.map((c, i) => (i === idx ? { ...c, label: e.target.value } : c)),
                    })} />
                    <select style={{ flex: 1 }} aria-label="关联栏目" value={workspaceModules.find(module => module.name === item.module)?.id ?? item.module} onChange={(event) => setEditing({
                      ...editing,
                      checklist: editing.checklist.map((c, i) => (i === idx ? { ...c, module: event.target.value } : c)),
                    })}>
                      <option value="">无关联栏目</option>
                      {workspaceModules.map(module => <option key={module.id} value={module.id}>{module.name}</option>)}
                    </select>
                    <button type="button" className="icon-button" aria-label="删除核查项" onClick={() => setEditing({
                      ...editing,
                      checklist: editing.checklist.filter((_, i) => i !== idx),
                    })}><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
