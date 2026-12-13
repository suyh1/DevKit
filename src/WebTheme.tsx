import {useEffect,useRef,useState} from 'react';
import type {Extension} from './AppearanceExtensions';
import SegmentedControl from './SegmentedControl';
import {normalizeThemeStyle, themeStyles, syncThemes} from './themes';
import './web-theme.css';

type Mode='system'|'light'|'dark';
function get(key:string,fallback:string){
  try {return localStorage.getItem(key) || fallback} catch {return fallback}
}

export function WebTheme({surface,extensions}:{surface:'portal'|'transfer';extensions:Extension[]}) {
  const label=surface==='portal'?'共享页面':'快传页面';
  const key='devkit:'+surface+'-theme';
  const styleKey=key+'-style';
  const container=useRef<HTMLDivElement>(null);
  const [mode,setMode]=useState<Mode>(()=>{
    const value=get(key,'system');
    return value==='light'||value==='dark'?value:'system';
  });
  const [saved,setSaved]=useState(()=>get(styleKey,'default'));
  const [trial,setTrial]=useState('');
  const [error,setError]=useState('');
  const style=normalizeThemeStyle(trial||saved);
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)');
    const apply=()=>{document.documentElement.dataset.theme=mode==='system'?(media.matches?'dark':'light'):mode};
    apply();
    media.addEventListener('change',apply);
    return ()=>media.removeEventListener('change',apply);
  },[mode]);
  useEffect(()=>{
    document.documentElement.dataset.themeStyle=style;
    if(trial && style!==trial)setTrial('');
  },[style,extensions,trial]);
  useEffect(()=>{
    if(!trial)return;
    const close=()=>setTrial('');
    const menu=container.current?.closest('details');
    const toggle=()=>{if(!menu?.open)close()};
    const timer=setTimeout(close,30000);
    menu?.addEventListener('toggle',toggle);
    return ()=>{clearTimeout(timer);menu?.removeEventListener('toggle',toggle)};
  },[trial]);
  function write(name:string,value:string){
    try {localStorage.setItem(name,value);setError('');return true}
    catch {setError('浏览器无法保存外观，已保留原选择。');setTrial('');return false}
  }
  return <div className="web-theme" ref={container}>
    <label className="portal-theme">主题风格
      <select aria-label={label+'主题风格'} value={style} onChange={event=>setTrial(normalizeThemeStyle(event.target.value))}>
        {themeStyles.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
    <div className="choice-field portal-theme"><span>明暗主题</span>
      <SegmentedControl label={label+'主题'} value={mode} onChange={next=>{if(write(key,next))setMode(next)}}
        options={[{value:'system',label:'跟随系统'},{value:'light',label:'浅色主题'},{value:'dark',label:'深色主题'}]}/>
    </div>
    {trial && <div className="web-theme-actions" role="status"><small>试用中，30 秒后恢复</small>
      <button type="button" onClick={()=>setTrial('')}>取消试用</button>
      <button type="button" onClick={()=>{if(write(styleKey,style)){setSaved(style);setTrial('')}}}>应用主题</button>
    </div>}
    {error && <small role="alert">{error}</small>}
  </div>;
}

export function TransferAppearance(){
  const [extensions,setExtensions]=useState<Extension[]>([]);
  useEffect(()=>{
    const abort=new AbortController();
    let busy=false;
    async function refresh(){
      if(busy || abort.signal.aborted)return;
      busy=true;
      let items:Extension[]=[];
      try {
        const response=await fetch(new URL('api/transfer/themes',document.baseURI),{method:'POST',signal:abort.signal,cache:'no-store'});
        if(response.ok)items=await response.json();
      }catch { /* A closed link keeps the base theme accessible. */ }
      finally {busy=false}
      if(abort.signal.aborted)return;
      syncThemes(items);
      setExtensions(items);
    }
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},15000);
    window.addEventListener('focus',refresh);
    return ()=>{clearInterval(timer);abort.abort();window.removeEventListener('focus',refresh)};
  },[]);
  return <details className="transfer-appearance" onKeyDown={event=>{
    if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus()}
  }}>
    <summary>外观</summary>
    <WebTheme surface="transfer" extensions={extensions}/>
  </details>;
}
