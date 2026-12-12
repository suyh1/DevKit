import { useEffect, useRef, useState } from 'react';
import { Download, Package, Upload, X } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { refreshOfficialPlugins, useOfficialPlugins } from './official-plugins';
import type { DesktopCommandStatus, OfficialPlugin } from './official-plugins';
import './official-plugins.css';

export default function OfficialPluginManager() {
  const dialog = useRef<HTMLDialogElement>(null);
  const { plugins, ready, error } = useOfficialPlugins();
  const confirm = useConfirmation();
  const [selected, setSelected] = useState(''), [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [command, setCommand] = useState<DesktopCommandStatus>(), [registering, setRegistering] = useState(false);
  async function checkCommand(retry = false) {
    const status = window.devkitPlugins?.commandStatus;
    if (!status || window.devkitDesktop?.platform !== 'darwin') return;
    setRegistering(true);
    try { setCommand(await status(retry)); }
    catch (failure) { setCommand({ installed: false, message: (failure as Error).message }); }
    finally { setRegistering(false); }
  }
  useEffect(() => {
    function show(event: Event) {
      const id = (event as CustomEvent<string>).detail || '';
      setSelected(id); setMessage(''); dialog.current?.showModal();
      void refreshOfficialPlugins();
      void checkCommand();
      requestAnimationFrame(() => {
        const row = [...dialog.current?.querySelectorAll<HTMLElement>('[data-plugin-id]') || []].find(el => el.dataset.pluginId === id);
        row?.focus(); row?.scrollIntoView({ block: 'nearest' });
      });
    }
    window.addEventListener('devkit:open-plugins', show);
    return () => window.removeEventListener('devkit:open-plugins', show);
  }, []);
  async function run(action: 'install' | 'enable' | 'disable' | 'uninstall' | 'import', plugin?: OfficialPlugin) {
    const bridge = window.devkitPlugins;
    if (!bridge || busy) return;
    if (plugin && (action === 'uninstall' || action === 'disable')) {
      if (!window.dispatchEvent(new CustomEvent('devkit-plugin-before-remove', { detail: { id: plugin.id }, cancelable: true }))) {
        setMessage('请先在待办清单中保存或放弃当前编辑。'); return;
      }
      if (action === 'uninstall' && !await confirm({ title: '卸载' + plugin.name + '？', detail: '将移除本机的插件文件。已保存的工作数据会保留，可重新安装后继续使用。', confirm: '卸载插件', cancel: '取消' })) return;
    }
    setBusy(plugin?.id || 'import'); setMessage('');
    try {
      const changed = await bridge.request(action, plugin?.id);
      await refreshOfficialPlugins();
      if (changed) {
        const name = plugins.find(item => item.id === changed)?.name || changed;
        setSelected(changed);
        setMessage(name + (action === 'disable' ? '已停用。' : action === 'uninstall' ? '已卸载。' : '已启用，可以使用。'));
      }
    } catch (failure) { setMessage((failure as Error).message); }
    finally { setBusy(''); }
  }
  return <dialog ref={dialog} className="official-plugin-dialog" aria-label="官方插件" onClose={() => setMessage('')}>
    <header><div><Package size={20}/><h2>官方插件</h2></div><button className="icon-button" aria-label="关闭插件管理" onClick={() => dialog.current?.close()}><X size={18}/></button></header>
    <div className="official-plugin-toolbar"><p>按需安装到本机，安装后立即生效。</p><button className="secondary-button" disabled={!!busy} onClick={() => void run('import')}><Upload size={15}/>离线导入 .devkit-plugin</button></div>
    <div className="official-plugin-list" aria-busy={!!busy}>
      <details className="official-plugin-command"><summary>从命令行管理插件</summary>
        <p>在新终端运行 <code>devkit plugin list</code> 查看已安装状态，或用 <code>devkit plugin --help</code> 查看所有操作。</p>
        {command && <p role="status">{command.message} {command.path && <code>{command.path}</code>}
          {!command.installed && <button type="button" className="text-button" disabled={registering} onClick={() => void checkCommand(true)}>重试注册</button>}</p>}
      </details>
      {!ready && <p role="status">正在读取官方插件…</p>}
      {error && <p role="alert">{error} <button className="text-button" onClick={() => void refreshOfficialPlugins()}>重试</button></p>}
      {plugins.map(p => <section key={p.id} tabIndex={-1} data-plugin-id={p.id} data-selected={p.id === selected}>
        <div><h3>{p.name}</h3><p>{p.description}</p><small>v{p.version} · {(p.size / 1000000).toLocaleString(undefined, { maximumFractionDigits: 2 })} MB · {{ enabled: '已启用', disabled: '已停用', available: '未安装', incompatible: '需更新' }[p.status]}</small>
          <details><summary>安装命令与离线包</summary><code>devkit plugin install {p.id}</code><p>离线包文件名</p><code>{p.filename}</code></details></div>
        <div className="official-plugin-actions">
          {p.status === 'enabled' || p.status === 'disabled' ? <>
            <button className="secondary-button" disabled={!!busy} data-plugin-action={p.status === 'enabled' ? 'disable' : 'enable'} onClick={() => void run(p.status === 'enabled' ? 'disable' : 'enable', p)}>{p.status === 'enabled' ? '停用' : '启用'}</button>
            <button className="text-button" disabled={!!busy} onClick={() => void run('uninstall', p)}>卸载</button></> :
            <button className="run-button" disabled={!!busy} data-plugin-action="install" onClick={() => void run('install', p)}><Download size={14}/>{busy === p.id ? '安装中…' : p.status === 'incompatible' ? '更新插件' : '在线安装'}</button>}
        </div>
      </section>)}
    </div>
    <footer role="status">{message || (busy ? '正在处理，请稍候…' : '')}</footer>
  </dialog>;
}
