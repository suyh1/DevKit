import { useRetainWorkspace } from './WorkspacePane';
import { useNarrowWorkspace } from './useNarrowWorkspace';
import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import { MotionDetails, useMotionList, useSkeletonMorph, MotionButton, MotionPresence } from './Motion';
import { buttonFeedback, copyText } from './motion-primitives';
import ProjectComparison from './ProjectComparison';
import './features.css';
import './project-directory.css';
import ResultPager from './ResultPager';
import { filterProjects, indexProjects, probeBatches, projectDraftError, projectsPerPage } from './project-directory';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FolderKanban,
  Plus,
  Search,
  RefreshCw,
  ExternalLink,
  Copy,
  Pencil,
  Trash2,
  Archive,
  Upload,
  Download,
  X,
  ShieldCheck,
  Settings2,
  LayoutGrid,
  List,
  MoreHorizontal,
  CheckCircle2,
  Power,
  PowerOff,
  AlertCircle,
  ChevronDown,
} from "lucide-react";
import {
  exportState,
  importState,
  resolveProfile,
  mergeProjectState,
  validateState,
} from "../shared/projects.mjs";
import type { Profile, Project, ProjectState } from "../shared/projects.mjs";
import {
  newProjectId,
  openProjectUrl,
  projectRequest,
  saveProjects,
} from "./project-api";
import type {
  Session,
  Snapshot,
  Health,
} from "./project-api";
import {
  Modal,
  ModalForm,
  ModalCancel,
  Field,
  UrlPreview,
  StateChanges,
} from "./project-components";
import { saveText } from "./files";
import Skeleton from "./Skeleton";
import SegmentedControl from "./SegmentedControl";
import { SummaryNumber, TaskBeam } from "./SurfaceEffects";
import { canEditSection, workspaceGrantEnabled } from "./workspace-remote";

function projectPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function saveProjectPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Host project data remains available when browser preferences are blocked. */
  }
}

function upsert<T extends { id: string }>(items: T[], value: T): T[] {
  return items.some((item) => item.id === value.id)
    ? items.map((item) => (item.id === value.id ? value : item))
    : [...items, value];
}

import { ResourceFields, ProjectOverview } from './ProjectOverview';
import { RelatedLink, useRelatedCreation } from './related-workspaces';
import { missingResourceLink, ResourceLink, useWorkspaceResource } from './workspace-links';

export default function ProjectCenter({
  visible = true,
  portal = false,
  portalSession,
}: {
  visible?: boolean;
  portal?: boolean;
  portalSession?: Session;
}) {
  const [loadedSession, setSession] = useState<Session | null>(null),
    [data, setData] = useState<ProjectState | null>(null);
  const narrow = useNarrowWorkspace();
  const [showFilters, setShowFilters] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [pinnedProfiles, setPinnedProfiles] = useState<boolean | null>(null);
  const showProfiles = narrow ? profilesOpen : pinnedProfiles ?? (data?.profiles.length ?? 0) >= 4;
  const switcher = useRef<HTMLButtonElement>(null);
  function switchProfile(id: string) {
    setActive(id);
    setGroup("");
    setProfilesOpen(false);
    if (narrow && profilesOpen) requestAnimationFrame(() => switcher.current?.focus());
  }
  const [active, setActive] = useState(
      () => projectPreference("devkit:project-profile") || "",
    ),
    [search, setSearch] = useState(""),
    [group, setGroup] = useState(""),
    [filter, setFilter] = useState("all");
  const linked = useWorkspaceResource('projects');
  const [linkedProfile, linkedProject, extraLinkPart] = linked?.split(':') || [];
  const linkedExists = extraLinkPart === undefined && !!linkedProfile && !!data?.profiles.some(profile => profile.id === linkedProfile && profile.projects.some(project => project.id === linkedProject));
  const [page, setPage] = useState(0);
  const [pageTarget, setPageTarget] = useState<{ profileId: string; id: string }>();
  useLayoutEffect(() => {
    if (linkedExists) {
      setPageTarget({ profileId: linkedProfile, id: linkedProject });
      setActive(linkedProfile); setSearch(''); setGroup(''); setFilter('all');
    }
  }, [linkedProfile, linkedProject, linkedExists]);
  const linkedCard = useRef<HTMLElement>(null);
  const pager = useRef<HTMLDivElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [password, setPassword] = useState("");
  const [entry, setEntry] = useState<Project | null>(null),
    [profileDraft, setProfileDraft] = useState<Profile | null>(null);
  const [importStage, setImportStage] = useState(0);
  const [imported, setImported] = useState<ProjectState | null>(null),
    [history, setHistory] = useState<Snapshot[] | null>(null);
  const [health, setHealth] = useState<Record<string, Health>>({});
  const [probing, setProbing] = useState(new Set<string>());
  const [probeProgress, setProbeProgress] = useState<{
    profileId: string; total: number; done: number; success: number; failed: number; skipped: number;
  } | null>(null);
  const [selected, setSelected] = useState<string[]>([]),
    [sort, setSort] = useState("manual");
  const [view, setView] = useState<'grid' | 'list'>(() =>
    projectPreference("devkit:project-view") === "list" ? "list" : "grid",
  );
  const [importMode, setImportMode] = useState("merge");
  const [restoring, setRestoring] = useState<{
    meta: Snapshot;
    data: ProjectState;
  } | null>(null);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [snapshotName, setSnapshotName] = useState("");
  const [confirmation, setConfirmation] = useState<{
    title: string;
    description: string;
    run: (base: ProjectState) => Promise<void>;
  } | null>(null);
  const busyRef = useRef(false),
    allSelected = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const openModalKey = entry
    ? `entry:${entry.id}`
    : profileDraft
      ? `profile:${profileDraft.id}`
      : imported
        ? "import"
        : history
          ? "history"
          : confirmation
              ? confirmation.title
              : "";
  useRetainWorkspace(!!openModalKey || busy || !!restoring || comparisonOpen);
  useEffect(() => {
    if (openModalKey) {
      setError("");
      setMessage("");
    }
  }, [openModalKey]);
  useEffect(() => {
    const update = (event: Event) => {
      // An open draft keeps its original revision and the normal conflict check.
      if (!openModalKey && !busyRef.current) setData((event as CustomEvent<ProjectState>).detail);
    };
    window.addEventListener('devkit:project-associations', update);
    return () => window.removeEventListener('devkit:project-associations', update);
  }, [openModalKey]);
  const session = portalSession || loadedSession;
  const owner = session?.role === "owner";
  const scoped = !!session?.projectScopeId;
  const projectPolicy = session?.services?.projects;
  const canProbe = owner || (session?.services ? workspaceGrantEnabled(projectPolicy, "probe") : session?.role === "editor");
  const canEdit = owner || (session?.services ? canEditSection(projectPolicy) : session?.role === "editor");
  const [variableFocus, setVariableFocus] = useState<string | null>(null);
  const profile =
    data?.profiles.find((item) => item.id === active) || data?.profiles[0];
  function manageVariables(names: string[] = []) {
    if (!profile) return;
    const next = { ...profile, variables: [...profile.variables] }, known = new Set(next.variables.map(row => row.key));
    const missing = names.filter(name => !known.has(name));
    if (next.variables.length + missing.length > 100) { setMessage('变量最多100项，请先整理当前档案的变量。'); return; }
    next.variables.push(...missing.map(key => ({ key, value: '' })));
    setVariableFocus(names[0] || '*'); setProfileDraft(next);
  }
  useEffect(() => {
    if (!profileDraft) { setVariableFocus(null); setPreviewOpen(false); return; }
    if (!variableFocus) return;
    const frame = requestAnimationFrame(() => {
      const inputs = [...document.querySelectorAll<HTMLInputElement>('.pc-dialog input[data-variable-value]')];
      const target = variableFocus === '*' ? inputs[0] : inputs.find(input => input.dataset.variableValue === variableFocus);
      target?.focus(); target?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [profileDraft?.id, variableFocus]);
  async function action(work: () => Promise<void>) {
    if (busyRef.current) return false;
    const feedback = buttonFeedback();
    busyRef.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      feedback(true);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作失败。");
      feedback(false);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function load() {
    const auth = portalSession ?? await projectRequest<Session>("session");
    if (portal && !auth.authenticated) {
      window.dispatchEvent(new Event("devkit:session-required"));
      throw new Error("共享会话已失效，请重新登录；当前内容和草稿已保留。");
    }
    setSession(auth);
    if (auth.authenticated) {
      setData(await projectRequest<ProjectState>("get"));
      setHealth({});
      setProbeProgress(null);
    }
    else setData(null);
  }
  useEffect(() => {
    void action(load);
  }, []);
  useEffect(() => {
    if (portalSession?.authenticated && !data) void action(load);
  }, [portalSession]);
  useEffect(() => {
    if (profile) {
      saveProjectPreference("devkit:project-profile", profile.id);
      setHealth({});
      setProbeProgress(null);
      setSelected([]);
      setGroup("");
    }
  }, [profile?.id]);
  useEffect(() => {
    saveProjectPreference("devkit:project-view", view);
  }, [view]);
  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      document
        .querySelectorAll<HTMLDetailsElement>(".project-center .pc-menu[open]")
        .forEach((menu) => {
          if (event.target instanceof Node && !menu.contains(event.target))
            menu.open = false;
        });
    };
    document.addEventListener("pointerdown", closeMenus);
    return () => document.removeEventListener("pointerdown", closeMenus);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 7000);
    return () => clearTimeout(timer);
  }, [message]);
  async function persist(next: ProjectState, revision = data!.revision) {
    const saved = await saveProjects(validateState(next), revision);
    setData(saved);
    const remaining = new Set(saved.profiles.find(item => item.id === profile?.id)?.projects.map(item => item.id));
    setSelected(current => current.filter(id => remaining.has(id)));
    setHealth({});
    setProbeProgress(null);
    setMessage(`已保存 · 版本 ${saved.revision}`);
  }
  async function refreshSnapshots() {
    const result = await projectRequest<Snapshot[]>("snapshots");
    setHistory((current) => (current === null ? null : result));
  }
  const directory = useMemo(() => indexProjects(profile), [profile]);
  const { byId, groups, missingVariables, invalid, available, disabled } = directory;
  const projects = useMemo(() => filterProjects(directory, search, group, filter, sort),
    [directory, search, group, filter, sort]);
  const projectIds = useMemo(() => new Set(projects.map(item => item.id)), [projects]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const selectedProjects = useMemo(() => directory.projects.filter(item => selectedIds.has(item.id)), [directory, selectedIds]);
  const hiddenSelected = selectedProjects.filter(item => !projectIds.has(item.id)).length;
  const matchedSelected = selectedProjects.length - hiddenSelected;
  const pages = Math.ceil(projects.length / projectsPerPage);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const pageProjects = projects.slice(currentPage * projectsPerPage, (currentPage + 1) * projectsPerPage);
  useLayoutEffect(() => { setPage(0); }, [profile?.id, search, group, filter, sort]);
  useLayoutEffect(() => {
    if (!pageTarget || profile?.id !== pageTarget.profileId) return;
    const index = projects.findIndex(item => item.id === pageTarget.id);
    if (index >= 0) {
      const targetPage = Math.floor(index / projectsPerPage);
      setPage(targetPage);
      if (targetPage !== currentPage) return;
      linkedCard.current?.scrollIntoView({ block: 'center' });
    }
    setPageTarget(undefined);
  }, [pageTarget, projects, profile?.id, currentPage]);
  function changePage(next: number) {
    setPage(next);
    requestAnimationFrame(() => {
      pager.current?.querySelector('select')?.focus({ preventScroll: true });
      pager.current?.scrollIntoView({ block: 'start' });
    });
  }
  useEffect(() => {
    if (allSelected.current) allSelected.current.indeterminate = matchedSelected > 0 && matchedSelected < projects.length;
  }, [projects, matchedSelected]);
  const draftError = useMemo(() => data && profile ? projectDraftError(data, profile, entry, profileDraft) : '',
    [data, profile, entry, profileDraft]);
  async function setEnabled(enabled: boolean, targets = selectedProjects) {
    const ids = new Set(targets.map((item) => item.id));
    if (!ids.size || !data || !profile) return;
    await persist({
      ...data,
      profiles: data.profiles.map((item) =>
        item.id !== profile.id
          ? item
          : {
              ...item,
              projects: item.projects.map(project => ids.has(project.id) ? { ...project, enabled } : project),
            },
      ),
    });
  }
  async function copy(text: string) {
    try {
      await copyText(text);
      setMessage("已复制。");
    } catch (error) { setMessage((error as Error).message); }
  }

  function newProject(serviceId?: string) {
    editEntry({ id: newProjectId(), name: '', code: `project-${Date.now().toString(36)}`, group: '', description: '', url: 'http://{{host}}:8080/', enabled: true, query: [], ...(serviceId && { resources: { jar: serviceId } }) });
  }
  const addProject = () => newProject();
  const finishCreation = useRelatedCreation('projects', visible && !!profile && canEdit && !busy, (from, id) => newProject(from === 'jar' ? id : undefined));
  function closeEntry() { setEntry(null); finishCreation(); }
  function editEntry(project: Project) {
    setError("");
    setEntry(structuredClone(project));
  }
  function withProjects(projects: Project[]): ProjectState {
    return { ...data!, profiles: data!.profiles.map(item => item.id === profile!.id ? { ...item, projects } : item) };
  }
  const probeController = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => probeController.current?.abort(), [canProbe, profile?.id, session?.projectScopeId]);
  async function probe(items: Project[]) {
    if (!profile || !canProbe) return;
    const profileId = profile.id;
    const targets = items.filter(item => item.enabled).map(item => item.id);
    const skipped = items.length - targets.length;
    const controller = new AbortController();
    probeController.current = controller;
    setProbeProgress({ profileId, total: targets.length, done: 0, success: 0, failed: 0, skipped });
    setProbing(new Set(targets));
    setHealth(current => {
      const next = { ...current };
      for (const id of targets) delete next[`${profileId}:${id}`];
      return next;
    });
    try {
      await probeBatches(targets, controller.signal,
        projectIds => projectRequest<Health[]>("probe", { profileId, projectIds }, controller.signal),
        results => {
          const success = results.filter(result => result.state === "online").length;
          setHealth(current => {
            const next = { ...current };
            for (const result of results) next[`${profileId}:${result.id}`] = result;
            return next;
          });
          setProbing(current => {
            const next = new Set(current);
            for (const result of results) next.delete(result.id);
            return next;
          });
          setProbeProgress(current => current && current.profileId === profileId ? {
            ...current, done: current.done + results.length,
            success: current.success + success, failed: current.failed + results.length - success,
          } : current);
        });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      probeController.current = null;
      setProbing(new Set());
    }
  }
  const grid = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLElement>(null);
  useSkeletonMorph(stage, !!data && !!profile);
  useMotionList(grid, pageProjects.map(project => project.id).join('|') + view, !!search || pages > 1, visible);
  const errorBox = error && (
    <div className="pc-error" role="alert">
      <span>{error}</span>
      <MotionButton outcome={error ? "error" : ""} busy={busy}
        type="button"
        className="text-button"
        disabled={busy}
        onClick={() => void action(load)}
      >
        刷新共享数据
      </MotionButton>
    </div>
  );
  if (!session) return <section ref={stage} className="project-center">{error ? errorBox : <Skeleton kind="projects" />}</section>;
  if (!session?.authenticated)
    return (
      <section className="project-center pc-login">
        <FolderKanban size={36} />
        <h1>DevKit 项目中心</h1>
        <p>输入主机设置的访问口令，查看项目与配置档案。</p>
        {errorBox}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void action(async () => {
              await projectRequest("login", { password });
              setPassword("");
              await load();
            });
          }}
        >
          <Field label="访问口令">
            <TextInput
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          <MotionButton outcome={error ? "error" : ""} busy={busy} className="run-button" disabled={busy}>
            {busy ? "正在连接…" : "进入项目中心"}
          </MotionButton>
        </form>
        <small>仅用于可信局域网。HTTP 连接不加密，请勿复用重要账号密码。</small>
      </section>
    );
  if (data && !data.profiles.length && scoped)
    return <section ref={stage} className="project-center">
      <div className="pc-notice" role="status">
        <h2>暂时没有可查看的项目</h2>
        <p>请联系主机管理员分配项目。更新授权后可能需要重新登录。</p>
        <MotionButton className="secondary-button" busy={busy} disabled={busy} onClick={() => void action(load)}>刷新</MotionButton>
      </div>
      {errorBox}
    </section>;
  if (!data || !profile)
    return (
      <section ref={stage} className="project-center">
        {errorBox}
        {error ? <p>项目数据暂不可用。恢复连接或处理上面的错误后，选择「刷新共享数据」。</p> : <Skeleton kind="projects" />}

      </section>
    );
  const modalOpen =
    !!entry ||
    !!profileDraft ||
    !!imported ||
    !!history ||
    !!confirmation;
  const compactViewer = narrow && !canEdit;
  const singleVisible = scoped && profile.projects.length === 1 && projects.length === 1 && !search && !group && filter === 'all';
  let importTarget: ProjectState | null = null,
    importError = "";
  if (imported)
    try {
      importTarget =
        importMode === "merge" ? mergeProjectState(data, imported) : imported;
    } catch (failure) {
      importError = (failure as Error).message;
    }
  return (
    <section
      ref={stage}
      className={`project-center motion-skeleton-content ${portal ? "pc-portal" : ""} ${canEdit ? "" : "pc-viewer"} ${scoped ? 'pc-scoped' : ''}`}
    >
      <MotionPresence kind="dialog" present={!!(comparisonOpen)}>{comparisonOpen && <ProjectComparison data={data} active={active} close={() => setComparisonOpen(false)} />}</MotionPresence>
      <header className="pc-heading workspace-banner">
        <div className="pc-brand">
          <FolderKanban size={27} />
          <div>
            <h1>项目中心</h1>

          </div>
        </div>
        {(!scoped || data.profiles.length > 1) && <div className="pc-profile-picker">
          <select aria-label="切换配置档案" value={profile.id} title={profile.name} disabled={busy} onChange={event => switchProfile(event.target.value)}>
            {data.profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <button type="button" ref={switcher} className="secondary-button pc-profile-switch"
            aria-expanded={showProfiles} onClick={() => narrow ? setProfilesOpen(!profilesOpen) : setPinnedProfiles(!showProfiles)}>
            {showProfiles ? '收起档案' : canEdit ? '管理档案' : '档案列表'}
          </button>
        </div>}
        <div className="pc-actions">{(!scoped || data.profiles.length > 1) && <MotionButton outcome={error ? "error" : ""} busy={busy} className="secondary-button" disabled={busy || data.profiles.length < 2} onClick={() => setComparisonOpen(true)}>对比方案</MotionButton>}
          <span className="pc-role">
            <ShieldCheck size={13} />
            {scoped ? '仅看已分配项目 · 只读' : `${owner ? '主机管理 · ' : ''}数据版本${data.revision}`}
          </span>
          <MotionButton outcome={error ? "error" : ""} busy={busy}
            className="secondary-button"
            disabled={busy}
            onClick={() => void action(load)}
          >
            <RefreshCw size={14} />
            刷新
          </MotionButton>


        </div>
      </header>
      {!modalOpen && errorBox}
      {linked && !linkedExists && <p className="pc-notice" role="status">{missingResourceLink('项目')}</p>}
      {message && (
        <p className="pc-message" role="status">
          {message}
        </p>
      )}
      {busy && (
        <p className="pc-busy" role="status">
          正在处理，请稍候…
        </p>
      )}

      <div className="pc-shell" data-profiles-open={showProfiles}>
        <aside hidden={!showProfiles} className="pc-profiles" tabIndex={0} aria-label="配置档案">
          <div className="pc-section-title">
            <strong>配置档案</strong>
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              className="icon-button"
              title="新建配置档案"
              aria-label="新建配置档案"
              disabled={busy || !canEdit}
              onClick={() =>
                setProfileDraft({
                  id: newProjectId(),
                  name: "",
                  description: "",
                  variables: [],
                  projects: [],
                })
              }
            >
              <Plus size={16} />
            </MotionButton>
          </div>
          <p>选择仅影响当前使用者</p>
          {data.profiles.map((item) => (
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              key={item.id}
              className={`pc-profile ${profile.id === item.id ? "selected" : ""}`}
              aria-pressed={profile.id === item.id}
              disabled={busy}
              onClick={() => switchProfile(item.id)}
            >
              <strong>{item.name}</strong>
              <small>
                {item.description ||
                  `${item.projects.length} 个项目 · ${item.variables.length} 个变量`}
              </small>
            </MotionButton>
          ))}
          <div className="pc-profile-tools">
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              className="text-button"
              disabled={busy || !canEdit}
              onClick={() => setProfileDraft(profile)}
            >
              <Settings2 size={14} />
              编辑当前档案
            </MotionButton>
            <MotionButton variant="copy"
              className="text-button"
              disabled={busy || !canEdit}
              onClick={() =>
                setProfileDraft({
                  ...structuredClone(profile),
                  id: newProjectId(),
                  name: (() => {
                    let name = `${profile.name} 副本`,
                      index = 2;
                    while (data.profiles.some((item) => item.name === name))
                      name = `${profile.name} 副本 ${index++}`;
                    return name;
                  })(),
                })
              }
            >
              <Copy size={14} />
              复制档案
            </MotionButton>
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              className="text-button"
              disabled={busy || !canEdit || data.profiles.length <= 1}
              onClick={() =>
                setConfirmation({
                  title: `删除配置档案“${profile.name}”？`,
                  description:
                    "此档案的项目和变量会一起移除，其他档案保留。删除前自动备份。",
                  run: async (base) => {
                    await persist(
                      {
                        ...base,
                        profiles: base.profiles.filter(
                          (item) => item.id !== profile.id,
                        ),
                      },
                      base.revision,
                    );
                    setActive("");
                  },
                })
              }
            >
              <Trash2 size={14} />
              删除档案
            </MotionButton>
          </div>
          <div className="pc-storage">
            <Archive size={15} />
            <span>
              保存与恢复前自动备份
              <br />
              保留最近 30 份快照
            </span>
          </div>
        </aside>
        <div className="pc-content" tabIndex={0} role="region" aria-label="当前档案项目">
          <div className="pc-environment">
            <div>
              {scoped && profile.name.length > 16
                ? <details className="pc-scope-name" key={profile.id}>
                    <summary title={profile.name}>{Array.from(profile.name).slice(0, 10).join('')}… <span>档案全名</span></summary>
                    <h2>{profile.name}</h2>
                  </details>
                : <h2>{profile.name}</h2>}
              {!scoped && <p>
                {profile.description ||
                  "在档案中填写环境变量，入口模板使用 {{变量名}} 引用。"}
              </p>}
            </div>
            <span>
              {profile.projects.length} 个项目{!scoped && ` · ${profile.variables.length} 个变量`}
            </span>
            <div className="pc-entry-actions">{canProbe && !!profile.projects.length && <button className="secondary-button" disabled={busy}
              title="检测当前档案全部已启用项目，包含筛选外项目，跳过停用项目"
              onClick={() => void action(() => probe(profile.projects))}>
              <ShieldCheck size={15} />检测档案全部启用项（{profile.projects.length - disabled}）
            </button>}
            {canEdit && (
              <MotionButton outcome={error ? "error" : ""} busy={busy}
                className="run-button"
                disabled={busy}
                onClick={addProject}
              >
                <Plus size={15} />
                添加项目
              </MotionButton>
            )}</div>
          </div>
          {probeProgress?.profileId === profile.id && <div className="pc-probe-progress" role="status">
            <TaskBeam active={!!probing.size && visible} />
            <span>{probing.size ? "主机探活中" : probeProgress.done === probeProgress.total ? "主机探活完成" : "主机探活中断"} · {probeProgress.done}/{probeProgress.total} · 正常 {probeProgress.success} · 异常 {probeProgress.failed} · 跳过停用 {probeProgress.skipped}</span>
            {!!probing.size && <button type="button" className="text-button" onClick={() => probeController.current?.abort()}
              title="取消本次检测并保留已完成批次的结果">停止检测</button>}
            <progress aria-label="当前档案探活进度" value={probeProgress.done} max={Math.max(1, probeProgress.total)} />
          </div>}
          {!singleVisible && compactViewer && !!profile.projects.length && <button className="secondary-button" aria-expanded={showFilters}
            onClick={() => setShowFilters(value => !value)}>
            {showFilters ? '收起筛选与排序' : '筛选与排序'} · {projects.length} / {profile.projects.length} 项
          </button>}
          {!singleVisible && (!compactViewer || showFilters) && <div className="pc-metrics" aria-label="当前档案概况">
            {profile.projects.length > 0 && <>
              <span>
                <CheckCircle2 size={14} />
                <strong>
                  <SummaryNumber value={available} />
                </strong>
                可打开
              </span>
              <span>
                <strong>{disabled}</strong>
                已停用
              </span>
              <button
                className={
                  invalid ? "pc-invalid" : ""
                }
                onClick={() => setFilter("invalid")}
              >
                <AlertCircle size={14} />
                <strong>{invalid}</strong>
                配置异常
              </button>
            </>}
            {canEdit && (
              <button onClick={() => manageVariables()}>
                <Settings2 size={14} />
                管理 {profile.name} 变量
              </button>
            )}
          </div>}
          {missingVariables.length > 0 && <div className="pc-missing-variables" role="status"><span>当前档案缺少变量：<strong>{missingVariables.join('、')}</strong>。请填写变量值后保存档案。</span>{canEdit && <button className="secondary-button" onClick={() => manageVariables(missingVariables)}>补齐缺少的变量</button>}</div>}
          <div className="pc-toolbar" hidden={!profile.projects.length || singleVisible}>
            <label className="pc-search">
              <Search size={15} />
              <TextInput
                aria-label="搜索项目"
                placeholder="搜索名称、编码、分组或地址…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {(!compactViewer || showFilters) && <><select
              aria-label="筛选项目分组"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
            >
              <option value="">全部分组</option>
              {groups.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <SegmentedControl label="项目排序" value={sort}
              options={[{ value: 'manual', label: '创建顺序' }, { value: 'name', label: '按名称' }, { value: 'group', label: '按分组' }]} onChange={setSort} />
            <SegmentedControl label="项目显示方式" className="pc-view-toggle" value={view} onChange={setView} options={[{ value: 'grid', label: '卡片视图', content: <LayoutGrid size={16} /> }, { value: 'list', label: '列表视图', content: <List size={16} /> }]} />
            <SegmentedControl label="筛选项目状态" className="pc-state-filter" value={filter} onChange={setFilter}
              options={[
                { value: 'all', label: '全部状态' }, { value: 'enabled', label: '已启用' },
                { value: 'disabled', label: '已停用' }, { value: 'invalid', label: '配置异常' },
              ]} /></>}
          </div>
          <div className={selectedProjects.length ? "pc-selection pc-bulk" : "pc-selection"} hidden={!profile.projects.length || singleVisible}>
            <label className="pc-select-all">
              <input
                ref={allSelected}
                className="form-check" type="checkbox"
                aria-label="选择当前结果"
                checked={
                  !!projects.length &&
                  matchedSelected === projects.length
                }
                disabled={!projects.length || busy}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [
                          ...new Set([
                            ...current,
                            ...projects.map((item) => item.id),
                          ]),
                        ]
                      : current.filter(
                          (id) => !projectIds.has(id),
                        ),
                  )
                }
              />
              选择当前结果{pages > 1 && "（全部分页）"}
            </label>
            <span>
              本页 {pageProjects.length} 项 · 匹配 {projects.length} 项 · <strong>已选 {selectedProjects.length} 项</strong>
              {hiddenSelected > 0 && <span className="pc-selected-hidden">（含筛选外 {hiddenSelected} 项）</span>}
            </span>
            {!!selectedProjects.length && <>
              <button onClick={() => setSelected([])}><X size={14} aria-hidden="true" /><span>清除选择</span></button>
              {canEdit && (
                <>
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() => void action(() => setEnabled(true))}
                  >
                    <Power size={14} aria-hidden="true" />启用所选
                  </MotionButton>
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() => void action(() => setEnabled(false))}
                  >
                    <PowerOff size={14} aria-hidden="true" />停用所选
                  </MotionButton>
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    className="pc-invalid"
                    disabled={busy}
                    onClick={() => {
                      if (!profile || !selectedProjects.length) return;
                      const profileId = profile.id;
                      const ids = new Set(selectedProjects.map(item => item.id));
                      const names = selectedProjects.map(item => item.name).join("、");
                      const hidden = hiddenSelected;
                      setConfirmation({
                        title: `删除所选 ${ids.size} 个项目？`,
                        description: `将从档案“${profile.name}”删除：${names}。${hidden ? `包含 ${hidden} 个筛选外的已勾选项目。` : ""}删除前自动备份，可在“备份与恢复”中找回；其他档案不受影响。`,
                        run: async base => {
                          await persist({ ...base, profiles: base.profiles.map(item => item.id === profileId ? {
                            ...item, projects: item.projects.filter(project => !ids.has(project.id)),
                          } : item) }, base.revision);
                        },
                      });
                    }}
                  ><Trash2 size={14} aria-hidden="true" />删除所选</MotionButton>

                </>
              )}
              {canProbe && (
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() =>
                      void action(() => probe(selectedProjects))
                    }
                  >
                    <ShieldCheck size={14} aria-hidden="true" />检测所选入口
                  </MotionButton>
              )}
            </>}
            {!!selectedProjects.length && <button
                type="button"
                onClick={() =>
                  void copy(
                    selectedProjects
                      .map(
                        (item) =>
                          `${item.name}\t${byId.get(item.id)!.url || "配置异常"}`,
                      )
                      .join("\n"),
                  )
                }
              >
                <Copy size={14} aria-hidden="true" /><span>复制所选清单</span>
            </button>}
          </div>
          {!projects.length && (
            <div className="pc-empty">
              <FolderKanban size={34} />
              <h3>
                {profile.projects.length ? "没有匹配的项目" : canEdit ? "添加第一个项目入口" : "当前档案没有项目入口"}
              </h3>
              <p>
                {profile.projects.length
                  ? "试试其他关键词或清除分组、状态筛选。"
                  : canEdit ? "在当前档案添加项目。各档案独立保存，地址可引用 {{host}} 等变量。" : "可切换档案，查看其他已共享的项目。"}
              </p>
              {profile.projects.length > 0 && (
                <button
                  className="secondary-button"
                  onClick={() => {
                    setSearch("");
                    setGroup("");
                    setFilter("all");
                  }}
                >
                  清除筛选
                </button>
              )}
            </div>
          )}
          {pages > 1 && <div ref={pager}><ResultPager page={currentPage} pages={pages} onPage={changePage}
            label="项目分页" jumpLabel="跳至项目页" /></div>}
          <div ref={grid} className={`pc-grid ${view === "list" ? "pc-list" : ""}`}>
            {pageProjects.map((project) => {
              const result = byId.get(project.id)!,
                probeResult = health[`${profile.id}:${project.id}`];
              return (
                <article
                  className={`pc-card ${!result.enabled ? "disabled" : ""} ${selectedIds.has(project.id) ? "is-selected" : ""}`}
                  key={project.id}
                  ref={pageTarget?.id === project.id && pageTarget.profileId === profile.id ? linkedCard : undefined}
                  data-linked={linkedProject === project.id && linkedProfile === profile.id || undefined}
                  data-motion-key={project.id}
                >
                  <div className="pc-card-top">
                    <label className="pc-card-select">
                      {!singleVisible && <input
                        className="form-check" type="checkbox"
                        aria-label={`选择 ${project.name}`}
                        disabled={busy}
                        checked={selectedIds.has(project.id)}
                        onChange={(event) =>
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, project.id]
                              : current.filter((id) => id !== project.id),
                          )
                        }
                      />}
                      <span>{project.group || "未分组"}</span>
                    </label>
                    <small className="pc-code" title={project.code}>
                      {project.code}
                    </small>
                    <ProjectOverview project={project} profileId={profile.id} url={result.url} />
                  </div>
                  <div className="pc-card-identity">
                    <h3 title={project.name}>{project.name}</h3>
                    <MotionButton outcome={error ? "error" : ""} busy={busy}
                      className={`pc-status ${result.enabled ? "enabled" : ""}`}
                      disabled={busy || !canEdit}
                      aria-label={`${result.enabled ? "停用" : "启用"} ${project.name}（仅当前档案）`}
                      onClick={() =>
                        void action(() =>
                          setEnabled(!result.enabled, [project]),
                        )
                      }
                    >
                      {result.enabled ? "已启用" : "已停用"}
                    </MotionButton>
                  </div>
                  {project.description && (
                    <p
                      className="pc-card-description"
                      title={project.description}
                    >
                      {project.description}
                    </p>
                  )}
                  <MotionDetails className="pc-address">
                    <summary
                      aria-label={`展开 ${project.name} 完整地址`}
                      title={result.error || result.url}
                    >
                      <code className={result.error ? "pc-invalid" : ""}>
                        {result.error || result.url}
                      </code>
                      <ChevronDown size={13} />
                    </summary>
                    <div className="disclosure-scroll">
                      <code>{result.error || result.url}</code>
                    </div>
                  </MotionDetails>
                  {result.missingVariables.length > 0 && canEdit && <button type="button" className="text-button pc-repair-variable" onClick={() => manageVariables(result.missingVariables)}>填写缺少的变量：{result.missingVariables.join('、')}</button>}
                  {portal && result.localOnly && (
                    <small className="pc-invalid">
                      此地址指向访问者自己的电脑；共享服务请使用主机局域网 IP。
                    </small>
                  )}
                  {probing.has(project.id) && <small role="status">主机检测中…</small>}
                  {probeResult && !probing.has(project.id) && (
                    <small
                      className={
                        probeResult.state === "online" ? "pc-ok" : "pc-invalid"
                      }
                    >
                      {probeResult.state === "online" ? "正常" : "异常"} · {probeResult.status
                        ? `HTTP ${probeResult.status}`
                        : probeResult.error}{" "}
                      · {probeResult.elapsed} ms · {new Date(probeResult.checkedAt).toLocaleTimeString()}（主机检测）
                    </small>
                  )}
                  <div className="pc-card-actions">
                    {(!scoped || session.services?.monitor.enabled) && <RelatedLink project={{ name: project.name, id: profile.id + ':' + project.id }} page="monitor" id={`source:projects:${profile.id}:${project.id}`}>关联监控</RelatedLink>}
                    <ResourceLink compact page="projects" id={`${profile.id}:${project.id}`} />
                    {canProbe && <button className="secondary-button"
                      aria-label={`探活 ${project.name}`} disabled={busy || !project.enabled || !!result.error}
                      title={result.error || (!project.enabled ? "项目已停用" : "由主机检测当前档案的项目入口")}
                      onClick={() => void action(() => probe([project]))}>
                      <ShieldCheck size={14} />{probing.has(project.id) ? "检测中…" : "探活"}
                    </button>}
                    <button
                      className="secondary-button"
                      disabled={!result.enabled || !!result.error}
                      onClick={() =>
                        void action(async () => {
                          await openProjectUrl(result.url);
                        })
                      }
                    >
                      <ExternalLink size={14} />
                      {result.enabled ? "打开入口" : "已停用"}
                    </button>
                    <MotionButton variant="copy"
                      className="icon-button"
                      aria-label={`复制 ${project.name} 地址`}
                      title="复制最终地址"
                      disabled={!!result.error}
                      onClick={() => void copy(result.url)}
                    >
                      <Copy size={14} />
                    </MotionButton>
                    {canEdit && (
                      <>
                        <MotionButton outcome={error ? "error" : ""} busy={busy}
                          className="icon-button"
                          aria-label={`编辑 ${project.name}`}
                          title="编辑当前方案项目"
                          disabled={busy}
                          onClick={() => editEntry(project)}
                        >
                          <Pencil size={14} />
                        </MotionButton>
                        <MotionButton outcome={error ? "error" : ""} busy={busy}
                          className="icon-button pc-invalid"
                          aria-label={`删除 ${project.name}`}
                          disabled={busy}
                          onClick={() =>
                            setConfirmation({
                              title: `删除项目“${project.name}”？`,
                              description:
                                "仅删除当前档案中的此项目，其他档案不受影响。删除前自动备份，可在“备份与恢复”中找回。",
                              run: async (base) => {
                                await persist(
                                  {
                                    ...base,
                                    profiles: base.profiles.map(item => item.id === profile.id ? {
                                      ...item, projects: item.projects.filter(row => row.id !== project.id),
                                    } : item),
                                  },
                                  base.revision,
                                );
                              },
                            })
                          }
                        >
                          <Trash2 size={14} />
                        </MotionButton>
                        <details
                          className="pc-menu"
                          onClick={(event) => {
                            if (
                              event.target instanceof Element &&
                              event.target.closest("button")
                            )
                              event.currentTarget.open = false;
                          }}
                        >
                          <summary
                            aria-label={`${project.name} 更多操作`}
                            title="更多操作"
                          >
                            <MoreHorizontal size={17} />
                          </summary>
                          <div>
                            <MotionButton variant="copy"
                              className="text-button"
                              title="复制项目定义"
                              aria-label={`复制 ${project.name} 定义`}
                              disabled={busy}
                              onClick={() =>
                                editEntry({
                                  ...structuredClone(project),
                                  id: newProjectId(),
                                  name: `${project.name} 副本`,
                                  code: `${project.code}-${Date.now().toString(36)}`,
                                })
                              }
                            >
                              <Plus size={14} />
                              复制定义
                            </MotionButton>
                          </div>
                        </details>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <ResultPager page={currentPage} pages={pages} onPage={changePage} label="项目底部分页" jumpLabel="底部跳至项目页" />
          <footer className="pc-footer">
            {scoped && <small className="pc-export-hint">导出全部已分配项目的实际入口地址，浏览器将下载 devkit-project-links.json。</small>}
            {!!projects.length && <button type="button" className="text-button"
              onClick={() => void copy(projects.map(item => `${item.name}\t${byId.get(item.id)!.url || "配置异常"}`).join("\n"))}>
              <Copy size={14} aria-hidden="true" />复制当前清单
            </button>}
            <button
              className="text-button"
              onClick={() =>
                void action(async () => {
                  if (scoped) {
                    // Recheck the session at export time. Never turn a scoped
                    // directory into an importable replacement for the host.
                    const visible = await projectRequest<ProjectState>('get');
                    setData(visible);
                    if (!visible.profiles.length) return;
                    const profiles = visible.profiles.map(({ name, projects }) => ({
                      name, projects: projects.map(({ name, code, group, description, enabled, url }) =>
                        ({ name, code, group, description, enabled, url })),
                    }));
                    setMessage(await saveText(JSON.stringify({ profiles }, null, 2), 'devkit-project-links.json'));
                    return;
                  }
                  setMessage(
                    await saveText(
                      exportState(data),
                      "devkit-project-center.json",
                    ),
                  );
                })
              }
            >
              <Download size={14} />
              {scoped ? '导出可见项目清单（JSON）' : '导出项目与档案'}
            </button>
            {canEdit && (
              <>
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="file-pick-button"
                  disabled={busy}
                  onClick={() => file.current?.click()}
                >
                  <Upload size={14} />
                  导入预览
                </MotionButton>
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () =>
                      setHistory(await projectRequest<Snapshot[]>("snapshots")),
                    )
                  }
                >
                  <Archive size={14} />
                  备份与恢复
                </MotionButton>
              </>
            )}
            <span>
              {owner
                ? "项目与档案保存到安装目录的 configs；整目录复制可迁移，导出 JSON 可选择合并导入。"
                : "数据保存在主机；当前档案和视图选择只影响你自己。"}
            </span>
          </footer>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json"
            aria-label="导入项目中心 JSON"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = "";
              if (selected)
                void action(async () => {
                  if (selected.size > 4_100_000)
                    throw new Error("导入文件过大。");
                  setImportMode("merge");
                  setImportStage(1);
                  try { setImported(importState(await selected.text())); setImportStage(2); }
                  catch (failure) { setImportStage(0); throw failure; }
                });
            }}
          />
        </div>
      </div>
      <MotionPresence kind="dialog" present={!!(entry)}>{entry && (
        <Modal
          feedback={message}
          title={`项目定义 · ${profile.name}`}
          active={visible}
          close={closeEntry}
          draft={entry}
          busy={busy}
          wide
        >
          <ModalForm
            footer={<footer className="pc-form-footer">
              <ModalCancel />
              <MotionButton outcome={error ? "error" : ""} busy={busy} className="run-button" disabled={busy || !!draftError}>
                保存项目定义
              </MotionButton>
            </footer>}
            onSubmit={(event) => {
              event.preventDefault();
              void action(async () => {
                await persist(withProjects(upsert(profile.projects, entry)));
                if (!byId.has(entry.id)) setPageTarget({ profileId: profile.id, id: entry.id });
                closeEntry();
              });
            }}
          >
            {errorBox}
            <>
                <div className="pc-scope">
                  <Settings2 size={15} />
                  项目仅属于当前档案“{profile.name}”，在此保存、启停或删除。
                </div>
                <div className="pc-form-grid">
                  <Field label="项目名称">
                    <TextInput
                      required
                      maxLength={100}
                      value={entry.name}
                      onChange={(event) =>
                        setEntry({ ...entry, name: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="唯一编码">
                    <TextInput
                      required
                      maxLength={100}
                      value={entry.code}
                      onChange={(event) =>
                        setEntry({ ...entry, code: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="分组">
                    <TextInput
                      maxLength={80}
                      value={entry.group}
                      onChange={(event) =>
                        setEntry({ ...entry, group: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="说明">
                    <TextInput
                      maxLength={1000}
                      value={entry.description}
                      onChange={(event) =>
                        setEntry({ ...entry, description: event.target.value })
                      }
                    />
                  </Field>
                </div>
                <ResourceFields project={entry} change={resources => setEntry({ ...entry, resources })} />
                <h3 className="pc-form-section">入口地址与参数</h3>
                <Field label="HTTP(S) 地址模板">
                  <TextInput
                    required
                    maxLength={4000}
                    placeholder="http://{{host}}:8080/"
                    value={entry.url}
                    onChange={(event) =>
                      setEntry({ ...entry, url: event.target.value })
                    }
                  />
                </Field>
                <p className="pc-hint">
                  使用 {"{{变量名}}"}{" "}
                  引用档案变量；参数通过下表添加，会自动编码并保留重复项。
                </p>
                <p className="pc-hint">
                  完整地址可包含路径和已有参数，例如 https://{"{{host}}"}
                  /console?lang=zh。下表参数会追加到地址中。
                </p>
                <label className="pc-check">
                  <input
                    role="switch" className="liquid-toggle" type="checkbox"
                    checked={entry.enabled}
                    onChange={(event) =>
                      setEntry({ ...entry, enabled: event.target.checked })
                    }
                  />
                  默认启用
                </label>
                <div className="pc-section-title">
                  <strong>查询参数</strong>
                  <button
                    type="button"
                    className="text-button"
                    disabled={entry.query.length >= 100}
                    onClick={() =>
                      setEntry({
                        ...entry,
                        query: [
                          ...entry.query,
                          {
                            id: newProjectId(),
                            key: "",
                            value: "",
                            enabled: true,
                          },
                        ],
                      })
                    }
                  >
                    ＋ 添加参数
                  </button>
                </div>
                {entry.query.length > 0 && (
                  <div className="pc-row-head" aria-hidden="true">
                    <span>启用</span>
                    <span>参数名</span>
                    <span>参数值</span>
                    <span />
                  </div>
                )}
                {entry.query.map((row, index) => (
                  <div
                    className={`pc-row pc-query-row ${!row.enabled ? "is-inactive" : ""}`}
                    key={row.id}
                  >
                    <input
                      aria-label={`参数 ${index + 1} 启用`}
                      className="form-check" type="checkbox"
                      checked={row.enabled}
                      onChange={(event) =>
                        setEntry({
                          ...entry,
                          query: entry.query.map((item) =>
                            item.id === row.id
                              ? { ...item, enabled: event.target.checked }
                              : item,
                          ),
                        })
                      }
                    />
                    <TextInput
                      aria-label={`参数 ${index + 1} 名称`}
                      maxLength={200}
                      value={row.key}
                      onChange={(event) =>
                        setEntry({
                          ...entry,
                          query: entry.query.map((item) =>
                            item.id === row.id
                              ? { ...item, key: event.target.value }
                              : item,
                          ),
                        })
                      }
                      placeholder="名称"
                    />
                    <TextInput
                      aria-label={`参数 ${index + 1} 值`}
                      maxLength={2000}
                      value={row.value}
                      onChange={(event) =>
                        setEntry({
                          ...entry,
                          query: entry.query.map((item) =>
                            item.id === row.id
                              ? { ...item, value: event.target.value }
                              : item,
                          ),
                        })
                      }
                      placeholder="值或 {{变量名}}"
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`删除参数 ${index + 1}`}
                      onClick={() =>
                        setEntry({
                          ...entry,
                          query: entry.query.filter(
                            (item) => item.id !== row.id,
                          ),
                        })
                      }
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
            </>
            <UrlPreview project={entry} profile={profile} copy={copy} />
            {draftError && (
              <p className="pc-validation" role="status">
                {draftError}
              </p>
            )}
          </ModalForm>
        </Modal>
      )}</MotionPresence>
      <MotionPresence kind="dialog" present={!!(profileDraft)}>{profileDraft && (
        <Modal
          feedback={message}
          title="编辑配置档案"
          close={() => setProfileDraft(null)}
          draft={{ name: profileDraft.name, description: profileDraft.description, variables: profileDraft.variables }}
          busy={busy}
          wide
        >
          <ModalForm
            footer={<footer className="pc-form-footer">
              <ModalCancel />
              <MotionButton outcome={error ? "error" : ""} busy={busy} className="run-button" disabled={busy || !!draftError}>
                保存配置档案
              </MotionButton>
            </footer>}
            onSubmit={(event) => {
              event.preventDefault();
              void action(async () => {
                await persist({
                  ...data,
                  profiles: upsert(data.profiles, { ...profileDraft, projects: data.profiles.find(item => item.id === profileDraft.id)?.projects ?? profileDraft.projects }),
                });
                setActive(profileDraft.id);
                setProfileDraft(null);
              });
            }}
          >
            {errorBox}
            <Field label="档案名称">
              <TextInput
                required
                maxLength={100}
                value={profileDraft.name}
                onChange={(event) =>
                  setProfileDraft({ ...profileDraft, name: event.target.value })
                }
              />
            </Field>
            <Field label="说明">
              <TextInput
                maxLength={1000}
                value={profileDraft.description}
                onChange={(event) =>
                  setProfileDraft({
                    ...profileDraft,
                    description: event.target.value,
                  })
                }
              />
            </Field>
            <div className="pc-section-title">
              <strong>环境变量</strong>
              <button
                type="button"
                className="text-button"
                disabled={profileDraft.variables.length >= 100}
                onClick={() =>
                  setProfileDraft({
                    ...profileDraft,
                    variables: [
                      ...profileDraft.variables,
                      { key: "", value: "" },
                    ],
                  })
                }
              >
                ＋ 添加变量
              </button>
            </div>
            <p className="pc-hint">
              变量会随配置导出和共享。此处不用于保存登录密码或密钥。{variableFocus && " 新增或修改仅在当前草稿，保存档案后才生效。"}
            </p>
            {profileDraft.variables.map((row, index) => (
              <div className="pc-row" key={index}>
                <TextInput
                  required
                  aria-label={`变量 ${index + 1} 名称`}
                  maxLength={80}
                  value={row.key}
                  placeholder="host"
                  onChange={(event) =>
                    setProfileDraft({
                      ...profileDraft,
                      variables: profileDraft.variables.map((item, i) =>
                        i === index
                          ? { ...item, key: event.target.value }
                          : item,
                      ),
                    })
                  }
                />
                <TextInput
                  aria-label={`变量 ${index + 1} 值`}
                  data-variable-value={row.key}
                  maxLength={2000}
                  value={row.value}
                  placeholder="192.168.1.10"
                  onChange={(event) =>
                    setProfileDraft({
                      ...profileDraft,
                      variables: profileDraft.variables.map((item, i) =>
                        i === index
                          ? { ...item, value: event.target.value }
                          : item,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`删除变量 ${index + 1}`}
                  onClick={() =>
                    setProfileDraft({
                      ...profileDraft,
                      variables: profileDraft.variables.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            {!profileDraft.variables.length && (
              <p className="pc-hint">
                暂无环境变量。不使用模板变量时可以留空。
              </p>
            )}
            <FloatingDetails className="pc-profile-preview" onToggle={event => setPreviewOpen(event.currentTarget.open)}>
              <summary>
                查看此档案的项目地址预览（{profileDraft.projects.length}）
              </summary>
              {previewOpen && resolveProfile(profileDraft).map((result, index) => {
                const item = profileDraft.projects[index];
                return (
                  <div key={item.id}>
                    <strong>{item.name}</strong>
                    <code className={result.error ? "pc-invalid" : ""}>
                      {result.error || result.url}
                    </code>
                  </div>
                );
              })}
            </FloatingDetails>
            {draftError && (
              <p className="pc-validation" role="status">
                {draftError}
              </p>
            )}
          </ModalForm>
        </Modal>
      )}</MotionPresence>
      {!imported && importStage === 1 && busy && <ImportSteps stage={1} />}
      {!imported && importStage === 4 && <ImportSteps stage={4} />}
      <MotionPresence kind="dialog" present={!!(imported)}>{imported && (
        <Modal
          feedback={message}
          title="导入预览"
          close={() => setImported(null)}
          busy={busy}
        >
          {errorBox}
          <p>
            文件包含 {imported.profiles.flatMap(item => item.projects).length} 个项目、
            {imported.profiles.length}{" "}
            个配置档案。确认前不会写入数据；导入前自动备份，访问口令和共享设置不变。
          </p>
          <ImportSteps stage={importStage} />
          <fieldset className="pc-import-modes">
            <legend>导入方式</legend>
            <label>
              <input
                type="radio"
                name="import-mode"
                value="merge"
                checked={importMode === "merge"}
                onChange={() => setImportMode("merge")}
              />
              <span>
                <strong>合并到当前数据</strong>
                <small>
                  同名档案内按项目编码合并项目、按变量名合并变量；保留文件外的内容。
                </small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="import-mode"
                value="replace"
                checked={importMode === "replace"}
                onChange={() => setImportMode("replace")}
              />
              <span>
                <strong>全部替换</strong>
                <small>项目与档案以文件为准，当前文件外的内容会移除。</small>
              </span>
            </label>
          </fieldset>
          {importTarget && <StateChanges current={data} next={importTarget} />}
          {importError && (
            <p className="pc-error" role="alert">
              {importError}
            </p>
          )}
          <FloatingDetails className="pc-profile-preview" onToggle={event => setPreviewOpen(event.currentTarget.open)}>
            <summary>查看导入内容</summary>
            <p>
              配置档案：{imported.profiles.map((item) => item.name).join("、")}
            </p>
            <ul>
              {imported.profiles.flatMap(profile => profile.projects.map(item => ({ ...item, profileId: profile.id, profileName: profile.name }))).slice(0, 50).map((item) => (
                <li key={JSON.stringify([item.profileId, item.id])}>
                  {item.profileName} / {item.name} · {item.code} · {item.group || "未分组"}
                </li>
              ))}
            </ul>
            {imported.profiles.flatMap(item => item.projects).length > 50 && (
              <p>仅展示前 50 项，全部内容均参与导入。</p>
            )}
          </FloatingDetails>
          <footer>
            <ModalCancel />
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              className="run-button"
              disabled={busy || !importTarget}
              onClick={() =>
                void action(async () => {
                  setImportStage(3);
                  try { await persist({ ...importTarget!, revision: data.revision }); } catch (failure) { setImportStage(2); throw failure; }
                  setImportStage(4);
                  setImported(null);
                  setSelected([]);
                  setActive(
                    importTarget!.profiles.find(
                      (item) => item.id === profile.id,
                    )?.id ||
                      importTarget!.profiles.find(
                        (item) => item.name === profile.name,
                      )?.id ||
                      importTarget!.profiles[0].id,
                  );
                  setMessage(
                    importMode === "merge"
                      ? "已合并导入；可在备份与恢复中撤销本次修改。"
                      : "已替换导入；可在备份与恢复中找回原数据。",
                  );
                })
              }
            >
              备份当前数据并导入
            </MotionButton>
          </footer>
        </Modal>
      )}</MotionPresence>
      <MotionPresence kind="dialog" present={!!(history)}>{history && (
        <Modal
          feedback={message}
          title={restoring ? "恢复预览" : "备份与恢复"}
          close={() => {
            setHistory(null);
            setRestoring(null);
          }}
          busy={busy}
        >
          {errorBox}
          {restoring ? (
            <>
              <p>
                准备恢复“{restoring.meta.name}”（
                {new Date(restoring.meta.createdAt).toLocaleString()}
                ）。项目和档案将替换为快照内容，当前共享设置和访问口令保持不变。
              </p>
              <StateChanges current={data} next={restoring.data} />
              <FloatingDetails className="pc-profile-preview" onToggle={event => setPreviewOpen(event.currentTarget.open)}>
                <summary>查看快照内容</summary>
                <p>
                  档案：
                  {restoring.data.profiles.map((item) => item.name).join("、")}
                </p>
                <ul>
                  {restoring.data.profiles.flatMap(profile => profile.projects.map(item => ({ ...item, profileId: profile.id, profileName: profile.name }))).slice(0, 50).map((item) => (
                    <li key={JSON.stringify([item.profileId, item.id])}>
                      {item.profileName} / {item.name} · {item.code}
                    </li>
                  ))}
                </ul>
              </FloatingDetails>
              <footer>
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setRestoring(null)}
                >
                  返回快照列表
                </MotionButton>
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="run-button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      setData(
                        await projectRequest<ProjectState>("restore", {
                          id: restoring.meta.id,
                          revision: data.revision,
                        }),
                      );
                      setHealth({});
                      setSelected([]);
                      setRestoring(null);
                      await refreshSnapshots();
                      setMessage("已恢复快照，并保留恢复前备份。");
                    })
                  }
                >
                  备份当前数据并恢复
                </MotionButton>
              </footer>
            </>
          ) : (
            <>
              <p>
                自动保留最近 30
                份快照。恢复先预览，再新增版本；恢复前的数据也会备份。
              </p>
              <div className="pc-backup-create">
                <TextInput
                  aria-label="快照名称"
                  maxLength={100}
                  value={snapshotName}
                  placeholder="快照名称（选填）"
                  onChange={(event) => setSnapshotName(event.target.value)}
                />
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="secondary-button"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await projectRequest("backup", {
                        name:
                          snapshotName.trim() ||
                          `手动快照 ${new Date().toLocaleString()}`,
                      });
                      setSnapshotName("");
                      await refreshSnapshots();
                      setMessage("已创建快照。");
                    })
                  }
                >
                  <Plus size={14} />
                  创建手动快照
                </MotionButton>
              </div>
              <div className="pc-snapshots">
                {history.map((item) => (
                  <div key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {new Date(item.createdAt).toLocaleString()} ·{" "}
                        {item.projects} 项目 / {item.profiles} 档案
                      </small>
                    </div>
                    <MotionButton outcome={error ? "error" : ""} busy={busy}
                      className="secondary-button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () =>
                          setRestoring({
                            meta: item,
                            data: await projectRequest<ProjectState>(
                              "snapshot",
                              { id: item.id },
                            ),
                          }),
                        )
                      }
                    >
                      预览恢复
                    </MotionButton>
                  </div>
                ))}
              </div>
              {!history.length && (
                <div className="pc-empty">
                  <Archive size={28} />
                  <h3>还没有快照</h3>
                  <p>保存项目时会自动备份，也可以在上方手动创建。</p>
                </div>
              )}
            </>
          )}
        </Modal>
      )}</MotionPresence>
      <MotionPresence kind="dialog" present={!!(confirmation)}>{confirmation && (
        <Modal
          feedback={message}
          title={confirmation.title}
          close={() => setConfirmation(null)}
          busy={busy}
        >
          {errorBox}
          <p>{confirmation.description}</p>
          <footer>
            <ModalCancel />
            <MotionButton outcome={error ? "error" : ""} busy={busy}
              className="pc-danger-button"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await confirmation.run(data);
                  setConfirmation(null);
                })
              }
            >
              确认删除
            </MotionButton>
          </footer>
        </Modal>
      )}</MotionPresence>
    </section>
  );
}

function ImportSteps({ stage }: { stage: number }) {
  return <ol className="import-steps" aria-label="导入进度">{['读取文件','核对预览','备份并导入','导入完成'].map((label, i) =>
    <li key={label} data-complete={i + 1 < stage || stage === 4} aria-current={i + 1 === stage ? 'step' : undefined}>{label}</li>)}</ol>;
}
