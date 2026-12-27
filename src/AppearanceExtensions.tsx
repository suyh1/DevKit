import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { watchLayoutMounts } from './layout-mounts';
import { useAppearanceFailure } from './appearance-guard';
import { officialPluginStore, useOfficialPlugins } from './official-plugins';
import { useConfirmation } from './Confirmation';
import LayoutPreview from './LayoutPreview';
import { LayoutBundle } from './LayoutBundle';
import { TrialCountdown, trialDuration } from './TrialCountdown';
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

function LayoutChoice({ entry, enabled, disabled, onTrial, onToggle, onMove }: {
  entry: Layout; enabled: Layout[]; disabled: boolean;
  onTrial: () => void; onToggle: (checked: boolean) => void; onMove: (by: number) => void;
}) {
  const id = useId();
  const index = enabled.indexOf(entry);
  const checked = index >= 0;
  return <div className="layout-choice" data-read={entry.read} data-mode={entry.mode}>
    <label htmlFor={id}>{entry.name}</label>
    <small id={id + '-description'}>{entry.description}</small>
    <div className="layout-controls">
      {!checked && <button className="text-button" disabled={disabled} type="button"
        aria-label={'试用' + entry.name} onClick={onTrial}>试用</button>}
      {checked && enabled.length > 1 && <div className="layout-order">
        <button type="button" disabled={disabled || index === 0} aria-label={'上移' + entry.name} onClick={() => onMove(-1)}>上移</button>
        <button type="button" disabled={disabled || index === enabled.length - 1} aria-label={'下移' + entry.name} onClick={() => onMove(1)}>下移</button>
      </div>}
      <input id={id} aria-describedby={id + '-description'} className="liquid-toggle" role="switch"
        data-extension={extensionKey(entry)} type="checkbox" checked={checked} disabled={disabled}
        onChange={event => onToggle(event.target.checked)} />
    </div>
  </div>;
}

export type ShowLayout = (page: 'launch' | 'library' | 'settings') => void;

export function LayoutSettings({ reset, onShow }: { reset: () => void; onShow?: ShowLayout }) {
  const { choices, active, trial, frame, navigation } = useLayout();
  const [visiting, setVisiting] = useState(false);
  const showLibrary = trial?.entries.some(entry => entry.slot === 'tool.card');
  const visit = useRef<ShowLayout | undefined>(undefined);
  const trialOrigin = useRef<HTMLElement | null>(null);
  const restoreOnReturn = useRef(false);
  const trialCancel = useRef<HTMLButtonElement | null>(null);
  const confirm = useConfirmation();
  const [error, setError] = useState('');
  const [undo, setUndo] = useState<{ previous:Selection; next:Selection }>();
  const testing = !!trial;
  useLayoutEffect(() => {
    if (!restoreOnReturn.current || visiting || testing) return;
    restoreOnReturn.current = false;
    // Wait for React to remove inert from the settings pane before restoring focus.
    const origin = trialOrigin.current;
    if (origin?.isConnected && !origin.closest('[inert],[hidden]')) origin.focus();
  }, [visiting, testing]);
  const groups = new Map<string, Layout[]>();
  for (const entry of choices) {
    if (!groups.has(entry.provider)) groups.set(entry.provider, []);
    groups.get(entry.provider)!.push(entry);
  }
  const bundles = [...groups.values()].filter(group => new Set(group.map(e => e.slot)).size > 1);
  useEffect(() => {
    if (!trial) {
      if (visit.current) {
        restoreOnReturn.current = true;
        visit.current('settings');
        visit.current = undefined;
        setVisiting(false);
      }
      if (preview) {
        cancelPreview();
        setError('试用的扩展已变更，已保留原组合。');
      }
      return;
    }
    const timer = setTimeout(cancelPreview, trialDuration);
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
      return <li key={entry.key}>
        <strong>{titles[entry.slot]}</strong>
        <span>{entry.mode === 'replace' ? <>{current} → {entry.name}</> : '新增 · ' + entry.name}</span>
      </li>;
    });
    const reads = entries.filter(e => e.read);
    const first = entries[0];
    const single = first.mode === 'replace';
    const title = entries.length > 1 ? '试用这组布局？' : single ? '替换' + titles[first.slot] + '？'
      : first.read ? '允许读取' + readLabel(first) + '？' : '添加' + titles[first.slot] + '？';
    if (!await confirm({ title, detail: <div className="layout-changes">
      <ul>{changes}</ul>
      {trialOnly && entries.length === 1 && <LayoutPreview entry={first} frame={frame} navigation={navigation} />}
      <p>其他区域保持不变。</p>
      {reads.map(entry => <p key={entry.key}>{readDetail(entry)}</p>)}
      {trialOnly && <p>30 秒后自动恢复，也可以提前取消试用。</p>}
    </div>,
      primary: true, confirm: trialOnly ? '试用 30 秒' : single ? '替换' : first.read ? '允许' : '添加', cancel: '取消' })) return;
    if (previous !== saved || preview || !available(entries)) {
      setError('布局或插件已变更，请重新选择。');
      return;
    }
    try {
      const next = composeLayout(saved, entries);
      if (trialOnly) {
        // The trial replaces the row's preview button. Its switch stays mounted.
        trialOrigin.current = origin instanceof HTMLElement ? origin.closest('.layout-choice')?.querySelector('input') ?? origin : null;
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
    if (grants.length && !await confirm({title:'重新允许读取工具名称？', detail:<>{grants.map(entry =>
      <p key={entry.key}><strong>{titles[entry.slot]} · {entry.name}</strong><br/>{readDetail(entry)}</p>)}</>, primary:true,confirm:'允许并撤销',cancel:'取消'})) return;
    if (undo.next === saved && !preview && available(grants)) commit(undo.previous, false);
  }
  function move(ext: Layout, by: number) {
    const list = active(ext.slot), i = list.indexOf(ext);
    if (i < 0 || !list[i + by]) return;
    list.splice(i, 1); list.splice(i + by, 0, ext);
    commit({ ...saved, [ext.slot]: list.map(identity) });
  }
  const slots = Object.entries(titles).filter(([slot]) => choices.some(e => e.slot === slot));
  const enabledSlots = slots.flatMap(([slot, title]) => active(slot).map(item => title + ' · ' + item.name));
  const count = enabledSlots.length;
  return <div className="extension-options">
    {slots.length > 0 && <details className="layout-settings workbench-disclosure appearance-disclosure">
      <summary>
        <strong>界面布局</strong>
        <span className="layout-areas">{count ? enabledSlots.join('、') : slots.map(([, title]) => title).join('、')}</span>
        <span>{testing ? '正在试用' : count ? '已启用 ' + count + ' 项' : '默认布局'}</span>
      </summary>
      <p className="layout-reset-help">可单独关闭一个组件或恢复某个区域。恢复主题和布局会清除各区域的组件选择与读取授权，保留明暗模式和界面密度。</p>
      {bundles.map(entries => <LayoutBundle key={entries[0].provider + entries[0].revision} entries={entries}
        active={active} disabled={testing} onPreview={chosen => void apply(chosen, entries[0].packageName, true)} />)}
      <div className="layout-list">
        {slots.map(([slot, title]) => {
          const enabled = active(slot);
          const entries = [...enabled, ...choices.filter(e => e.slot === slot && !enabled.includes(e))];
          return <div role="group" aria-label={title} className="layout-slot" key={slot} data-slot={slot}>
            <div className="layout-area">
              <strong>{title}</strong>
              {enabled.length > 0 && <button type="button" className="text-button" aria-label={'恢复默认' + title}
                disabled={testing} onClick={() => commit({ ...saved, [slot]: [] })}>恢复默认</button>}
            </div>
            <div>
              {entries.map(ext => <LayoutChoice key={extensionKey(ext)} entry={ext} enabled={enabled}
                disabled={testing || paused.has(instance(ext))} onMove={by => move(ext, by)}
                onTrial={() => void apply([ext], ext.name, true)}
                onToggle={checked => checked ? void apply([ext], ext.name, false)
                  : commit({ ...saved, [slot]: saved[slot].filter(id => id !== identity(ext)) })} />)}
            </div>
          </div>;
        })}
      </div>
    </details>}
    {error && <p role="alert">{error}</p>}
    {undo?.next === saved && !testing && <div className="layout-undo">
      <button type="button" className="text-button" onClick={() => void revert()}>撤销上次布局变更</button>
    </div>}
    {trial && createPortal(<div className="layout-trial" role="status"><span>正在试用{trial.name} · <TrialCountdown trial={trial}/></span>
      {onShow && <button className="text-button" type="button" onClick={() => {
        visit.current = visiting ? undefined : onShow;
        onShow(visiting ? 'settings' : showLibrary ? 'library' : 'launch');
        setVisiting(!visiting);
      }}>{visiting ? '返回设置' : showLibrary ? '查看工具库' : '查看总览'}</button>}
      <button type="button" className="run-button" onClick={() => {
        if (trial === preview && available(trial.entries)) commit(trial.current);
        else cancelPreview();
      }}>应用</button>
      <button type="button" className="secondary-button" ref={trialCancel} onClick={cancelPreview}>取消</button>
    </div>, document.body)}
    <button type="button" className="text-button" disabled={testing} onClick={() => { if (commit({},false)) reset(); }}>
      恢复默认主题与布局
    </button>
  </div>;
}
export function useThemeTrial(active:boolean) {
  const [trial,setTrial]=useState<import('./themes').ThemeTrial>('');
  useEffect(()=>{
    if (!active || !trial) {setTrial('');return;}
    const timeout=setTimeout(()=>setTrial(''),trialDuration);
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape')setTrial('')};
    document.addEventListener('keydown',cancel);
    return ()=>{clearTimeout(timeout);document.removeEventListener('keydown',cancel)};
  },[trial,active]);
  return {trial,setTrial};
}
