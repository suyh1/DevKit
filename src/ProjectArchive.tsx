import { useCallback, useEffect, useRef, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import { findArchiveFolder } from './archive-path';
import ArchiveFolderAuthorization from './ArchiveFolderAuthorization';
import Skeleton from './Skeleton';
import { remoteRequest } from './workspace-remote';
import {
  ArrowUp,
  Bookmark,
  Plus,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FileArchive,
  Folder,
  FolderOpen,
  FolderTree,
  Layers3,
  PackageOpen,
  Play,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Modal } from './project-components';
import { ArchiveJobs, ArchivePreview, ArchiveSearch, type Job, type Preview } from './ArchiveResults';
import './project-archive.css';

type Rule = {
  rootId: string;
  folder: string[];
  mode: 'children' | 'current';
  projects: string[];
  separate: boolean;
  format: 'zip' | 'tar.gz';
  hidden: boolean;
  env: boolean;
  excludes: { name: string; scope: 'first' | 'any' }[];
  encrypt: boolean;
  splitMiB: number;
  saveOutput: boolean;
};
type Root = {
  id: string;
  label: string;
  host: string;
  mode: string;
  platform: string;
  output: boolean;
  path?: string;
  hostId?: string;
  fixedExcludes?: string[];
  outputPath?: string;
};
export type ArchiveState = {
  roots: Root[];
  hosts: { id: string; name: string; mode: string }[];
  jobs: Job[];
  presets: { id: string; name: string; rule: Rule; editable: boolean }[];
};
declare global {
  interface Window {
    devkitProjectArchive?: {
      request: (action: string, value: unknown) => Promise<{ data?: unknown; error?: string }>;
    };
  }
}
let deviceKey: string | undefined;
function presetDevice() {
  if (!deviceKey) {
    try {
      deviceKey = localStorage.getItem('devkit.archive.rule-device') || requestId();
      localStorage.setItem('devkit.archive.rule-device', deviceKey);
    } catch {
      deviceKey = requestId();
    }
  }
  return deviceKey;
}
async function request<T>(action: string, value: unknown = {}): Promise<T> {
  if (!window.devkitProjectArchive)
    return remoteRequest<T>('project-archive', action, {
      ...(value as object),
      presetDevice: presetDevice(),
    });
  const result = await window.devkitProjectArchive.request(action, value);
  if (result.error) throw new Error(result.error);
  return result.data as T;
}
function defaultRule(root?: Root): Rule {
  return {
    rootId: root?.id || '',
    folder: [],
    mode: 'current',
    projects: [],
    separate: false,
    format: root?.platform === 'win32' ? 'zip' : 'tar.gz',
    hidden: false,
    env: true,
    excludes: ['node_modules', 'dist', '.vite', 'devkit-vite-cache'].map((name) => ({ name, scope: 'any' })),
    encrypt: false,
    splitMiB: 0,
    saveOutput: false,
  };
}
function requestId() {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
export default function ProjectArchive({
  active,
  access,
  seed,
}: {
  active: boolean;
  access?: { create: boolean; download: boolean };
  seed?: { path: string };
}) {
  const admin = !!window.devkitProjectArchive,
    create = access?.create ?? admin,
    download = access?.download ?? admin;
  const [state, setState] = useState<ArchiveState>(),
    [rule, setRule] = useState<Rule>(defaultRule),
    [dirs, setDirs] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>(),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [filter, setFilter] = useState(''),
    [page, setPage] = useState(0),
    [newName, setNewName] = useState(''),
    [presetName, setPresetName] = useState(''),
    [password, setPassword] = useState('');
  const [authorizationPath, setAuthorizationPath] = useState<string>();
  const [resultId, setResultId] = useState('');
  const [resultsOpen, setResultsOpen] = useState(false);
  const [choosingPath, setChoosingPath] = useState(false);
  const pathButton = useRef<HTMLButtonElement>(null);
  const [listedPath, setListedPath] = useState('');
  const [attempt, retryBrowse] = useState(0);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusName = useRef(false);
  const [panel, setPanel] = useState<'rules' | 'exclude' | 'options' | 'preview' | null>(null);
  const [section, setSection] = useState<'projects' | 'settings'>('projects');
  const [presetId, setPresetId] = useState('');
  const [presetFilter, setPresetFilter] = useState('');
  const root = state?.roots.find((r) => r.id === rule.rootId);
  const stateRead = useRef(0);
  const update = (fields: Partial<Rule>) => {
    setRule((r) => ({ ...r, ...fields }));
    setPreview(undefined);
    setNotice('');
  };
  const refresh = useCallback(async () => {
    const version = ++stateRead.current;
    const data = await request<ArchiveState>('get');
    if (version === stateRead.current) setState(data);
    return data;
  }, []);
  const generation = useRef(0),
    running = useRef(false),
    lastSeed = useRef<typeof seed>(undefined);
  const hasJobs = state?.jobs.some((j) => !j.finished);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const load = async () => {
      const version = ++stateRead.current;
      try {
        const data = await request<ArchiveState>('get');
        if (!disposed && version === stateRead.current) {
          setState(data);
          setRule((r) => {
            if (data.roots.some((item) => item.id === r.rootId) || (!r.rootId && !data.roots.length)) return r;
            return defaultRule(data.roots[0]);
          });
        }
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      }
    };
    void load();
    const timer = hasJobs ? window.setInterval(() => void load(), 1000) : undefined;
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [active, hasJobs]);
  useEffect(() => {
    if (!active || !state || !seed || lastSeed.current === seed) return;
    lastSeed.current = seed;
    const match = findArchiveFolder(state.roots, seed.path);
    setSection('projects');
    setChoosingPath(false);
    setError('');
    setNotice('');
    if (match) {
      setPresetId('');
      setPresetName('');
      setPassword('');
      setPreview(undefined);
      setRule({ ...defaultRule(match.root), folder: match.folder });
      setAuthorizationPath(undefined);
    } else if (admin) {
      setAuthorizationPath(seed.path);
    }
  }, [active, admin, seed, state]);
  const folderKey = JSON.stringify(rule.folder);
  const browseKey = JSON.stringify([rule.rootId, rule.folder]);
  useEffect(() => {
    generation.current++;
    setListedPath('');
    setPreview(undefined);
    setFilter('');
    setPage(0);
    setDirs([]);
    if (!active || !create || !rule.rootId) {
      setLoading(false);
      return;
    }
    let disposed = false;
    setLoading(true);
    request<string[]>('browse', { ...rule, hidden: false })
      .then((list) => {
        if (disposed) return;
        setDirs(list);
        setListedPath(browseKey);
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [active, create, browseKey, attempt]);
  async function act(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function newDraft(next?: Root) {
    setChoosingPath(false);
    setRule(defaultRule(next));
    setPresetId('');
    setPresetName('');
    setPassword('');
    setPreview(undefined);
    setNewName('');
    setSection('projects');
    setNotice('');
    setError('');
    setFilter('');
    setPage(0);
  }
  function choosePath(rootId: string, folder: string[]) {
    setLoading(true);
    setDirs([]);
    setError('');
    update({ rootId, folder, projects: [], saveOutput: rootId === rule.rootId && rule.saveOutput });
  }
  useEffect(() => {
    if (focusName.current) {
      nameInput.current?.focus();
      focusName.current = false;
    }
  });
  async function start(input: Rule, name = presetName) {
    if (input.encrypt && password.length < 8) throw new Error('请输入本次 ZIP 密码（至少 8 字）。');
    const result = await request<Job>('start', {
      ...input,
      ruleName: name.trim(),
      password: input.encrypt ? password : undefined,
      requestId: requestId(),
    });
    setPassword('');
    await refresh();
    setPanel(null);
    setResultId(result.id);
    setChoosingPath(false);
    setResultsOpen(true);
    setNotice('规则已提交执行。');
  }
  const filtered = dirs.filter(
    (n) => (!rule.hidden || !n.startsWith('.')) && n.toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const resetPreset = (p: ArchiveState['presets'][number]) => {
    setSection('projects');
    setChoosingPath(false);
    setRule(p.rule);
    setPresetId(p.id);
    setPanel(null);
    setNotice('');
    setError('');
    setPresetName(p.name);
    setPassword('');
    setPreview(undefined);
  };
  async function saveRule() {
    const name = presetName.trim();
    if (selected?.editable) {
      await request('save-preset', { ...rule, id: selected.id, name });
    } else {
      const saved = await request<ArchiveState['presets'][number]>('create-preset', { ...rule, name });
      setPresetId(saved.id);
    }
    setPresetName(name);
    await refresh();
    setNotice('规则已保存。');
  }
  function removePreset(preset: ArchiveState['presets'][number]) {
    if (!window.confirm('删除规则「' + preset.name + '」？来源目录可继续用于其他规则。')) return;
    void act(async () => {
      await request('delete-preset', { id: preset.id });
      await refresh();
      if (preset.id === presetId) {
        setPresetId('');
        setPresetName('');
      }
      setNotice('规则已删除。');
    });
  }
  function removeSource(source: Root) {
    if (!window.confirm('撤销文件夹「' + source.label + '」的授权？使用此授权的规则将被删除，相关执行将停止。'))
      return;
    void act(async () => {
      await request('remove-root', { id: source.id });
      const data = await refresh();
      if (rule.rootId === source.id) newDraft(data.roots[0]);
      else if (presetId && !data.presets.some((p) => p.id === presetId)) setPresetId('');
      setNotice('文件夹授权已撤销。');
    });
  }
  const selected = state?.presets.find((p) => p.id === presetId);
  const modified =
    selected &&
    (selected.name !== presetName.trim() ||
      Object.keys(rule).some((key) => {
        const k = key as keyof Rule;
        return JSON.stringify(rule[k]) !== JSON.stringify(selected.rule[k]);
      }));
  const count = rule.mode === 'current' ? 1 : rule.projects.length;
  const ready = !!root && listedPath === browseKey && !loading && count > 0;
  const pathBase = (root?.mode !== 'share' && root?.path) || root?.label || '';
  const separator = root?.platform === 'win32' && pathBase.includes('\\') ? '\\' : '/';
  const projectPath = rule.folder.length
    ? pathBase.replace(/[\\/]+$/, '') + separator + rule.folder.join(separator)
    : pathBase;
  const close = () => setPanel(null);
  function run() {
    if (rule.encrypt && password.length < 8) {
      setPanel('options');
      setError('请输入本次 ZIP 密码（至少 8 字）。');
    } else void act(() => start(rule));
  }
  function showPreview() {
    setPanel('preview');
    setPreview(undefined);
    void act(async () => {
      const seq = generation.current;
      const result = await request<Preview>('preview', rule);
      if (seq === generation.current) setPreview(result);
    });
  }
  const panelTitles = {
    rules: '切换打包规则',
    exclude: '排除规则',
    options: '归档选项',
    preview: '归档预览',
  };
  return (
    <section className="project-archive">
      <header className="ar-hero">
        <div>
          <div className="ar-host">
            <Server size={14} />
            {root?.host || '共享工作台'}
          </div>
          <h1>代码项目打包</h1>
          <p>{root ? [root.label, ...rule.folder].join(' / ') : '项目归档与下载'}</p>
        </div>
        <div className="ar-hero-art" aria-hidden="true">
          <FileArchive />
        </div>
      </header>
      {admin && state && (
        <section className="ar-card ar-grants" aria-label="文件夹授权管理">
          <div className="ar-card-heading">
            <span className="ar-icon">
              <FolderOpen />
            </span>
            <h2>授权文件夹</h2>
            <button disabled={busy} onClick={() => setAuthorizationPath('')}>
              <Plus />
              添加授权
            </button>
          </div>
          {state.roots.length ? (
            <details>
              <summary>查看已授权的 {state.roots.length} 个文件夹</summary>
              <ul className="ar-scroll ar-grant-list">
                {state.roots.map((r) => (
                  <li key={r.id}>
                    <div>
                      <strong>{r.label}</strong>
                      <small>
                        {r.host}
                        {r.path && r.mode !== 'share' && ' · ' + r.path}
                      </small>
                    </div>
                    <button disabled={busy} aria-label={'撤销授权 ' + r.label} onClick={() => removeSource(r)}>
                      撤销授权
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <small>先授权要打包的文件夹，所有规则都可以使用。</small>
          )}
        </section>
      )}
      {error && !panel && (
        <p className="ar-alert" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="ar-notice" role="status">
          <Check size={15} />
          {notice}
        </p>
      )}
      {!state && !error && <Skeleton kind="list" label="正在读取打包规则…" />}
      {create && state && (
        <>
          <div className="ar-toolbar">
            <div className="ar-actions">
              <button
                disabled={busy}
                onClick={() => {
                  focusName.current = true;
                  newDraft(root || state.roots[0]);
                }}
              >
                <Plus />
                新建规则
              </button>
              {!!state.presets.length && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setPresetFilter('');
                    setPanel('rules');
                  }}
                >
                  <ChevronDown />
                  切换规则
                </button>
              )}
            </div>
            <div className="ar-actions">
              <button disabled={busy || !ready} onClick={showPreview}>
                <Eye />
                预览
              </button>
              <button className="ar-primary" disabled={busy || !ready} onClick={run}>
                <Play />
                执行规则
              </button>
            </div>
          </div>
          <fieldset className="ar-grid" data-section={section} disabled={busy}>
            <div className="ar-section-picker">
              <SegmentedControl
                label="配置面板"
                value={section}
                onChange={setSection}
                options={[
                  { value: 'projects', label: '规则配置' },
                  { value: 'settings', label: '归档与排除' },
                ]}
              />
            </div>
            <section className="ar-card ar-projects">
              <div className="ar-card-heading">
                <span className="ar-icon">
                  <FolderTree />
                </span>
                <h2>规则配置</h2>
                <small>{selected ? (modified ? '已修改' : '已保存') : '新规则'}</small>
              </div>
              <label className="ar-field">
                规则名称
                <input
                  ref={nameInput}
                  maxLength={100}
                  value={presetName}
                  placeholder="例如：前端源码备份"
                  onChange={(e) => setPresetName(e.target.value)}
                />
              </label>
              <div className="ar-field">
                <span id="ar-path-label">来源路径</span>
                <div className="ar-path-controls">
                  <output className="ar-project-path" aria-labelledby="ar-path-label">
                    {root ? projectPath : admin ? '请先在上方添加授权文件夹' : '请联系管理员授权文件夹'}
                  </output>
                  <button
                    ref={pathButton}
                    disabled={!state.roots.length}
                    aria-expanded={choosingPath}
                    onClick={() => setChoosingPath(!choosingPath)}
                  >
                    <FolderOpen />
                    选择目录
                  </button>
                </div>
                {choosingPath && (
                  <div className="ar-folder-picker">
                    <label className="ar-field">
                      授权文件夹
                      <select
                        id="archive-project-source"
                        value={rule.rootId}
                        onChange={(e) => choosePath(e.target.value, [])}
                      >
                        {state.roots.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.host} · {(r.mode !== 'share' && r.path) || r.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ar-field">
                      进入子文件夹
                      <select
                        aria-label="进入子文件夹"
                        value=""
                        disabled={loading || !dirs.length}
                        onChange={(e) => choosePath(rule.rootId, [...rule.folder, e.target.value])}
                      >
                        <option value="">
                          {loading ? '正在读取目录…' : dirs.length ? '选择下一级文件夹' : '没有子文件夹'}
                        </option>
                        {dirs.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="ar-actions">
                      <button
                        disabled={!rule.folder.length}
                        onClick={() => choosePath(rule.rootId, rule.folder.slice(0, -1))}
                      >
                        <ArrowUp />
                        上一级
                      </button>
                      <button
                        onClick={() => {
                          setChoosingPath(false);
                          pathButton.current?.focus();
                        }}
                      >
                        完成选择
                      </button>
                    </div>
                  </div>
                )}
                {root && !loading && listedPath !== browseKey && (
                  <button
                    onClick={() => {
                      setError('');
                      retryBrowse((n) => n + 1);
                    }}
                  >
                    重新读取目录
                  </button>
                )}
              </div>
              <div className="ar-editor-actions">
                <button disabled={!ready || !presetName.trim()} onClick={() => void act(saveRule)}>
                  <Save />
                  {selected && !selected.editable ? '另存为我的规则' : '保存规则'}
                </button>
                {selected?.editable && (
                  <button onClick={() => removePreset(selected)}>
                    <Trash2 />
                    删除规则
                  </button>
                )}
              </div>
              <SegmentedControl
                label="项目范围"
                value={rule.mode}
                options={[
                  { value: 'children', label: '勾选直属子目录' },
                  { value: 'current', label: '整个项目文件夹' },
                ]}
                onChange={(mode) => update({ mode })}
              />
              <ArchiveSearch
                label="筛选目录"
                value={filter}
                change={(q) => {
                  setFilter(q);
                  setPage(0);
                }}
              />
              <div className="ar-list-tools">
                <small>
                  {filtered.length} 个直属目录
                  {rule.mode === 'children' && ' · 已选 ' + rule.projects.length + ' 个'}
                </small>
                {rule.mode === 'children' && (
                  <>
                    <button onClick={() => update({ projects: [...new Set([...rule.projects, ...filtered])] })}>
                      全选筛选结果
                    </button>
                    <button onClick={() => update({ projects: [] })}>清空选择</button>
                  </>
                )}
              </div>
              {loading && <Skeleton kind="list" label="正在扫描直属目录…" />}
              <div className="ar-scroll ar-directory-list" key={page + ':' + filter + folderKey}>
                {filtered.slice(page * 50, page * 50 + 50).map((name) => (
                  <div className="ar-dir" key={name}>
                    <label>
                      {rule.mode === 'children' && (
                        <input
                          type="checkbox"
                          checked={rule.projects.includes(name)}
                          onChange={(e) =>
                            update({
                              projects: e.target.checked
                                ? [...rule.projects, name]
                                : rule.projects.filter((n) => n !== name),
                            })
                          }
                        />
                      )}
                      <Folder size={18} />
                      <span>{name}</span>
                    </label>
                  </div>
                ))}
              </div>
              {!loading && !filtered.length && <p className="ar-empty">没有匹配的子目录</p>}
              {pages > 1 && (
                <div className="ar-pager">
                  <button disabled={!page} onClick={() => setPage(page - 1)}>
                    上一页
                  </button>
                  <small>
                    {page + 1} / {pages}
                  </small>
                  <button disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>
                    下一页
                  </button>
                </div>
              )}
            </section>
            <div className="ar-side">
              <section className="ar-card">
                <div className="ar-card-heading">
                  <span className="ar-icon violet">
                    <PackageOpen />
                  </span>
                  <h2>归档设置</h2>
                </div>
                <label className="ar-field">
                  打包格式
                  <select
                    value={rule.format}
                    onChange={(e) => {
                      update({ format: e.target.value as Rule['format'], encrypt: false, splitMiB: 0 });
                      setPassword('');
                    }}
                  >
                    <option value="zip">ZIP (.zip)</option>
                    <option value="tar.gz">tar.gz</option>
                  </select>
                </label>
                {rule.mode === 'children' && (
                  <div className="ar-field">
                    成品数量
                    <SegmentedControl
                      label="成品数量"
                      value={rule.separate ? 'each' : 'one'}
                      options={[
                        {
                          value: 'one',
                          label: '整体打包',
                          content: (
                            <>
                              <FileArchive />
                              整体打包
                            </>
                          ),
                        },
                        {
                          value: 'each',
                          label: '分别打包',
                          content: (
                            <>
                              <Layers3 />
                              分别打包
                            </>
                          ),
                        },
                      ]}
                      onChange={(v) => update({ separate: v === 'each' })}
                    />
                  </div>
                )}
                <div className="ar-delivery">
                  <FileArchive size={18} />
                  <div>
                    <strong>
                      预计 {rule.separate && rule.mode === 'children' ? count : count ? 1 : 0} 个归档
                    </strong>
                    <small>
                      {rule.splitMiB ? '每卷 ' + rule.splitMiB + ' MiB · ' : ''}
                      {rule.encrypt ? 'AES-256 加密 · ' : ''}成品保留 24 小时
                    </small>
                  </div>
                </div>
                {(rule.format === 'zip' || root?.output) && (
                  <button className="ar-link" onClick={() => setPanel('options')}>
                    <Settings2 />
                    {rule.format === 'zip' ? (root?.output ? '保存、分卷与加密' : '分卷与加密') : '保存选项'}
                    <ChevronRight />
                  </button>
                )}
              </section>
              <section className="ar-card">
                <div className="ar-card-heading">
                  <span className="ar-icon mint">
                    <ShieldCheck />
                  </span>
                  <h2>排除规则</h2>
                  <button className="ar-link" onClick={() => setPanel('exclude')}>
                    编辑
                    <ChevronRight />
                  </button>
                </div>
                <div className="ar-tags">
                  {rule.excludes.slice(0, 4).map((x) => (
                    <span key={x.name}>
                      {x.name}
                      {x.scope === 'first' && <small>首层</small>}
                    </span>
                  ))}
                  {rule.excludes.length > 4 && <span>+{rule.excludes.length - 4}</span>}
                  {!rule.excludes.length && <small>无名称排除项</small>}
                </div>
                <small className="ar-footnote">
                  {[rule.hidden && '忽略点目录', rule.env && '排除环境变量文件'].filter(Boolean).join(' · ')}
                </small>
                {!!root?.fixedExcludes?.length && (
                  <small className="ar-footnote">
                    此来源另有 {root.fixedExcludes.length} 个固定排除项，对所有规则生效。
                  </small>
                )}
              </section>
            </div>
          </fieldset>
        </>
      )}
      {state && (!!state.jobs.length || !create) && (
        <ArchiveJobs
          jobs={state.jobs}
          create={create}
          download={download}
          admin={admin}
          busy={busy}
          selectedId={resultId}
          select={setResultId}
          expanded={resultsOpen || !create}
          toggle={() => setResultsOpen(!resultsOpen)}
          action={(type, id, name) =>
            void act(async () => {
              await request(type, { id, name });
              await refresh();
            })
          }
        />
      )}
      {authorizationPath !== undefined && admin && state && (
        <ArchiveFolderAuthorization
          active={active}
          state={state}
          initialPath={authorizationPath}
          request={request}
          close={() => setAuthorizationPath(undefined)}
          added={(added) => {
            stateRead.current++;
            setState((s) => s && { ...s, roots: [...s.roots.filter((r) => r.id !== added.id), added] });
            if (authorizationPath) newDraft(added);
            else if (!root) setRule((r) => ({ ...r, rootId: added.id, format: defaultRule(added).format }));
            setAuthorizationPath(undefined);
            setNotice('文件夹已授权。');
          }}
        />
      )}
      {panel && create && state && (
        <Modal
          key={panel}
          title={panelTitles[panel]}
          active={active}
          closeLabel={'关闭' + panelTitles[panel]}
          close={close}
          className="ar-modal"
          icon={panel === 'preview' ? <Eye /> : <SlidersHorizontal />}
          footer={
            <footer>
              <button onClick={close}>{panel === 'options' || panel === 'exclude' ? '完成' : '关闭'}</button>
              {(panel === 'preview' || panel === 'options') && (
                <button
                  className="ar-primary"
                  disabled={busy || !ready || (panel === 'options' && rule.encrypt && password.length < 8)}
                  onClick={run}
                >
                  <Play />
                  执行规则
                </button>
              )}
            </footer>
          }
        >
          {error && (
            <p className="ar-alert" role="alert">
              {error}
            </p>
          )}
          {panel === 'preview' &&
            (busy ? (
              <Skeleton kind="list" label="正在扫描归档条目…" />
            ) : (
              preview && <ArchivePreview data={preview} />
            ))}
          {panel === 'rules' && (
            <>
              <ArchiveSearch label="搜索已保存规则" value={presetFilter} change={setPresetFilter} />
              <div className="ar-scroll ar-presets">
                {state.presets
                  .filter((p) => p.name.toLowerCase().includes(presetFilter.trim().toLowerCase()))
                  .map((p) => (
                    <div className="ar-preset" key={p.id}>
                      <button disabled={busy} onClick={() => resetPreset(p)}>
                        <Bookmark />
                        <span>
                          <strong>{p.name}</strong>
                          <small>
                            {p.rule.format.toUpperCase()} ·{' '}
                            {p.rule.mode === 'current' ? '当前项目' : p.rule.separate ? '分别打包' : '整体打包'} ·{' '}
                            {state.roots.find((r) => r.id === p.rule.rootId)?.label}
                          </small>
                        </span>
                        {p.id === presetId && <Check />}
                      </button>
                      <button
                        disabled={busy}
                        aria-label={'执行规则 ' + p.name}
                        title="执行规则"
                        onClick={() => {
                          resetPreset(p);
                          if (p.rule.encrypt) setPanel('options');
                          else void act(() => start(p.rule, p.name));
                        }}
                      >
                        <Play />
                      </button>
                      {p.editable && (
                        <button disabled={busy} aria-label={'删除规则 ' + p.name} onClick={() => removePreset(p)}>
                          <Trash2 />
                        </button>
                      )}
                    </div>
                  ))}
              </div>
              {!state.presets.some((p) => p.name.toLowerCase().includes(presetFilter.trim().toLowerCase())) && (
                <p className="ar-empty">没有匹配的规则</p>
              )}
            </>
          )}
          {panel === 'exclude' && (
            <div className="ar-excludes">
              {(!!root?.fixedExcludes?.length || root?.mode === 'share' || !admin) && (
                <p className="ar-create-hint">
                  来源固定排除项对所有规则生效
                  {root?.fixedExcludes?.length ? '：' + root.fixedExcludes.join('、') : '，由来源主机管理'}。
                  以下设置仅用于本规则。
                </p>
              )}
              {rule.excludes.map((x, i) => (
                <div className="archive-row" key={x.name}>
                  <code>{x.name}</code>
                  <select
                    aria-label={x.name + ' 排除范围'}
                    value={x.scope}
                    onChange={(e) =>
                      update({
                        excludes: rule.excludes.map((r, k) =>
                          k === i ? { ...r, scope: e.target.value as 'first' | 'any' } : r,
                        ),
                      })
                    }
                  >
                    <option value="any">任意深度</option>
                    <option value="first">仅项目第一层</option>
                  </select>
                  <button onClick={() => update({ excludes: rule.excludes.filter((_, k) => k !== i) })}>
                    移除
                  </button>
                </div>
              ))}
              <div className="archive-row">
                <input aria-label="排除名称" value={newName} onChange={(e) => setNewName(e.target.value)} />
                <button
                  disabled={!newName.trim() || rule.excludes.some((e) => e.name === newName.trim())}
                  onClick={() => {
                    update({ excludes: [...rule.excludes, { name: newName.trim(), scope: 'any' }] });
                    setNewName('');
                  }}
                >
                  添加排除项
                </button>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={rule.hidden}
                  onChange={(e) => {
                    update({
                      hidden: e.target.checked,
                      projects: e.target.checked ? rule.projects.filter((n) => !n.startsWith('.')) : rule.projects,
                    });
                  }}
                />
                递归忽略点目录
              </label>
              <label>
                <input type="checkbox" checked={rule.env} onChange={(e) => update({ env: e.target.checked })} />
                排除 .env 和 .env.*，保留 .env.example
              </label>
            </div>
          )}
          {panel === 'options' && (
            <div className="ar-options">
              {rule.format === 'zip' && (
                <>
                  <label>
                    每卷大小（MiB，0 为不分卷）
                    <input
                      type="number"
                      min="0"
                      max="4096"
                      value={rule.splitMiB}
                      onChange={(e) => update({ splitMiB: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={rule.encrypt}
                      onChange={(e) => update({ encrypt: e.target.checked })}
                    />
                    AES-256 加密文件内容
                  </label>
                  {rule.encrypt && (
                    <label>
                      本次密码（至少 8 字）
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                  )}
                  {(rule.encrypt || !!rule.splitMiB) && (
                    <p>使用 7-Zip 等兼容工具打开 .zip。分卷需放在同一目录。加密 ZIP 的文件名仍可见。</p>
                  )}
                </>
              )}
              {root?.output && (
                <label>
                  <input
                    type="checkbox"
                    checked={rule.saveOutput}
                    onChange={(e) => update({ saveOutput: e.target.checked })}
                  />
                  另存一份到{root.outputPath || '来源主机授权的保存目录'}
                </label>
              )}
            </div>
          )}
        </Modal>
      )}
    </section>
  );
}
