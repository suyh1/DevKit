import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAppearanceFailure } from './appearance-guard';
import { useOfficialPlugins } from './official-plugins';
import { useConfirmation } from './Confirmation';

export type Palette = Record<string,string> & {bg:string;surface:string;accent:string;line:string;text:string};
type Surface = { id:string; provider:string; name:string; surfaces:string[]; description:string };
type Layout = Surface & {
  slot:string; publisher:string; revision:string; read?:'history'|'favorites';
  layout:{component:string;variant:string;limit?:number;children:string[]};mode:'replace'|'append'
};
export type Extension = Layout | (Surface & {light:Palette;dark:Palette;tokensVersion:1;revision?:string;sharedWith?:string[]});
const titles:Record<string,string>={
  'shell.layout':'主框架','shell.navigation':'导航','overview.layout':'总览布局',
  'overview.widgets':'总览组件','tool.card':'工具卡片','shell.status':'状态栏',
};
const storage='devkit:layout:1';
type Selection = Record<string,string[]>;
function restore():Selection {
  try {
    const record=JSON.parse(localStorage.getItem(storage) || '{}');
    return Object.fromEntries(Object.entries(record).filter((pair):pair is [string,string[]]=>{
      const [key,value]=pair;
      return Object.hasOwn(titles,key) && Array.isArray(value) && value.length<=128 && value.every(s=>typeof s==='string');
    }));
  } catch {return {}}
}
let saved=restore(), preview:Selection|undefined;
const subscribers=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{ subscribers.add(listener); return ()=>{ subscribers.delete(listener); }; };
const selection=()=>preview ?? saved;
function notify(){ subscribers.forEach(fn=>fn()); }
export const extensionKey=(e:Extension)=>e.provider+'/'+e.id;
// Reading user data requires fresh consent if the signed payload changes.
const identity=(e:Layout)=>[e.publisher,extensionKey(e),e.slot,e.read,e.read?e.revision:''].join('|');
export function resolveLayout(extensions:Extension[],current:Selection) {
  const choices=extensions.filter((e):e is Layout=>'layout' in e && e.surfaces.includes('desktop') && Object.hasOwn(titles,e.slot));
  const index=new Map(choices.map(item=>[identity(item),item]));
  const active=(slot:string)=>[...new Set(current[slot])].flatMap(key=>{
    const found=index.get(key);
    return found?.slot===slot?[found]:[];
  });
  const variant=(slot:string)=>active(slot)[0]?.layout.variant;
  return {current,choices,active,frame:variant('shell.layout'),navigation:variant('shell.navigation'),
    overview:variant('overview.layout'),card:variant('tool.card'),widgets:active('overview.widgets'),status:active('shell.status')};
}
export function useLayout() {
  const {extensions}=useOfficialPlugins();
  const current=useSyncExternalStore(subscribe,selection,selection);
  return resolveLayout(extensions,useAppearanceFailure()?{}:current);
}
export function disableLayout(){
  localStorage.removeItem(storage);
  saved={};preview=undefined;notify();
}
function cancelPreview(){ if(preview){preview=undefined;notify()} }
export function LayoutSettings({reset}:{reset:()=>void}) {
  const {choices,active,current}=useLayout();
  const confirm=useConfirmation();
  const [error,setError]=useState('');
  const [undo,setUndo]=useState<Selection>();
  const [trial,setTrial]=useState('');
  const testing=!!trial && !!preview;
  useEffect(()=>{
    if(!trial)return;
    const stop=()=>{cancelPreview();setTrial('')};
    const timer=setTimeout(stop,30000);
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')stop()};
    document.addEventListener('keydown',escape);
    return ()=>{clearTimeout(timer);document.removeEventListener('keydown',escape);cancelPreview()};
  },[trial]);
  function commit(next:Selection, allowUndo=true) {
    try {
      localStorage.setItem(storage,JSON.stringify(next));
      setUndo(allowUndo?saved:undefined);
      saved=next; preview=undefined; setTrial(''); notify();
      setError('');
      return true;
    } catch { cancelPreview();setTrial('');setError('无法保存界面设置，已保留原组合。');return false; }
  }
  async function toggle(ext:Layout, trialOnly=false) {
    const {slot,read}=ext, single=ext.mode==='replace';
    const entries=active(slot), selected=entries.includes(ext);
    const before=entries[0]?.name || '基础'+titles[slot];
    const data=read==='history'?'最近使用的工具':read==='favorites'?'收藏的工具':'';
    const previous=saved;
    if(!selected && !await confirm({
      title:single?'替换'+titles[slot]+'？':data?'允许读取'+data+'？':'添加'+titles[slot]+'？',
      detail:single?'将「'+before+'」替换为「'+ext.name+'」，其他区域保持不变。':data?
        '仅在本机显示最多 '+ext.layout.limit+' 个可用的'+data+'名称。关闭组件即可撤销授权。':ext.description,
      confirm:trialOnly?'试用 30 秒':single?'替换':data?'允许':'添加',cancel:'取消'}))return;
    if(previous!==saved || preview)return;
    const list=selected?entries.filter(e=>e!==ext):single?[ext]:[...entries,ext];
    const next={...saved,[slot]:list.map(identity)};
    if(trialOnly){preview=next;setTrial(ext.name);notify()}else commit(next);
  }
  function move(ext:Layout,by:number) {
    const list=active(ext.slot), i=list.indexOf(ext);
    if(i<0 || !list[i+by])return;
    list.splice(i,1);list.splice(i+by,0,ext);
    commit({...saved,[ext.slot]:list.map(identity)});
  }
  return <div className="extension-options">
    {Object.entries(titles).map(([slot,title])=>{
      const enabled=active(slot);
      const entries=[...enabled,...choices.filter(e=>e.slot===slot && !enabled.includes(e))];
      if(!entries.length)return null;
      return <fieldset className="layout-slot" key={slot} data-slot={slot}>
        <legend>{title}</legend>
        {entries.map(ext=>{
          const key=extensionKey(ext), i=enabled.indexOf(ext), checked=i>=0;
          return <div key={key} className="layout-choice">
            <label className="setting-row"><span><strong>{ext.name}</strong><small>{ext.description}</small></span>
              <input data-extension={key} type="checkbox" checked={checked} disabled={testing} onChange={()=>void toggle(ext)}/>
            </label>
            {!checked && <button className="text-button" disabled={testing} type="button" onClick={()=>void toggle(ext,true)}>试用{ext.name}</button>}
            {checked && enabled.length>1 && <div className="layout-order">
              <button type="button" disabled={testing||i===0} aria-label={'上移'+ext.name} onClick={()=>move(ext,-1)}>上移</button>
              <button type="button" disabled={testing||i===enabled.length-1} aria-label={'下移'+ext.name} onClick={()=>move(ext,1)}>下移</button>
            </div>}
          </div>;
        })}
        {enabled.length>0 && <button type="button" className="text-button" disabled={testing} onClick={()=>commit({...saved,[slot]:[]})}>恢复默认{title}</button>}
      </fieldset>;
    })}
    {testing && <div className="layout-trial" role="status">正在试用{trial}，30 秒后恢复
      <button type="button" className="run-button" onClick={()=>commit(current)}>应用</button>
      <button type="button" className="secondary-button" onClick={()=>{cancelPreview();setTrial('')}}>取消</button>
    </div>}
    <button type="button" className="secondary-button" onClick={()=>{if(commit({},false))reset()}}>恢复默认界面</button>
    {undo && !testing && <button type="button" className="text-button" onClick={()=>commit(undo,false)}>撤销上次布局变更</button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
export function ThemeVisibility() {
  const {extensions}=useOfficialPlugins();
  const options=extensions.filter(e=>'tokensVersion' in e && e.revision && e.surfaces.some(s=>s!=='desktop'));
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
      {options.map(e=><option key={extensionKey(e)} value={extensionKey(e)}>{e.name}</option>)}
    </select></label>
    {Object.entries({portal:'共享网页',transfer:'独立快传页'}).map(([surface,title])=>{
      if(!entry.surfaces.includes(surface))return null;
      const checked=allowed.includes(surface);
      return <label key={surface}>{title}<input type="checkbox" data-visibility={surface} disabled={busy} checked={checked}
        onChange={async()=>{
          if(!checked && !await confirm({title:'允许访客选择该主题？',detail:'在'+title+'提供「'+entry.name+'」的名称与配色。不会改变访客的当前选择。',confirm:'允许',cancel:'取消'}))return;
          setBusy(true);
          try {
            await window.devkitPlugins!.request('share-theme',{id:entry.provider,entry:entry.id,revision:entry.revision!,
              surfaces:checked?allowed.filter(s=>s!==surface):[...allowed,surface]});
            setMessage(title+(checked?'已停止提供':'已开放')+entry.name);
          }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
        }}/></label>;
    })}
    {message && <small role="status">{message}</small>}
  </details>;
}
export function useThemeTrial(active:boolean) {
  const [trial,setTrial]=useState('');
  useEffect(()=>{
    if (!active || !trial) {setTrial('');return;}
    const timeout=setTimeout(()=>setTrial(''),30000);
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape')setTrial('')};
    document.addEventListener('keydown',cancel);
    return ()=>{clearTimeout(timeout);document.removeEventListener('keydown',cancel)};
  },[trial,active]);
  return {trial,setTrial};
}
