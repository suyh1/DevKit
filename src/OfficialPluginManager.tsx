import { useEffect, useRef, useState } from 'react';
import { Download, Package, Upload, ArrowLeft, RefreshCw, ListChecks, Network, Server, Search, Sheet, Table2, Database, PenTool, Images, Type, MapPin } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { refreshOfficialPlugins, useOfficialPlugins } from './official-plugins';
import type { DesktopCommandStatus, OfficialPlugin } from './official-plugins';
import { OverflowName } from './FileMeta';
import { useCardLight } from './tool-card-motion';
import Skeleton from './Skeleton';
import SegmentedControl from './SegmentedControl';
import './official-plugins.css';

const icons = new Map([['checklist', ListChecks], ['diagram', Network], ['server', Server], ['search', Search],
  ['sheet', Sheet], ['table', Table2], ['database', Database], ['vector', PenTool], ['image', Images], ['type', Type], ['map', MapPin]]);

export default function OfficialPluginManager({ active, target, onBack }: {
  active: boolean; target: string; onBack: (message?: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const visit = useRef(0);
  useCardLight(grid, active, '[data-plugin-id]');
  const { plugins, ready, error } = useOfficialPlugins();
  const confirm = useConfirmation();
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all');
  const [category, setCategory] = useState('');
  const categories = new Map(plugins.map(p => [p.category || 'other', p.categoryName || '其他']));
  const visible = plugins.filter(p => (!category || category === (p.category || 'other')) &&
    (filter === 'all' || (filter === 'installed' ? p.status !== 'available' : p.updateAvailable || p.status === 'incompatible')) &&
    [p.name,p.description,p.id,p.categoryName,p.filename].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const groups = [...categories].map(([id, name]) => ({ id, name, items: visible.filter(p => (p.category || 'other') === id) }));
  function resetFilters() { setQuery(''); setCategory(''); setFilter('all'); }
  const [selected, setSelected] = useState(''), [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [command, setCommand] = useState<DesktopCommandStatus>(), [registering, setRegistering] = useState(false);
  const pendingFocus = useRef('');
  function focusTarget() {
    const id = pendingFocus.current;
    if (!id || !grid.current || grid.current.closest('[hidden]')) return;
    const row = [...grid.current.querySelectorAll<HTMLElement>('[data-plugin-id]')].find(el => el.dataset.pluginId === id);
    if (!row) return;
    pendingFocus.current = '';
    row.focus({ preventScroll:true }); row.scrollIntoView({ block: 'nearest', behavior:'instant' });
  }
  useEffect(focusTarget, [plugins, selected, category, query, filter]);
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
    void refreshOfficialPlugins();
    void checkCommand();
    setMessage('');
    if (target) {
      resetFilters();
      setSelected(target);
      pendingFocus.current = target;
      const frame = requestAnimationFrame(focusTarget);
      return () => cancelAnimationFrame(frame);
    }
    pendingFocus.current = '';
    grid.current?.closest('.official-plugin-page')?.querySelector<HTMLInputElement>('input[type=search]')?.focus({ preventScroll:true });
  }, [active, target]);
  async function checkUpdates() {
    if (!window.devkitPlugins || busy) return;
    setBusy('check'); setMessage('正在检查更新…');
    try {
      const entries = await window.devkitPlugins.request('check');
      await refreshOfficialPlugins();
      const added = entries.filter(p => !plugins.some(previous => previous.id === p.id)).length;
      const count = entries.filter(p => p.updateAvailable || p.status === 'incompatible').length;
      setMessage((added ? '新增 ' + added + ' 个插件包。' : '') + (count ? '有 ' + count + ' 个插件可以更新。' : '已安装插件均为最新兼容版本。'));
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(''); }
  }
  async function run(action: 'update' | 'install' | 'enable' | 'disable' | 'uninstall' | 'import', plugin?: OfficialPlugin) {
    const bridge = window.devkitPlugins;
    if (!bridge || busy) return;
    if (plugin && (action === 'uninstall' || action === 'disable' || action === 'update')) {
      if (!window.dispatchEvent(new CustomEvent('devkit-plugin-before-remove', { detail: { id: plugin.id }, cancelable: true }))) {
        setMessage('请先在待办清单中保存或放弃当前编辑。'); return;
      }
      if (action === 'uninstall' && !await confirm({ title: '卸载' + plugin.name + '？', detail: '将移除本机的插件文件。已保存的工作数据会保留，可重新安装后继续使用。', confirm: '卸载插件', cancel: '取消' })) return;
    }
    const started = visit.current;
    setBusy(plugin?.id || 'import'); setMessage('');
    try {
      const changed = await bridge.request(action, plugin?.id);
      await refreshOfficialPlugins();
      if (changed) {
        const item = plugins.find(item => item.id === changed);
        const name = item?.name || changed;
        if (changed === target && !['disable', 'uninstall'].includes(action)
            && (await bridge.request('list')).some(p => p.id === changed && p.status === 'enabled')
            && started === visit.current) {
          onBack(name + '已就绪。');
          return;
        }
        if (action === 'import') { resetFilters(); pendingFocus.current = changed; requestAnimationFrame(focusTarget); }
        setSelected(changed);
        setMessage(name + (action === 'update' ? '已更新。' : action === 'import' ? '已导入。' : action === 'disable' ? '已停用。' : action === 'uninstall' ? '已卸载。' : '已启用，可以使用。'));
      }
    } catch (failure) { setMessage((failure as Error).message); }
    finally { setBusy(''); }
  }
  return <>
    <header className="official-plugin-toolbar">
      <button className="icon-button" aria-label="返回上一页" title="返回上一页" onClick={() => onBack()}><ArrowLeft size={18}/></button>
      <h1>官方插件</h1>
      <button className="secondary-button" disabled={!!busy} onClick={() => void checkUpdates()}><RefreshCw size={15}/>检查更新</button>
      <button className="secondary-button" title="导入 .devkit-plugin 文件" disabled={!!busy} onClick={() => void run('import')}><Upload size={15}/>离线导入</button>
    </header>
    <div className="official-plugin-filters">
      <input type="search" aria-label="搜索官方插件" placeholder="搜索名称、用途或 ID" value={query} onChange={e => setQuery(e.target.value)} />
      <select aria-label="插件分类" value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">全部分类</option>
        {[...categories].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select>
      <SegmentedControl label="插件状态" value={filter} onChange={setFilter} options={[
        { value:'all', label:'全部' }, { value:'installed', label:'已安装' }, { value:'updates', label:'可更新' },
      ]} />
    </div>
    <div className="official-plugin-list" aria-busy={!!busy}>
      <details className="official-plugin-command"><summary>从命令行管理插件</summary>
        <p>在新终端运行 <code>devkit plugin list</code> 查看已安装状态，或用 <code>devkit plugin --help</code> 查看所有操作。</p>
        {command && <p role="status">{command.message} {command.path && <code>{command.path}</code>}
          {!command.installed && <button type="button" className="text-button" disabled={registering} onClick={() => void checkCommand(true)}>重试注册</button>}</p>}
      </details>
      {!ready && <Skeleton kind="list" label="正在读取官方插件" />}
      {error && <p role="alert">{error} <button className="text-button" onClick={() => void refreshOfficialPlugins()}>重试</button></p>}
      {ready && !error && !visible.length && <p>没有符合条件的插件。<button className="text-button" onClick={resetFilters}>清除筛选</button></p>}
      <div ref={grid} className="devkit-bento plugin-grid">
      {groups.filter(group => group.items.length).map(group => <div key={group.id} className="official-plugin-group">

        {group.items.map(p => {
          const Icon = icons.get(p.icon || '') || Package;
          return <section data-resource-card key={p.id} tabIndex={-1} data-plugin-id={p.id} data-selected={p.id === selected}>
            <div><h2><Icon size={20} aria-hidden="true" /><OverflowName name={p.name} /></h2><p>{p.description}</p><small>{group.name} · v{p.installedVersion || p.version}{p.updateAvailable && ' → v' + p.version} · {p.size < 1000000 ? Math.ceil(p.size / 1000) + ' KB' : (p.size / 1000000).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' MB'} · {{ enabled: '已启用', disabled: '已停用', available: '未安装', incompatible: '需更新' }[p.status]}</small></div>
            <details><summary>安装命令与离线包</summary><code>devkit plugin install {p.id}</code><p>离线包文件名</p><code>{p.filename}</code><p>离线更新请将官方签名清单 official-plugins.json 与插件包放在同一目录。</p></details>
            <div className="official-plugin-actions">
              {p.updateAvailable && <button className="run-button" disabled={!!busy} data-plugin-action="update" onClick={() => void run('update', p)}>更新插件</button>}
              {p.status === 'enabled' || p.status === 'disabled' ? <>
                <button className="secondary-button" disabled={!!busy} data-plugin-action={p.status === 'enabled' ? 'disable' : 'enable'} onClick={() => void run(p.status === 'enabled' ? 'disable' : 'enable', p)}>{p.status === 'enabled' ? '停用' : '启用'}</button>
                <button className="text-button" disabled={!!busy} onClick={() => void run('uninstall', p)}>卸载</button></> :
                <button className="run-button" disabled={!!busy} data-plugin-action="install" onClick={() => void run('install', p)}><Download size={14}/>{busy === p.id ? '安装中…' : p.status === 'incompatible' ? '更新插件' : '在线安装'}</button>}
            </div>
          </section>;
        })}
      </div>)}
      </div>
    </div>
    <footer role="status">{message || (busy ? '正在处理，请稍候…' : '显示 ' + visible.length + ' / ' + plugins.length + ' 个插件包')}</footer>
  </>;
}
