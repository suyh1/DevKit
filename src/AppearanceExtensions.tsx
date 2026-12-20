import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { watchLayoutMounts } from './layout-mounts';
import { useAppearanceFailure } from './appearance-guard';
import { officialPluginStore, useOfficialPlugins } from './official-plugins';
import { useConfirmation } from './Confirmation';
import { themeLabel } from './themes';
import { LayoutBundle } from './LayoutBundle';
import { composeLayout, identity, instance, resolveLayout, retainInstalled, titles, type Selection } from './layout-selection';
export { resolveLayout } from './layout-selection';

export type Palette = Record<string,string> & {bg:string;surface:string;accent:string;line:string;text:string};
type Surface = { id:string; localId?:string; key?:string; provider:string; name:string; surfaces:string[]; description:string };
export type Layout = Surface & {
  key:string; packageName:string;
  slot:string; publisher:string; revision:string; read?:'history'|'favorites';
  layout:{component:string;variant:string;limit?:number;children:string[]};mode:'replace'|'append'
};
export type Extension = Layout | (Surface & {light:Palette;dark:Palette;tokensVersion:1;revision?:string;sharedWith?:string[]});
const storage='devkit:layout:1';
function restore():Selection {
  try {
    const record=JSON.parse(localStorage.getItem(storage) || '{}');
    return Object.fromEntries(Object.entries(record).filter((pair):pair is [string,string[]]=>{
      const [key,value]=pair;
      return Object.hasOwn(titles,key) && Array.isArray(value) && value.length<=128 && value.every(s=>typeof s==='string');
    }));
  } catch {return {}}
}
let saved = restore();
const pauseKey = 'devkit:layout:paused';
function restorePaused() {
  try {
    const items = JSON.parse(localStorage.getItem(pauseKey) || '[]');
    if (Array.isArray(items) && items.every(key => typeof key === 'string')) return new Set<string>(items);
  } catch { /* A restricted session can still restore the base layout. */ }
  return new Set<string>();
}
const paused = restorePaused();
function rememberPaused() {
  try {
    if (paused.size) localStorage.setItem(pauseKey, JSON.stringify([...paused]));
    else localStorage.removeItem(pauseKey);
  } catch { /* Retain the in-memory suspension if storage is unavailable. */ }
}
type Trial = { current: Selection; entries: Layout[]; name: string };
let preview: Trial | undefined;
let revision = 0;
const subscribers = new Set<() => void>();
const subscribe = (listener: () => void) => { subscribers.add(listener); return () => { subscribers.delete(listener); }; };
const selection = () => revision;
function notify() { revision++; subscribers.forEach(fn => fn()); }
export const extensionKey = (e: Extension) => e.provider + '/' + (e.localId ?? e.id);
function available(entries: Layout[], extensions = officialPluginStore.getSnapshot().extensions) {
  const active = new Set(extensions.filter((e): e is Layout => 'layout' in e).map(instance));
  return entries.every(e => active.has(instance(e)) && !paused.has(instance(e)));
}
export function useLayout() {
  const { extensions } = useOfficialPlugins();
  const version = useSyncExternalStore(subscribe, selection, selection);
  const failed = useAppearanceFailure();
  return useMemo(() => {
    const trial = !failed && preview && available(preview.entries, extensions) ? preview : undefined;
    return { ...resolveLayout(extensions, failed ? {} : trial?.current ?? saved, paused), trial };
  }, [extensions, version, failed]);
}
function saveLayout(next: Selection) {
  localStorage.setItem(storage, JSON.stringify(next));
  applyLayout(next);
}
function applyLayout(next: Selection) {
  if (paused.size) {
    const retained = new Set(Object.values(next).flat());
    for (const token of paused) if (!retained.has(token.slice(0, token.lastIndexOf('|')))) paused.delete(token);
    rememberPaused();
  }
  saved = next;
  preview = undefined;
  notify();
}
export function disableLayout() {
  localStorage.removeItem(storage);
  saved = {};
  preview = undefined;
  paused.clear();
  rememberPaused();
  notify();
}
function cancelPreview() { if (preview) { preview = undefined; notify(); } }

export function LayoutRecovery() {
  const layout = useLayout();
  const { plugins, ready, error: unavailable } = useOfficialPlugins();
  const [error, setError] = useState('');
  const origin = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!window.devkitPlugins || !ready || unavailable || plugins.some(p=>p.verificationPending)) return;
    const installed = new Map(plugins.flatMap(p => p.installedSha256 ? [[p.id, p.installedSha256]] : []));
    const next = retainInstalled(saved, installed);
    if (next === saved) return;
    try { saveLayout(next); } catch {
      applyLayout(next);
      setError('本次会话已移除失效的布局授权，无法保存到本机。');
    }
  }, [plugins, ready, unavailable]);
  useEffect(() => watchLayoutMounts(layout, entry => {
    if (!available([entry])) return;
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.appearance-recovery')) {
      origin.current = document.activeElement;
    }
    if (preview?.entries.some(e => instance(e) === instance(entry))) {
      preview = undefined;
      setError(titles[entry.slot] + '无法显示「' + entry.name + '」，已取消试用并恢复原组合。');
    } else {
      paused.add(instance(entry));
      rememberPaused();
      preview = undefined;
    }
    notify();
  }), [layout]);
  const entry = layout.suspended[0];
  if (!entry && !error) return null;
  function resolve(disable: boolean) {
    if (disable) {
      const { slot } = entry;
      try {
        saveLayout({ ...saved, [slot]: saved[slot].filter(key => key !== identity(entry)) });
      } catch {
        setError('无法保存界面设置，仍保持暂停。');
        return;
      }
    }
    paused.delete(instance(entry));
    rememberPaused();
    notify();
    setError('');
    if (origin.current?.isConnected) origin.current.focus({ preventScroll: true });
  }
  return <aside className="appearance-recovery layout-recovery" role="alert">
    {entry && <><strong>{titles[entry.slot]}显示异常</strong>
      <span>已暂停「{entry.name}」，其他区域仍可使用。</span>
      <button className="secondary-button" onClick={() => resolve(false)}>重试</button>
      <button className="secondary-button" onClick={() => resolve(true)}>仅停用此项</button>
    </>}
    {error && <span>{error}</span>}
    {!entry && <button className="secondary-button" onClick={() => setError('')}>知道了</button>}
  </aside>;
}

const readLabel = (entry: Layout) => entry.read === 'history' ? '最近使用的工具' : '收藏的工具';
const readDetail = (entry: Layout) =>
  '「' + entry.name + '」仅在本机显示最多 ' + entry.layout.limit + ' 个可用的' + readLabel(entry) + '名称。关闭组件即可撤销授权。';
export function LayoutSettings({ reset }: { reset: () => void }) {
  const { choices, active, trial } = useLayout();
  const trialOrigin = useRef<HTMLElement | null>(null);
  const trialCancel = useRef<HTMLButtonElement | null>(null);
  const confirm = useConfirmation();
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ previous:Selection; next:Selection }>();
  const testing = !!trial;
  const groups = new Map<string, Layout[]>();
  for (const entry of choices) {
    if (!groups.has(entry.provider)) groups.set(entry.provider, []);
    groups.get(entry.provider)!.push(entry);
  }
  const bundles = [...groups.values()].filter(group => new Set(group.map(e => e.slot)).size > 1);
  useEffect(() => {
    if (!trial) {
      if (preview) {
        cancelPreview();
        setError('试用的扩展已变更，已保留原组合。');
      }
      return;
    }
    const timer = setTimeout(cancelPreview, 30000);
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') cancelPreview(); };
    document.addEventListener('keydown', escape);
    // The confirmation may still be modal while its exit transition runs.
    const dialog = document.querySelector('.confirm-dialog[open]');
    const focus = () => trialCancel.current?.focus({ preventScroll:true });
    if (dialog) dialog.addEventListener('close', focus, { once:true });
    else focus();
    return () => {
      clearTimeout(timer);
      dialog?.removeEventListener('close', focus);
      document.removeEventListener('keydown', escape);
      if (document.activeElement === document.body && trialOrigin.current?.isConnected) trialOrigin.current.focus({ preventScroll:true });
    };
  }, [trial]);
  useEffect(() => cancelPreview, []);
  function commit(next: Selection, allowUndo = true) {
    try {
      const previous = saved;
      saveLayout(next);
      setUndo(allowUndo ? { previous, next } : undefined);
      setError('');
      return true;
    } catch {
      cancelPreview();
      setError('无法保存界面设置，已保留原组合。');
      return false;
    }
  }
  async function apply(entries: Layout[], name: string, trialOnly: boolean) {
    const previous = saved;
    const origin = document.activeElement;
    const changes = entries.map(entry => {
      const current = active(entry.slot)[0]?.name || '基础' + titles[entry.slot];
      return entry.mode === 'replace' ? '将「' + current + '」替换为「' + entry.name + '」' : '添加「' + entry.name + '」';
    });
    const reads = entries.filter(e => e.read);
    const first = entries[0];
    const single = first.mode === 'replace';
    const title = entries.length > 1 ? '试用这组布局？' : single ? '替换' + titles[first.slot] + '？'
      : first.read ? '允许读取' + readLabel(first) + '？' : '添加' + titles[first.slot] + '？';
    if (!await confirm({ title, detail: changes.join('，') + '，其他区域保持不变。' + reads.map(readDetail).join(''),
      confirm: trialOnly ? '试用 30 秒' : single ? '替换' : first.read ? '允许' : '添加', cancel: '取消' })) return;
    if (previous !== saved || preview || !available(entries)) {
      setError('布局或插件已变更，请重新选择。');
      return;
    }
    try {
      const next = composeLayout(saved, entries);
      if (trialOnly) {
        trialOrigin.current = origin instanceof HTMLElement ? origin : null;
        preview = { current: next, entries, name };
        setError('');
        notify();
      } else commit(next);
    } catch (cause) { setError((cause as Error).message); }
  }
  async function revert() {
    if (!undo || undo.next !== saved || preview) return;
    const previous = retainInstalled(undo.previous, new Map(choices.map(entry => [entry.provider, entry.revision])));
    if (previous !== undo.previous) {
      setError('原组合中有扩展已停用或变更，请重新选择。');
      return;
    }
    const grants = choices.filter(e => e.read && previous[e.slot]?.includes(identity(e)) && !active(e.slot).includes(e));
    if (grants.length && !await confirm({title:'重新允许读取工具名称？', detail:grants.map(readDetail).join(''), confirm:'允许并撤销',cancel:'取消'})) return;
    if (undo.next === saved && !preview && available(grants)) commit(undo.previous, false);
  }
  function move(ext: Layout, by: number) {
    const list = active(ext.slot), i = list.indexOf(ext);
    if (i < 0 || !list[i + by]) return;
    list.splice(i, 1); list.splice(i + by, 0, ext);
    commit({ ...saved, [ext.slot]: list.map(identity) });
  }
  return <div className="extension-options">
    {bundles.map(entries => <LayoutBundle key={entries[0].provider + entries[0].revision} entries={entries}
      active={active} disabled={testing} onPreview={chosen => void apply(chosen, entries[0].packageName, true)} />)}
    {undo?.next === saved && !testing && <div className="layout-undo">
      <button type="button" className="text-button" onClick={() => void revert()}>撤销上次布局变更</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {Object.entries(titles).map(([slot, title]) => {
      const enabled = active(slot);
      const entries = [...enabled, ...choices.filter(e => e.slot === slot && !enabled.includes(e))];
      if (!entries.length) return null;
      return <fieldset className="layout-slot" key={slot} data-slot={slot}>
        <legend>{title}</legend>
        {entries.map(ext => {
          const key = extensionKey(ext), i = enabled.indexOf(ext), checked = i >= 0;
          const disabled = testing || paused.has(instance(ext));
          return <div key={key} className="layout-choice">
            <label className="setting-row"><span><strong>{ext.name}</strong><small>{ext.description}</small></span>
              <input data-extension={key} type="checkbox" checked={checked} disabled={disabled} onChange={() => checked
                ? commit({ ...saved, [slot]: saved[slot].filter(id => id !== identity(ext)) })
                : void apply([ext], ext.name, false)}/>
            </label>
            {!checked && <button className="text-button" disabled={disabled} type="button" onClick={() => void apply([ext],ext.name,true)}>试用{ext.name}</button>}
            {checked && enabled.length > 1 && <div className="layout-order">
              <button type="button" disabled={testing||i===0} aria-label={'上移'+ext.name} onClick={()=>move(ext,-1)}>上移</button>
              <button type="button" disabled={testing||i===enabled.length-1} aria-label={'下移'+ext.name} onClick={()=>move(ext,1)}>下移</button>
            </div>}
          </div>;
        })}
        {enabled.length>0 && <button type="button" className="text-button" disabled={testing} onClick={()=>commit({...saved,[slot]:[]})}>恢复默认{title}</button>}
      </fieldset>;
    })}
    {trial && createPortal(<div className="layout-trial" role="status">正在试用{trial.name}，30 秒后恢复
      <button type="button" className="run-button" onClick={() => {
        if (trial === preview && available(trial.entries)) commit(trial.current);
        else cancelPreview();
      }}>应用</button>
      <button type="button" className="secondary-button" ref={trialCancel} onClick={cancelPreview}>取消</button>
    </div>, document.body)}
    <button type="button" className="secondary-button" disabled={testing} onClick={()=>{if(commit({},false))reset()}}>恢复默认界面</button>
  </div>;
}
export function ThemeVisibility() {
  const {themeAccess}=useOfficialPlugins();
  const options=themeAccess.filter(e=>'tokensVersion' in e && e.revision);
  const [selected,select]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const confirm=useConfirmation();
  const entry=options.find(e=>extensionKey(e)===selected) ?? options[0];
  if(!entry || !('tokensVersion' in entry) || !window.devkitPlugins)return null;
  const allowed=entry.sharedWith ?? [];
  return <details className="web-theme-access">
    <summary>访客可选的主题</summary>
    <p>只提供主题名称与配色。访客各自选择，升级主题后需重新开放。</p>
    <label>主题<select aria-label="管理访客主题" value={extensionKey(entry)} disabled={busy}
      onChange={e=>{select(e.target.value);setMessage('')}}>
      {options.map(e=><option key={extensionKey(e)} value={extensionKey(e)}>{themeLabel(e,options)}</option>)}
    </select></label>
    {Object.entries({portal:'共享网页',transfer:'独立快传页'}).map(([surface,title])=>{
      if(!entry.surfaces.includes(surface))return null;
      const checked=allowed.includes(surface);
      return <label key={surface}>{title}<input type="checkbox" data-visibility={surface} disabled={busy} checked={checked}
        onChange={async()=>{
          if(!checked && !await confirm({title:'允许访客选择该主题？',detail:'在'+title+'提供「'+entry.name+'」的名称与配色。不会改变访客的当前选择。',confirm:'允许',cancel:'取消'}))return;
          setBusy(true);
          try {
            await window.devkitPlugins!.request('share-theme',{id:entry.provider,entry:entry.localId ?? entry.id,revision:entry.revision!,
              surfaces:checked?allowed.filter(s=>s!==surface):[...allowed,surface]});
            setMessage(title+(checked?'已停止提供':'已开放')+entry.name);
          }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
        }}/></label>;
    })}
    {message && <small role="status">{message}</small>}
  </details>;
}
export function useThemeTrial(active:boolean) {
  const [trial,setTrial]=useState<import('./themes').ThemeTrial>('');
  useEffect(()=>{
    if (!active || !trial) {setTrial('');return;}
    const timeout=setTimeout(()=>setTrial(''),30000);
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape')setTrial('')};
    document.addEventListener('keydown',cancel);
    return ()=>{clearTimeout(timeout);document.removeEventListener('keydown',cancel)};
  },[trial,active]);
  return {trial,setTrial};
}
