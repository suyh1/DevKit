import { useEffect, useState, useSyncExternalStore } from 'react';
import { useOfficialPlugins } from './official-plugins';
import { useConfirmation } from './Confirmation';

export type Palette = Record<string,string> & {bg:string;surface:string;accent:string;line:string;text:string};
export type Extension = { id:string; provider:string; name:string; surfaces:string[]; description:string } & (
  {light:Palette;dark:Palette;tokensVersion:1} |
  {slot:string;layout:{component:'sidebar'|'recent';limit?:number};mode:'replace'|'append'}
);
type Selection = {navigation?:string; widgets:string[]};
const storage='devkit:ui-extensions';
let saved: Selection={widgets:[]};
try {
  const value=JSON.parse(localStorage.getItem(storage) || 'null');
  if (Array.isArray(value?.widgets) && value.widgets.every((s:unknown)=>typeof s==='string')) saved=value;
} catch { /* Missing or damaged preferences use the default layout. */ }
const subscribers=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{ subscribers.add(listener); return ()=>{ subscribers.delete(listener); }; };
const selection=()=>saved;
export const extensionKey=(e:Extension)=>e.provider+'/'+e.id;
export function useLayout() {
  const {extensions}=useOfficialPlugins();
  const current=useSyncExternalStore(subscribe,selection,selection);
  const choices=extensions.filter(e=>'layout' in e && e.surfaces.includes('desktop'));
  return {current,choices,
    sidebar:choices.some(e=>'layout' in e && e.layout.component==='sidebar' && extensionKey(e)===current.navigation),
    widgets:current.widgets.flatMap(key=>choices.filter(e=>'layout' in e && e.layout.component==='recent' && extensionKey(e)===key))};
}
export function LayoutSettings({reset}:{reset:()=>void}) {
  const {choices,current}=useLayout();
  const confirm=useConfirmation();
  const [error,setError]=useState('');
  function commit(next:Selection) {
    try {
      localStorage.setItem(storage,JSON.stringify(next));
      saved=next;
      subscribers.forEach(fn=>fn());
      setError('');
      return true;
    } catch { setError('无法保存界面设置，已保留原组合。');return false; }
  }
  return <div className="extension-options">
    {choices.map(ext=>{
      if(!('layout' in ext)) return null;
      const key=extensionKey(ext),single=ext.mode==='replace';
      const checked=single?current.navigation===key:current.widgets.includes(key);
      return <label className="setting-row" key={key}>
        <span><strong>{ext.name}</strong><small>{ext.description}</small></span>
        <input data-extension={key} type="checkbox" checked={checked} onChange={async()=>{
          if(!checked && !await confirm({
            title:single?'替换导航？':'允许读取最近使用的工具？',
            detail:single?'将'+(choices.find(e=>extensionKey(e)===current.navigation)?.name ?? '基础导航')+'替换为'+ext.name+'，其他设置保持不变。':'仅在本机总览显示当前可访问的最近工具名称。关闭组件即可撤销。',
            confirm:single?'替换':'允许',cancel:'取消'})) return;
          if (single) commit({...saved,navigation:checked?undefined:key});
          else commit({...saved,widgets:checked?saved.widgets.filter(k=>k!==key):[...saved.widgets,key]});
        }}/>
      </label>;
    })}
    <button type="button" className="secondary-button" onClick={()=>{if(commit({widgets:[]}))reset()}}>恢复默认界面</button>
    {error && <p role="alert">{error}</p>}
  </div>;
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
