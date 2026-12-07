import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Container, FolderOpen, Play, Plus, RefreshCw, RotateCw, Save, ScrollText, Square, Trash2 } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { OpsEditor, EditorInput, EditorAction } from './OpsEditor';
import Skeleton from './Skeleton';
import { isOpsDesktop, opsRequest } from './ops-api';
import './ops-workspaces.css';

type RuntimeInfo = { available: boolean; binary: string; version: string; compose: boolean; hint?: string };
type ComposeProject = { id: string; name: string; directory: string; file: string; project: string; updatedAt: string };
type ContainerRow = { id: string; name: string; image: string; state: string; status: string; ports: string; created: string };

export default function ContainersWorkspace({ active, canEdit = true, canControl = true }: { active: boolean; canEdit?: boolean; canControl?: boolean }) {
  const [tab, setTab] = useState<'compose' | 'containers'>('compose');
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [runtimeError, setRuntimeError] = useState('');
  const [projects, setProjects] = useState<ComposeProject[]>([]);
  const [containers, setContainers] = useState<ContainerRow[]>([]);
  const directory = useDirectoryDetail('项目列表');
  const [selectedId, setSelectedId] = useState('');
  const [composePath, setComposePath] = useState('');
  const [composeText, setComposeText] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const [readError, setReadError] = useState('');
  const [output, setOutput] = useState('');
  const [logText, setLogText] = useState('');
  const [logTarget, setLogTarget] = useState('');
  const [loading, setLoading] = useState(true);
  const confirm = useConfirmation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{ id?: string; name: string; directory: string; file: string; project: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await opsRequest<{ runtime: RuntimeInfo; runtimeError: string; projects: ComposeProject[]; containers: ContainerRow[] }>('containers', 'get');
      setRuntime(data.runtime);
      setRuntimeError(data.runtimeError || '');
      setProjects(data.projects);
      setContainers(data.containers);
      setSelectedId((prev) => (prev && data.projects.some((p) => p.id === prev) ? prev : data.projects[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) void load(); }, [active, load]);

  useEffect(() => {
    setReadError('');
    if (!selectedId) { setComposePath(''); setComposeText(''); return; }
    let current = true;
    setComposeText(''); setComposePath('');
    void opsRequest<{ path: string; content: string }>('containers', 'read-compose', { id: selectedId })
      .then(res => { if (current) { setComposePath(res.path); setComposeText(res.content); } })
      .catch(e => { if (current) setReadError((e as Error).message); });
    return () => { current = false; };
  }, [selectedId, readAttempt]);

  async function saveCompose() {
    if (!selectedId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ path: string }>('containers', 'save-compose', { id: selectedId, content: composeText });
      setNotice(`已备份原文件并保存 ${res.path}`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function runCompose(op: string) {
    if (!selectedId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ output: string }>('containers', 'compose-action', { id: selectedId, op });
      setOutput(res.output);
      setNotice(`Compose ${op} 执行完成。`);
      await load();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function runContainer(containerId: string, op: string) {
    setBusy(true); setError('');
    try {
      await opsRequest('containers', 'container-action', { containerId, op });
      setNotice(`容器 ${containerId} 已执行 ${op}`);
      await load();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function viewLogs(containerId: string, name: string) {
    setBusy(true); setError(''); setLogTarget(name);
    try {
      const res = await opsRequest<{ text: string }>('containers', 'logs', { containerId, tail: 150 });
      setLogText(res.text || '(无日志输出)');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeProject(project: ComposeProject) {
    if (!await confirm({ title: `移除 Compose 登记「${project.name}」？`, detail: '仅从 DevKit 移除项目登记，不会删除磁盘上的编排文件或正在运行的容器。', confirm: '移除登记', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const result = await opsRequest<{ projects: ComposeProject[] }>('containers', 'remove-project', { id: project.id });
      setProjects(result.projects); setSelectedId(result.projects[0]?.id ?? '');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function saveProject() {
    if (!editing) return;
    const res = await opsRequest<{ projects: ComposeProject[] }>('containers', 'save-project', editing);
    setProjects(res.projects);
    setEditing(null);
    if (!selectedId && res.projects[0]) setSelectedId(res.projects[0].id);
    setNotice('Compose 项目已登记。');
  }

  const currentProject = projects.find((p) => p.id === selectedId);

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Container size={20} /></span>
          <div>
            <h1>容器与 Compose 管理</h1>
            <details className="ops-intro"><summary>容器运行环境说明</summary><p>集中维护 Docker / Podman Compose 编排文件、检查语法、查看容器状态与限量日志</p></details>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && <MotionButton className="run-button" onClick={() => setEditing({ name: '', directory: '', file: 'docker-compose.yml', project: '' })}><Plus size={14} />登记 Compose</MotionButton>}
        </div>
      </header>

      {runtime && (
        <div className="ops-banner-note" data-tone={runtime.available && !runtimeError ? undefined : 'warn'}>
          <span>
            {runtime.available
              ? `容器引擎：${runtime.binary} ${runtime.version} · Compose 插件：${runtime.compose ? '可用' : '未检测到'}${runtimeError ? ` · ${runtimeError}` : ''}`
              : runtime.hint}
          </span>
          <span className="ops-badge" data-tone={runtime.available ? 'ok' : 'warn'}>{containers.length} 个容器 · {projects.length} 个编排</span>
        </div>
      )}
      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <SegmentedControl label="容器视图" value={tab}
        options={[{ value: 'compose', label: `Compose 编排 (${projects.length})` }, { value: 'containers', label: `本机容器 (${containers.length})` }]}
        onChange={(v) => setTab(v as 'compose' | 'containers')} />

      {loading ? <Skeleton kind="list" label="读取容器与编排状态" /> : tab === 'compose' ? (
        <div className="ops-split" {...directory.split}>
          <aside className="ops-card">
            {projects.length ? (
              <div className="ops-list">
                {projects.map((p) => (
                  <button key={p.id} className="ops-list-item" disabled={busy} aria-current={p.id === selectedId} onClick={(e) => { directory.open(e.currentTarget); setSelectedId(p.id); }}>
                    <div className="ops-list-item-head"><strong>{p.name}</strong><span className="ops-badge">{p.file}</span></div>
                    <small title={p.directory}>{p.directory}</small>
                  </button>
                ))}
              </div>
            ) : <div className="ops-empty">尚未登记 Compose 项目目录。</div>}
          </aside>
          <div className="ops-card">
            {directory.back}
            {!currentProject ? <div className="ops-empty">{canEdit ? '登记项目后，可在这里查看、编辑和备份编排文件。' : '主机登记项目后，可在这里查看编排文件。'}</div> : (
              <>
                <div className="ops-toolbar">
                  <div><strong>{currentProject.name}</strong> <small style={{ color: 'var(--muted)' }}>{composePath}</small></div>
                  <div className="ops-row-actions">
                    {canEdit && <MotionButton className="secondary-button" busy={busy} disabled={!composePath} onClick={() => void saveCompose()}><Save size={14} />备份并保存文件</MotionButton>}
                    {canControl && runtime?.compose && (
                      <>
                        <button className="secondary-button" disabled={busy} onClick={() => void runCompose('config')}><CheckCircle2 size={14} />校验语法</button>
                        <button className="run-button" disabled={busy} onClick={() => void runCompose('up')}><Play size={14} />启动 / 重建整栈</button>
                        <button className="secondary-button" disabled={busy} onClick={() => void runCompose('restart')}><RotateCw size={14} />重启整栈</button>
                        <button className="secondary-button" disabled={busy} onClick={() => void runCompose('down')}><Square size={14} />停止栈</button>
                      </>
                    )}
                    {canEdit && <button className="text-button" disabled={busy} onClick={() => void removeProject(currentProject)}><Trash2 size={14} />移除登记</button>}
                  </div>
                </div>
                {readError && <div className="ops-banner-note" role="alert" data-tone="error">
                  {readError}<button className="secondary-button" onClick={() => setReadAttempt(attempt => attempt + 1)}>重新读取编排文件</button>
                </div>}
                <label className="ops-field">
                  Compose YAML 内容
                  <textarea style={{ minHeight: 280 }} readOnly={!canEdit || !composePath} value={composeText} onChange={(e) => setComposeText(e.target.value)} />
                </label>
                {output && <pre className="ops-pre">{output}</pre>}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="ops-card">
          {containers.length ? (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead><tr><th>容器名</th><th>镜像</th><th>状态</th><th>端口</th><th>操作</th></tr></thead>
                <tbody>
                  {containers.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.name}</strong><div><small style={{ color: 'var(--muted)' }}>{c.id.slice(0, 12)}</small></div></td>
                      <td><code>{c.image}</code></td>
                      <td><span className="ops-badge" data-tone={c.state === 'running' ? 'ok' : 'warn'}>{c.status || c.state}</span></td>
                      <td><code>{c.ports || '-'}</code></td>
                      <td>
                        <div className="ops-row-actions">
                          <button className="text-button" onClick={() => void viewLogs(c.id, c.name)}><ScrollText size={13} />日志</button>
                          {canControl && c.state !== 'running' && <button className="text-button" onClick={() => void runContainer(c.id, 'start')}>启动</button>}
                          {canControl && c.state === 'running' && <button className="text-button" onClick={() => void runContainer(c.id, 'stop')}>停止</button>}
                          {canControl && <button className="text-button" onClick={() => void runContainer(c.id, 'restart')}>重启</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="ops-empty">当前没有可显示的容器实例。</div>}
          {logTarget && (
            <div className="ops-card" style={{ background: 'var(--soft)' }}>
              <strong>最近 150 行日志 · {logTarget}</strong>
              <pre className="ops-pre">{logText}</pre>
            </div>
          )}
        </div>
      )}

      {editing && (
        <OpsEditor title="登记 Compose 编排项目" draft={editing} save={saveProject} saveLabel="保存登记" fieldForError={message => message.includes("绝对目录") ? "directory" : undefined} close={() => setEditing(null)}>
          <div className="ops-form-grid">
            <EditorInput label="项目名称" full name="name" required data-required="请填写项目名称。" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="例如：核心中间件栈" />
            <EditorInput label="Compose 绝对目录" full name="directory" required data-required="请填写 Compose 绝对目录路径。" style={{ flex: 1 }} value={editing.directory} onChange={(e) => setEditing({ ...editing, directory: e.target.value })} placeholder="/srv/docker/app"
                action={isOpsDesktop() && <EditorAction className="secondary-button" run={() => opsRequest<string>('containers', 'pick-directory').then((p) => { if (p) setEditing((old) => old && { ...old, directory: p }); })}><FolderOpen size={14} />选择目录</EditorAction>} />
            <label className="ops-field">文件名<input value={editing.file} onChange={(e) => setEditing({ ...editing, file: e.target.value })} /></label>
            <label className="ops-field">关联项目<input value={editing.project} onChange={(e) => setEditing({ ...editing, project: e.target.value })} /></label>
          </div>
        </OpsEditor>
      )}
    </section>
  );
}
