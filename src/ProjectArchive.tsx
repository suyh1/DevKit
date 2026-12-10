import { useCallback, useEffect, useRef, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import Skeleton from './Skeleton';
import { remoteRequest } from './workspace-remote';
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
type Job = {
  id: string;
  label: string;
  status: string;
  bytes: number;
  total: number;
  files: number;
  omitted: number;
  error?: string;
  saved?: string;
  finished?: number;
  created: number;
  products: { name: string; size: number }[];
};
type State = {
  roots: Root[];
  hosts: { id: string; name: string; mode: string }[];
  jobs: Job[];
  presets: { id: string; name: string; rule: Rule; editable: boolean }[];
};
type Preview = {
  bytes: number;
  files: number;
  entryCount: number;
  names: string[];
  omitted: number;
  skipped: { name: string; reason: string }[];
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
const bytes = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(1) + ' MiB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KiB' : n + ' B';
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
    setNotice('任务已加入队列。');
  }
  const filtered = dirs.filter((n) => n.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const resetPreset = (p: State['presets'][number]) => {
    autoSelect.current = false;
    setRule(p.rule);
    setPresetName(p.name);
    setPassword('');
    setPreview(undefined);
  };
  return (
    <section className="project-archive">
      <header>
        <h1>代码项目打包</h1>
        {admin && (
          <button onClick={() => setManage(!manage)} aria-expanded={manage}>
            管理来源目录
          </button>
        )}
      </header>
      {error && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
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
      {!state && !error && <Skeleton kind="list" label="正在读取打包规则…" />}
      {state && !state.roots.length && <p>尚未登记可用的来源目录。</p>}
      {!!state?.presets.length && create && (
        <details open>
          <summary>已保存规则（{state.presets.length}）</summary>
          <div className="archive-scroll">
            {state.presets.map((p) => (
              <div key={p.id} className="archive-row">
                <strong>{p.name}</strong>
                <button disabled={busy} onClick={() => resetPreset(p)}>
                  载入
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (p.rule.encrypt) {
                      resetPreset(p);
                      setNotice('规则已载入，输入本次密码后点开始打包。');
                    } else void act(() => start(p.rule));
                  }}
                >
                  运行
                </button>
                {p.editable && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await request('delete-preset', { id: p.id });
                        await refresh();
                      })
                    }
                  >
                    删除规则
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {create && !!state?.roots.length && (
        <fieldset disabled={busy}>
          <legend>打包范围</legend>
          <label>
            来源主机与目录
            <select
              value={rule.rootId}
              onChange={(e) => changeRoot(state.roots.find((r) => r.id === e.target.value))}
            >
              {state.roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.host} · {r.label}
                </option>
              ))}
            </select>
          </label>
          <div className="archive-row">
            <code>{[root?.label, ...rule.folder].join('/')}</code>
            <button disabled={!rule.folder.length} onClick={() => enter(rule.folder.slice(0, -1))}>
              上一级
            </button>
          </div>
          <SegmentedControl
            label="项目范围"
            value={rule.mode}
            options={[
              { value: 'children', label: '选择多个子目录' },
              { value: 'current', label: '当前项目' },
            ]}
            onChange={(mode) => update({ mode })}
          />
          {loading && <Skeleton kind="list" label="正在扫描直属目录…" />}
          <label>
            筛选目录
            <input
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            />
          </label>
          {rule.mode === 'children' && (
            <div className="archive-row">
              命中 {filtered.length} · 已选 {rule.projects.length}
              <button onClick={() => update({ projects: [...new Set([...rule.projects, ...filtered])] })}>
                全选筛选结果
              </button>
              <button onClick={() => update({ projects: [] })}>清空选择</button>
            </div>
          )}
          <div className="archive-scroll">
            {filtered.slice(page * 50, page * 50 + 50).map((name) => (
              <div key={name} className="archive-row">
                {rule.mode === 'children' ? (
                  <label>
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
                    {name}
                  </label>
                ) : (
                  <span>{name}</span>
                )}
                <button aria-label={'进入 ' + name} onClick={() => enter([...rule.folder, name])}>
                  进入
                </button>
              </div>
            ))}
          </div>
          {!loading && !filtered.length && <p>没有匹配的子目录。</p>}
          {pages > 1 && (
            <div className="archive-row">
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              {page + 1} / {pages}
              <button disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>
                下一页
              </button>
            </div>
          )}
          {rule.mode === 'children' && (
            <label>
              成品数量
              <select
                value={rule.separate ? 'each' : 'one'}
                onChange={(e) => update({ separate: e.target.value === 'each' })}
              >
                <option value="one">全部项目合成一个包</option>
                <option value="each">每个项目单独一个包</option>
              </select>
            </label>
          )}
          <details open>
            <summary>排除规则</summary>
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
          </details>
          <label>
            格式
            <select
              value={rule.format}
              onChange={(e) => update({ format: e.target.value as Rule['format'], encrypt: false, splitMiB: 0 })}
            >
              <option>tar.gz</option>
              <option>zip</option>
            </select>
          </label>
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
          <label>
            规则名称
            <input value={presetName} maxLength={100} onChange={(e) => setPresetName(e.target.value)} />
          </label>
          <button
            disabled={!presetName.trim() || loading}
            onClick={() =>
              void act(async () => {
                await request('save-preset', { ...rule, name: presetName });
                await refresh();
                setNotice('规则已保存。');
              })
            }
          >
            保存规则
          </button>
          <p>
            {root?.host}读取源码 · {root?.mode === 'share' ? root.host : '共享主机'}生成成品 · 临时保留 24 小时
          </p>
          <div className="archive-actions">
            <button
              disabled={loading || !root}
              onClick={() =>
                void act(async () => {
                  const seq = generation.current;
                  const result = await request<Preview>('preview', rule);
                  if (seq === generation.current) setPreview(result);
                })
              }
            >
              预览
            </button>
            <button
              className="run-button"
              disabled={loading || !root || (rule.mode === 'children' && !rule.projects.length)}
              onClick={() => void act(() => start(rule))}
            >
              开始打包
            </button>
          </div>
        </fieldset>
      )}
      {preview && (
        <details open>
          <summary>
            预览 · {preview.files} 个文件 · {bytes(preview.bytes)} · 排除 {preview.omitted} 项
          </summary>
          <div className="archive-scroll">
            <p>
              包内条目（显示 {preview.names.length} / {preview.entryCount}）
            </p>
            {preview.names.map((n) => (
              <div key={n}>{n}</div>
            ))}
            {preview.skipped.map((s) => (
              <div key={s.name}>
                {s.name} · {s.reason}
              </div>
            ))}
          </div>
        </details>
      )}
      <h2>打包任务</h2>
      {!state?.jobs.length && <p>暂无任务。</p>}
      <div className="archive-history">
        {state?.jobs.map((j) => (
          <article key={j.id}>
            <strong>
              {j.label} · {j.status}
            </strong>
            <p>
              {new Date(j.created).toLocaleString()} · {bytes(j.bytes)} / {bytes(j.total)} · {j.files || 0} 个文件
              · 排除 {j.omitted || 0} 项
            </p>
            {j.error && <p role="alert">{j.error}</p>}
            {j.saved && (
              <p>
                已保存到 <code>{j.saved}</code>
              </p>
            )}
            {!j.finished && create && (
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await request('cancel', { id: j.id });
                    await refresh();
                  })
                }
              >
                取消任务
              </button>
            )}
            {j.status === '保存失败' && create && (
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await request('retry-output', { id: j.id });
                    await refresh();
                  })
                }
              >
                重试保存
              </button>
            )}
            {j.products.map((p) => (
              <div key={p.name}>
                {download ? (
                  admin ? (
                    <button
                      onClick={() =>
                        void act(async () => {
                          await request('download', { id: j.id, name: p.name });
                        })
                      }
                    >
                      {p.name}
                    </button>
                  ) : (
                    <a
                      download
                      href={'/api/project-archive/download?' + new URLSearchParams({ id: j.id, name: p.name })}
                    >
                      {p.name}
                    </a>
                  )
                ) : (
                  p.name
                )}{' '}
                · {bytes(p.size)}
              </div>
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}
