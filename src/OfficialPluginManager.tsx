import { useMemo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Download, Package, Upload, ArrowLeft, RefreshCw, ListChecks, Network, Server, Search, Sheet, Table2, Database, PenTool, Images, Type, MapPin, Code2, BookOpen, Archive, Braces } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { installQueue } from './plugin-install-queue';
import { canReplace } from './plugin-drafts';
import { ThemeSamples } from './ThemeSamples';
import { officialPluginStore, refreshOfficialPlugins, rememberPluginView, useOfficialPlugins } from './official-plugins';
import type { DesktopCommandStatus, OfficialPlugin, PluginIntent, PluginView } from './official-plugins';
import { OverflowName } from './FileMeta';
import { useCardLight } from './tool-card-motion';
import Skeleton from './Skeleton';
import { OfflineFolder, OfflineNotices, PluginDownloads, useOfflineLibrary } from './OfflinePluginLibrary';
import { LanNotices, LanSource, useLanLibrary } from './LanPluginLibrary';
import { PluginShareBanner, PluginShareSetup, type PluginShare } from './PluginSharing';
import SegmentedControl from './SegmentedControl';
import { ShortDetail } from './SurfaceEffects';
import { catalogLabels, type CatalogLanguage, directory, logicalKey } from './plugin-directory';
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

export default function OfficialPluginManager({ active, target, view, intent, share, onView, onBack, onTryTheme }: {
  active: boolean; target: string; view: PluginView; onView: (view: PluginView) => void; onBack: (message?: string) => void;
  intent?: PluginIntent; share: PluginShare; onTryTheme?: (key:string)=>void;
}) {
  const [checking, setChecking] = useState(false);
  const [showCommand, setShowCommand] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const visit = useRef(0);
  useCardLight(grid, active, '[data-plugin-id]');
  const { plugins: registered, ready, error, extensions } = useOfficialPlugins();
  const offline = view === 'offline', lan = view === 'lan', local = view === 'local', fromLibrary = offline || lan;
  const batch = useSyncExternalStore(installQueue.subscribe, installQueue.snapshot);
  const library = useOfflineLibrary(active && offline, registered);
  const network = useLanLibrary(active && lan, registered, intent, batch?.source === 'lan' && !!batch.current);
  const source = lan ? network : library;
  const location = lan ? network.address : library.folder;
  const plugins = useMemo(() => fromLibrary ? source.plugins : registered.filter(p => local ? p.status !== 'available' : p.online),
    [fromLibrary, source.plugins, registered, local]);
  const loading = !ready || registered.some(p=>p.verificationPending) || (fromLibrary ? source.loading : !local && checking && !plugins.length);
  const loadingLabel = lan ? '正在校验共享插件库' : offline ? '正在校验离线插件包' : local ? '正在读取本机安装记录' : '正在读取在线库';
  const missing = target && !plugins.some(p => p.id === target) ? registered.find(p => p.id === target)?.name || target : undefined;
  const sharing = !!share.status?.running || share.busy === 'share-start';
  const [picked, setPicked] = useState(new Set<string>());
  const errors = batch?.results.filter(row => row.error) ?? [];
  const sameSource = batch?.source === view && batch.location === location;
  const failures = new Map(sameSource ? errors.map(row => [row.plugin.id, row.error]) : []);
  const confirm = useConfirmation();
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all');
  const [language,setLanguage] = useState<CatalogLanguage>(() => {
    try { return localStorage.getItem('devkit:catalog-language')==='en'?'en':'zh'; }
    catch { return 'zh'; }
  });
  const [category, setCategory] = useState('');
  const [additional,setAdditional]=useState(''), [domain,setDomain]=useState('');
  const [choices,setChoices]=useState<Record<string,string>>({});
  const {categories,counts,domains,variants,results,selectedCategory,groups}=useMemo(() => directory(plugins,
    {term:query.trim().toLowerCase(),filter,category,additional,domain,language},target,choices), [plugins, query, filter, category, additional, domain, language, target, choices]);
  const visible = groups.flatMap(group => group.items);
  const eligible = (p: OfficialPlugin) => p.status === 'available' || p.status === 'incompatible' || !!p.updateAvailable;
  const candidates = visible.filter(eligible);
  const chosen = candidates.filter(p => picked.has(p.id));
  const all = !!candidates.length && chosen.length === candidates.length;
  useEffect(() => { setPicked(new Set()); }, [query, filter, category, additional, domain, choices, view, active, target, intent, location]);
  function resetFilters() { setQuery(''); setCategory(''); setAdditional(''); setDomain(''); setChoices({}); setFilter('all'); }
  const failedHashes = new Map(errors.map(row => [row.plugin.id, row.plugin.sha256]));
  const retryable = plugins.filter(p => sameSource && eligible(p) && failedHashes.has(p.id) && failedHashes.get(p.id) === p.sha256);
  const [selected, setSelected] = useState(''), [operation, setBusy] = useState(''), [message, setMessage] = useState('');
  const busy = operation || batch?.current?.id;
  const imported = useRef('');
  const [command, setCommand] = useState<DesktopCommandStatus>(), [registering, setRegistering] = useState(false);
  const pendingFocus = useRef('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, filter, category, additional, domain, view]);
  function focusTarget() {
    const id = pendingFocus.current;
    if (loading || !id || !grid.current || grid.current.closest('[hidden]')) return;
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
  useEffect(focusTarget, [plugins, selected, category, query, filter, loading, view]);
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
    void refreshOfficialPlugins();
    void checkCommand();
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
      pendingFocus.current = target;
      const frame = requestAnimationFrame(focusTarget);
      return () => cancelAnimationFrame(frame);
    }
    pendingFocus.current = '';
    if (!fromLibrary) grid.current?.closest('.official-plugin-page')?.querySelector<HTMLInputElement>('input[type=search]')?.focus({ preventScroll:true });
  }, [active, target, view, intent]);
  function switchSource(next: PluginView) {
    if (next === view) return;
    setMessage('');
    resetFilters();
    rememberPluginView(next);
    onView(next);
    pendingFocus.current = target;
  }
  async function loadFolder(action: 'scan' | 'choose' | 'clear') {
    if (sharing && action !== 'scan') return;
    setMessage('');
    if (!await library.load(action)) return;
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
    setChecking(true); setOnlineError('');
    if (!automatic) setMessage('');
    try {
      const all = await window.devkitPlugins.request('check');
      const entries = all.filter(p => p.online);
      await refreshOfficialPlugins();
      if (automatic || started !== visit.current) return;
      const existing = new Set(plugins.map(p => p.id));
      const added = entries.filter(p => !existing.has(p.id)).length;
      const count = entries.filter(p => p.updateAvailable || p.status === 'incompatible').length;
      const missing = all.filter(p => !p.online && p.status !== 'available');
      const verified = entries.filter(p => p.status !== 'available').length;
      setMessage((added ? '新增 ' + added + ' 个插件包。' : '') +
        (count ? '在线库中有 ' + count + ' 个插件可更新或修复。' : verified ? '在线库可核对的 ' + verified + ' 个已安装插件均为最新兼容版本。'
          : missing.length ? '' : '本机尚未安装插件。') +
        (missing.length ? '有 ' + missing.length + ' 个本机安装没有匹配的在线包，请在“本机已安装”中核对。' : ''));
    } catch (failure) { if (started === visit.current) setOnlineError((failure as Error).message); }
    finally { if (started === visit.current) setChecking(false); }
  }
  function startsSchedule(p: OfficialPlugin) {
    return !!p.service?.consent && p.status !== 'enabled' && p.preference !== 'disabled';
  }
  function reviewPlugin(plugin: OfficialPlugin) {
    const { entries, permissions } = pluginSummary(plugin);
    const source = { local: '本机已安装', catalog: '在线目录', offline: '离线文件夹', lan: '局域网安装源' }[view];
    const version = plugin.installedVersion || plugin.recordedVersion;
    void confirm({
      title: plugin.name + ' · ' + (local ? '插件详情' : '安装计划'),
      detail: <span className="plugin-review">
        <span>{source} · {version && version !== plugin.version ? 'v' + version + ' → ' : ''}v{plugin.version}</span>
        <span><strong>功能入口</strong>{entries.join('、') || plugin.description}</span>
        <span><strong>权限说明</strong>{permissions.length ? permissions.map(grant => <span key={grant}>{grant}</span>) :
          '当前目录没有提供逐项权限。请核对插件说明与授权范围。'}</span>
        <span><strong>使用影响</strong>{plugin.dependencyError || plugin.service?.consent?.enable ||
          (plugin.preference === 'disabled' ? '已选择停用，更新后仍保持停用。' :
            '安装或更新会变更本机插件文件。此预览不会安装插件或变更授权。')}</span>
        {plugin.platforms?.length ? <span><strong>支持平台</strong>{plugin.platforms.join('、')}</span> : null}
      </span>,
      confirm: '返回列表', dismissOnly: true,
    });
  }
  function confirmSchedule(p: OfficialPlugin) {
    return confirm({ title: '启用' + p.name + '？', detail: p.name + ' v' + (p.installedVersion && p.status === 'disabled' ? p.installedVersion : p.version) + ' ' + p.service?.consent?.enable, confirm: '继续并启用', cancel: '取消' });
  }
  async function installFromLibrary(rows: OfficialPlugin[]) {
    const bridge = window.devkitPlugins;
    if (!bridge || !rows.length || busy || loading || (lan && !network.address)) return;
    const started = visit.current;
    const schedule = rows.find(startsSchedule);
    if (schedule && !await confirmSchedule(schedule)) return;
    if (started !== visit.current) return;
    setMessage('');
    try {
      const results = await installQueue.start(lan ? 'lan' : 'offline', location, rows, async p => {
        if (!p.sha256) throw new Error('缺少校验信息，请重新扫描。');
        if (!await canReplace(p.id)) throw new Error('已取消变更，请先处理该插件中未保存的编辑。');
        const selection = { ...p, confirmSchedule: p.id === schedule?.id };
        if (lan) await bridge.request('lan-install', { ...selection, address: location });
        else await bridge.request('offline-install', selection);
        if (started === visit.current) setPicked(previous => {
          const next = new Set(previous); next.delete(p.id); return next;
        });
      });
      const errors = results.filter(row => row.error).length;
      await refreshOfficialPlugins();
      if (started !== visit.current) return;
      const requested = rows.find(p => p.id === target);
      const refreshed = officialPluginStore.getSnapshot();
      if (requested && !errors && !refreshed.error && refreshed.plugins.some(p => p.id === target && p.status === 'enabled')) {
        onBack(requested.name + '已就绪。');
        return;
      }
      if (rows.length === 1) setSelected(rows[0].id);
      setMessage(errors ? '成功 ' + (rows.length - errors) + ' 项，失败 ' + errors + ' 项。请查看插件提示后重试。'
        : rows.length === 1 ? rows[0].name + ' 已安装 v' + rows[0].version + (rows[0].preference === 'disabled' ? '，仍为停用状态。' : '。')
        : '已完成 ' + rows.length + ' 项安装或更新。');
    } catch (failure) { if (started === visit.current) setMessage((failure as Error).message); }
  }
  async function run(action: 'update' | 'install' | 'enable' | 'disable' | 'uninstall' | 'rollback' | 'import', plugin?: OfficialPlugin) {
    const bridge = window.devkitPlugins;
    if (!bridge || busy) return;
    if (fromLibrary && plugin && (action === 'install' || action === 'update')) return installFromLibrary([plugin]);
    const started = visit.current;
    setBusy(plugin?.id || 'import'); setMessage('');
    try {
      if (action === 'import') {
        const chosen = await bridge.request('preview-import');
        if (!chosen) return;
        if (plugin && chosen.id !== plugin.id) throw new Error('请选择「' + plugin.name + '」的安装包。');
        plugin = chosen;
      }
      if (!plugin || started !== visit.current) return;
      const installing = ['install', 'update', 'import'].includes(action);
      const confirmScheduleChange = !!plugin.service?.consent && (action === 'enable' || (installing && startsSchedule(plugin)));
      if (confirmScheduleChange && !await confirmSchedule(plugin)) return;
      if (!!plugin.service?.consent && action === 'disable' && !await confirm({
        title: '停用' + plugin.name + '？', detail: plugin.service.consent.disable, confirm: '暂停并停用', cancel:'取消',
      })) return;
      if (action === 'rollback' && !await confirm({
        title: '回退' + plugin.name + '？',
        detail: '将从 v' + plugin.installedVersion + ' 回退到 v' + plugin.rollbackVersion + '。当前版本的插件文件将被移除，已保存的工作数据保持不变。',
        confirm:'回退插件',cancel:'取消',
      })) return;
      if (action === 'uninstall' && !await confirm({ title: '卸载' + plugin.name + '？', detail: (plugin.service?.consent?.disable || '') + '将移除本机的插件文件。已保存的工作数据会保留，可重新安装后继续使用。', confirm: '卸载插件', cancel: '取消' })) return;
      if (action !== 'enable' && !await canReplace(plugin.id)) {
        setMessage('已取消变更，请先处理该插件中未保存的编辑。'); return;
      }
      if (started !== visit.current) return;
      const changed = await bridge.request(action, { ...plugin, confirmSchedule: confirmScheduleChange });
      await refreshOfficialPlugins();
      if (changed && started === visit.current) {
        const refreshed = officialPluginStore.getSnapshot();
        const item = refreshed.plugins.find(item => item.id === changed);
        const name = item?.name || changed;
        if (changed === target && !['disable', 'uninstall'].includes(action)
            && !refreshed.error && item?.status === 'enabled'
            && started === visit.current) {
          onBack(name + '已就绪。');
          return;
        }
        if (action === 'import') {
          resetFilters();
          if (!local) { imported.current = changed; onView('local'); }
          else { pendingFocus.current = changed; requestAnimationFrame(focusTarget); }
        }
        setSelected(changed);
        const status = item?.status === 'disabled' ? '，仍为停用状态。' : '。';
        setMessage(name + (installing ? (action === 'update' ? '已更新到' : action === 'import' ? '已导入' : '已安装') + ' v' + plugin.version + status
          : action === 'rollback' ? '已回退到 v' + item?.installedVersion + status : action === 'disable' ? '已停用。' : action === 'uninstall' ? '已卸载。' : '已启用，可以使用。'));
      }
    } catch (failure) {
      await refreshOfficialPlugins();
      if (started === visit.current) setMessage((failure as Error).message);
    } finally { setBusy(''); }
  }
  return <>
    <header className="official-plugin-toolbar">
      <button className="icon-button" aria-label="返回上一页" title="返回上一页" onClick={() => onBack()}><ArrowLeft size={18}/></button>
      <h1>官方插件</h1>
      <SegmentedControl<PluginView> label="插件来源" value={view} disabled={!!busy} onChange={switchSource}
        options={[{ value:'local', label:'本机已安装' }, { value:'catalog', label:'在线安装' }, { value:'offline', label:'离线安装' }, { value:'lan', label:'局域网安装' }]} />
      <div className="official-plugin-actions">
        {offline && library.folder && <button className="secondary-button" data-offline="scan" disabled={!!busy || loading} onClick={() => void loadFolder('scan')}><RefreshCw size={15}/>重新扫描</button>}
        {view === 'catalog' && <button className="secondary-button" disabled={!!busy || checking} onClick={() => void checkUpdates()}><RefreshCw size={15}/>{checking ? '正在刷新' : '检查更新'}</button>}
        <button className="secondary-button" title="导入 .devkit-plugin 文件" disabled={!!busy} onClick={() => void run('import')}><Upload size={15}/>离线导入</button>
      </div>
    </header>
    <div className="official-plugin-controls" role="region" aria-label="插件库与共享设置">
      {share.status?.running && <PluginShareBanner share={share} />}
      <PluginDownloads offline={view !== 'catalog'} locked={!!busy || (fromLibrary && loading)} sharing={sharing} onUse={useDownload} />
      {offline && <OfflineFolder folder={library.folder} locked={!!busy || loading || sharing} onChange={action => void loadFolder(action)}>
        {active && !share.status?.running && <PluginShareSetup key={library.folder} share={share} folder={library.folder} locked={!!busy || loading} intent={intent} />}
      </OfflineFolder>}
      {lan && <LanSource library={network} locked={!!busy} onConnect={() => void connectLan()} onDisconnect={disconnectLan} />}
    </div>
    {(!fromLibrary || !!plugins.length) && <div className="official-plugin-filters">
      <input type="search" aria-label="搜索官方插件" placeholder="搜索名称、用途或 ID" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="目录语言" title="插件名称、分类与领域的显示语言" value={language} onChange={e => {
        const next=e.currentTarget.value==='en'?'en':'zh';
        setLanguage(next);
        try { localStorage.setItem('devkit:catalog-language',next); } catch { /* This session only. */ }
      }}>
        <option value="zh">简体中文</option>
        <option value="en">English</option>
      </select>
      <select aria-label="插件分类" aria-controls="official-plugin-groups" value={selectedCategory} onChange={e => {setCategory(e.target.value);setAdditional('')}}>
        <option value="">{language==='en'?'All categories':'全部分类'}</option>
        {[...categories.values()].map(({ id, name }) => <option value={id} key={id}>{name}（{counts.get(id)?.size??0}）</option>)}
      </select>
      {selectedCategory && <select aria-label="并选分类" value={additional} onChange={e=>setAdditional(e.target.value)}>
        <option value="">{language==='en'?'Add category':'添加另一分类'}</option>
        {[...categories.values()].filter(c=>c.id!==selectedCategory).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}
      </select>}
      {!!domains.size && <select aria-label="插件领域" value={domains.has(domain)?domain:''} onChange={e=>setDomain(e.target.value)}>
        <option value="">{language==='en'?'All domains':'全部领域'}</option>
        {[...domains].map(([id,name])=><option value={id} key={id}>{name}</option>)}
      </select>}
      <SegmentedControl label="插件状态" value={filter}
        onChange={value => value === 'installed' && view === 'catalog' ? switchSource('local') : setFilter(value)}
        options={[{ value:'all', label:'全部' }, ...(!local ? [{ value:'installed', label:'已安装' }] : []), { value:'updates', label:'可更新' }]} />
    </div>}
    {fromLibrary && !!plugins.length && <div className="offline-selection">
      <label><input data-offline={offline ? 'all' : undefined} data-lan={lan ? 'all' : undefined} type="checkbox" checked={all} disabled={!!busy || loading || !candidates.length}
        ref={el => { if (el) el.indeterminate = chosen.length > 0 && !all; }}
        onChange={() => setPicked(new Set(all ? [] : candidates.map(p => p.id)))} />全选当前可安装或更新的 {candidates.length} 项</label>
      <small role="status">已选 {chosen.length} 项，切换来源或筛选将清空选择。</small>
      <button className="run-button" data-offline={offline ? 'batch' : undefined} data-lan={lan ? 'batch' : undefined} disabled={!!busy || loading || !chosen.length} onClick={() => void installFromLibrary(chosen)}>安装所选（{chosen.length}）</button>
    </div>}
    <div ref={list} className="official-plugin-list" aria-busy={!!busy || loading}>
      {local && !loading && !error && !plugins.length && <p>本机尚未安装插件。请选择安装来源，或使用“离线导入”选择插件包。</p>}
      {view === 'catalog' && onlineError && <p role="alert">{onlineError} {plugins.length ? '当前显示上次校验过的在线目录。' : '可以查看本机已安装的插件，或切换到离线安装。'} <button className="text-button" disabled={checking} onClick={() => void checkUpdates()}>重试</button></p>}
      {offline && !loading && <OfflineNotices library={library} openCatalog={() => switchSource('catalog')} retry={() => void loadFolder('scan')} missing={missing} />}
      {lan && !loading && <LanNotices library={network} openCatalog={() => switchSource('catalog')} missing={missing} />}
      <details className="official-plugin-command" onToggle={event => setShowCommand(event.currentTarget.open)}>
        <summary>从命令行管理插件</summary>
        <ShortDetail open={active && showCommand}>
          <p>在新终端运行 <code>devkit plugin list</code> 查看已安装状态，或用 <code>devkit plugin --help</code> 查看所有操作。</p>
        </ShortDetail>
        {command && <p role="status">{command.message} {command.path && <code>{command.path}</code>}
          {!command.installed && <button type="button" className="text-button" disabled={registering} onClick={() => void checkCommand(true)}>重试注册</button>}</p>}
      </details>
      {loading && <Skeleton kind="list" label={loadingLabel} />}
      {error && <p role="alert">{error} <button className="text-button" onClick={() => void refreshOfficialPlugins()}>重试</button></p>}
      {!loading && !error && !!plugins.length && !visible.length && <p>没有符合条件的插件。<button className="text-button" onClick={resetFilters}>清除筛选</button></p>}
      <div ref={grid} className="devkit-bento plugin-grid" id="official-plugin-groups">
      {!loading && groups.map(group => <div key={group.id} className="official-plugin-group" data-plugin-category={group.id}
        role="group" aria-labelledby={'plugin-category-' + group.id}>
        <h2 className="plugin-category-title" id={'plugin-category-' + group.id}>{group.name}<small>{group.items.length} 个插件</small></h2>
        {group.items.map(p => {
          const labels=catalogLabels(p,language);
          const key=logicalKey(p), targets=variants.get(key)!;
          const Icon = icons.get(p.icon || '') || Package;
          return <section data-resource-card key={p.id} tabIndex={-1} data-plugin-id={p.id} data-selected={p.id === selected}>
            <div><h3>{fromLibrary && eligible(p) && <input className="offline-pick" type="checkbox" aria-label={'选择' + labels.name} disabled={!!busy}
              checked={picked.has(p.id)} onChange={() => setPicked(previous => {
                const next = new Set(previous);
                if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
                return next;
              })} />}<Icon size={20} aria-hidden="true" /><OverflowName name={labels.name} /></h3>
            <p>{selectedCategory && p.logicalId && language==='zh' ? results.get(key)?.outcomes.join(' · ') : labels.description}</p>
            {!!(labels.groups.length || labels.tags.length) && <small className="catalog-metadata">{[...labels.groups,...labels.tags].join(' · ')}</small>}
            {p.themePreviews?.map(preview=><ThemeSamples key={preview.id} preview={preview}/>)}
            {targets.length>1 && <label>目标平台 <select className="plugin-target" disabled={!!busy} value={p.id}
              onChange={e=>setChoices({...choices,[key]:e.target.value})}>
              {targets.map(v=><option key={v.id} value={v.id}>{v.platforms?.join(' / ')||v.id} · {v.status==='enabled'?'已启用':v.status==='disabled'?'已停用':v.status==='available'?'未安装':'需更新'}</option>)}
            </select></label>}
            <small>{p.status === 'incompatible' ? p.recordedVersion ? 'v' + p.recordedVersion : '本机版本未知' : 'v' + (p.installedVersion || p.version)}{(p.updateAvailable || (p.status === 'incompatible' && !local)) && ' → v' + p.version}{!local && (' · ' + (p.size < 1000000 ? Math.ceil(p.size / 1000) + ' KB' : (p.size / 1000000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' MB'))} · {{ enabled: '已启用', disabled: '已停用', available: '未安装', incompatible: '需修复或更新' }[p.status]}</small>
            {p.dependencyError ? <p role="alert">{p.dependencyError}</p> : p.status === 'incompatible' && <p>本机安装文件不完整或与当前版本不兼容。请重新导入或更新。{p.preference === 'disabled' ? '原选择为停用，修复后仍保持停用。' : p.preference === 'enabled' ? '原选择为启用。' : '原启停状态未知。'}</p>}
            {fromLibrary && failures.has(p.id) && <p role="alert">{failures.get(p.id)}</p>}
            </div>
            {local && !p.online ? <details><summary>暂无在线版本可核对</summary><code>{p.id}</code><p>可重新检查在线库，或从离线文件夹和局域网选择匹配的安装包。</p></details>
              : lan ? <details><summary>共享插件包</summary><code>{p.filename}</code><p>安装时会重新校验插件包。如果对方更新了共享内容，请刷新后重试。</p></details>
              : <details><summary>安装命令与离线包</summary><code>devkit plugin install {p.id}{offline && ' --offline'}</code><p>{offline ? '离线包路径' : '离线包文件名'}</p><code>{p.filename}</code><p>批量安装时将 official-plugins.json 放在离线库根目录，单独导入时放在插件包旁。</p></details>}
            <div className="official-plugin-actions">
              <button type="button" className="text-button" disabled={!!busy} onClick={() => reviewPlugin(p)}>{local ? '查看详情' : '查看安装计划'}</button>
              {onTryTheme && extensions.filter(e=>'tokensVersion' in e && e.provider===p.id && e.key).map(e=>
                <button key={e.key} type="button" className="secondary-button" disabled={!!busy} data-plugin-action="try-theme"
                  onClick={()=>onTryTheme(e.key!)}>试用{e.name}</button>)}
              {p.updateAvailable && (!local || p.online) && <button className="run-button" disabled={!!busy} data-plugin-action="update" onClick={() => void run('update', p)}>更新插件</button>}
              {p.status === 'enabled' || p.status === 'disabled' ?
                <button className="secondary-button" disabled={!!busy} data-plugin-action={p.status === 'enabled' ? 'disable' : 'enable'} onClick={() => void run(p.status === 'enabled' ? 'disable' : 'enable', p)}>{p.status === 'enabled' ? '停用' : '启用'}</button>
                : local ?
                <button className="run-button" disabled={!!busy} data-plugin-action="repair" onClick={() => void run('import', p)}>导入修复</button> :
                <button className="run-button" disabled={!!busy} data-plugin-action="install" onClick={() => void run('install', p)}><Download size={14}/>{busy === p.id ? '安装中…' : p.status === 'incompatible' ? '更新插件' : lan ? '局域网安装' : offline ? '离线安装' : '在线安装'}</button>}
              {local && p.rollbackVersion && <button className="secondary-button" disabled={!!busy} data-plugin-action="rollback" onClick={()=>void run('rollback',p)}>回退至 v{p.rollbackVersion}</button>}
              {p.status !== 'available' && <button className="text-button" disabled={!!busy} data-plugin-action="uninstall" onClick={() => void run('uninstall', p)}>卸载</button>}
            </div>
          </section>;
        })}
      </div>)}
      </div>
    </div>
    <footer role="status">
      {batch && (batch.current || batch.total > 1 || errors.length > 0) && <details className="plugin-batch">
        <summary>{batch.current ? '正在安装 ' + batch.current.name + ' · ' + (batch.results.length + 1) + ' / ' + batch.total
          : '上次安装共 ' + batch.total + ' 项，成功 ' + (batch.results.length - errors.length) + ' 项，失败 ' + errors.length + ' 项'}</summary>
        <p>{batch.source === 'lan' ? '局域网' : '离线文件夹'} · {batch.location}</p>
        {!batch.current && <>
          {!!errors.length && (retryable.length
            ? <button className="text-button" disabled={!!busy || loading} onClick={() => void installFromLibrary(retryable)}>重试失败的 {retryable.length} 项</button>
            : <p>请返回原安装来源，重新扫描或连接后重试。已更换版本的插件请重新选择。</p>)}
          <button className="text-button" onClick={installQueue.dismiss}>关闭安装结果</button>
        </>}
        <ul>{batch.results.map(({ plugin, error }) => <li key={plugin.id}>{plugin.name} v{plugin.version} · {error || '安装成功'}</li>)}</ul>
      </details>}
      {message || (loading ? loadingLabel + '…' : busy ? '正在处理，请稍候…' : lan && !network.address ? '未连接共享库' : '显示 ' + visible.length + ' / ' + plugins.length + ' 个插件包')}</footer>
  </>;
}
