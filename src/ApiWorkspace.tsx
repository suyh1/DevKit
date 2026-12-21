import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import { useContentWidth, focusVisible } from './surface-layout';
import { TextInput } from './TextControl';
import type { Notify } from './ToastStack';
import { navigateTabList } from './tab-navigation';
import { TabHighlight } from './SurfaceEffects';
import { canWriteWorkspace, remoteAccess } from './workspace-remote';
import { newProjectId } from './project-api';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Folder,
  FolderPlus,
  Plus,
  Search,
  Settings2,
  Copy,
  Trash2,
  Save,
  Download,
  Upload,
  RefreshCw,
  Archive,
  FileText,
  Code2,
  Send,
  BookOpen,
} from "lucide-react";
import type { ApiEndpoint, ApiProject } from "../shared/api-workspace.mjs";
import {
  initialApiState,
  newApiEndpoint,
  validateApiState,
} from "../shared/api-workspace.mjs";
import { equalDraft } from './http-model';
import { apiLibrary } from "./api-library";
import { WorkspaceShortcuts, useRelatedCreation } from './related-workspaces';
import { ResourceLink, useWorkspaceResource } from './workspace-links';
import type { ApiLibrary } from "./api-library";
import {
  newApiProject,
  importApiProject,
  exportApiProject,
  exportOpenApi,
  exportApiMarkdown,
} from "./api-formats";
import ApiEndpointEditor from "./ApiEndpointEditor";
import ApiDocumentation from "./ApiDocumentation";
import ApiRegression from './ApiRegression';
import ApiDebug from "./ApiDebug";
import type { ApiHistory } from "./ApiDebug";
import ApiProjectSettings from "./ApiProjectSettings";
import { Modal, ModalCancel } from "./project-components";
import { useBeforeUnload, useConfirmation } from "./Confirmation";
import { saveText } from "./files";
import "./api-workspace.css";

const folderOrder = new Intl.Collator("zh-CN-u-co-pinyin", { sensitivity: "base" });

const ApiFolder = memo(function ApiFolder({ group, rows, expanded, selected, busy, onSelect }: {
  group: string; rows: ApiEndpoint[]; expanded: boolean; selected?: string;
  busy: boolean; onSelect: (item: ApiEndpoint) => void;
}) {
  const [open, setOpen] = useState(expanded);
  useEffect(() => { if (expanded) setOpen(true); }, [expanded, selected]);
  return <details className="api-folder" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Folder size={14} /><span>{group || "未分组"}</span><small>{rows.length}</small></summary>
    {open && <div>{rows.map(item => (
      <button className={'api-tree-item' + (selected === item.id ? ' selected' : '')}
        aria-pressed={selected === item.id} key={item.id} disabled={busy} onClick={() => onSelect(item)}>
        <span className={'api-method method-' + item.method.toLowerCase()}>{item.method}</span>
        <span><strong>{item.name}</strong><small>{item.path}</small></span>
      </button>
    ))}</div>}
  </details>;
});

const readPreference = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writePreference = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* API files remain available when browser preferences cannot be stored. */
  }
};

export default function ApiWorkspace({
  active,
  onBusy,
  onGenerate,
  showApi,
  onNotice,
}: {
  active: boolean;
  onBusy: (busy: boolean) => void;
  showApi: () => void;
  onGenerate: (config: string) => void;
  onNotice: Notify;
}) {
  const [library, setLibrary] = useState<ApiLibrary | null>(null),
    [projectId, setProjectId] = useState(""),
    [draft, setDraft] = useState<ApiEndpoint | null>(null),
    [projectDraft, setProjectDraft] = useState<ApiProject | null>(null),
    [environmentId, setEnvironmentId] = useState(""),
    [view, setView] = useState<"design" | "docs" | "debug">("docs"),
    [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [sending, setSending] = useState(false),
    [imported, setImported] = useState<ReturnType<
      typeof importApiProject
    > | null>(null),
    [history, setHistory] = useState<ApiHistory[]>([]);
  const frame = useRef<HTMLElement>(null);
  const directoryToggle = useRef<HTMLButtonElement>(null);
  const viewTabs = useRef<HTMLDivElement>(null);
  const width = useContentWidth(frame);
  const narrow = width > 0 && width < 788;
  const [directoryOpen,setDirectoryOpen] = useState<boolean>();
  const main = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null),
    lock = useRef(false),
    sendRef = useRef(false),
    confirm = useConfirmation();
  const requestDirty = useRef(false);
  const onRequestDirty = useCallback((dirty: boolean) => { requestDirty.current = dirty; }, []);
  const [historyRequest, setHistoryRequest] = useState<ApiHistory | null>(null);
  const [requestReset, setRequestReset] = useState(0);
  const linked = useWorkspaceResource('http'), handledLink = useRef('');
  function changeDraft(value: ApiEndpoint | null) { setDraft(value); setHistoryRequest(null); onNotice(''); }
  const state = library?.state || initialApiState(),
    project = state.projects.find((item) => item.id === projectId),
    saved = useMemo(() => project?.endpoints.find((item) => item.id === draft?.id), [project, draft?.id]),
    dirty = useMemo(() => !!draft && !equalDraft(draft, saved), [draft, saved]),
    environment = project?.environments.find(
      (item) => item.id === environmentId,
    );
  useBeforeUnload(dirty || sending);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [view, draft?.id]);
  useEffect(() => {
    onBusy(busy || sending);
  }, [busy, sending, onBusy]);
  useEffect(() => {
    let alive = true;
    void apiLibrary("get-library")
      .then((result) => {
        if (!alive) return;
        const id = readPreference("devkit:api-project"),
          item =
            result.state.projects.find((item) => item.id === id) ||
            result.state.projects[0];
        setLibrary(result);
        setProjectId(item?.id || "");
        changeDraft(
          item?.endpoints[0] ? structuredClone(item.endpoints[0]) : null,
        );
        setEnvironmentId(
          item ? readPreference(`devkit:api-env:${item.id}`) || "" : "",
        );
      })
      .catch((error) => {
        if (alive) setError(String(error));
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (projectId) writePreference("devkit:api-project", projectId);
  }, [projectId]);
  useEffect(() => {
    if (projectId)
      writePreference(`devkit:api-env:${projectId}`, environmentId);
  }, [projectId, environmentId]);
  useEffect(() => {
    if (!linked) { handledLink.current = ''; return; }
    if (!library || busy || sending || handledLink.current === linked) return;
    const [projectId, endpointId] = linked.split(':');
    const target = library.state.projects.find(item => item.id === projectId);
    const endpoint = endpointId ? target?.endpoints.find(item => item.id === endpointId) : target?.endpoints[0];
    handledLink.current = linked;
    if (!target || (endpointId && !endpoint)) { onNotice('接口已移除或不可访问。'); return; }
    if (draft?.id === endpoint?.id && project?.id === target.id) return;
    void allowChange().then(allowed => {
      if (!allowed) return;
      setProjectId(target.id); setEnvironmentId(readPreference(`devkit:api-env:${target.id}`) || '');
      changeDraft(endpoint ? structuredClone(endpoint) : null); setSearch('');
    });
  }, [linked, library, busy, sending]);
  function adopt(
    result: ApiLibrary,
    nextProject = projectId,
    nextEndpoint = draft?.id,
  ) {
    const selected =
      result.state.projects.find((item) => item.id === nextProject) ||
      result.state.projects[0];
    const endpoint =
      selected?.endpoints.find((item) => item.id === nextEndpoint) ||
      selected?.endpoints[0];
    setLibrary(result);
    setProjectId(selected?.id || "");
    changeDraft(endpoint ? structuredClone(endpoint) : null);
    if (!selected?.environments.some((item) => item.id === environmentId))
      setEnvironmentId("");
  }
  async function action(work: () => Promise<void>) {
    if (lock.current || sendRef.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    onNotice("");
    try {
      await work();
    } catch (error) {
      setError(String(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function allowChange() {
    if (sendRef.current || lock.current) {
      onNotice("请先取消或等待当前操作完成。");
      return false;
    }
    const allowed = (
      (!dirty && !requestDirty.current) ||
      (await confirm({
        title: "放弃接口草稿？",
        detail: "接口定义或本次调试值尚有草稿。放弃后载入所选内容，本次调试值会丢弃，主机已保存的定义不会变化。",
        confirm: "放弃草稿",
        cancel: "继续编辑",
        context: "API工作台",
      }))
    );
    if (allowed) setRequestReset(current => current + 1);
    return allowed;
  }
  async function commit(
    projects: ApiProject[],
    nextProject = projectId,
    nextEndpoint = draft?.id,
  ) {
    if (!canWriteWorkspace('http')) throw new Error("当前共享为只读模式。");
    const data = validateApiState({ ...state, projects });
    const result = await apiLibrary("save-library", {
      data,
      revision: state.revision,
    });
    adopt(result, nextProject, nextEndpoint);
    onNotice(`API工作区已保存 · 版本${result.state.revision}`, 'success');
  }
  function selectProject(item: ApiProject) {
    void allowChange().then((allowed) => {
      if (allowed) {
        setProjectId(item.id);
        changeDraft(item.endpoints[0] ? structuredClone(item.endpoints[0]) : null);
        setEnvironmentId(readPreference(`devkit:api-env:${item.id}`) || "");
        setSearch("");
        setError("");
      }
    });
  }
  function selectEndpoint(endpoint: ApiEndpoint) {
    void allowChange().then((allowed) => {
      if (allowed) {
        changeDraft(endpoint);
        if (narrow) {
          setDirectoryOpen(false);
          requestAnimationFrame(() => (main.current?.querySelector<HTMLElement>(".api-endpoint-header h2") || main.current?.querySelector<HTMLElement>("h2"))?.focus());
        }
        setError("");
      }
    });
  }
  function newEndpoint(target: ApiProject, group = '') {
    const endpoint = newApiEndpoint(newProjectId(), group);
    let i = 1;
    while (target.endpoints.some(item => item.path === endpoint.path)) endpoint.path = `/new-endpoint-${i++}`;
    changeDraft(endpoint);
    setView('design');
    if (narrow) setDirectoryOpen(false);
    setError('');
    return endpoint.id;
  }
  const relatedEndpoint = useRef('');
  const finishCreation = useRelatedCreation('http', active && !!library && !busy && !sending && canWriteWorkspace('http'), () => {
    showApi();
    void allowChange().then(allowed => {
      if (!allowed) { finishCreation(); return; }
      if (project) relatedEndpoint.current = newEndpoint(project);
      else { relatedEndpoint.current = 'project'; setProjectDraft(newApiProject()); }
    });
  });
  function finishEndpoint() { relatedEndpoint.current = ''; finishCreation(); }
  function addEndpoint(group = "") {
    void allowChange().then((allowed) => {
      if (!allowed || !project) return;
      newEndpoint(project, group);
    });
  }
  function openProject(item?: ApiProject) {
    void allowChange().then((allowed) => {
      if (allowed) {
        changeDraft(saved ? structuredClone(saved) : null);
        setProjectDraft(item ? structuredClone(item) : newApiProject());
        setError("");
      }
    });
  }
  async function saveEndpoint() {
    if (!project || !draft) return;
    await commit(
      state.projects.map((item) =>
        item.id === project.id
          ? {
              ...item,
              endpoints: item.endpoints.some((row) => row.id === draft.id)
                ? item.endpoints.map((row) =>
                    row.id === draft.id ? draft : row,
                  )
                : [...item.endpoints, draft],
            }
          : item,
      ),
    );
    if (relatedEndpoint.current === draft.id) finishEndpoint();
  }
  function stageImport(text: string) {
    const result = importApiProject(text),
      original = result.project.name;
    let name = original,
      index = 1;
    while (state.projects.some((item) => item.name === name)) {
      const suffix = ` 导入${index++}`;
      name = original.slice(0, 100 - suffix.length) + suffix;
    }
    setImported({ ...result, project: { ...result.project, name } });
  }
  function onSending(value: boolean) {
    sendRef.current = value;
    setSending(value);
  }
  const query = search.trim().toLowerCase();
  const endpointIndex = useMemo(() => project?.endpoints.map(item => ({
    item, text: [item.name, item.method, item.path, item.group].join(' ').toLowerCase(),
  })) || [], [project]);
  const folders = useMemo(() => {
    const groups = new Map<string, ApiEndpoint[]>();
    for (const key of [...new Set(['', ...(project?.groups || [])])].sort(folderOrder.compare)) groups.set(key, []);
    for (const { item, text } of endpointIndex) {
      if (!query || text.includes(query)) groups.get(item.group)?.push(item);
    }
    return [...groups.entries()].filter(([, rows]) => !query || rows.length > 0);
  }, [endpointIndex, project, query]);
  const selectRef = useRef(selectEndpoint);
  selectRef.current = selectEndpoint;
  const onSelect = useCallback((item: ApiEndpoint) => selectRef.current(item), []);
  const showDirectory = directoryOpen ?? !narrow;
  const isDrawer = !!project && narrow && showDirectory;
  function toggleDirectory(open: boolean) {
    setDirectoryOpen(open);
    requestAnimationFrame(() => {
      if (open) {
        const directory = frame.current?.querySelector('.api-sidebar');
        const selected = directory?.querySelector<HTMLElement>('.api-tree-item.selected');
        if (selected) selected.closest('details')?.setAttribute('open', '');
        focusVisible(selected || directory?.querySelector<HTMLElement>('.api-search input'));
      } else focusVisible(directoryToggle.current);
    });
  }
  const emptyLibrary = !!library && !state.projects.length;
  const importPage = usePageSlice(imported?.project.endpoints ?? [], imported?.project.id ?? '', 25);
  const canManage = canWriteWorkspace('http') && !!(window.devkitHttp || remoteAccess());
  const unsaved = !!draft && !saved;
  return (
    <section className="api-workspace" aria-busy={busy} ref={frame} data-compact={narrow || undefined}>
      <div className="api-topline workspace-banner" data-empty={emptyLibrary || undefined}>
        <div>
          <h1>HTTP 调试</h1>
          {remoteAccess() && <small>接口定义保存在共享主机</small>}
        </div>
        <div className="api-actions">
          {project && <button className="secondary-button" ref={directoryToggle} aria-expanded={showDirectory} onClick={() => toggleDirectory(!showDirectory)}>接口目录</button>}
          {!emptyLibrary && canManage && <><button
            className="secondary-button"
            disabled={!canWriteWorkspace('http') || busy || sending || (!window.devkitHttp && !remoteAccess())}
            onClick={() => openProject()}
          >
            <FolderPlus size={15} />
            新建API项目
          </button>
          <button
            className="file-pick-button"
            disabled={!canWriteWorkspace('http') || busy || sending}
            onClick={() => file.current?.click()}
          >
            <Upload size={15} />
            导入
          </button></>}
          <button
            className="icon-button"
            aria-label="刷新API工作区"
            disabled={busy || sending}
            onClick={() =>
              void action(async () => {
                const result = await apiLibrary("get-library");
                if (dirty)
                  (setLibrary(result),
                    onNotice("已刷新，接口草稿仍保留；请核对后保存。", 'success'));
                else adopt(result);
              })
            }
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      {error && (
        <div className="api-error" role="alert">
          <strong>操作未完成</strong>
          <p>{error}</p>
        </div>
      )}
      <input
        ref={file}
        hidden
        type="file"
        accept=".json,.yaml,.yml"
        aria-label="导入API项目文件"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (!chosen) return;
          void action(async () => {
            if (chosen.size > 8_000_000) throw new Error("导入文件超过8MB。");
            stageImport(await chosen.text());
          });
        }}
      />
      {!library && (
        <div className="api-blank">
          <BookOpen size={32} />
          <h2>{error ? "API工作区尚未加载" : "正在读取接口项目…"}</h2>
          <p>项目、环境、接口和上次保存备份位于安装目录 configs/http。</p>
        </div>
      )}
      {library && (
        <div className="api-shell" data-single={!!project && !showDirectory || undefined} data-empty={emptyLibrary || undefined}>
            {emptyLibrary && (
              <div className="api-blank api-first-project">
                <FolderPlus size={36} />
                {!canManage ? <><h2>暂无可查看的接口项目</h2><p>当前为只读访问。主机发布接口后可在此查看，或刷新工作区。</p></> : <>
                <h2>{remoteAccess() ? "建立共享接口项目" : "建立本地接口项目"}</h2>
                <p>
                  创建一个项目来管理接口、环境和调试文档，或导入已有的接口定义。
                </p>
                <div className="api-actions">
                  <button className="run-button" disabled={!canManage || busy || sending} onClick={() => openProject()}>
                    新建API项目
                  </button>
                  <button
                    className="file-pick-button" disabled={!canManage || busy || sending}
                    onClick={() => file.current?.click()}
                  >
                    导入OpenAPI / Swagger / Postman
                  </button>
                </div>
                <button
                  className="text-button" disabled={!canManage || busy || sending}
                  onClick={() => {
                    try {
                      const previous = readPreference("devkit:http-collection");
                      if (!previous)
                        throw new Error("没有已保存的旧请求集合。");
                      stageImport(previous);
                    } catch (error) {
                      setError(String(error));
                    }
                  }}
                >
                  迁入原HTTP请求集合
                </button></>}
              </div>
            )}

          <aside className="api-sidebar" hidden={!!project && !showDirectory} data-drawer={isDrawer || undefined}
            onKeyDown={e => { if (isDrawer && e.key === 'Escape' && !e.defaultPrevented) {
              e.preventDefault(); e.stopPropagation(); toggleDirectory(false);
            } }}>
            {isDrawer && <button className="secondary-button api-directory-back" onClick={()=>toggleDirectory(false)}>返回接口</button>}
            {!emptyLibrary && <label className="api-project-select">
              API项目
              <select
                aria-label="选择API项目"
                value={projectId}
                disabled={busy || sending}
                onChange={(event) => {
                  const next = state.projects.find(
                    (item) => item.id === event.target.value,
                  );
                  if (next) selectProject(next);
                }}
              >
                {!state.projects.length && <option value="">尚无项目</option>}
                {state.projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>}
            {project && (
              <>
                <div className="api-section-heading">
                  <strong>
                    接口目录 <small>{project.endpoints.length}{unsaved && " + 1 草稿"}</small>
                  </strong>
                  <div className="api-actions">
                    <button
                      className="icon-button"
                      aria-label="API项目设置"
                      disabled={!canWriteWorkspace('http') || busy || sending}
                      onClick={() => openProject(project)}
                    >
                      <Settings2 size={15} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="新增API接口"
                      disabled={!canWriteWorkspace('http') || busy || sending}
                      onClick={() => addEndpoint()}
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                </div>
                <label className="api-search">
                  <Search size={14} />
                  <TextInput
                    aria-label="搜索API接口"
                    placeholder="搜索名称、方法、路径或目录"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                {unsaved && draft && <div className="api-draft-item" role="status"><span className={'api-method method-' + draft.method.toLowerCase()}>{draft.method}</span><div><strong>{draft.name || '新接口'} · 未保存草稿</strong><small>{draft.path}</small><small>仅在当前页面，保存后进入项目目录</small></div></div>}
                {folders.map(([group, rows]) =>
                  <ApiFolder key={project.id + ':' + group} group={group} rows={rows}
                    expanded={!!query || endpointIndex.length <= 150 || rows.some(item => item.id === draft?.id)}
                    selected={draft?.id} busy={busy || sending} onSelect={onSelect} />)}
                {!folders.some(([, rows]) => rows.length) && (
                  <p className="api-empty-note">
                    {query ? "没有匹配的接口。" : unsaved ? "当前有未保存草稿，请在右侧继续编辑。" : canManage ? "点击 + 添加第一个接口。" : "此项目尚未发布接口。"}
                  </p>
                )}
                <div className="api-sidebar-actions">
                  <button
                    className="text-button"
                    disabled={busy || sending}
                    onClick={() =>
                      void action(async () => {
                        await saveText(
                          exportOpenApi(project),
                          `${project.name.replace(/[\\/:*?"<>|]/g, "_")}.openapi.json`,
                          onNotice,
                        );
                      })
                    }
                  >
                    <Download size={14} />
                    导出OpenAPI
                  </button>
                  <button
                    className="text-button"
                    disabled={busy || sending}
                    onClick={() =>
                      void action(async () => {
                        await saveText(
                          exportApiMarkdown(project),
                          "api-documentation.md",
                          onNotice,
                        );
                      })
                    }
                  >
                    <FileText size={14} />
                    导出Markdown文档
                  </button>
                  <button
                    className="text-button"
                    disabled={busy || sending}
                    onClick={() =>
                      void action(async () => {
                        if (
                          await confirm({
                            title: "导出完整API项目？",
                            detail:
                              "文件会包含接口正文、鉴权值及全部环境变量，均为明文。",
                            confirm: "导出项目",
                            context: "API项目备份",
                          })
                        )
                          await saveText(
                            exportApiProject(project),
                            "devkit-api-project.json",
                            onNotice,
                          );
                      })
                    }
                  >
                    <Archive size={14} />
                    备份项目
                  </button>
                  <button
                    className="text-button api-danger"
                    disabled={!canWriteWorkspace('http') || busy || sending}
                    onClick={() => {
                      void allowChange().then((allowed) => {
                        if (allowed)
                          void action(async () => {
                            if (
                              await confirm({
                                title: `删除API项目“${project.name}”？`,
                                detail:
                                  "项目中的全部接口和环境一起移除。可通过“恢复上次保存”找回最近一次操作前的工作区。",
                                confirm: "删除项目",
                                context: "API工作台",
                              })
                            )
                              await commit(
                                state.projects.filter(
                                  (item) => item.id !== project.id,
                                ),
                                "",
                                "",
                              );
                          });
                      });
                    }}
                  >
                    <Trash2 size={14} />
                    删除项目
                  </button>
                </div>
              </>
            )}
            {(!emptyLibrary || history.length > 0) && <section className="api-session-history">
              <div className="api-section-heading">
                <h3>
                  会话历史 <small>{history.length}/20</small>
                </h3>
                {history.length > 0 && (
                  <button
                    className="text-button"
                    onClick={() => setHistory([])}
                  >
                    清空
                  </button>
                )}
              </div>
              {history.map((row) => (
                <button
                  key={row.id}
                  disabled={busy || sending}
                  onClick={() =>
                    void allowChange().then((allowed) => {
                      if (!allowed) return;
                      const target = state.projects.find(
                        (item) => item.id === row.projectId,
                      );
                      if (!target) {
                        onNotice("此历史所属项目已删除。");
                        return;
                      }
                      setProjectId(target.id);
                      changeDraft(structuredClone(target.endpoints.find(item => item.id === row.endpoint.id) || row.endpoint));
                      if (narrow) setDirectoryOpen(false);
                      setHistoryRequest(row);
                      setEnvironmentId(row.environmentId);
                      setView("debug");
                    })
                  }
                >
                  <strong>
                    {row.endpoint.method} · {row.status}
                  </strong>
                  <span>{row.endpoint.name}</span>
                  <small>{row.time} · 点击恢复本次调试值</small>
                </button>
              ))}
              {!history.length && (
                <p className="api-empty-note">发送后记录，仅留在内存。</p>
              )}
            </section>}
            <div className="api-storage-note">
              {library.directory && <code>{library.directory}</code>}
              <span>版本 {state.revision} · {remoteAccess() ? "共享主机存储" : "本机存储"}</span>
              {canManage && <button
                className="text-button"
                disabled={!library.canRestore || busy || sending}
                onClick={() =>
                  void action(async () => {
                    if (
                      await confirm({
                        title: "恢复上次保存前的API工作区？",
                        detail:
                          "将恢复整个API工作区的上一个版本，并保留恢复前数据作为新备份；接口草稿将被替换。",
                        confirm: "恢复上次保存",
                        context: "API工作台",
                      })
                    )
                      adopt(
                        await apiLibrary("restore-library", {
                          revision: state.revision,
                        }),
                      );
                  })
                }
              >
                恢复上次保存
              </button>}
            </div>
          </aside>
          <div className="api-main" hidden={emptyLibrary || isDrawer} ref={main}>
            {project && !draft && (
              <div className="api-blank">
                <FileText size={36} />
                <h2 tabIndex={-1}>{project.name}</h2>
                <p className="api-prose">
                  {project.description || "这个项目尚未添加接口。"}
                </p>
                {canManage && <button className="run-button" onClick={() => addEndpoint()}>
                  添加第一个接口
                </button>}
              </div>
            )}
            {project && draft && (
              <>
                <div className="api-editor-top">
                  <header className="api-endpoint-header">
                    <div>
                      <small>
                        {project.name} / {draft.group || "未分组"}
                      </small>
                      <h2 tabIndex={-1}>
                        {draft.name || "未命名接口"}
                        {dirty && (
                          <span className="api-draft-badge">未保存</span>
                        )}
                      </h2>
                      <code>
                        {draft.method} {draft.path}
                      </code>
                    </div>
                    <div className="api-actions">
                      {relatedEndpoint.current === draft.id && <button type="button" className="text-button" onClick={() => void allowChange().then(allowed => {
                        if (allowed) { changeDraft(project.endpoints[0] ? structuredClone(project.endpoints[0]) : null); finishEndpoint(); }
                      })}>取消新建</button>}
                      {saved && <WorkspaceShortcuts from="http" resource={`${project.id}:${saved.id}`} />}
                      {saved && <ResourceLink page="http" id={`${project.id}:${saved.id}`} />}
                      <button
                        className="icon-button"
                        aria-label="复制API接口"
                        title="复制接口到独立路径"
                        disabled={!canWriteWorkspace('http') || busy || sending}
                        onClick={() => {
                          void allowChange().then((allowed) => {
                            if (!allowed) return;
                            let path = `${draft.path}-copy`,
                              index = 2;
                            while (
                              project.endpoints.some(
                                (item) =>
                                  item.method === draft.method &&
                                  item.path === path,
                              )
                            )
                              path = `${draft.path}-copy-${index++}`;
                            changeDraft({
                              ...structuredClone(draft),
                              id: newProjectId(),
                              name: `${draft.name} 副本`,
                              path,
                            });
                            setView("design");
                          });
                        }}
                      >
                        <Copy size={16} />
                      </button>
                      <button
                        className="icon-button api-danger"
                        aria-label="删除API接口"
                        disabled={!canWriteWorkspace('http') || busy || sending}
                        onClick={() =>
                          void action(async () => {
                            if (
                              await confirm({
                                title: `删除接口“${draft.name}”？`,
                                detail: unsaved
                                  ? "未保存的新接口草稿将被丢弃。"
                                  : "仅从当前API项目删除该接口，其他项目不受影响；操作前状态会保留为上次保存。",
                                confirm: "删除接口",
                                context: "API工作台",
                              })
                            ) {
                              if (unsaved)
                                changeDraft(
                                  project.endpoints[0]
                                    ? structuredClone(project.endpoints[0])
                                    : null,
                                );
                              else
                                await commit(
                                  state.projects.map((item) =>
                                    item.id === project.id
                                      ? {
                                          ...item,
                                          endpoints: item.endpoints.filter(
                                            (row) => row.id !== draft.id,
                                          ),
                                        }
                                      : item,
                                  ),
                                  project.id,
                                  "",
                                );
                            }
                          })
                        }
                      >
                        <Trash2 size={16} />
                      </button>
                      <button
                        className="run-button"
                        disabled={!canWriteWorkspace('http') || busy || sending || !dirty}
                        onClick={() => void action(saveEndpoint)}
                      >
                        <Save size={15} />
                        保存接口
                      </button>
                    </div>
                  </header>
                  <div className="api-view-toolbar">
                    <div
                      className="api-tabs"
                      ref={viewTabs}
                      role="tablist" onKeyDown={navigateTabList}
                      aria-label="API接口视图"
                    >
                      {[
                        ["docs", "接口文档", BookOpen],
                        ["design", "接口设计", Code2],
                        ["debug", "运行调试", Send],
                      ].map(([id, name, Icon]) => {
                        const Component = Icon as typeof BookOpen;
                        return (
                          <button
                            key={id as string}
                            data-view={id as string}
                            role="tab"
                            aria-selected={view === id}
                            tabIndex={view === id ? 0 : -1}
                            disabled={sending || (id === "design" && !canWriteWorkspace('http'))}
                            onClick={() => setView(id as typeof view)}
                          >
                            <Component size={15} />
                            {name as string}
                          </button>
                        );
                      })}
                      {active && <TabHighlight group={viewTabs} value={view} />}
                    </div>
                    <label>
                      当前环境
                      <select
                        aria-label="API当前环境"
                        value={environment?.id || ""}
                        disabled={sending}
                        onChange={(event) =>
                          setEnvironmentId(event.target.value)
                        }
                      >
                        <option value="">项目默认</option>
                        {project.environments.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
                {view === "design" && (
                  <ApiEndpointEditor
                    endpoint={draft}
                    groups={project.groups}
                    onChange={changeDraft}
                    onError={setError}
                  />
                )}
                {view === "docs" && (
                  <ApiDocumentation project={project} endpoint={draft} />
                )}
                <div hidden={view !== "debug"} inert={view !== "debug"}>
                  <ApiDebug
                    key={`${project.id}:${draft.id}`}
                    project={project}
                    endpoint={draft}
                    compact={narrow}
                    environment={environment}
                    onChange={changeDraft}
                    initialRequest={historyRequest}
                    resetRequest={requestReset}
                    onDraftChange={onRequestDirty}
                    otherSending={sending}
                    onBusy={onSending}
                    onGenerate={onGenerate}
                    onNotice={onNotice}
                    onHistory={(row) =>
                      setHistory((current) => {
                        let size = 0;
                        return [row, ...current]
                          .filter(
                            (item) =>
                              (size += JSON.stringify(item.endpoint).length) <=
                              4_000_000,
                          )
                          .slice(0, 20);
                      })
                    }
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {projectDraft && (
        <ApiProjectSettings active={active}
          creating={!state.projects.some((item) => item.id === projectDraft.id)}
          draft={projectDraft}
          onChange={setProjectDraft}
          onClose={() => { setProjectDraft(null); if (relatedEndpoint.current) finishEndpoint(); }}
          busy={busy}
          error={error}
          onSave={() =>
            void action(async () => {
              const next = projectDraft;
              await commit(
                state.projects.some((item) => item.id === next.id)
                  ? state.projects.map((item) =>
                      item.id === next.id ? next : item,
                    )
                  : [...state.projects, next],
                next.id,
              );
              setProjectDraft(null);
              if (relatedEndpoint.current === 'project') relatedEndpoint.current = newEndpoint(next);
            })
          }
        />
      )}
      {imported && (
        <Modal
          title="API导入预览"
          className="api-import-dialog"
          footer={<footer className="pc-form-footer">
            <ModalCancel />
            <button
              className="run-button"
              disabled={!canWriteWorkspace('http') || busy || sending}
              onClick={() =>
                void allowChange().then((allowed) => {
                  if (allowed)
                    void action(async () => {
                      const next = {
                        ...imported.project,
                        id: newProjectId(),
                      };
                      await commit([...state.projects, next], next.id, "");
                      setImported(null);
                    });
                })
              }
            >
              确认导入API项目
            </button>
          </footer>}
          closeLabel="关闭API导入预览"
          close={() => setImported(null)}
          busy={busy}
          wide
        >
          <header className="api-import-heading">
            <h3>{imported.project.name}</h3>
            <p>
              {imported.project.endpoints.length} 个接口 ·{" "}
              {imported.project.groups.length} 个目录 ·{" "}
              {imported.project.environments.length} 个环境
            </p>
          </header>
          <p>
            将作为独立项目导入，保留现有项目。导入不发送请求，也不执行脚本。文件中的示例、正文和凭据会保存在{remoteAccess() ? "共享主机" : "本机"}。
          </p>
          {imported.warnings.length > 0 && (
            <ul className="api-import-warnings">
              {imported.warnings.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          )}
          {importPage.pages > 1 && <p>分页预览，确认后将导入全部 {imported.project.endpoints.length} 个接口。</p>}
          <ResultPager page={importPage.page} pages={importPage.pages} onPage={importPage.onPage} label="待导入接口分页" jumpLabel="跳转到接口预览页" />
          <ul className="api-import-list" aria-label="待导入接口">
            {importPage.items.map((item) => (
              <li key={item.id}>
                <span
                  className={`api-method method-${item.method.toLowerCase()}`}
                >
                  {item.method}
                </span>
                <code>{item.path}</code>
                <strong>{item.name}</strong>
              </li>
            ))}
          </ul>
          {error && (
            <p className="api-error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
      {project && <ApiRegression key={project.id} project={project} environment={environment} sending={sending || busy} onBusy={onSending} />}
    </section>
  );
}
