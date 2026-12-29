import { useMemo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Download, Package, Upload, ArrowLeft, RefreshCw, ListChecks, Network, Server, Search, Sheet, Table2, Database, PenTool, Images, Type, MapPin, Code2, BookOpen, Archive, Braces } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { installQueue, orderByDependencies } from './plugin-install-queue';
import { canReplace } from './plugin-drafts';
import { ThemeSamples } from './ThemeSamples';
import { officialPluginStore, refreshOfficialPlugins, rememberPluginView, useOfficialPlugins } from './official-plugins';
import type { DesktopCommandStatus, OfficialPlugin, PluginIntent, PluginView } from './official-plugins';
import { MoreHorizontal, LayoutGrid, List } from 'lucide-react';
import ActionPopover from './ActionPopover';
import ResultPager from './ResultPager';
import { DirectoryFilters, PackageInfo, usePluginPage, type DirectorySelection } from './PluginDirectory';
import { useCardLight } from './tool-card-motion';
import Skeleton from './Skeleton';
import { OfflineFolder, OfflineNotices, PluginDownloads, useOfflineLibrary } from './OfflinePluginLibrary';
import { LanNotices, LanSource, useLanLibrary } from './LanPluginLibrary';
import { PluginShareBanner, PluginShareSetup, type PluginShare } from './PluginSharing';
import SegmentedControl from './SegmentedControl';
import { ShortDetail } from './SurfaceEffects';
import { catalogLabels, type CatalogLanguage, type CatalogOrder, directory, logicalKey, needsUpdate, orderedPlugins, skippedUpdate, withdrawnUpdate } from './plugin-directory';
import './official-plugins.css';

const icons = new Map([['checklist', ListChecks], ['diagram', Network], ['server', Server], ['search', Search],
  ['sheet', Sheet], ['table', Table2], ['database', Database], ['vector', PenTool], ['image', Images], ['type', Type], ['map', MapPin], ['code', Code2], ['book', BookOpen], ['archive', Archive], ['mock', Braces]]);

// Catalog versions expose different levels of detail. Never infer a grant
// from the plugin name, category or an absent permission declaration.
function pluginSummary(plugin: OfficialPlugin) {
  const entries = new Set<string>(), permissions = new Set<string>();
  function addPermission(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const { label, detail } = value as Record<string, unknown>;
    if (typeof label === 'string') permissions.add(label + (typeof detail === 'string' ? ' · ' + detail : ''));
  }
  for (const [group, items] of Object.entries(plugin.contributes ?? {})) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (group === 'permissions') { addPermission(item); continue; }
      if (!item || typeof item !== 'object') continue;
      const { name, grants, readLabel } = item as Record<string, unknown>;
      if (typeof name === 'string') entries.add(name);
      if (typeof readLabel === 'string') permissions.add(readLabel);
      if (Array.isArray(grants)) grants.forEach(addPermission);
    }
  }
  if ('permissions' in plugin && Array.isArray(plugin.permissions)) plugin.permissions.forEach(addPermission);
  return { entries: [...entries], permissions: [...permissions] };
}

type InstallBatch = NonNullable<ReturnType<typeof installQueue.snapshot>>;
const eligible = (p: OfficialPlugin) => p.status === 'available' ? !withdrawnUpdate(p) : needsUpdate(p);
const onlinePackage = (p: OfficialPlugin) => p.online && p.listing !== 'withdrawn';
const recordsPerPage = 20;
const installStatus = (previous: OfficialPlugin, current?: OfficialPlugin) => current?.status !== 'disabled'
  ? '。' : previous.preference === 'disabled' || previous.status === 'disabled' ? '，仍为停用状态。' : '，目前已停用。';
const localVersion = (p: OfficialPlugin) => p.recordOnly ? undefined : p.installedVersion || p.recordedVersion;

// An online, folder or LAN candidate can describe a different service from
// the one on disk. Toggling the installed revision must use its own notice.
export function servicePrompts(rows: OfficialPlugin[], installing: boolean) {
  return rows.flatMap(p => {
    const consent = installing ? p.service?.consent : p.installedConsent;
    if (!consent || (installing && (p.preference === 'disabled' || p.status === 'disabled' || p.installedConsent))) return [];
    return [{ id: p.id, name: p.name, version: installing ? p.version : p.installedVersion, text: consent.enable }];
  });
}

function ServiceReview({ prompts }: { prompts: ReturnType<typeof servicePrompts> }) {
  const [page, setPage] = useState(0);
  return <div className="plugin-review">
    <ResultPager page={page} pages={Math.ceil(prompts.length / recordsPerPage)} onPage={setPage}
      label="后台服务授权分页" jumpLabel="跳转到后台服务授权页" />
    {prompts.slice(page * recordsPerPage, (page + 1) * recordsPerPage).map(p =>
      <span key={p.id}><strong>{p.name}{p.version && ' v' + p.version}</strong>{p.text}</span>)}
  </div>;
}

export async function confirmServices(confirm: ReturnType<typeof useConfirmation>, rows: OfficialPlugin[], installing: boolean) {
  const prompts = servicePrompts(rows, installing);
  if (!prompts.length) return new Set<string>();
  let paused = false;
  const accepted = await confirm({
    title: prompts.length === 1 ? '启用' + prompts[0].name + '？' : '启用这 ' + prompts.length + ' 个插件的后台服务？',
    detail: <ServiceReview prompts={prompts} />, primary: true, confirm: '继续并启用', cancel: '取消',
    alternative: installing ? { label: '安装后停用', choose: () => { paused = true; } } : undefined,
  });
  if (accepted) return new Set(paused ? [] : prompts.map(p => p.id));
}

export function listingNotice(p: OfficialPlugin, view: PluginView) {
  if (p.listing === 'withdrawn') {
    if (view === 'lan') return '已下架，无法从局域网安装。';
    if (view === 'offline' && (p.status === 'available' || p.status === 'incompatible' || p.updateAvailable))
      return '已下架，仅可单独确认导入历史包。';
    if (p.status === 'enabled') return '已下架，本机仍可使用。';
    if (p.status === 'disabled') return '已下架，本机已停用，仍可启用。';
    if (p.status === 'incompatible') return '已下架，本机安装需要修复。';
    return '已下架。';
  }
  if (withdrawnUpdate(p)) return '关联插件已下架，无法联动更新。';
  if (p.listing === 'unknown' || (!p.listing && !p.online)) return '无法确认当前上架状态。';
  return '';
}

export function ImportReview({ plugin: p, location }: { plugin: OfficialPlugin; location?: string }) {
  const permissions = pluginSummary(p).permissions;
  return <div className="plugin-review">
    {p.listing === 'withdrawn' ? <strong>此插件已下架。请核对历史版本和来源，确认仍需要这个插件包。</strong>
      : p.listing !== 'listed' && <strong>无法确认当前上架状态。签名只证明这个版本曾由官方发布。</strong>}
    <span><strong>离线插件包</strong>{location && <code>{location}</code>}<code>{p.filename}</code></span>
    <span>{p.description}</span>
    {!!permissions.length && <span><strong>权限说明</strong>{permissions.join('、')}</span>}
    <span>{p.dependencyError || p.service?.consent?.enable ||
      '在本机安装此插件包。若已安装同一插件，将更新插件文件，保留已保存的工作数据。'}</span>
    {p.preference === 'disabled' && <span>安装后仍保持停用。</span>}
  </div>;
}

export function PluginVersions({ plugin: p, view }: { plugin: OfficialPlugin; view: PluginView }) {
  const version = localVersion(p);
  const source = view === 'offline' ? '离线文件夹' : view === 'lan' ? '局域网' : '在线';
  const notice = listingNotice(p, view);
  return <span>
    <strong>{p.status === 'available' ? '本机未安装' : version ? '本机版本 v' + version : '本机版本未知'}
      {p.status === 'incompatible' && '，需修复'}</strong>
    {notice && <span>{notice}</span>}
    {p.listing === 'withdrawn' && (view === 'offline' || view === 'lan') ? <span>历史插件包 v{p.version}</span>
      : (view !== 'local' || onlinePackage(p)) && <span>{source}可用 v{p.version}{skippedUpdate(p) &&
      (p.skipVersion === p.version ? ' · 已跳过，可手动更新' : ' · 关联版本已跳过，可手动更新')}</span>}
    {p.status === 'incompatible' && <span>{p.preference ? '原选择为' + (p.preference === 'disabled' ? '已停用' : '已启用') : '原启停状态未知'}</span>}
    {p.recordOnly && <span>无法核验旧安装。仅移除记录时，可能仍有文件留在本机插件目录。</span>}
    {p.rollbackProblem && <span>无法回退 · {p.rollbackProblem}</span>}
  </span>;
}

function RevealPlugins() {
  const [error, setError] = useState('');
  return <span><button type="button" className="text-button" onClick={() =>
    void window.devkitPlugins?.request('plugins-reveal').then(() => setError(''), reason => setError(reason.message))}>
    查看保留位置</button>{error && <span role="alert">{error}</span>}</span>;
}

type Change = Pick<OfficialPlugin, 'id' | 'name' | 'installedVersion' | 'version' | 'permissions' | 'skipVersion'>;
const permissionRisk = { read: '读取', write: '写入', destructive: '破坏性操作' };
function changeSummary(changes: Change[]) {
  return changes.slice(0, 2).map(p => p.name + ' v' + p.version).join('、') +
    (changes.length > 2 ? ' 等 ' + changes.length + ' 个插件' : '');
}
export function linkedChanges(rows: OfficialPlugin[], rollback = false) {
  const changes = new Map<string, Change>();
  const visited = new Set<OfficialPlugin['linkedUpdates']>();
  for (const p of rows) {
    const partners = rollback ? p.linkedRollbacks : p.linkedUpdates;
    if (!partners?.length && (rollback || !skippedUpdate(p))) continue;
    changes.set(p.id, rollback ? { ...p, version: p.rollbackVersion!, permissions: p.rollbackPermissions } : p);
    if (visited.has(partners)) continue;
    visited.add(partners);
    for (const peer of partners ?? []) if (!changes.has(peer.id)) changes.set(peer.id, peer);
  }
  return [...changes.values()];
}

export function ChangeReview({ changes, rollback = false }: { changes: Change[]; rollback?: boolean }) {
  const [page, setPage] = useState(0);
  if (!changes.length) return null;
  const skipped = rollback ? [] : changes.filter(p => p.skipVersion === p.version);
  return <>
    <span><strong>{changes.length > 1 ? '联动' : '手动'}{rollback ? '回退' : '更新'} · {changes.length} 个插件</strong>
      {changes.length > 1 && '仅联动已启用的关联插件，不会顺带安装或启用其他插件。'}
      {!!skipped.length && <span>本次将重新安装此前跳过的版本 · {changeSummary(skipped)}</span>}
    </span>
    <ResultPager page={page} pages={Math.ceil(changes.length / recordsPerPage)} onPage={setPage}
      label="版本变更分页" jumpLabel="跳转到版本变更页" />
    {changes.slice(page * recordsPerPage, (page + 1) * recordsPerPage).map(p => <span key={p.id}>
      <strong>{p.name} · {p.installedVersion ? 'v' + p.installedVersion : '本机版本未知'} → v{p.version}
        {!rollback && p.skipVersion === p.version && '（曾跳过）'}</strong>
      {p.permissions?.length ? p.permissions.map(grant =>
        <span key={grant.id}>权限 · {grant.label}（{permissionRisk[grant.risk]}）{grant.detail}</span>)
        : '该版本未列出逐项权限。'}
    </span>)}
  </>;
}

// Read the committed versions from the host snapshot, including unselected partners.
export function switchResult(changes: Change[], current: OfficialPlugin[], rollback = false) {
  if (!changes.length) return { verified: true, message: '' };
  const installed = new Map(current.map(p => [p.id, p]));
  for (const change of changes) {
    const item = installed.get(change.id);
    if (!item || item.installedVersion !== change.version || !['enabled', 'disabled'].includes(item.status))
      return { verified: false, message: '尚未核实「' + change.name + '」的实际安装状态，请刷新本机列表。' };
  }
  return { verified: true, message: (changes.length > 1 ? '已联动' : '已') + (rollback ? '回退' : '更新') + ' ' + changeSummary(changes) + '。' };
}

export function installationReport(batch: InstallBatch | undefined, plugins: OfficialPlugin[], sameSource: boolean) {
  const errors: InstallBatch['results'] = [], successes: InstallBatch['results'] = [];
  const failures = new Map<string, string>(), retryable = new Map<string, OfficialPlugin>();
  for (const row of batch?.results ?? []) {
    if (row.error) {
      errors.push(row);
      if (sameSource) failures.set(row.plugin.id, row.error);
    } else successes.push(row);
  }
  if (sameSource && !batch?.current && errors.length) {
    const failedHashes = new Map(errors.map(row => [row.plugin.id, row.plugin.sha256]));
    for (const plugin of plugins) {
      if (eligible(plugin) && plugin.sha256 && failedHashes.get(plugin.id) === plugin.sha256) retryable.set(plugin.id, plugin);
    }
  }
  return { errors, successes, failures, retryable };
}

export function InstallRecords({ batch, report, page, onPage, locked, retry }: {
  batch: InstallBatch; report: ReturnType<typeof installationReport>; page: number; onPage: (page: number) => void;
  locked: boolean; retry: (plugins: OfficialPlugin[]) => void;
}) {
  const { errors, successes, retryable } = report;
  const pages = Math.ceil(batch.results.length / recordsPerPage);
  const current = Math.max(0, Math.min(page, pages - 1));
  const start = current * recordsPerPage, end = start + recordsPerPage;
  const failed = errors.slice(start, end);
  const completed = successes.slice(Math.max(0, start - errors.length), Math.max(0, end - errors.length));
  return <details className="plugin-batch">
    <summary>{batch.current ? '正在安装 ' + batch.current.name + ' · ' + (batch.results.length + 1) + ' / ' + batch.total
      : '上次安装共 ' + batch.total + ' 项，成功 ' + successes.length + ' 项，失败 ' + errors.length + ' 项'}</summary>
    <p>{batch.source === 'lan' ? '局域网' : '离线文件夹'} · {batch.location}</p>
    {!batch.current && <>
      {!!errors.length && (retryable.size
        ? <button className="text-button" disabled={locked} onClick={() => retry([...retryable.values()])}>
          {pages > 1 ? '重试全部可重试项（' + retryable.size + '）' : '重试失败的 ' + retryable.size + ' 项'}</button>
        : <p>请返回原安装来源，重新扫描或连接后重试。已更换版本的插件请重新选择。</p>)}
      <button className="text-button" onClick={installQueue.dismiss}>关闭安装结果</button>
    </>}
    <ResultPager page={current} pages={pages} onPage={onPage} label="安装记录分页" jumpLabel="跳转到安装记录页" />
    <ul key={current} aria-label="批量安装记录" tabIndex={0}>
      {!!failed.length && <li><strong>失败 · {errors.length}</strong></li>}
      {failed.map(({ plugin, error }) => <li key={plugin.id}>
        <details><summary>{plugin.name} v{plugin.version} · 查看失败原因</summary><p role="alert">{error}</p></details>
        {retryable.has(plugin.id) && <button type="button" className="text-button" disabled={locked}
          onClick={() => retry([retryable.get(plugin.id)!])}>重试此项</button>}
      </li>)}
      {batch.current && <li><strong>进行中</strong> · {batch.current.name} v{batch.current.version}</li>}
      {!!completed.length && <li><strong>已完成 · {successes.length}</strong></li>}
      {completed.map(({ plugin }) => <li key={plugin.id}>{plugin.name} v{plugin.version} · 安装成功</li>)}
    </ul>
  </details>;
}

export default function OfficialPluginManager({ taskCounts, taskImpacts, active, target, view, intent, share, onView, onBack, onTryTheme }: {
  taskImpacts?: ReadonlyMap<string, {text:number;files:number;running:number;names:string[]}>;
  taskCounts: ReadonlyMap<string, number>;
  active: boolean; target: string; view: PluginView; onView: (view: PluginView) => void; onBack: (message?: string) => void;
  intent?: PluginIntent; share: PluginShare; onTryTheme?: (key:string)=>void;
}) {
  const [checking, setChecking] = useState(false);
  const [showCommand, setShowCommand] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const [lastChecked, setLastChecked] = useState<Date>();
  const [cacheRead, setCacheRead] = useState<Date>();
  const checkId = useRef(0);
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const savedViews = useRef<Partial<Record<PluginView,DirectorySelection>>>({});
  const resumeOffset = useRef<number | undefined>(undefined);
  const singlePackage = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const visit = useRef(0);
  useCardLight(grid, active, '[data-plugin-id]');
  const { plugins: registered, ready, error, extensions, catalogSummary } = useOfficialPlugins();
  const offline = view === 'offline', lan = view === 'lan', local = view === 'local', fromLibrary = offline || lan;
  const batch = useSyncExternalStore(installQueue.subscribe, installQueue.snapshot);
  const library = useOfflineLibrary(active && offline, registered);
  const network = useLanLibrary(active && lan, registered, intent, batch?.source === 'lan' && !!batch.current);
  const source = lan ? network : library;
  const location = lan ? network.address : library.folder;
  const plugins = useMemo(() => fromLibrary ? source.plugins : registered.filter(p => local ? p.status !== 'available' : onlinePackage(p)),
    [fromLibrary, source.plugins, registered, local]);
  const loading = !ready || registered.some(p=>p.verificationPending) || (fromLibrary ? source.loading : !local && checking && !plugins.length);
  const loadingLabel = lan ? '正在校验共享插件库' : offline ? '正在校验离线插件包' : local ? '正在读取本机安装记录' : '正在读取在线库';
  const missing = target && !plugins.some(p => p.id === target) ? registered.find(p => p.id === target)?.name || target : undefined;
  const sharing = !!share.status?.running || share.busy === 'share-start';
  const selectionKey = (p: Pick<OfficialPlugin, 'id' | 'sha256'>) => p.id + '/' + p.sha256;
  const [picked, setPicked] = useState(new Set<string>());
  const [recordPage, setRecordPage] = useState(0);
  const sameSource = batch?.source === view && batch.location === location;
  const report = useMemo(() => installationReport(batch, plugins, sameSource), [batch, plugins, sameSource]);
  const { errors, failures } = report;
  const confirm = useConfirmation();
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all');
  const [language,setLanguage] = useState<CatalogLanguage>(() => {
    try { return localStorage.getItem('devkit:catalog-language')==='en'?'en':'zh'; }
    catch { return 'zh'; }
  });
  const [order, setOrder] = useState<CatalogOrder>('catalog');
  const [category, setCategory] = useState('');
  const [additional,setAdditional]=useState(''), [domain,setDomain]=useState('');
  const [choices,setChoices]=useState<Record<string,string>>({});
  const {categories,counts,domains,variants,results,selectedCategory,groups}=useMemo(() => directory(plugins,
    {term:query.trim().toLowerCase(),filter,category,additional,domain,language},target,choices), [plugins, query, filter, category, additional, domain, language, target, choices]);
  const matches = useMemo(() => orderByDependencies(groups.flatMap(group => group.items)), [groups]);
  const visible = useMemo(() => orderedPlugins(matches, order, language), [matches, order, language]);
  const candidates = matches.filter(eligible);
  const chosen = candidates.filter(p => picked.has(selectionKey(p)));
  const all = !!candidates.length && chosen.length === candidates.length;
  useEffect(() => { setPicked(new Set()); }, [query, filter, category, additional, domain, choices, view, active, target, intent, location]);
  function resetFilters() { setQuery(''); setCategory(''); setAdditional(''); setDomain(''); setChoices({}); setFilter('all'); }
  const [selected, setSelected] = useState(''), [operation, setBusy] = useState(''), [message, setMessage] = useState<React.ReactNode>('');
  const busy = operation || batch?.current?.id;
  const imported = useRef('');
  const [command, setCommand] = useState<DesktopCommandStatus>(), [registering, setRegistering] = useState(false);
  const pendingFocus = useRef('');
  const returnToAction = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (operation) return;
    const restore = returnToAction.current;
    returnToAction.current = null;
    restore?.();
  }, [operation]);
  const list = useRef<HTMLDivElement>(null);
  const { columns, size, pages, page, start, setOffset } = usePluginPage(list, visible.length);
  const pageItems = visible.slice(start, start + size);
  function changePage(next: number) {
    setOffset(next * size);
    if (list.current) list.current.scrollTop = 0;
  }
  useEffect(() => {
    const index = visible.findIndex(item => item.id === pendingFocus.current);
    setOffset(resumeOffset.current ?? Math.max(0, index));
    resumeOffset.current = undefined;
    if (list.current) list.current.scrollTop = 0;
  }, [query, filter, category, additional, domain, view, order]);
  function focusTarget() {
    const id = pendingFocus.current;
    if (loading || !id || !grid.current || grid.current.closest('[hidden]')) return;
    // Keep the requested item on the current page even if displaying the
    // previously hidden view changes the number of grid rows.
    const index = visible.findIndex(item => item.id === id);
    if (index < 0) return;
    setOffset(index);
    const row = [...grid.current.querySelectorAll<HTMLElement>('[data-plugin-id]')].find(el => el.dataset.pluginId === id);
    if (!row) return;
    // The closing confirmation remains modal until its exit animation ends.
    // Do not consume the focus request while the browser makes this row inert.
    if (document.querySelector('.confirm-dialog[open][inert]')) {
      requestAnimationFrame(focusTarget);
      return;
    }
    pendingFocus.current = '';
    row.focus({ preventScroll:true }); row.scrollIntoView({ block: 'nearest', behavior:'instant' });
  }
  useEffect(focusTarget, [plugins, selected, visible, loading, view, page, size]);
  async function checkCommand(retry = false) {
    const status = window.devkitPlugins?.commandStatus;
    if (!status || window.devkitDesktop?.platform !== 'darwin') return;
    setRegistering(true);
    try { setCommand(await status(retry)); }
    catch (failure) { setCommand({ installed: false, message: (failure as Error).message }); }
    finally { setRegistering(false); }
  }
  useEffect(() => {
    visit.current++;
    if (!active) return;
    if (view === 'catalog') void checkUpdates(true);
    else setOnlineError('');
    void refreshOfficialPlugins();
    void checkCommand();
    if (offline && intent?.singlePackage) {
      setMessage('请重新选择刚才的安装包，核对来源、版本和依赖。');
      const frame=requestAnimationFrame(()=>singlePackage.current?.focus());
      return ()=>cancelAnimationFrame(frame);
    }
    if (imported.current && local) {
      pendingFocus.current = imported.current;
      imported.current = '';
      const frame = requestAnimationFrame(focusTarget);
      return () => cancelAnimationFrame(frame);
    }
    setMessage('');
    if (lan && !network.address) {
      grid.current?.closest('.official-plugin-page')?.querySelector<HTMLInputElement>('[data-lan="address"]')?.focus({ preventScroll: true });
    }
    if (target) {
      resetFilters();
      setSelected(target);
      // resetFilters commits before the next focusTarget effect. A callback
      // with the old search results could otherwise select the wrong page.
      pendingFocus.current = target;
      return;
    }
    pendingFocus.current = '';
    if (!fromLibrary) grid.current?.closest('.official-plugin-page')?.querySelector<HTMLInputElement>('input[type=search]')?.focus({ preventScroll:true });
  }, [active, target, view, intent]);
  function switchSource(next: PluginView) {
    if (next === view) return;
    setMessage('');
    savedViews.current[view] = { query, filter, category, additional, domain, choices, order, offset: start };
    const previous = savedViews.current[next];
    setOrder(previous?.order ?? 'catalog');
    if (!previous) resetFilters();
    else {
      setQuery(previous.query);
      setFilter(previous.filter);
      setCategory(previous.category);
      setAdditional(previous.additional);
      setDomain(previous.domain);
      setChoices(previous.choices);
      resumeOffset.current = previous.offset;
    }
    rememberPluginView(next);
    onView(next);
    pendingFocus.current = target;
  }
  const returnToFolder = useRef(false);
  useEffect(() => {
    if (!active || !offline) returnToFolder.current = false;
    if (loading || !returnToFolder.current) return;
    returnToFolder.current = false;
    if (document.activeElement === document.body) {
      grid.current?.closest('.official-plugin-page:not([hidden])')
        ?.querySelector<HTMLButtonElement>('[data-offline="choose"]')?.focus({ preventScroll: true });
    }
  }, [active, offline, loading, library.folder]);
  async function loadFolder(action: 'scan' | 'choose' | 'clear') {
    if (sharing && action !== 'scan') return;
    setMessage('');
    const currentVisit = visit.current;
    returnToFolder.current = action === 'choose' && !target;
    const changed = await library.load(action);
    if (currentVisit !== visit.current) return;
    if (!changed) return;
    if (batch?.total === 1 && batch.source === 'offline') installQueue.dismiss();
    setPicked(new Set());
    pendingFocus.current = target;
    if (action !== 'scan') resetFilters();
    if (action === 'choose') rememberPluginView('offline');
    if (action === 'clear') {
      rememberPluginView('catalog');
      setMessage('已忘记文件夹，原文件和已安装的插件均已保留。');
    }
  }
  async function connectLan() {
    if (busy || network.loading) return;
    const started = visit.current;
    setPicked(new Set());
    setMessage('');
    if (!network.address) {
      resetFilters();
      pendingFocus.current = target;
      setSelected(target);
    }
    if (await network.connect() && started === visit.current) {
      rememberPluginView('lan');
      void refreshOfficialPlugins();
    }
  }
  function disconnectLan() {
    network.disconnect();
    setPicked(new Set());
    setMessage('');
    pendingFocus.current = target;
    requestAnimationFrame(() => grid.current?.closest('.official-plugin-page:not([hidden])')?.querySelector<HTMLInputElement>('[data-lan="address"]')?.focus());
  }
  async function useDownload() {
    if (sharing) return;
    const started = visit.current;
    setBusy('download-use');
    try {
      await window.devkitPlugins!.request('download-use');
      if (started !== visit.current) return;
      resetFilters();
      if (offline) await loadFolder('scan');
      else switchSource('offline');
    } finally { setBusy(''); }
  }
  async function checkUpdates(automatic = false) {
    if (!window.devkitPlugins) return;
    const started = visit.current;
    const request = ++checkId.current;
    if (catalogSummary?.checkedAt) setCacheRead(new Date(catalogSummary.checkedAt));
    setChecking(true); setOnlineError('');
    if (!automatic) setMessage('');
    try {
      const all = await window.devkitPlugins.request('check');
      const entries = all.filter(onlinePackage);
      if (request === checkId.current) setLastChecked(entries.length ? new Date() : undefined);
      await refreshOfficialPlugins();
      if (automatic || started !== visit.current) return;
      const existing = new Set(plugins.map(p => p.id));
      const added = entries.filter(p => !existing.has(p.id)).length;
      const count = entries.filter(needsUpdate).length;
      const skipped = entries.filter(skippedUpdate).length;
      const missing = all.filter(p => !onlinePackage(p) && p.status !== 'available');
      const withdrawn = missing.filter(p => p.listing === 'withdrawn').length;
      const verified = entries.filter(p => p.status !== 'available').length;
      setMessage((added ? '新增 ' + added + ' 个插件包。' : '') +
        (count ? '在线库中有 ' + count + ' 个插件可更新或修复。' : skipped ? '' : verified ? '在线库可核对的 ' + verified + ' 个已安装插件均为最新兼容版本。'
          : missing.length ? '' : '本机尚未安装插件。') +
        (skipped ? '已跳过 ' + skipped + ' 项回退前的版本及关联更新，仍可手动更新。' : '') +
        (withdrawn ? '有 ' + withdrawn + ' 个插件已下架，仍可在“本机已安装”中管理。' : '') +
        (missing.length > withdrawn ? '有 ' + (missing.length - withdrawn) + ' 个本机安装没有匹配的在线包，请在“本机已安装”中核对。' : ''));
      return all;
    } catch (failure) { if (started === visit.current) setOnlineError((failure as Error).message); }
    finally { if (request === checkId.current) setChecking(false); }
  }
  function reviewPlugin(plugin: OfficialPlugin) {
    const { entries, permissions } = pluginSummary(plugin);
    void confirm({
      title: plugin.name + ' · ' + (local || withdrawnUpdate(plugin) ? '插件详情' : '安装计划'),
      detail: <div className="plugin-review">
        <PluginVersions plugin={plugin} view={view} />
        {plugin.recordOnly && <RevealPlugins />}
        {!!plugin.linkedUpdates?.length && !withdrawnUpdate(plugin) && <ChangeReview changes={linkedChanges([plugin])} />}
        <span><strong>插件信息</strong>{plugin.description}
          {plugin.publisher && <small>提供者 · {plugin.publisher}</small>}
          {plugin.size > 0 && <small>安装包 · {plugin.size.toLocaleString()} 字节</small>}
        </span>
        {!!plugin.requires?.length && <span><strong>依赖能力</strong>{plugin.requires.map(item =>
          <span key={item.id}>{item.id} · v{item.min}{item.max !== item.min && '–' + item.max} · {item.optional ? '可选' : '必需'}</span>)}</span>}
        {!!entries.length && <span><strong>功能入口</strong>{entries.join('、')}</span>}
        {plugin.themePreviews?.map(preview => <ThemeSamples key={preview.id} preview={preview} />)}
        <span><strong>权限说明</strong>{permissions.length ? permissions.map(grant => <span key={grant}>{grant}</span>) :
          '当前目录没有提供逐项权限。请核对插件说明与授权范围。'}</span>
        {plugin.installedConsent && <span><strong>本机后台服务 · v{plugin.installedVersion}</strong>
          {plugin.status === 'enabled' ? plugin.installedConsent.disable : plugin.installedConsent.enable}</span>}
        <span><strong>使用影响</strong>{plugin.dependencyError || (plugin.listing === 'withdrawn'
          ? '已下架的插件不能通过在线库、局域网或批量安装。已有安装仍可在本机管理。'
          : plugin.service?.consent?.enable) ||
          (plugin.preference === 'disabled' ? '已选择停用，更新后仍保持停用。' :
            '安装或更新会变更本机插件文件。此预览不会安装插件或变更授权。')}</span>
        {plugin.platforms?.length ? <span><strong>支持平台</strong>{plugin.platforms.join('、')}</span> : null}
        <PackageInfo plugin={plugin} view={view} location={location} checkUpdates={checkUpdates} />
      </div>,
      confirm: '返回列表', dismissOnly: true,
    });
  }
  function affectedTasks(ids: string[]) {
    const impact = { text: 0, files: 0, running: 0, names: [] as string[] };
    for (const id of new Set(ids)) {
      const item = taskImpacts?.get(id);
      if (!item) continue;
      impact.text += item.text; impact.files += item.files; impact.running += item.running;
      impact.names.push(...item.names);
    }
    if (!impact.names.length) return null;
    return <>
      <span>本次会话涉及 {impact.names.length} 个任务。只读草稿仅保留到退出。</span>
      {!!impact.text && <span>{impact.text} 份输入原文可从只读任务单独导出。需要保留参数时，请先核对工作区保存清单。</span>}
      {!!impact.files && <span>{impact.files} 个文件任务不会写入工作区，请保留原文件和已生成的结果。</span>}
      {!!impact.running && <strong>{impact.running} 个运行中的任务将中断。</strong>}
      <details><summary>查看受影响的任务</summary><ul className="disclosure-scroll">{impact.names.map((name,i)=><li key={i} style={{overflowWrap:'anywhere'}}>{name}</li>)}</ul></details>
    </>;
  }
  function confirmUpdates(changes: Change[]) {
    return confirm({ title: changes.length > 1 ? '一起更新关联插件？' : '重新安装已跳过的版本？',
      detail: <div className="plugin-review"><ChangeReview changes={changes} />
        {affectedTasks(changes.map(p => p.id))}</div>,
      primary: true, confirm: changes.length > 1 ? '一起更新' : '仍要更新', cancel: '取消' });
  }
  function confirmImport(p: OfficialPlugin, folder?: string) {
    const historical = p.listing === 'withdrawn';
    return confirm({
      title: '导入' + p.name + ' v' + p.version + '？',
      detail: <ImportReview plugin={p} location={folder} />,
      cancel: '取消', primary: !historical, confirm: historical ? '仍要导入' : '导入插件',
    });
  }
  async function installFromLibrary(rows: OfficialPlugin[], manual = false) {
    const bridge = window.devkitPlugins;
    if (!bridge || !rows.length || busy || loading || (lan && !network.address)) return;
    const started = visit.current;
    const historical = rows.some(withdrawnUpdate);
    if (historical) {
      if (!offline || !manual || rows.length !== 1 || rows[0].linkedUpdates?.length) {
        setMessage('已下架的插件不能通过局域网、批量或联动安装。请单独导入历史包。'); return;
      }
      if (!await confirmImport(rows[0], location)) return;
    }
    const changes = historical ? [] : linkedChanges(rows);
    if (changes.length && !await confirmUpdates(changes)) return;
    const approved = await confirmServices(confirm, rows, true);
    if (!approved) return;
    if (started !== visit.current) return;
    setMessage('');
    try {
      setRecordPage(0);
      const results = await installQueue.start(lan ? 'lan' : 'offline', location, rows, async p => {
        if (!p.sha256) throw new Error('缺少校验信息，请重新扫描。');
        const group = [p, ...(p.linkedUpdates ?? [])];
        if (!await canReplace(group.map(item => item.id))) throw new Error('已取消变更，请先处理该插件中未保存的编辑。');
        const selection = { ...p, confirmSchedule: approved.has(p.id) };
        if (lan) await bridge.request('lan-install', { ...selection, address: location });
        else await bridge.request('offline-install', selection);
        if (started === visit.current) setPicked(previous => {
          const next = new Set(previous);
          for (const member of group) next.delete(selectionKey(member));
          return next;
        });
      });
      const errors = results.filter(row => row.error).length;
      await refreshOfficialPlugins();
      if (started !== visit.current) return;
      const requested = rows.find(p => p.id === target);
      const refreshed = officialPluginStore.getSnapshot();
      const completed = errors ? results.filter(row => !row.error).map(row => row.plugin) : rows;
      const outcome = switchResult(errors ? linkedChanges(completed) : changes, refreshed.plugins);
      if (!errors && refreshed.error) { setMessage(refreshed.error); return; }
      if (!outcome.verified) { setMessage(outcome.message); return; }
      const single = rows.length === 1 && refreshed.plugins.find(p => p.id === rows[0].id);
      if (!errors && rows.length === 1 && (!single || single.installedVersion !== rows[0].version ||
          !['enabled', 'disabled'].includes(single.status))) {
        setMessage('尚未核实「' + rows[0].name + '」的实际安装状态，请刷新本机列表。');
        return;
      }
      if (requested && !errors && refreshed.plugins.some(p => p.id === target && p.status === 'enabled')) {
        onBack(outcome.message || requested.name + '已就绪。');
        return;
      }
      if (rows.length === 1) setSelected(rows[0].id);
      setMessage(errors ? '成功 ' + completed.length + ' 项，失败 ' + errors + ' 项。' + outcome.message + '请查看插件提示后重试。'
        : single ? outcome.message || single.name + ' 已安装 v' + single.installedVersion + installStatus(rows[0], single)
        : '已完成所选 ' + rows.length + ' 项安装或更新。' + outcome.message);
    } catch (failure) { if (started === visit.current) setMessage((failure as Error).message); }
  }
  async function run(action: 'update' | 'install' | 'enable' | 'disable' | 'uninstall' | 'rollback' | 'import', plugin?: OfficialPlugin) {
    const bridge = window.devkitPlugins;
    if (!bridge || busy) return;
    if (fromLibrary && plugin && (action === 'install' || action === 'update')) return installFromLibrary([plugin], true);
    const started = visit.current;
    const opener = document.activeElement;
    const row = opener?.closest<HTMLElement>('[data-plugin-id]');
    const neighbor = row?.nextElementSibling || row?.previousElementSibling;
    function restoreFocus() {
      if (started !== visit.current || pendingFocus.current) return;
      if (document.querySelector('.confirm-dialog[open][inert]')) {
        requestAnimationFrame(restoreFocus);
        return;
      }
      if (document.activeElement !== document.body) return;
      const element = [opener, row, neighbor].find(item => item instanceof HTMLElement && item.isConnected && !item.matches(':disabled'));
      if (element instanceof HTMLElement) element.focus({ preventScroll: true });
      else grid.current?.closest('.official-plugin-page:not([hidden])')?.querySelector<HTMLInputElement>('input[type=search]')?.focus();
    }
    setBusy(plugin?.id || 'import'); setMessage('');
    try {
      if (action === 'import') {
        const chosen = await bridge.request('preview-import');
        if (!chosen) return;
        if (plugin && chosen.id !== plugin.id) throw new Error('请选择「' + plugin.name + '」的安装包。');
        if (!await confirmImport(chosen)) return;
        plugin = chosen;
      }
      if (!plugin || started !== visit.current) return;
      const installing = ['install', 'update', 'import'].includes(action);
      const approved = installing || action === 'enable' ? await confirmServices(confirm, [plugin], installing) : new Set<string>();
      if (!approved) return;
      const changes = (installing && action !== 'import') || action === 'rollback' ? linkedChanges([plugin], action === 'rollback') : [];
      if (installing && changes.length && !await confirmUpdates(changes)) return;
      const affected = changes.length ? changes.map(item => item.id) : [plugin.id];
      const impact = affectedTasks(affected);
      if ((plugin.installedConsent || impact) && action === 'disable' && !await confirm({
        title: '停用' + plugin.name + '？', detail: <div className="plugin-review"><span>{plugin.installedConsent?.disable || '停用后入口会隐藏，重新启用后可以继续。'}</span>
          {impact}<strong>停用范围 · {plugin.name} v{plugin.installedVersion || plugin.version}</strong></div>, confirm: '暂停并停用', cancel:'取消',
      })) return;
      if (action === 'rollback' && !await confirm({
        title: '回退' + plugin.name + '？',
        detail: <div className="plugin-review">
          {changes.length ? <ChangeReview changes={changes} rollback /> : <strong>当前 v{plugin.installedVersion} → 回退到 v{plugin.rollbackVersion}</strong>}
          <span>将移除当前版本的插件文件，保留已保存的工作数据。请核对旧版本是否支持当前参数。</span>
          <span>将跳过本次退掉的版本，仍可手动更新。后续新版本会正常提示。</span>{impact}</div>,
        confirm: changes.length ? '一起回退' : '回退插件',cancel:'取消',
      })) return;
      if (action === 'uninstall' && !await confirm({
        title: plugin.recordOnly ? '仅移除「' + plugin.name + '」的安装记录？' : '卸载' + plugin.name + '？',
        detail: <div className="plugin-review">
          {plugin.recordOnly ? <>
            <span>无法核验旧安装。将仅移除安装记录，可能仍有文件留在本机插件目录。请核对后再自行清理。</span>
            <RevealPlugins />
          </> : <span><strong>将移除</strong>{plugin.installedConsent?.disable}本机的插件文件。</span>}
          <span><strong>将保留</strong>已保存的工作数据。{plugin.listing === 'withdrawn'
            ? '插件已下架，卸载后无法从当前在线库重新安装。请先确认是否需要保留本机安装。'
            : '可重新安装后继续使用。'}</span>{impact}
        </div>, confirm: plugin.recordOnly ? '仅移除记录' : '卸载插件', cancel: '取消' })) return;
      if (action !== 'enable' && !await canReplace(affected)) {
        setMessage('已取消变更，请先处理该插件中未保存的编辑。'); return;
      }
      if (started !== visit.current) return;
      const changed = await bridge.request(action, { ...plugin, confirmSchedule: approved.has(plugin.id) });
      await refreshOfficialPlugins();
      if (changed && started === visit.current) {
        const refreshed = officialPluginStore.getSnapshot();
        const item = refreshed.plugins.find(item => item.id === changed);
        const name = item?.name || plugin.name;
        if (refreshed.error) { setMessage(refreshed.error); return; }
        if (action === 'uninstall' && plugin.recordOnly) {
          setMessage(<>已移除「{name}」的安装记录，可能仍有文件保留。<RevealPlugins /></>);
          return;
        }
        const outcome = switchResult(changes, refreshed.plugins, action === 'rollback');
        if (!outcome.verified) { setMessage(outcome.message); return; }
        if ((installing || action === 'rollback') && (!item || !['enabled', 'disabled'].includes(item.status) ||
            item.installedVersion !== (installing ? plugin.version : plugin.rollbackVersion))) {
          setMessage(item?.dependencyError || '尚未核实「' + name + '」的实际安装状态，请刷新本机列表。');
          return;
        }
        if (changed === target && !['disable', 'uninstall'].includes(action)
            && !refreshed.error && item?.status === 'enabled'
            && started === visit.current) {
          onBack(outcome.message || name + '已就绪。');
          return;
        }
        if (action === 'import') {
          resetFilters();
          if (!local) { imported.current = changed; onView('local'); }
          else { pendingFocus.current = changed; requestAnimationFrame(focusTarget); }
        }
        setSelected(changed);
        const status = installStatus(plugin, item);
        setMessage(outcome.message || name + (installing ? (plugin.status === 'incompatible' ? '已修复至' : action === 'update' ? '已更新到' : action === 'import' ? '已导入' : '已安装') + ' v' + item?.installedVersion + status
          : action === 'rollback' ? '已回退到 v' + item?.installedVersion + status : action === 'disable' ? '已停用。' : action === 'uninstall' ? '已卸载。' : '已启用，可以使用。'));
      }
    } catch (failure) {
      await refreshOfficialPlugins();
      if (started === visit.current) setMessage((failure as Error).message);
    } finally {
      // The chooser may settle before React enables its trigger. Wait for that commit.
      returnToAction.current = restoreFocus;
      setBusy('');
    }
  }
  return <>
    <header className="official-plugin-toolbar">
      <button className="icon-button" aria-label="返回上一页" title="返回上一页" onClick={() => onBack()}><ArrowLeft size={18}/></button>

      <SegmentedControl<PluginView> label="插件来源" value={view} disabled={!!busy} onChange={switchSource}
        options={[{ value:'local', label:'本机已安装' }, { value:'catalog', label:'在线安装' }, { value:'offline', label:'离线安装' }, { value:'lan', label:'局域网安装' }]} />
      {local && <small className="plugin-install-counts">
        <span>已安装 {plugins.length}</span><span>已启用 {plugins.filter(p => p.status === 'enabled').length}</span>
      </small>}
      <div className="official-plugin-actions">
        {offline && library.folder && <button className="secondary-button" data-offline="scan" disabled={!!busy || loading} onClick={() => void loadFolder('scan')}><RefreshCw size={15}/>重新扫描</button>}
        {!fromLibrary && <button className="secondary-button" disabled={!!busy || checking} onClick={() => void checkUpdates()}><RefreshCw size={15}/>{checking ? '正在刷新' : '检查更新'}</button>}
        <button className="secondary-button" data-single-package ref={singlePackage} title="选择 .devkit-plugin 文件并预览" disabled={!!busy} onClick={() => void run('import')}><Upload size={15}/>{offline ? '安装单个插件包…' : '导入插件…'}</button>
      </div>
    </header>
    <div className="official-plugin-controls" role="region" aria-label="插件库与共享设置">
      {share.status?.running && <PluginShareBanner share={share} />}
      <PluginDownloads summary={catalogSummary} offline={view !== 'catalog'} locked={!!busy || (fromLibrary && loading)} sharing={sharing} onUse={useDownload}
        onDownloaded={() => void share.run('share-status')} />
      {offline && <OfflineFolder folder={library.folder} locked={!!busy || loading || sharing} onChange={action => void loadFolder(action)}>
        {active && !share.status?.running && <PluginShareSetup key={library.folder} share={share} folder={library.folder} locked={!!busy || loading} intent={intent} />}
      </OfflineFolder>}
      {lan && <LanSource library={network} locked={!!busy} onConnect={() => void connectLan()} onDisconnect={disconnectLan} />}
    </div>
    {(!fromLibrary || !!plugins.length) && <div className="official-plugin-filters">
      <input type="search" aria-label="搜索官方插件" placeholder="搜索名称、用途或 ID" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="插件状态" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">全部状态</option>
        {!local && <option value="installed">已安装</option>}
        <option value="enabled">已启用</option>
        <option value="disabled">已停用</option>
        <option value="updates">可更新</option>
      </select>
      <DirectoryFilters categories={categories} counts={counts} domains={domains} language={language}
        category={selectedCategory} additional={additional} domain={domain}
        languageChanged={next => {
          setLanguage(next);
          try { localStorage.setItem('devkit:catalog-language', next); } catch { /* This session only. */ }
        }}
        categoryChanged={id => { setCategory(id); setAdditional(''); }}
        additionalChanged={setAdditional} domainChanged={setDomain} />
      <select className="plugin-order" aria-label="插件排序" value={order} onChange={event => setOrder(event.target.value as CatalogOrder)}>
        <option value="catalog">默认排序</option>
        <option value="name">名称升序</option>
        <option value="name-desc">名称降序</option>
        <option value="updates">可更新优先</option>
      </select>
      <SegmentedControl label="插件展示方式" value={layout} onChange={value => setLayout(value as 'grid' | 'list')}
        options={[{value:'grid',label:'网格',content:<><LayoutGrid size={14}/>网格</>}, {value:'list',label:'列表',content:<><List size={14}/>列表</>}]} />
    </div>}
    {fromLibrary && !!plugins.length && <div className="offline-selection">
      <label><input data-offline={offline ? 'all' : undefined} data-lan={lan ? 'all' : undefined} type="checkbox" checked={all} disabled={!!busy || loading || !candidates.length}
        ref={el => { if (el) el.indeterminate = chosen.length > 0 && !all; }}
        onChange={() => setPicked(new Set(all ? [] : candidates.map(selectionKey)))} />全选当前可安装或更新的 {candidates.length} 项</label>
      <small role="status">有效 {plugins.length} 项 · 已选 {chosen.length} 项，切换来源或筛选将清空选择。</small>
      <button className="run-button" data-offline={offline ? 'batch' : undefined} data-lan={lan ? 'batch' : undefined} disabled={!!busy || loading || !chosen.length} onClick={() => void installFromLibrary(chosen)}>安装所选（{chosen.length}）</button>
    </div>}
    <div ref={list} data-layout={layout} className="official-plugin-list" aria-busy={!!busy || loading}>
      {local && !loading && !error && !plugins.length && <p>本机尚未安装插件。请选择安装来源，或使用“导入插件”预览 .devkit-plugin 文件。</p>}
      {catalogSummary?.needsSync && !onlineError && <div className="plugin-offline-notice" role="status">
        <strong>本机插件目录需要重新同步</strong>
        <span>已验证的本机插件仍可使用。请重新检查更新，或使用带签名清单的离线包。</span>
        <button className="secondary-button" disabled={!!busy || checking} onClick={() => void checkUpdates()}>重新同步</button>
      </div>}
      {local && onlineError && <p role="alert">{onlineError} <button className="text-button" disabled={checking} onClick={() => void checkUpdates()}>重试</button></p>}
      {view === 'catalog' && onlineError && <div className="plugin-offline-notice" role="alert">
        <strong>{plugins.length ? '正在显示上次校验过的在线目录' : '目录暂不可用'}</strong>
        {plugins.length > 0 && (lastChecked ? <time dateTime={lastChecked.toISOString()}>上次校验 {lastChecked.toLocaleString()}</time>
          : cacheRead && <time dateTime={cacheRead.toISOString()}>目录保存于 {cacheRead.toLocaleString()}</time>)}
        <span>{onlineError}</span>
        <button className="secondary-button" disabled={checking} onClick={() => void checkUpdates()}>重试</button>
        <button className="text-button" onClick={() => switchSource('offline')}>转到离线安装</button>
      </div>}
      {offline && !loading && <OfflineNotices library={library} openCatalog={() => switchSource('catalog')} retry={() => void loadFolder('scan')} missing={missing} />}
      {lan && !loading && <LanNotices library={network} openCatalog={() => switchSource('catalog')} missing={missing} />}
      {loading && <Skeleton kind="list" label={loadingLabel} />}
      {error && <p role="alert">{error} <button className="text-button" onClick={() => void refreshOfficialPlugins()}>重试</button></p>}
      {!loading && !error && !!plugins.length && !visible.length && <p>没有符合条件的插件。<button className="text-button" onClick={resetFilters}>清除筛选</button></p>}
      <div ref={grid} role="list" aria-label="插件目录" className="devkit-bento plugin-grid official-plugin-group" id="official-plugin-groups"
        style={{ gridTemplateColumns: `repeat(${layout === 'grid' ? columns : 1}, minmax(0,1fr))` }}>
        {!loading && pageItems.map((p, index) => {
          const labels=catalogLabels(p,language);
          const key=logicalKey(p), targets=variants.get(key)!;
          const Icon = icons.get(p.icon || '') || Package;
          const installed = p.status === 'enabled' || p.status === 'disabled';
          const affected = taskCounts.get(p.id) ?? 0;
          const enabled = p.status === 'enabled';
          const version = localVersion(p) || (p.status === 'available' ? p.version : undefined);
          const description = selectedCategory && p.logicalId && language === 'zh'
            ? results.get(key)?.outcomes.join(' · ') || labels.description : labels.description;
          const metadata = [...labels.groups, ...labels.tags].join(' · ');
          const notice = listingNotice(p, view);
          const blocked = withdrawnUpdate(p);
          const importHistory = offline && p.listing === 'withdrawn' && !p.linkedUpdates?.length && (!installed || p.updateAvailable);
          const hasUpdate = !blocked && p.updateAvailable && (!local || p.online);
          return <section role="listitem" aria-posinset={start + index + 1} aria-setsize={visible.length} data-resource-card key={p.id} tabIndex={-1} data-plugin-id={p.id} data-selected={p.id === selected}
            data-plugin-category={results.get(key)?.category ?? p.category}>
            <div className="plugin-identity">
              {fromLibrary && eligible(p) && <input className="offline-pick" type="checkbox" aria-label={'选择' + labels.name} disabled={!!busy}
                checked={picked.has(selectionKey(p))} onChange={() => setPicked(previous => {
                  const next = new Set(previous);
                  if (next.has(selectionKey(p))) next.delete(selectionKey(p)); else next.add(selectionKey(p));
                  return next;
                })} />}
              <span className="plugin-mark" data-icon={p.icon}><Icon size={24} aria-hidden /></span>
              <div>
                <h3 title={labels.name}>{labels.name}</h3>
                <small>{version ? 'v' + version : '本机版本未知'}
                  {!blocked && (skippedUpdate(p) ? (p.skipVersion === p.version ? ' · 已跳过 v' + p.version : ' · 关联版本已跳过') : hasUpdate ? ' → v' + p.version
                    : p.status === 'incompatible' && (!local || p.online) && (fromLibrary ? ' · 可用 v' : ' · 在线 v') + p.version)}
                  {!local && ' · ' + (p.size < 1000000 ? Math.ceil(p.size / 1000) + ' KB' : (p.size / 1000000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' MB')}
                  {(p.status === 'incompatible' || p.status === 'available') && <span className="plugin-package-state">{p.status === 'incompatible' ? ' · 需要修复' : ' · 未安装'}</span>}</small>
                {notice && <small className="plugin-listing">{notice}</small>}
              </div>
              <ActionPopover className="plugin-card-options" triggerClassName="icon-button" label={labels.name + '更多操作'} trigger={<MoreHorizontal size={17}/>}>
                <button type="button" onClick={() => reviewPlugin(p)}>版本、授权与插件包</button>
                {onTryTheme && extensions.filter(e => 'tokensVersion' in e && e.provider === p.id && e.key).map(e =>
                  <button key={e.key} type="button" disabled={!!busy} data-plugin-action="try-theme"
                    onClick={() => onTryTheme(e.key!)}>试用{e.name}</button>)}
                {local && p.rollbackVersion && <button disabled={!!busy} data-plugin-action="rollback" onClick={() => void run('rollback',p)}>回退至 v{p.rollbackVersion}</button>}
                {local && p.rollbackProblem && <span className="plugin-rollback-problem">无法回退 · {p.rollbackProblem}</span>}
                {p.status !== 'available' && <button disabled={!!busy} data-plugin-action="uninstall" onClick={() => void run('uninstall',p)}>{p.recordOnly ? '仅移除记录' : '卸载插件'}</button>}
              </ActionPopover>
            </div>
            <p className="plugin-purpose" title={[description, metadata].filter(Boolean).join(' · ')}>{description.split(/[。；\n]/u)[0]}</p>
            {targets.length > 1 && <label className="plugin-variant">目标平台
              <select className="plugin-target" aria-label={labels.name + '目标平台'} disabled={!!busy} value={p.id}
                onChange={e => setChoices({ ...choices, [key]: e.target.value })}>
                {targets.map(v => <option key={v.id} value={v.id}>{v.platforms?.join(' / ') || v.id} · {v.status === 'enabled' ? '已启用' : v.status === 'disabled' ? '已停用' : v.status === 'incompatible' ? '需要修复' : '未安装'}</option>)}
              </select>
            </label>}
            {p.dependencyError ? <p role="alert">{p.dependencyError}</p> : p.status === 'incompatible' &&
              <p>{p.recordOnly ? '无法核验旧安装。' : '本机安装文件不完整或与当前版本不兼容。'}{p.preference === 'disabled' ? '原选择为停用，修复后仍保持停用。' : p.preference === 'enabled' ? '原选择为启用。' : '原启停状态未知。'}</p>}
            {fromLibrary && failures.has(p.id) && <p role="alert">{failures.get(p.id)}</p>}
            <div className="official-plugin-actions">
              {installed ? <button className="plugin-status-toggle" role="switch" aria-checked={enabled}
                aria-label={(enabled ? '停用' : '启用') + labels.name}
                title={affected ? (enabled ? '停用后 ' + affected + ' 个任务只读' : '启用后 ' + affected + ' 个任务可继续编辑') : undefined}
                disabled={!!busy} data-plugin-action={enabled ? 'disable' : 'enable'}
                onClick={() => void run(enabled ? 'disable' : 'enable', p)}>
                <span aria-hidden />{enabled ? '已启用' : '已停用'}{affected > 0 && ' · ' + affected + ' 个任务'}
              </button> : <>
                {!blocked && (!local || p.online) && <button className="run-button" disabled={!!busy} data-plugin-action="install" onClick={() => void run('install', p)}><Download size={14}/>{busy === p.id ? '安装中…' :
                  (lan ? '局域网' : offline ? '离线' : '在线') + (p.status === 'incompatible' ? '修复' : '安装')}</button>}
                {local && <button className={onlinePackage(p) ? 'secondary-button' : 'run-button'} disabled={!!busy} data-plugin-action="repair" onClick={() => void run('import', p)}>导入修复</button>}
              </>}
              {importHistory && <button className="secondary-button" disabled={!!busy} data-plugin-action="import-history" onClick={() => void run('install', p)}>导入此历史包</button>}
              {installed && hasUpdate && <button className="secondary-button" disabled={!!busy} data-plugin-action="update" onClick={() => void run('update', p)}>{skippedUpdate(p) ? '仍要更新' : '更新插件'}</button>}
              <button type="button" className="text-button" disabled={!!busy} onClick={() => reviewPlugin(p)}>{local || blocked ? '查看详情' : '查看安装计划'}</button>
            </div>
          </section>;
        })}
      </div>
    </div>
    <footer className="plugin-directory-footer">
      <details className="official-plugin-command" onToggle={event => setShowCommand(event.currentTarget.open)}>
        <summary>从命令行管理插件</summary>
        <ShortDetail open={active && showCommand}>
          <p>在新终端运行 <code>devkit plugin list</code> 查看已安装状态，或用 <code>devkit plugin --help</code> 查看所有操作。</p>
        </ShortDetail>
        {command && <p role="status">{command.message} {command.path && <code>{command.path}</code>}
          {!command.installed && <button type="button" className="text-button" disabled={registering} onClick={() => void checkCommand(true)}>重试注册</button>}</p>}
      </details>

      {batch && (batch.current || batch.total > 1 || errors.length > 0) && <InstallRecords
        batch={batch} report={report} page={recordPage} onPage={setRecordPage} locked={!!busy || loading} retry={installFromLibrary} />}
      <span role="status">
        {message || (loading ? loadingLabel + '…' : busy ? '正在处理，请稍候…' : lan && !network.address ? '未连接共享库' : view === 'catalog' && onlineError && !plugins.length ? '目录暂不可用'
        : visible.length ? `第 ${start + 1}–${start + pageItems.length} 项，共 ${visible.length} 个插件` : '没有匹配的插件')}</span>
      {!loading && <ResultPager page={page} pages={pages} onPage={changePage} label="插件目录分页" jumpLabel="跳转到插件页" />}
    </footer>
  </>;
}
