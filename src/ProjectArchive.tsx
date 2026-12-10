import { useCallback, useEffect, useRef, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import Skeleton from './Skeleton';
import { remoteRequest } from './workspace-remote';
import {
  Archive,
  ArrowUp,
  Bookmark,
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
};
type State = {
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
    return remoteRequest<T>('project-archive', action, { ...(value as object), presetDevice: presetDevice() });
  const result = await window.devkitProjectArchive.request(action, value);
  if (result.error) throw new Error(result.error);
  return result.data as T;
}
function defaultRule(root?: Root): Rule {
  return {
    rootId: root?.id || '',
    folder: [],
    mode: 'children',
    projects: [],
    separate: false,
    format: root?.platform === 'win32' ? 'zip' : 'tar.gz',
    hidden: true,
    env: true,
    excludes: ['node_modules', 'dist', '.vite', 'devkit-vite-cache'].map((name) => ({ name, scope: 'any' })),
    encrypt: false,
    splitMiB: 0,
    saveOutput: false,
  };
}
function requestId() {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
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
  const [state, setState] = useState<State>(),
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
  const [hostId, setHostId] = useState(''),
    [rootPath, setRootPath] = useState(''),
    [output, setOutput] = useState(''),
    [label, setLabel] = useState(''),
    [forced, setForced] = useState('');
  const [peerRoots, setPeerRoots] = useState<Root[]>([]),
    [manage, setManage] = useState(false);
  const [panel, setPanel] = useState<'rules' | 'save' | 'exclude' | 'options' | 'preview' | null>(null);
  const [view, setView] = useState<'configure' | 'jobs'>('configure');
  const [section, setSection] = useState<'projects' | 'settings'>('projects');
  const [presetId, setPresetId] = useState('');
  const [presetFilter, setPresetFilter] = useState('');
  const root = state?.roots.find((r) => r.id === rule.rootId),
    host = state?.hosts.find((h) => h.id === hostId);
  const update = (fields: Partial<Rule>) => {
    setRule((r) => ({ ...r, ...fields }));
    setPreview(undefined);
    setNotice('');
  };
  const refresh = useCallback(async () => {
    const data = await request<State>('get');
    setState(data);
    return data;
  }, []);
  const generation = useRef(0),
    running = useRef(false),
    autoSelect = useRef(true),
    lastSeed = useRef<typeof seed>(undefined);
  const hasJobs = state?.jobs.some((j) => !j.finished);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const load = async () => {
      try {
        const data = await request<State>('get');
        if (!disposed) {
          setState(data);
          setRule((r) => (data.roots.some((item) => item.id === r.rootId) ? r : defaultRule(data.roots[0])));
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
    setView('configure');
    setPresetId('');
    setPresetName('');
    const match = state.roots.find((r) => !r.hostId && r.path === seed.path);
    if (match) setRule({ ...defaultRule(match), mode: 'current' });
    else {
      setRootPath(seed.path);
      setHostId('');
      setManage(true);
      setRule((r) => ({ ...r, mode: 'current' }));
    }
  }, [active, seed, state]);
  const folderKey = JSON.stringify(rule.folder);
  useEffect(() => {
    generation.current++;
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
    request<string[]>('browse', rule)
      .then((list) => {
        if (disposed) return;
        setDirs(list);
        if (autoSelect.current)
          setRule((r) => ({ ...r, projects: list.filter((n) => !r.excludes.some((e) => e.name === n)) }));
        autoSelect.current = false;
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
  }, [active, create, rule.rootId, folderKey, rule.hidden]);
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
  function changeRoot(next?: Root) {
    autoSelect.current = true;
    setRule(defaultRule(next));
    setPresetId('');
    setPresetName('');
    setPassword('');
    setPreview(undefined);
    setError('');
  }
  function enter(folder: string[]) {
    autoSelect.current = true;
    update({ folder, projects: [] });
  }
  async function start(input: Rule) {
    if (input.encrypt && password.length < 8) throw new Error('请输入本次 ZIP 密码（至少 8 字）。');
    await request('start', { ...input, password: input.encrypt ? password : undefined, requestId: requestId() });
    setPassword('');
    await refresh();
    setPanel(null);
    setView('jobs');
    setNotice('任务已加入队列。');
  }
  const filtered = dirs.filter((n) => n.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const resetPreset = (p: State['presets'][number]) => {
    autoSelect.current = false;
    setRule(p.rule);
    setPresetId(p.id);
    setPanel(null);
    setView('configure');
    setNotice('');
    setError('');
    setPresetName(p.name);
    setPassword('');
    setPreview(undefined);
  };
  const selected = state?.presets.find((p) => p.id === presetId);
  const modified =
    selected &&
    Object.keys(rule).some((key) => {
      const k = key as keyof Rule;
      return JSON.stringify(rule[k]) !== JSON.stringify(selected.rule[k]);
    });
  const count = rule.mode === 'current' ? 1 : rule.projects.length;
  const ready = !!root && !loading && count > 0;
  const showConfig = create && view === 'configure';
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
    save: '保存打包规则',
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
      <div className="ar-toolbar">
        {create && (
          <SegmentedControl
            label="工作区视图"
            value={view}
            onChange={(v) => {
              setView(v);
              setNotice('');
            }}
            options={[
              {
                value: 'configure',
                label: '打包配置',
                content: (
                  <>
                    <SlidersHorizontal />
                    打包配置
                  </>
                ),
              },
              {
                value: 'jobs',
                label: '打包任务',
                content: (
                  <>
                    <Archive />
                    打包任务 <b>{state?.jobs.length ?? 0}</b>
                  </>
                ),
              },
            ]}
          />
        )}
        {showConfig && (
          <div className="ar-actions">
            <button disabled={busy || !ready} onClick={showPreview}>
              <Eye />
              预览
            </button>
            <button className="ar-primary" disabled={busy || !ready} onClick={run}>
              <Play />
              开始打包
            </button>
          </div>
        )}
      </div>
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
      {showConfig && state && (
        <>
          <div className="ar-rulebar">
            <span className="ar-icon">
              <Bookmark />
            </span>
            <div>
              <small>当前规则</small>
              <strong>
                {selected?.name || '自定义配置'}
                {modified && <em>已修改</em>}
              </strong>
            </div>
            <div className="ar-rule-actions">
              <button
                disabled={busy || !state.presets.length}
                onClick={() => {
                  setPresetFilter('');
                  setPanel('rules');
                }}
              >
                <ChevronDown />
                切换规则
              </button>
              <button disabled={busy || !ready} onClick={() => setPanel('save')}>
                <Save />
                保存规则
              </button>
            </div>
          </div>
          {admin && (
            <button className="ar-manage" onClick={() => setManage(!manage)} aria-expanded={manage}>
              <Settings2 />
              管理来源目录
            </button>
          )}
          {admin && (manage || state?.roots.length === 0) && (
            <fieldset disabled={busy}>
              <legend>登记允许打包的目录</legend>
              <label>
                来源主机
                <select
                  value={hostId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setHostId(id);
                    setRootPath('');
                    setOutput('');
                    setPeerRoots([]);
                    if (state?.hosts.find((h) => h.id === id)?.mode === 'share')
                      void act(async () => setPeerRoots(await request('peer-roots', { hostId: id })));
                  }}
                >
                  <option value="">共享主机</option>
                  {state?.hosts.map((h) => (
                    <option value={h.id} key={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              {host?.mode === 'share' ? (
                <label>
                  远端授权目录
                  <select value={rootPath} onChange={(e) => setRootPath(e.target.value)}>
                    <option value="">选择目录</option>
                    {peerRoots.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    来源绝对路径
                    <input value={rootPath} onChange={(e) => setRootPath(e.target.value)} />
                  </label>
                  {!hostId && (
                    <button
                      onClick={() =>
                        void act(async () => {
                          const p = await request<string>('choose-directory');
                          if (p) setRootPath(p);
                        })
                      }
                    >
                      浏览本机目录
                    </button>
                  )}
                  <label>
                    允许保存到（可选，来源主机绝对路径）
                    <input value={output} onChange={(e) => setOutput(e.target.value)} />
                  </label>
                  <label>
                    强制排除名称（每行一项）
                    <textarea value={forced} onChange={(e) => setForced(e.target.value)} />
                  </label>
                </>
              )}
              <label>
                目录名称
                <input value={label} onChange={(e) => setLabel(e.target.value)} />
              </label>
              <button
                disabled={!rootPath}
                onClick={() =>
                  void act(async () => {
                    const next = await request<Root>('add-root', {
                      label,
                      path: rootPath,
                      hostId,
                      output,
                      excludes: host?.mode === 'share' ? [] : forced.split('\n').filter(Boolean),
                    });
                    await refresh();
                    changeRoot(next);
                    if (seed?.path === rootPath) update({ mode: 'current' });
                    setManage(false);
                    setRootPath('');
                    setLabel('');
                    setOutput('');
                    setForced('');
                  })
                }
              >
                登记来源
              </button>
              {state?.roots.map((r) => (
                <div key={r.id}>
                  {r.host} · {r.label}{' '}
                  <button
                    onClick={() =>
                      void act(async () => {
                        if (!window.confirm('移除此来源及其规则，并停止相关任务？')) return;
                        await request('remove-root', { id: r.id });
                        const next = await refresh();
                        if (r.id === rule.rootId) changeRoot(next.roots[0]);
                      })
                    }
                  >
                    移除
                  </button>
                </div>
              ))}
            </fieldset>
          )}
          {!state.roots.length && <p className="ar-empty">尚未登记可用的来源目录。</p>}
          {!!state.roots.length && (
            <fieldset className="ar-grid" data-section={section} disabled={busy}>
              <div className="ar-section-picker">
                <SegmentedControl
                  label="配置面板"
                  value={section}
                  onChange={setSection}
                  options={[
                    { value: 'projects', label: '选择项目' },
                    { value: 'settings', label: '归档与排除' },
                  ]}
                />
              </div>
              <section className="ar-card ar-projects">
                <div className="ar-card-heading">
                  <span className="ar-icon">
                    <FolderTree />
                  </span>
                  <h2>项目选择</h2>
                  <small>{count} 个已选</small>
                </div>
                <label className="ar-field">
                  来源主机与目录
                  <select
                    value={rule.rootId}
                    onChange={(e) => changeRoot(state.roots.find((r) => r.id === e.target.value))}
                  >
                    {state.roots.map((r) => (
                      <option value={r.id} key={r.id}>
                        {r.host} · {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                <SegmentedControl
                  label="项目范围"
                  value={rule.mode}
                  options={[
                    { value: 'children', label: '选择多个子目录' },
                    { value: 'current', label: '当前项目' },
                  ]}
                  onChange={(mode) => update({ mode })}
                />
                {!!rule.folder.length && (
                  <div className="ar-folder">
                    <FolderOpen size={16} />
                    <code>{rule.folder.join('/')}</code>
                    <button onClick={() => enter(rule.folder.slice(0, -1))}>
                      <ArrowUp />
                      上一级
                    </button>
                  </div>
                )}
                <ArchiveSearch
                  label="筛选目录"
                  value={filter}
                  change={(q) => {
                    setFilter(q);
                    setPage(0);
                  }}
                />
                <div className="ar-list-tools">
                  <small>{filtered.length} 个目录</small>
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
                      <button
                        aria-label={'进入 ' + name}
                        title={'进入 ' + name}
                        onClick={() => enter([...rule.folder, name])}
                      >
                        <ChevronRight />
                      </button>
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
                      <strong>预计 {rule.separate && rule.mode === 'children' ? count : count ? 1 : 0} 个归档</strong>
                      <small>
                        {rule.splitMiB ? '每卷 ' + rule.splitMiB + ' MiB · ' : ''}
                        {rule.encrypt ? 'AES-256 加密 · ' : ''}成品保留 24 小时
                      </small>
                    </div>
                  </div>
                  {(rule.format === 'zip' || root?.output) && (
                    <button className="ar-link" onClick={() => setPanel('options')}>
                      <Settings2 />
                      {rule.format === 'zip' ? '分卷与加密' : '输出选项'}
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
                </section>
              </div>
            </fieldset>
          )}
        </>
      )}
      {state && !showConfig && (
        <ArchiveJobs
          jobs={state.jobs}
          create={create}
          download={download}
          admin={admin}
          busy={busy}
          active={active}
          error={error}
          action={(type, id, name) =>
            void act(async () => {
              await request(type, { id, name });
              await refresh();
            })
          }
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
              {panel === 'save' && (
                <button
                  className="ar-primary"
                  disabled={busy || !presetName.trim()}
                  onClick={() =>
                    void act(async () => {
                      await request('save-preset', { ...rule, name: presetName });
                      const data = await refresh();
                      setPresetId(data.presets.find((p) => p.editable && p.name === presetName.trim())?.id || '');
                      setPresetName(presetName.trim());
                      close();
                      setNotice('规则已保存。');
                    })
                  }
                >
                  <Save />
                  保存规则
                </button>
              )}
              {(panel === 'preview' || panel === 'options') && (
                <button
                  className="ar-primary"
                  disabled={busy || !ready || (panel === 'options' && rule.encrypt && password.length < 8)}
                  onClick={run}
                >
                  <Play />
                  开始打包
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
          {panel === 'save' && (
            <label className="ar-field">
              规则名称
              <input
                maxLength={100}
                value={presetName}
                placeholder="输入规则名称"
                onChange={(e) => setPresetName(e.target.value)}
              />
              <small>同名规则会更新，密码仅用于本次打包。</small>
            </label>
          )}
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
                        aria-label={'运行规则 ' + p.name}
                        title="运行规则"
                        onClick={() => {
                          resetPreset(p);
                          if (p.rule.encrypt) setPanel('options');
                          else void act(() => start(p.rule));
                        }}
                      >
                        <Play />
                      </button>
                      {p.editable && (
                        <button
                          disabled={busy}
                          aria-label={'删除规则 ' + p.name}
                          onClick={() =>
                            void act(async () => {
                              if (!window.confirm('删除规则「' + p.name + '」？')) return;
                              await request('delete-preset', { id: p.id });
                              await refresh();
                              if (p.id === presetId) {
                                setPresetId('');
                                setPresetName('');
                              }
                            })
                          }
                        >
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
                  <button onClick={() => update({ excludes: rule.excludes.filter((_, k) => k !== i) })}>移除</button>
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
                  另存到来源主机已登记的输出目录
                </label>
              )}
            </div>
          )}
        </Modal>
      )}
    </section>
  );
}
