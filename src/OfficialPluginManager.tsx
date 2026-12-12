import { useEffect, useRef, useState } from 'react';
import { Download, Package, Upload, ArrowLeft, RefreshCw, ListChecks, Network, Server, Search, Sheet, Table2, Database, PenTool, Images, Type, MapPin, Code2, BookOpen, Archive, Braces } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { refreshOfficialPlugins, rememberPluginView, useOfficialPlugins } from './official-plugins';
import type { DesktopCommandStatus, OfficialPlugin, PluginIntent, PluginView } from './official-plugins';
import { OverflowName } from './FileMeta';
import { useCardLight } from './tool-card-motion';
import Skeleton from './Skeleton';
import { OfflineFolder, OfflineNotices, PluginDownloads, useOfflineLibrary } from './OfflinePluginLibrary';
import { LanNotices, LanSource, useLanLibrary } from './LanPluginLibrary';
import { PluginShareBanner, PluginShareSetup, type PluginShare } from './PluginSharing';
import SegmentedControl from './SegmentedControl';
import './official-plugins.css';

const icons = new Map([['checklist', ListChecks], ['diagram', Network], ['server', Server], ['search', Search],
  ['sheet', Sheet], ['table', Table2], ['database', Database], ['vector', PenTool], ['image', Images], ['type', Type], ['map', MapPin], ['code', Code2], ['book', BookOpen], ['archive', Archive], ['mock', Braces]]);

export default function OfficialPluginManager({ active, target, view, intent, share, onView, onBack }: {
  active: boolean; target: string; view: PluginView; onView: (view: PluginView) => void; onBack: (message?: string) => void;
  intent?: PluginIntent; share: PluginShare;
}) {
  const [checking, setChecking] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const visit = useRef(0);
  useCardLight(grid, active, '[data-plugin-id]');
  const { plugins: registered, ready, error } = useOfficialPlugins();
  const offline = view === 'offline', lan = view === 'lan', fromLibrary = view !== 'catalog';
  const library = useOfflineLibrary(active && offline, registered);
  const network = useLanLibrary(active && lan, registered, intent);
  const source = lan ? network : library;
  const plugins = fromLibrary ? source.plugins : registered.filter(p => p.online);
  const loading = !ready || (fromLibrary ? source.loading : checking && !plugins.length);
  const loadingLabel = lan ? '正在校验共享插件库' : offline ? '正在校验离线插件包' : '正在读取在线库';
  const missing = target && !plugins.some(p => p.id === target) ? registered.find(p => p.id === target)?.name || target : undefined;
  const sharing = !!share.status?.running || share.busy === 'share-start';
  const [picked, setPicked] = useState(new Set<string>());
  const [failures, setFailures] = useState(new Map<string, string>());
  const confirm = useConfirmation();
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all');
  const [category, setCategory] = useState('');
  const term = query.trim().toLowerCase();
  const categories = new Map<string, { id: string; name: string; items: OfficialPlugin[] }>();
  for (const p of plugins) {
    const id = p.category || 'other';
    if (!categories.has(id)) categories.set(id, { id, name: p.categoryName || '其他', items: [] });
    if (filter === 'installed' && p.status === 'available') continue;
    if (filter === 'updates' && !p.updateAvailable && p.status !== 'incompatible') continue;
    if (term && ![p.name, p.description, p.id, p.categoryName, p.filename].join(' ').toLowerCase().includes(term)) continue;
    categories.get(id)!.items.push(p);
  }
  const selectedCategory = categories.has(category) ? category : '';
  const groups = [...categories.values()].filter(group => group.items.length && (!selectedCategory || selectedCategory === group.id));
  const visible = groups.flatMap(group => group.items);
  const eligible = (p: OfficialPlugin) => p.status === 'available' || p.status === 'incompatible' || !!p.updateAvailable;
  const candidates = visible.filter(eligible);
  const chosen = candidates.filter(p => picked.has(p.id));
  const all = !!candidates.length && chosen.length === candidates.length;
  useEffect(() => { setPicked(new Set()); }, [query, filter, category, view, active, target, intent]);
  function resetFilters() { setQuery(''); setCategory(''); setFilter('all'); }
  const [selected, setSelected] = useState(''), [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [command, setCommand] = useState<DesktopCommandStatus>(), [registering, setRegistering] = useState(false);
  const pendingFocus = useRef('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, filter, category, view]);
  function focusTarget() {
    const id = pendingFocus.current;
    if (loading || !id || !grid.current || grid.current.closest('[hidden]')) return;
    const row = [...grid.current.querySelectorAll<HTMLElement>('[data-plugin-id]')].find(el => el.dataset.pluginId === id);
    if (!row) return;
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
    if (!fromLibrary) void checkUpdates(true);
    void refreshOfficialPlugins();
    void checkCommand();
    setMessage('');
    setFailures(new Map());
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
    setFailures(new Map());
    rememberPluginView(next);
    onView(next);
    pendingFocus.current = target;
  }
  async function loadFolder(action: 'scan' | 'choose' | 'clear') {
    if (sharing && action !== 'scan') return;
    setMessage('');
    if (!await library.load(action)) return;
    setFailures(new Map());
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
    setFailures(new Map());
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
    setFailures(new Map());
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
      const entries = (await window.devkitPlugins.request('check')).filter(p => p.online);
      await refreshOfficialPlugins();
      if (automatic || started !== visit.current) return;
      const added = entries.filter(p => !plugins.some(previous => previous.id === p.id)).length;
      const count = entries.filter(p => p.updateAvailable || p.status === 'incompatible').length;
      setMessage((added ? '新增 ' + added + ' 个插件包。' : '') + (count ? '有 ' + count + ' 个插件可以更新。' : '已安装插件均为最新兼容版本。'));
    } catch (failure) { if (started === visit.current) setOnlineError((failure as Error).message); }
    finally { if (started === visit.current) setChecking(false); }
  }
  function canReplace(id: string) {
    return window.dispatchEvent(new CustomEvent('devkit-plugin-before-remove', { detail: { id }, cancelable: true }));
  }
  function confirmSchedule() {
    return confirm({ title: '启用定时任务？', detail: '本机已保存或从备份恢复的计划会从下次计划时间开始执行。请先确认配置来源可信，错过的任务不会补跑。', confirm: '继续并启用', cancel: '取消' });
  }
  async function installFromLibrary(rows: OfficialPlugin[]) {
    const bridge = window.devkitPlugins;
    if (!bridge || !rows.length || busy || loading || (lan && !network.address)) return;
    const started = visit.current;
    if (rows.some(row => row.id === 'cron-jobs' && row.status === 'available') && !await confirmSchedule()) return;
    if (started !== visit.current) return;
    const failed = new Map(failures);
    let errors = 0;
    try {
      for (const [i, p] of rows.entries()) {
        setBusy(p.id);
        setMessage('正在安装 ' + p.name + ' · ' + (i + 1) + ' / ' + rows.length);
        try {
          if (!p.sha256) throw new Error('缺少校验信息，请重新扫描。');
          if (!canReplace(p.id)) throw new Error('请先在待办清单中保存或放弃当前编辑。');
          if (lan) await bridge.request('lan-install', { id: p.id, sha256: p.sha256, address: network.address });
          else await bridge.request('offline-install', { id: p.id, sha256: p.sha256, filename: p.filename });
          failed.delete(p.id);
          if (started === visit.current) setPicked(previous => { const next = new Set(previous); next.delete(p.id); return next; });
        } catch (failure) {
          failed.set(p.id, (failure as Error).message);
          errors++;
        }
        if (started !== visit.current) break;
        setFailures(new Map(failed));
      }
      await refreshOfficialPlugins();
      if (started !== visit.current) return;
      const requested = rows.find(p => p.id === target);
      if (requested && !errors && (await bridge.request('list')).some(p => p.id === target && p.status === 'enabled')
          && started === visit.current) {
        onBack(requested.name + '已就绪。');
        return;
      }
      if (rows.length === 1) setSelected(rows[0].id);
      setMessage(errors ? '成功 ' + (rows.length - errors) + ' 项，失败 ' + errors + ' 项。请查看插件提示后重试。'
        : rows.length === 1 ? rows[0].name + ' 已安装 v' + rows[0].version + (rows[0].status === 'disabled' ? '，仍为停用状态。' : '。')
        : '已完成 ' + rows.length + ' 项安装或更新。');
    } catch (failure) { if (started === visit.current) setMessage((failure as Error).message); }
    finally { setBusy(''); }
  }
  async function run(action: 'update' | 'install' | 'enable' | 'disable' | 'uninstall' | 'import', plugin?: OfficialPlugin) {
    const bridge = window.devkitPlugins;
    if (!bridge || busy) return;
    if (fromLibrary && plugin && (action === 'install' || action === 'update')) return installFromLibrary([plugin]);
    const started = visit.current;
    if (plugin?.id === 'cron-jobs' && (action === 'enable' || action === 'install') && !await confirmSchedule()) return;
    if (plugin && (action === 'uninstall' || action === 'disable' || action === 'update')) {
      if (!canReplace(plugin.id)) {
        setMessage('请先在待办清单中保存或放弃当前编辑。'); return;
      }
      if (plugin.id === 'cron-jobs' && action === 'disable' && !await confirm({
        title: '暂停定时任务？', detail: '停用后将暂停调度，保留已有计划。重新启用后从下一个计划时间继续，不补跑错过的任务。', confirm: '暂停并停用', cancel:'取消',
      })) return;
      if (action === 'uninstall' && !await confirm({ title: '卸载' + plugin.name + '？', detail: (plugin.id === 'cron-jobs' ? '卸载后将暂停调度，重新启用后不会补跑错过的任务。' : '') + '将移除本机的插件文件。已保存的工作数据会保留，可重新安装后继续使用。', confirm: '卸载插件', cancel: '取消' })) return;
    }
    if (started !== visit.current) return;
    setBusy(plugin?.id || 'import'); setMessage('');
    try {
      const changed = await bridge.request(action, plugin?.id);
      await refreshOfficialPlugins();
      if (changed && started === visit.current) {
        const item = (await bridge.request('list')).find(item => item.id === changed);
        if (started !== visit.current) return;
        const name = item?.name || changed;
        if (changed === target && !['disable', 'uninstall'].includes(action)
            && item?.status === 'enabled'
            && started === visit.current) {
          onBack(name + '已就绪。');
          return;
        }
        if (action === 'import') { resetFilters(); pendingFocus.current = changed; requestAnimationFrame(focusTarget); }
        setSelected(changed);
        setMessage(name + (action === 'update' ? '已更新。' : action === 'import' ? '已导入。' : action === 'disable' ? '已停用。' : action === 'uninstall' ? '已卸载。' : '已启用，可以使用。'));
      }
    } catch (failure) { if (started === visit.current) setMessage((failure as Error).message); }
    finally { setBusy(''); }
  }
  return <>
    <header className="official-plugin-toolbar">
      <button className="icon-button" aria-label="返回上一页" title="返回上一页" onClick={() => onBack()}><ArrowLeft size={18}/></button>
      <h1>官方插件</h1>
      <SegmentedControl<PluginView> label="插件来源" value={view} disabled={!!busy} onChange={switchSource}
        options={[{ value:'catalog', label:'在线安装' }, { value:'offline', label:'离线安装' }, { value:'lan', label:'局域网安装' }]} />
      <div className="official-plugin-actions">
        {offline && library.folder && <button className="secondary-button" data-offline="scan" disabled={!!busy || loading} onClick={() => void loadFolder('scan')}><RefreshCw size={15}/>重新扫描</button>}
        {!fromLibrary && <button className="secondary-button" disabled={!!busy || checking} onClick={() => void checkUpdates()}><RefreshCw size={15}/>{checking ? '正在刷新' : '检查更新'}</button>}
        <button className="secondary-button" title="导入 .devkit-plugin 文件" disabled={!!busy} onClick={() => void run('import')}><Upload size={15}/>离线导入</button>
      </div>
    </header>
    <div className="official-plugin-controls" role="region" aria-label="插件库与共享设置">
      {share.status?.running && <PluginShareBanner share={share} />}
      <PluginDownloads offline={fromLibrary} locked={!!busy || (fromLibrary && loading)} sharing={sharing} onUse={useDownload} />
      {offline && <OfflineFolder folder={library.folder} locked={!!busy || loading || sharing} onChange={action => void loadFolder(action)}>
        {active && !share.status?.running && <PluginShareSetup key={library.folder} share={share} folder={library.folder} locked={!!busy || loading} intent={intent} />}
      </OfflineFolder>}
      {lan && <LanSource library={network} locked={!!busy} onConnect={() => void connectLan()} onDisconnect={disconnectLan} />}
    </div>
    {(!fromLibrary || !!plugins.length) && <div className="official-plugin-filters">
      <input type="search" aria-label="搜索官方插件" placeholder="搜索名称、用途或 ID" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="插件分类" aria-controls="official-plugin-groups" value={selectedCategory} onChange={e => setCategory(e.target.value)}>
        <option value="">全部分类</option>
        {[...categories.values()].map(({ id, name, items }) => <option value={id} key={id}>{name}（{items.length}）</option>)}
      </select>
      <SegmentedControl label="插件状态" value={filter} onChange={setFilter} options={[
        { value:'all', label:'全部' }, { value:'installed', label:'已安装' }, { value:'updates', label:'可更新' },
      ]} />
    </div>}
    {fromLibrary && !!plugins.length && <div className="offline-selection">
      <label><input data-offline={offline ? 'all' : undefined} data-lan={lan ? 'all' : undefined} type="checkbox" checked={all} disabled={!!busy || loading || !candidates.length}
        ref={el => { if (el) el.indeterminate = chosen.length > 0 && !all; }}
        onChange={() => setPicked(new Set(all ? [] : candidates.map(p => p.id)))} />全选当前可安装或更新的 {candidates.length} 项</label>
      <button className="run-button" data-offline={offline ? 'batch' : undefined} data-lan={lan ? 'batch' : undefined} disabled={!!busy || loading || !chosen.length} onClick={() => void installFromLibrary(chosen)}>安装所选（{chosen.length}）</button>
    </div>}
    <div ref={list} className="official-plugin-list" aria-busy={!!busy || loading}>
      {!fromLibrary && onlineError && <p role="alert">{onlineError} {plugins.length ? '当前显示上次校验过的在线目录。' : '可以切换到离线安装。'} <button className="text-button" disabled={checking} onClick={() => void checkUpdates()}>重试</button></p>}
      {offline && !loading && <OfflineNotices library={library} openCatalog={() => switchSource('catalog')} retry={() => void loadFolder('scan')} missing={missing} />}
      {lan && !loading && <LanNotices library={network} openCatalog={() => switchSource('catalog')} missing={missing} />}
      <details className="official-plugin-command"><summary>从命令行管理插件</summary>
        <p>在新终端运行 <code>devkit plugin list</code> 查看已安装状态，或用 <code>devkit plugin --help</code> 查看所有操作。</p>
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
          const Icon = icons.get(p.icon || '') || Package;
          return <section data-resource-card key={p.id} tabIndex={-1} data-plugin-id={p.id} data-selected={p.id === selected}>
            <div><h3>{fromLibrary && eligible(p) && <input className="offline-pick" type="checkbox" aria-label={'选择' + p.name} disabled={!!busy}
              checked={picked.has(p.id)} onChange={() => setPicked(previous => {
                const next = new Set(previous);
                if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
                return next;
              })} />}<Icon size={20} aria-hidden="true" /><OverflowName name={p.name} /></h3><p>{p.description}</p><small>v{p.installedVersion || p.version}{p.updateAvailable && ' → v' + p.version} · {p.size < 1000000 ? Math.ceil(p.size / 1000) + ' KB' : (p.size / 1000000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' MB'} · {{ enabled: '已启用', disabled: '已停用', available: '未安装', incompatible: '需更新' }[p.status]}</small>
            {fromLibrary && failures.has(p.id) && <p role="alert">{failures.get(p.id)}</p>}
            </div>
            {lan ? <details><summary>共享插件包</summary><code>{p.filename}</code><p>安装时会重新校验插件包。如果对方更新了共享内容，请刷新后重试。</p></details>
              : <details><summary>安装命令与离线包</summary><code>devkit plugin install {p.id}{offline && ' --offline'}</code><p>{offline ? '离线包路径' : '离线包文件名'}</p><code>{p.filename}</code><p>批量安装时将 official-plugins.json 放在离线库根目录，单独导入时放在插件包旁。</p></details>}
            <div className="official-plugin-actions">
              {p.updateAvailable && <button className="run-button" disabled={!!busy} data-plugin-action="update" onClick={() => void run('update', p)}>更新插件</button>}
              {p.status === 'enabled' || p.status === 'disabled' ? <>
                <button className="secondary-button" disabled={!!busy} data-plugin-action={p.status === 'enabled' ? 'disable' : 'enable'} onClick={() => void run(p.status === 'enabled' ? 'disable' : 'enable', p)}>{p.status === 'enabled' ? '停用' : '启用'}</button>
                <button className="text-button" disabled={!!busy} data-plugin-action="uninstall" onClick={() => void run('uninstall', p)}>卸载</button></> :
                <button className="run-button" disabled={!!busy} data-plugin-action="install" onClick={() => void run('install', p)}><Download size={14}/>{busy === p.id ? '安装中…' : p.status === 'incompatible' ? '更新插件' : lan ? '局域网安装' : offline ? '离线安装' : '在线安装'}</button>}
            </div>
          </section>;
        })}
      </div>)}
      </div>
    </div>
    <footer role="status">{message || (loading ? loadingLabel + '…' : busy ? '正在处理，请稍候…' : lan && !network.address ? '未连接共享库' : '显示 ' + visible.length + ' / ' + plugins.length + ' 个插件包')}</footer>
  </>;
}
