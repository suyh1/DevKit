import { useRetainWorkspace } from './WorkspacePane';
import ProjectProfiles from './ProjectProfiles';
import ActionPopover from './ActionPopover';
import { ProfileImpact, ProjectInventoryPreview } from './ProjectReview';
import { TextInput } from './TextControl';
import { ProjectCardContents, ProjectProbe, probeOutcome } from './ProjectCardControls';
import { useMotionList, useSkeletonMorph, MotionButton, MotionPresence } from './Motion';
import { buttonFeedback, copyText } from './motion-primitives';
import ProjectComparison from './ProjectComparison';
import './features.css';
import './project-directory.css';
import ResultPager from './ResultPager';
import { filterProjects, indexProjects, probeBatches, projectDraftError, projectsPerPage, selectionScope } from './project-directory';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FolderKanban,
  FolderOpen,
  Plus,
  Search,
  RefreshCw,
  Copy,
  Trash2,
  Archive,
  Upload,
  Download,
  X,
  ShieldCheck,
  LayoutGrid,
  List,
  ListFilter,
  CheckSquare,
  ChevronDown,
  Database,
  Power,
  PowerOff,

} from "lucide-react";
import {
  exportState,
  importState,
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
import { TaskBeam } from "./SurfaceEffects";
import { canEditSection, workspaceGrantEnabled } from "./workspace-remote";

const probeDisplayMs = 4000;
// Used only to render a recoverable empty state. Never persist a placeholder profile.
const noProfile: Profile = { id: '', name: '', description: '', variables: [], projects: [] };

function focusWhenReady(target: HTMLElement) {
  requestAnimationFrame(() => {
    if (!target.isConnected || target.closest('[hidden], [inert]')) return;
    if (document.querySelector('dialog[open][inert]')) { focusWhenReady(target); return; }
    if (!document.querySelector('dialog[open]')) target.focus({ preventScroll: true });
  });
}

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

import { ResourceFields } from './ProjectOverview';
import { useRelatedCreation } from './related-workspaces';
import { missingResourceLink, useWorkspaceResource } from './workspace-links';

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
  const [selecting, setSelecting] = useState(false);
  const [importName, setImportName] = useState('');
  const [entrySource, setEntrySource] = useState('');
  const [profileSource, setProfileSource] = useState('');
  const snapshotFocus = useRef('');
  function switchProfile(id: string) {
    setActive(id);
    setGroup('');
    setPage(0);
    setSelecting(false);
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
  const pendingReturn = useRef<{ page: number; top: number } | null>(null);
  const [pageTarget, setPageTarget] = useState<{ profileId: string; id: string; repair?: boolean }>();
  useLayoutEffect(() => {
    if (linkedExists) {
      setPageTarget({ profileId: linkedProfile, id: linkedProject });
      setActive(linkedProfile); setSearch(''); setGroup(''); setFilter('all');
    }
  }, [linkedProfile, linkedProject, linkedExists]);
  const linkedCard = useRef<HTMLElement>(null);
  const pager = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [password, setPassword] = useState("");
  const [entry, setEntry] = useState<Project | null>(null),
    [profileDraft, setProfileDraft] = useState<Profile | null>(null);
  const [importStage, setImportStage] = useState(0);
  const [imported, setImported] = useState<ProjectState | null>(null),
    [history, setHistory] = useState<Snapshot[] | null>(null);
  const [health, setHealth] = useState<Record<string, Health & { hideAt: number }>>({});
  const [expiredThrough, setExpiredThrough] = useState(0);
  const [probing, setProbing] = useState(new Set<string>());
  const [probeProgress, setProbeProgress] = useState<{
    profileId: string; total: number; done: number; success: number; failed: number; skipped: number;
    error?: string; results: (Health & { name?: string })[];
  } | null>(null);
  const [individual, setIndividual] = useState<{ id: string; error?: string }>();
  const [probeDetails, setProbeDetails] = useState(false);
  const [bulk, setBulk] = useState<'启用' | '停用' | '检测' | '核对'>();
  const [outsideProject, setOutsideProject] = useState<string>();
  const [originalFilter, setOriginalFilter] = useState<{ search: string; group: string; filter: string; page: number; top: number }>();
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
    description: React.ReactNode;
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
  const [draftTouched, setDraftTouched] = useState(false);
  useRetainWorkspace(!!openModalKey || busy || !!restoring || comparisonOpen || !!bulk || !!probeProgress ||
    !!originalFilter || !!page || !!search || !!group || filter !== 'all' || !!selected.length);
  useEffect(() => {
    setDraftTouched(false);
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
  useLayoutEffect(() => {
    if (!canProbe) {
      setProbeDetails(false);
      setProbeProgress(null);
      setHealth({});
      setIndividual(undefined);
    }
    if (bulk === '检测' ? !canProbe : (bulk === '启用' || bulk === '停用') && !canEdit) setBulk(undefined);
  }, [canProbe, canEdit, bulk]);
  const [variableFocus, setVariableFocus] = useState<string | null>(null);
  const profile = data?.profiles.find(item => item.id === active) ?? data?.profiles[0]
    ?? (data && !scoped && canEdit ? noProfile : undefined);
  const empty = profile === noProfile;
  function manageVariables(names: string[] = []) {
    if (!profile) return;
    const next = { ...profile, variables: [...profile.variables] }, known = new Set(next.variables.map(row => row.key));
    const missing = names.filter(name => !known.has(name));
    if (next.variables.length + missing.length > 100) { setMessage('变量最多100项，请先整理当前档案的变量。'); return; }
    next.variables.push(...missing.map(key => ({ key, value: '' })));
    setProfileSource(''); setVariableFocus(names[0] || '*'); setProfileDraft(next);
  }
  useEffect(() => {
    if (!profileDraft) { setVariableFocus(null); return; }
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
      setIndividual(undefined);
      setProbeDetails(false);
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
      if (profile.id) saveProjectPreference("devkit:project-profile", profile.id);
      setHealth({});
      setProbeProgress(null);
      setSelected([]);
      setIndividual(undefined);
      setProbeDetails(false);
      setBulk(undefined);
      setOriginalFilter(undefined);
      setOutsideProject(undefined);
      setSelecting(false);
      setGroup("");
    }
  }, [profile?.id]);
  useEffect(() => {
    saveProjectPreference("devkit:project-view", view);
  }, [view]);
  useEffect(() => {
    // One timer for the next batch to expire. Paging must not replay old results.
    let next = Infinity;
    for (const { hideAt } of Object.values(health)) {
      if (hideAt > expiredThrough) next = Math.min(next, hideAt);
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setExpiredThrough(performance.now()), Math.ceil(next - performance.now()));
    return () => window.clearTimeout(timer);
  }, [health, expiredThrough]);
  useEffect(() => {
    if (!individual || probing.size) return;
    const timer = setTimeout(() => setIndividual(undefined), probeDisplayMs);
    return () => clearTimeout(timer);
  }, [individual, probing]);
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
    setIndividual(undefined);
    setMessage(`已保存 · 版本 ${saved.revision}`);
    return saved;
  }
  useLayoutEffect(() => {
    if (restoring || !history || busy || !snapshotFocus.current) return;
    const target = [...(stage.current?.querySelectorAll<HTMLElement>('[data-snapshot-id]') || [])]
      .find(item => item.dataset.snapshotId === snapshotFocus.current);
    const button = target?.querySelector('button');
    if (button) {
      button.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      snapshotFocus.current = '';
    }
  }, [restoring, history, busy]);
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
  const scope = selectionScope(selectedProjects, projectIds, bulk === '启用');
  const hiddenSelected = scope.outside.length;
  const matchedSelected = scope.matched.length;
  const pages = Math.ceil(projects.length / projectsPerPage);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const pageProjects = projects.slice(currentPage * projectsPerPage, (currentPage + 1) * projectsPerPage);
  useLayoutEffect(() => {
    if (pendingReturn.current) {
      const { page, top } = pendingReturn.current;
      pendingReturn.current = null;
      setPage(page);
      requestAnimationFrame(() => {
        if (grid.current) grid.current.scrollTop = top;
        stage.current?.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')?.focus({ preventScroll: true });
      });
      return;
    }
    setPage(0);
    if (grid.current) grid.current.scrollTop = 0;
  }, [profile?.id, search, group, filter, sort]);
  useLayoutEffect(() => {
    if (!pageTarget || profile?.id !== pageTarget.profileId) return;
    const index = projects.findIndex(item => item.id === pageTarget.id);
    if (index >= 0) {
      const targetPage = Math.floor(index / projectsPerPage);
      setPage(targetPage);
      if (targetPage !== currentPage) return;
      const card = linkedCard.current;
      card?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const button = card?.querySelector<HTMLButtonElement>(pageTarget.repair ? '.pc-repair-variable' : '.pc-more > button');
      if (button) focusWhenReady(button);
    }
    setPageTarget(undefined);
  }, [pageTarget, projects, profile?.id, currentPage]);
  function changePage(next: number) {
    setPage(next);
    requestAnimationFrame(() => {
      pager.current?.querySelector('select')?.focus({ preventScroll: true });
      if (grid.current) grid.current.scrollTop = 0;
    });
  }
  useEffect(() => {
    if (allSelected.current) allSelected.current.indeterminate = matchedSelected > 0 && matchedSelected < projects.length;
  }, [projects, matchedSelected, selecting]);
  const validationId = useId();
  const draftError = useMemo(() => data && profile ? projectDraftError(data, profile, entry, profileDraft) : '',
    [data, profile, entry, profileDraft]);
  async function setEnabled(enabled: boolean, targets: Project[]) {
    const ids = new Set(targets.filter(item => item.enabled !== enabled).map((item) => item.id));
    if (!targets.length || !data || !profile) return;
    if (ids.size)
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
    setMessage(`已${enabled ? '启用' : '停用'} ${ids.size} 个入口，${targets.length - ids.size} 个原本已${enabled ? '启用' : '停用'}。关联服务未改变。`);
  }
  function selectedAction(kind: '启用' | '停用' | '检测') {
    if (hiddenSelected) { setBulk(kind); return; }
    void action(() => kind === '检测' ? probe(selectedProjects) : setEnabled(kind === '启用', selectedProjects));
  }
  async function applySelection(targets: Project[]) {
    if (!bulk || bulk === '核对' || !targets.length) return;
    if (bulk === '检测' ? !canProbe : !canEdit) return;
    const chosen = new Set(targets.map(item => item.id));
    if (bulk === '检测') {
      setBulk(undefined);
      await action(() => probe(targets));
    } else if (await action(() => setEnabled(bulk === '启用', targets))) {
      setSelected(current => current.filter(id => !chosen.has(id)));
      setBulk(undefined);
      requestAnimationFrame(() => {
        const button = stage.current?.querySelector<HTMLElement>('.pc-bulk [data-review], .pc-select-all input');
        if (button) focusWhenReady(button);
      });
    }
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
  const finishCreation = useRelatedCreation('projects', visible && !!profile && !empty && canEdit && !busy, (from, id) => newProject(from === 'jar' ? id : undefined));
  function closeEntry() { setEntry(null); setEntrySource(''); finishCreation(); }
  function editEntry(project: Project, source = '') {
    setEntrySource(source);
    setError("");
    setEntry(structuredClone(project));
  }
  function withProjects(projects: Project[]): ProjectState {
    return { ...data!, profiles: data!.profiles.map(item => item.id === profile!.id ? { ...item, projects } : item) };
  }
  const probeController = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => probeController.current?.abort(), [canProbe, profile?.id, session?.projectScopeId]);
  async function probe(input: Project[] | Project) {
    if (!profile || !canProbe) return;
    const items = Array.isArray(input) ? input : [input];
    const single = Array.isArray(input) ? undefined : input.id;
    const profileId = profile.id;
    const targets = items.filter(item => item.enabled).map(item => item.id);
    const names = new Map(items.map(item => [item.id, item.name]));
    const skipped = items.length - targets.length;
    const controller = new AbortController();
    probeController.current = controller;
    setIndividual(single ? { id: single } : undefined);
    if (!single) setProbeProgress({ profileId, total: targets.length, done: 0, success: 0, failed: 0, skipped, results: [] });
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
          const hideAt = performance.now() + probeDisplayMs;
          setHealth(current => {
            const next = { ...current };
            for (const result of results) next[`${profileId}:${result.id}`] = { ...result, hideAt };
            return next;
          });
          setProbing(current => {
            const next = new Set(current);
            for (const result of results) next.delete(result.id);
            return next;
          });
          if (!single) setProbeProgress(current => current && current.profileId === profileId ? {
            ...current, results: [...current.results, ...results.map(row => ({ ...row, name: names.get(row.id) }))], done: current.done + results.length,
            success: current.success + success, failed: current.failed + results.length - success,
          } : current);
        });
    } catch (error) {
      if (!controller.signal.aborted) {
        const reason = error instanceof Error ? error.message : '主机检测失败，请重试。';
        if (single) setIndividual({ id: single, error: reason });
        else setProbeProgress(current => current && { ...current, error: reason });
      }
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
  if (data && !data.profiles.length && (scoped || !canEdit))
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
    !!confirmation || !!bulk || probeDetails;
  const progress = canProbe && probeProgress?.profileId === profile.id ? probeProgress : null;

  const createProfile = () => {
    setProfileSource('');
    setProfileDraft({ id: newProjectId(), name:'', description:'', variables:[], projects:[] });
  };
  const profileActions = canEdit ? {
    busy, canRemove: data.profiles.length > 1, create: createProfile,
    edit: () => { setProfileSource(''); setProfileDraft(profile); },
    variables: () => manageVariables(),
    copy: () => {
      let suffix = ' 副本', index = 2;
      const candidate = () => profile.name.slice(0, 100 - suffix.length) + suffix;
      while (data.profiles.some(item => item.name === candidate())) suffix = ' 副本 ' + index++;
      setProfileSource(profile.name);
      setProfileDraft({ ...structuredClone(profile), id: newProjectId(), name: candidate() });
    },
    remove: () => setConfirmation({
      title: '删除配置档案？',
      description: <>
        <strong>{profile.name}</strong>
        <p>移除 {profile.projects.length} 个项目 · {profile.variables.length} 个变量</p>
        <small>删除前自动备份，其他档案保留。</small>
      </>,
      run: async base => {
        const profiles = base.profiles.filter(item => item.id !== profile.id);
        await persist({ ...base, profiles }, base.revision);
        setActive(profiles[0].id);
        const trigger = stage.current?.querySelector<HTMLElement>('.pc-profile-switch');
        if (trigger) focusWhenReady(trigger);
      },
    }),
  } : undefined;
  const singleVisible = !canEdit && profile.projects.length === 1 && projects.length === 1 && !search && !group && filter === 'all';
  let importTarget: ProjectState | null = null,
    importError = "";
  if (imported)
    try {
      importTarget =
        importMode === "merge" ? mergeProjectState(data, imported) : imported;
    } catch (failure) {
      importError = (failure as Error).message;
    }
  const menu = <ActionPopover className="pc-data" triggerClassName="secondary-button" label="项目数据"
      trigger={<><Database size={15}/><span>数据</span><ChevronDown size={13}/></>}>
            {scoped && <small className="pc-export-hint">导出全部已分配项目的实际入口地址，浏览器将下载 devkit-project-links.json。</small>}
            {!!projects.length && <button type="button" className="text-button"
              onClick={() => void copy(projects.map(item => `${item.name}\t${byId.get(item.id)!.url || "配置异常"}`).join("\n"))}>
              <Copy size={14} aria-hidden="true" />复制全部匹配 {projects.length} 项
            </button>}
            <button disabled={empty || busy}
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
              <span>{scoped ? '导出可见项目清单（JSON）' : '导出项目与档案'}
                <small>{scoped ? '全部已分配的入口地址' : `全部 ${data.profiles.length} 份档案 · ${data.profiles.reduce((sum,item) => sum + item.projects.length, 0)} 个项目`}</small></span>
            </button>
            {canEdit && (
              <>
                <MotionButton outcome={error ? "error" : ""} busy={busy}
                  className="file-pick-button"
                  disabled={busy}
                  onClick={() => file.current?.click()}
                >
                  <Upload size={14} />
                  导入项目中心 JSON…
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
                  <span>备份与恢复<small>自动备份 · 最近 30 份</small></span>
                </MotionButton>
              </>
            )}

    {owner && !portal ?
      <button type="button" className="text-button" onClick={() => window.dispatchEvent(new Event('devkit:open-config-storage'))}>
        <FolderOpen size={14}/>
        <span>查看配置目录<small>核对路径或打开项目与档案的保存位置</small></span>
      </button> : <small>数据保存在共享主机，档案选择只影响自己。</small>}
  </ActionPopover>;
  return (
    <section
      ref={stage}
      className={`project-center project-directory motion-skeleton-content ${portal ? "pc-portal" : ""} ${canEdit ? "" : "pc-viewer"} ${scoped ? 'pc-scoped' : ''}`}
    >
      <MotionPresence kind="dialog" present={!!(comparisonOpen)}>{comparisonOpen && <ProjectComparison data={data} active={active} close={() => setComparisonOpen(false)} />}</MotionPresence>
          {canEdit && <input
            ref={file}
            type="file"
            hidden
            accept=".json"
            aria-label="导入项目中心 JSON"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = "";
              if (!selected) return;
              if (selected)
                void action(async () => {
                  setImportName(selected.name);
                  if (selected.size > 4_100_000)
                    throw new Error(selected.name + " 超过 4.1 MB，无法导入。");
                  setImportMode("merge");
                  setImportStage(1);
                  try { setImported(importState(await selected.text())); setImportStage(2); }
                  catch (failure) { setImportStage(0); throw failure; }
                });
            }}
          />}

      {empty ? <>
        <div className="pc-empty">
          <h2>新建配置档案</h2>
          <p>按档案管理项目和环境变量，也可以从数据菜单导入已有档案。</p>
          <button className="run-button" disabled={busy} onClick={createProfile}><Plus size={15}/>新建配置档案</button>
          {menu}
        </div>
        {!modalOpen && errorBox}
      </> : <ProjectProfiles profiles={data.profiles} profile={profile} select={switchProfile} actions={profileActions}
        compare={() => setComparisonOpen(true)} active={visible} scoped={scoped} busy={busy}
        dataActions={<>
          <small className="pc-role"><ShieldCheck size={13}/>{scoped ? '仅看已分配项目 · 只读' :
            `${owner ? '主机管理 · ' : canEdit ? '可编辑 · ' : '只读 · '}版本 ${data.revision}`}</small>
          <MotionButton className="icon-button pc-refresh" title="刷新" aria-label="刷新共享数据" disabled={busy}
            busy={busy} onClick={() => void action(load)}><RefreshCw size={15}/></MotionButton>
          {menu}
          {canEdit && <MotionButton className="run-button pc-add-project" disabled={busy} onClick={addProject}>
            <Plus size={15}/>添加项目
          </MotionButton>}
        </>}
        notices={<>
      {!modalOpen && errorBox}
      {linked && !linkedExists && <p className="pc-notice" role="status">{missingResourceLink('项目')}</p>}
      {message && (
        <p className="pc-message" role="status">
          {message}
        </p>
      )}
      {busy && !progress && (
        <p className="pc-busy" role="status">
          {importStage === 1 ? '正在读取 ' + importName + '…' : '正在处理，请稍候…'}
        </p>
      )}


        </>}>
        <div className="pc-content" role="region" aria-label="当前档案项目">
          {outsideProject && !originalFilter && <div className="pc-missing-variables" role="status">
            已保存「{profile.projects.find(item => item.id === outsideProject)?.name}」，当前筛选未包含此项目。
            <button type="button" className="text-button" onClick={() => {
              setOriginalFilter({ search, group, filter, page: currentPage, top: grid.current?.scrollTop ?? 0 });
              setSearch(''); setGroup(''); setFilter('all');
              setPageTarget({ profileId: profile.id, id: outsideProject });
            }}>查看刚保存的项目</button>
            <button className="icon-button" aria-label="关闭项目提示" onClick={() => setOutsideProject(undefined)}><X size={14}/></button>
          </div>}
          {originalFilter && <div className="pc-missing-variables">
            正在查看刚保存的项目。
            <button type="button" className="text-button" onClick={() => {
              pendingReturn.current = originalFilter;
              setSearch(originalFilter.search); setGroup(originalFilter.group); setFilter(originalFilter.filter);
              setOutsideProject(undefined); setOriginalFilter(undefined);
            }}>回到原筛选</button>
          </div>}
          {missingVariables.length > 0 && <div className="pc-missing-variables" role="status"><span>当前档案缺少变量：<strong>{missingVariables.join('、')}</strong>。{canEdit ? "请填写变量值后保存档案。" : "请联系主机管理员补齐。"}</span>{canEdit && <button className="secondary-button" onClick={() => manageVariables(missingVariables)}>补齐缺少的变量</button>}</div>}

          {!!profile.projects.length && !singleVisible && <div className="pc-directory-toolbar">
            <label className="pc-directory-query"><Search size={15}/>
              <TextInput type="search" aria-label="搜索项目" placeholder="查找项目、地址或编码" value={search}
                onChange={event => setSearch(event.target.value)}/>
            </label>
            {canEdit && <SegmentedControl label="筛选项目状态" className="pc-status-filters" value={filter}
              onChange={setFilter} options={[
                { value: 'all', label: '全部状态', content: '全部 ' + profile.projects.length },
                { value: 'enabled', label: '已启用', content: '已启用 ' + (profile.projects.length - disabled) },
                ...(filter === 'disabled' ? [{value:'disabled',label: '已停用 ' + disabled}] : []),
                ...(filter === 'invalid' ? [{value:'invalid',label: '配置异常 ' + invalid}] : []),
              ]}/>}
            <ActionPopover className="pc-refine" triggerClassName="secondary-button" label="筛选与排序" keepOpen
              trigger={<><ListFilter size={15}/><span>筛选{(group || sort !== 'manual' || filter !== 'all') && ' · 已应用'}</span></>}>
              <label>分组<select aria-label="筛选项目分组" value={group} onChange={e => setGroup(e.target.value)}>
                <option value="">全部分组</option>{groups.map(item => <option key={item}>{item}</option>)}
              </select></label>
              <label>状态<select aria-label="项目状态" value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="all">全部状态 · {profile.projects.length}</option>
                <option value="enabled">已启用 · {profile.projects.length - disabled}</option>
                <option value="disabled">已停用 · {disabled}</option>
                <option value="invalid">配置异常 · {invalid}</option>
              </select></label>
              <label>排序<select aria-label="项目排序" value={sort} onChange={e => setSort(e.target.value)}>
                <option value="manual">创建顺序</option><option value="name">按名称</option><option value="group">按分组</option>
              </select></label>
              <small>{available} 个可打开 · {invalid} 个配置异常</small>
              <button type="button" onClick={() => { setGroup(''); setFilter('all'); setSort('manual'); }}>重置筛选和排序</button>
            </ActionPopover>
            <div className="pc-view-actions">
              <button type="button" className="secondary-button pc-select-mode" aria-pressed={selecting} disabled={busy}
                onClick={() => { setSelecting(!selecting); setSelected([]); }}>
                <CheckSquare size={15}/>{selecting ? '完成选择' : '选择'}
              </button>
              {canProbe && <ActionPopover className="pc-probe-menu" label="检查可用性" triggerClassName="secondary-button"
                trigger={<><ShieldCheck size={15}/>检查可用性</>}>
                <button type="button" disabled={busy || profile.projects.length === disabled}
                  onClick={() => void action(() => probe(profile.projects))}>档案全部启用项（{profile.projects.length - disabled}）</button>
                <button type="button" disabled={busy || !projects.some(item => item.enabled)}
                  onClick={() => void action(() => probe(projects))}>当前结果 · 全部分页（{projects.length}）</button>
                <button type="button" disabled={busy || !selectedProjects.some(item => item.enabled)}
                  onClick={() => selectedAction('检测')}>已选项目（{selectedProjects.length}）</button>
                <small>由主机检测，跳过已停用的项目。</small>
              </ActionPopover>}
              <SegmentedControl label="项目显示方式" className="pc-view-toggle" value={view} onChange={setView}
                options={[{value:'grid',label:'卡片视图',content:<><LayoutGrid size={15}/>网格</>},
                  {value:'list',label:'列表视图',content:<><List size={15}/>列表</>}]}/>
            </div>
          </div>}
          {selecting && !singleVisible && !!profile.projects.length && (
          <div className={selectedProjects.length ? "pc-selection pc-bulk" : "pc-selection"}>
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
              {!!hiddenSelected && <button type="button" data-review onClick={() => setBulk('核对')}>
                <List size={14}/><span>核对全部 {selectedProjects.length} 项</span>
              </button>}
              <button onClick={() => setSelected([])}><X size={14} aria-hidden="true" /><span>清除选择</span></button>
              {canEdit && (
                <>
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() => selectedAction('启用')}
                  >
                    <Power size={14} aria-hidden="true" />启用所选
                  </MotionButton>
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() => selectedAction('停用')}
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

                      const hidden = hiddenSelected;
                      setConfirmation({
                        title: `删除所选 ${ids.size} 个项目？`,
                        description: <>
                          <strong>档案 · {profile.name}</strong>
                          <p>已选 {ids.size} 个项目，包含 {hidden} 个筛选外的项目。</p>
                          <ul className="pc-delete-list" tabIndex={0}>{selectedProjects.map(item =>
                            <li key={item.id}>{item.name} · <code>{item.code}</code></li>)}</ul>
                          <small>删除前自动备份，可在“备份与恢复”中找回。其他档案不受影响。</small>
                        </>,
                        run: async base => {
                          await persist({ ...base, profiles: base.profiles.map(item => item.id === profileId ? {
                            ...item, projects: item.projects.filter(project => !ids.has(project.id)),
                          } : item) }, base.revision);
                          const next = projects.filter(item => !ids.has(item.id));
                          const neighbor = next[Math.min(currentPage * projectsPerPage, next.length - 1)];
                          if (neighbor) setPageTarget({ profileId, id: neighbor.id });
                        },
                      });
                    }}
                  ><Trash2 size={14} aria-hidden="true" />删除所选</MotionButton>

                </>
              )}
              {canProbe && (
                  <MotionButton outcome={error ? "error" : ""} busy={busy}
                    disabled={busy}
                    onClick={() => selectedAction('检测')}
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

          )}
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

          <div ref={grid} className={`pc-grid ${view === "list" ? "pc-list" : ""}`} tabIndex={projects.length ? 0 : undefined}
            hidden={!projects.length} role="region" aria-label={profile.name + ' 项目清单'}>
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

                  <ProjectCardContents project={project} profileId={profile.id} profileName={profile.name} result={result} busy={busy}
                    portal={portal} repair={canEdit ? manageVariables : undefined}
                    canMonitor={owner || !!session.services?.monitor.enabled}
                    toggle={() => void action(() => setEnabled(!result.enabled, [project]))}
                    selection={selecting && !singleVisible && (
                    <label className="pc-card-select">
                      <input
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
                      />

                    </label>
                    )}
                    probe={canProbe && <ProjectProbe name={project.name} busy={busy}
                      blocked={result.error || (!project.enabled ? '项目已停用' : '')}
                      probing={probing.has(project.id)} health={probeResult} auto={probeResult?.hideAt > expiredThrough}
                      single={individual?.id === project.id} error={individual?.error}
                      onProbe={() => void action(() => probe(project))} onStop={() => probeController.current?.abort()} />}
                    open={() => void action(async () => { await openProjectUrl(result.url); })}
                    copy={() => void copy(result.url)}
                    edit={canEdit ? () => editEntry(project) : undefined}
                    duplicate={() => editEntry({
                      ...structuredClone(project),
                      id: newProjectId(),
                      name: `${project.name.slice(0,97)} 副本`,
                      code: `${project.code.slice(0,90)}-${Date.now().toString(36)}`,
                    }, project.name)}
                    remove={() => setConfirmation({
                      title: `删除项目“${project.name}”？`,
                      description: "仅删除当前档案中的此项目，其他档案不受影响。删除前自动备份，可在“备份与恢复”中找回。",
                      run: async (base) => {
                        await persist({
                          ...base,
                          profiles: base.profiles.map(item => item.id === profile.id ? {
                            ...item, projects: item.projects.filter(row => row.id !== project.id),
                          } : item),
                        }, base.revision);
                        const position = projects.indexOf(project);
                        const neighbor = projects[position + 1] ?? projects[position - 1];
                        if (neighbor) setPageTarget({ profileId: profile.id, id: neighbor.id });
                        else if (stage.current) {
                          const trigger = stage.current.querySelector<HTMLElement>('.pc-add-project, .pc-profile-switch');
                          if (trigger) focusWhenReady(trigger);
                        }
                      },
                    })} />
                </article>
              );
            })}

          </div>
          {progress && <div className="pc-probe-progress" role="status"
            data-state={probing.size && !individual ? 'pending' : progress.error || progress.failed || progress.done !== progress.total ? 'error' : 'online'}>
            <TaskBeam active={!!probing.size && !individual} />
            <div>
              <span>{probing.size && !individual ? "主机探活中" : progress.done === progress.total ? "主机探活完成" : "主机探活中断"} · {progress.done}/{progress.total} · 正常 {progress.success} · 异常 {progress.failed} · 跳过停用 {progress.skipped}
                {progress.done < progress.total && ' · 未完成 ' + (progress.total - progress.done)}
                {progress.error && ' · ' + progress.error}</span>
              {!!probing.size && !individual && <progress aria-label="当前档案探活进度" value={progress.done} max={Math.max(1, progress.total)} />}
            </div>
            {probing.size && !individual ? <button type="button" className="text-button" onClick={() => probeController.current?.abort()}
              title="取消本次检测并保留已完成批次的结果">停止检测</button> : <>
              {progress.failed > 0 && <button type="button" className="text-button" onClick={() => setProbeDetails(true)}>查看异常</button>}
              <button type="button" className="icon-button" aria-label="关闭探活结果" onClick={() => setProbeProgress(null)}><X size={15} /></button>
            </>}
          </div>}
          {!!projects.length && !singleVisible && (canEdit || pages > 1) && <footer className="pc-directory-footer" ref={pager}>
            <span role="status">当前结果　{currentPage * projectsPerPage + 1}–{currentPage * projectsPerPage + pageProjects.length} / {projects.length} 个项目</span>
            {pages > 1 ? <ResultPager page={currentPage} pages={pages} onPage={changePage}
              label="项目分页" jumpLabel="跳至项目页" /> : <small>第 1 / 1 页</small>}
          </footer>}
        </div>
      </ProjectProfiles>}
      {bulk && <Modal title={bulk === '核对' ? '核对已选项目' : bulk + '哪些项目入口？'} className="pc-bulk-review"
        busy={busy} close={() => setBulk(undefined)} active={visible}
        footer={<footer><ModalCancel/>
          {bulk !== '核对' && <>
            <button type="button" className="secondary-button" disabled={busy}
              onClick={() => void applySelection(selectedProjects)}>{bulk}全部已选 {selectedProjects.length} 项</button>
            <button type="button" className="run-button" disabled={busy || !matchedSelected}
              onClick={() => void applySelection(scope.matched)}>只{bulk}匹配的 {matchedSelected} 项</button>
          </>}
        </footer>}>
        {errorBox}
        <p>{profile.name} · 第 {currentPage + 1} / {pages || 1} 页 · 本页选中 {pageProjects.filter(item => selectedIds.has(item.id)).length} 项</p>
        <strong>已选 {selectedProjects.length} 项 · 当前匹配 {matchedSelected} 项 · 筛选外 {hiddenSelected} 项</strong>
        {bulk === '启用' || bulk === '停用'
          ? <p>只处理匹配项会改变 {scope.changed.length} 个入口，处理全部会改变 {scope.allChanged.length} 个。关联服务不受影响。</p>
          : bulk === '检测' && <p>由主机发起检测，跳过停用入口。</p>}
        <ul className="pc-delete-list" tabIndex={0}>{[...scope.outside, ...scope.matched].map(item =>
          <li key={item.id}><strong className={projectIds.has(item.id) ? '' : 'pc-selected-hidden'}>{projectIds.has(item.id) ? '匹配' : '筛选外'}</strong>
            {' · '}{item.name} · {item.code} · {item.enabled ? '已启用' : '已停用'}</li>)}</ul>
      </Modal>}
      {progress && probeDetails && <Modal title={'本次检测异常 · ' + progress.failed + ' 项'} close={() => setProbeDetails(false)}
        className="pc-bulk-review" active={visible}>
        <p>{profile.name} · 以下是批次完成时的结果。复查会单独检测该入口。</p>
        <ul className="pc-delete-list" tabIndex={0}>{progress.results.filter(row => row.state !== 'online').map(row => {
          const item = profile.projects.find(project => project.id === row.id);
          if (!item) return <li key={row.id}>{row.name} · 入口已移除 · {probeOutcome(row)} · {new Date(row.checkedAt).toLocaleString()}</li>;
          const latest = health[`${profile.id}:${item.id}`];
          return <li key={row.id}>
            <strong>{item.name}</strong> · {probeOutcome(row)} · {new Date(row.checkedAt).toLocaleString()}
            <button className="text-button" type="button" disabled={busy || !item.enabled || !canProbe}
              onClick={() => void action(() => probe(item))}>复查</button>
            <div role="status">{probing.has(item.id) ? '复查中…'
              : latest && latest.checkedAt !== row.checkedAt ? '复查 · ' + probeOutcome(latest) + ' · ' + new Date(latest.checkedAt).toLocaleString()
              : individual?.id === item.id && individual.error}</div>
          </li>;
        })}</ul>
      </Modal>}
      <MotionPresence kind="dialog" present={!!(entry)}>{entry && (
        <Modal
          feedback={message}
          className="pc-project-form"
          title={`${entrySource ? '复制定义' : byId.has(entry.id) ? '编辑项目' : '添加项目'} · ${profile.name}`}
          description={entrySource ? '源项目 · ' + entrySource + '。已继承入口地址、参数与资源关联。' : undefined}
          active={visible}
          close={closeEntry}
          draft={entry}
          busy={busy}
          wide
        >
          <ModalForm
            onChange={() => setDraftTouched(true)}
            onInvalid={() => setDraftTouched(true)}
            footer={<footer className="pc-form-footer">
              <ModalCancel />
              <MotionButton outcome={error ? "error" : ""} busy={busy} className="run-button" disabled={busy} aria-describedby={draftTouched && draftError ? validationId : undefined}>
                保存项目定义
              </MotionButton>
            </footer>}
            onSubmit={(event) => {
              event.preventDefault();
              if (draftError) {
                setDraftTouched(true);
                const field = draftError.includes('编码') ? 'code' : draftError.includes('地址') ? 'url' :
                  draftError.includes('参数') ? 'parameter' : 'name';
                event.currentTarget.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus();
                return;
              }
              void action(async () => {
                const updated = withProjects(upsert(profile.projects, entry));
                await persist(updated);
                const owner = updated.profiles.find(item => item.id === profile.id);
                const next = filterProjects(indexProjects(owner),search,group,filter,sort);
                if (next.some(item => item.id === entry.id)) {
                  setOutsideProject(undefined);
                  setPageTarget({ profileId: profile.id, id: entry.id });
                } else {
                  const neighbor = next[Math.max(0,Math.min(projects.findIndex(item => item.id === entry.id), next.length - 1))];
                  if (neighbor) setPageTarget({ profileId: profile.id, id: neighbor.id });
                  setOutsideProject(entry.id);
                }
                closeEntry();
              });
            }}
          >
            {errorBox}
            <div className="pc-definition">
              <div className="pc-definition-fields">
                <div className="pc-form-grid">
                  <Field label="项目名称">
                    <TextInput
                      required
                      maxLength={100}
                      name="name" data-modal-focus
                      onFocus={event => { if (entrySource) event.currentTarget.select(); }}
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
                      name="code" aria-invalid={draftTouched && draftError.includes('编码') || undefined}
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
                <h3 className="pc-form-section">入口地址与参数</h3>
                <Field label="HTTP(S) 地址模板">
                  <TextInput
                    required
                    maxLength={4000}
                    placeholder="http://{{host}}:8080/"
                      name="url" aria-invalid={draftTouched && draftError.includes('地址') || undefined}
                    value={entry.url}
                    onChange={(event) =>
                      setEntry({ ...entry, url: event.target.value })
                    }
                  />
                </Field>
                <p className="pc-hint">用 {"{{变量名}}"} 引用档案变量。下方参数按顺序编码并追加，保留同名项。</p>
              </div>
              <UrlPreview project={entry} profile={profile} copy={copy} />
              <div className="pc-definition-options">
                <div className="pc-section-title">
                  <strong>查询参数 · {entry.query.length}</strong>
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
                      name="parameter" aria-label={`参数 ${index + 1} 名称`}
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
                <ResourceFields project={entry} change={resources => setEntry({ ...entry, resources })} />
              </div>
            </div>
            {draftTouched && draftError && (
              <p id={validationId} className="pc-validation" role="status">
                {draftError}
              </p>
            )}
          </ModalForm>
        </Modal>
      )}</MotionPresence>
      <MotionPresence kind="dialog" present={!!(profileDraft)}>{profileDraft && (
        <Modal
          feedback={message}
          className="pc-profile-form"
          title={profileSource ? '复制配置档案' : profileDraft.id === profile.id ? '编辑配置档案' : '新建配置档案'}
          description={profileSource ? `源档案 · ${profileSource}　${profileDraft.projects.length} 个项目 · ${profileDraft.variables.length} 个变量` : undefined}
          close={() => setProfileDraft(null)}
          draft={{ name: profileDraft.name, description: profileDraft.description, variables: profileDraft.variables }}
          busy={busy}
          wide
        >
          <ModalForm
            onChange={() => setDraftTouched(true)}
            onInvalid={() => setDraftTouched(true)}
            footer={<footer className="pc-form-footer">
              <ModalCancel />
              <MotionButton outcome={error ? "error" : ""} busy={busy} className="run-button" disabled={busy} aria-describedby={draftTouched && draftError ? validationId : undefined}>
                保存配置档案
              </MotionButton>
            </footer>}
            onSubmit={(event) => {
              event.preventDefault();
              if (draftError) {
                setDraftTouched(true);
                event.currentTarget.querySelector<HTMLInputElement>(draftError.includes('变量') ? '[data-variable-key]' : '[name=profile]')?.focus();
                return;
              }
              void action(async () => {
                const saved = await persist({
                  ...data,
                  profiles: upsert(data.profiles, { ...profileDraft, projects: data.profiles.find(item => item.id === profileDraft.id)?.projects ?? profileDraft.projects }),
                });
                if (profileDraft.id !== profile.id) {
                  setSearch(''); setFilter('all'); switchProfile(profileDraft.id);
                } else if (variableFocus && variableFocus !== '*') {
                  const updated = indexProjects(saved.profiles.find(item => item.id === profileDraft.id));
                  const next = filterProjects(updated, search, group, filter, sort)
                    .find(item => updated.byId.get(item.id)?.missingVariables.length);
                  if (next) setPageTarget({ profileId: profileDraft.id, id: next.id, repair: true });
                  else if (updated.missingVariables.length) {
                    const repair = stage.current?.querySelector<HTMLElement>('.pc-missing-variables button');
                    if (repair) focusWhenReady(repair);
                  }
                }
                setProfileDraft(null);
              });
            }}
          >
            {errorBox}
            <div className="pc-profile-fields">
            <Field label="档案名称">
              <TextInput
                required
                maxLength={100}
                name="profile" data-modal-focus
                aria-invalid={draftTouched && draftError.includes('档案名称') || undefined}
                onFocus={event => { if (profileSource) event.currentTarget.select(); }}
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
            </div>
            <div className="pc-variable-layout">
            <div className="pc-variables">
            <div className="pc-section-title">
              <strong>环境变量 · {profileDraft.variables.length}</strong>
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
                {index >= (data.profiles.find(p => p.id === profileDraft.id)?.variables.length ?? profileDraft.variables.length) &&
                  <small className="pc-new-variable">新增 · 未保存</small>}
                <TextInput
                  required data-variable-key={row.key}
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
            </div>
            <ProfileImpact original={data.profiles.find(item => item.id === profileDraft.id)} draft={profileDraft} />
            </div>
            {draftTouched && draftError && (
              <p id={validationId} className="pc-validation" role="status">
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
          title="导入预览" description={importName} className="pc-import-dialog"
          close={() => setImported(null)}
          busy={busy}
        >
          {errorBox}
          <p>
            文件包含 {imported.profiles.flatMap(item => item.projects).length} 个项目、
            {imported.profiles.length}{" "}
            个配置档案。导入前自动备份，口令和共享设置不变。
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
          <ProjectInventoryPreview state={imported} label="查看导入内容"/>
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
          className="pc-snapshots-dialog"
          title={restoring ? "恢复预览" : "备份与恢复"}
          description={restoring ? `${restoring.meta.name} · 版本 ${restoring.data.revision} · ${new Date(restoring.meta.createdAt).toLocaleString()}` : '当前版本 ' + data.revision + ' · 保留最近 30 份快照'}
          onEscape={() => {
            if (!restoring || busy) return false;
            setRestoring(null);
            return true;
          }}
          close={() => {
            setHistory(null);
            setRestoring(null);
          }}
          busy={busy}
        >
          {errorBox}
          {restoring ? (
            <>
              <strong>项目和档案将替换为快照内容</strong>
              <p>当前共享设置和访问口令保持不变。恢复前自动备份。</p>
              <StateChanges current={data} next={restoring.data} />
              <ProjectInventoryPreview state={restoring.data} label="查看快照内容"/>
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
                      setIndividual(undefined);
                      setProbeProgress(null);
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
                      const created = await projectRequest<{id: string}>("backup", {
                        name:
                          snapshotName.trim() ||
                          `手动快照 ${new Date().toLocaleString()}`,
                      });
                      snapshotFocus.current = created.id;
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
                  <div key={item.id} data-snapshot-id={item.id}>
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
                        void action(async () => {
                          snapshotFocus.current = item.id;
                          setRestoring({
                            meta: item,
                            data: await projectRequest<ProjectState>(
                              "snapshot",
                              { id: item.id },
                            ),
                          });
                        })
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
          <div className="pc-confirmation-description">{confirmation.description}</div>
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
