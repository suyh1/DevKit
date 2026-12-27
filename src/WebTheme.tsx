import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {Extension} from './AppearanceExtensions';
import SegmentedControl from './SegmentedControl';
import {normalizeThemeStyle, themeStyles, syncThemes, themePair, selectTheme, useThemeMode, themeStyle, type ThemeTarget, type ThemeTrial} from './themes';
import './web-theme.css';
import { TrialCountdown, trialDuration } from './TrialCountdown';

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
  const pairKey=key+'-pair';
  const [target,setTarget]=useState<ThemeTarget>('both');
  const [saved,setSaved]=useState(()=>{
    let pair:unknown;
    try {pair=JSON.parse(get(pairKey,'null'))} catch { /* Ignore broken preferences. */ }
    return themePair({themeStyle:get(styleKey,'default'),themePair:pair});
  });
  const [trial,setTrial]=useState<ThemeTrial>('');
  const [error,setError]=useState('');
  const wasTrying = useRef(false);
  useLayoutEffect(() => {
    // Apply, cancel and expiry remove the trial buttons. Keep keyboard navigation
    // in this menu unless focus already moved elsewhere or the menu closed.
    if (wasTrying.current && !trial && document.activeElement === document.body &&
        container.current?.closest('details')?.open) {
      container.current.querySelector('select')?.focus({ preventScroll: true });
    }
    wasTrying.current = !!trial;
  }, [trial]);
  const current=useThemeMode(mode,trial);
  const pinned=themePair({themePair:saved});
  const pair=selectTheme(pinned,trial);
  useEffect(()=>{
    if(pinned.light===saved.light && pinned.dark===saved.dark)return;
    const next={light:pinned.light,dark:pinned.dark};
    try { localStorage.setItem(pairKey,JSON.stringify(next)) }
    catch {setError('浏览器无法保存外观，本次选择仅在当前窗口有效。')}
    setSaved(next);
  },[pinned.light,pinned.dark,pairKey,saved.light,saved.dark]);
  const style=normalizeThemeStyle(pair[current]);
  const selected=target==='both' && pair.light!==pair.dark ? '' : normalizeThemeStyle(pair[target==='both'?current:target]);
  useEffect(()=>{
    document.documentElement.dataset.theme=current;
    document.documentElement.dataset.themeStyle=style;
    if(trial && !themeStyle(trial.key))setTrial('');
  },[current,style,extensions,trial]);
  useEffect(()=>{
    if(!trial)return;
    const close=()=>setTrial('');
    const menu=container.current?.closest('details');
    const toggle=()=>{if(!menu?.open)close()};
    const timer=setTimeout(close,trialDuration);
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')close()};
    document.addEventListener('keydown',escape);
    menu?.addEventListener('toggle',toggle);
    return ()=>{clearTimeout(timer);menu?.removeEventListener('toggle',toggle);document.removeEventListener('keydown',escape)};
  },[trial]);
  function write(name:string,value:string){
    try {localStorage.setItem(name,value);setError('');return true}
    catch {setError('浏览器无法保存外观，已保留原选择。');setTrial('');return false}
  }
  const active = themeStyle(style) ?? themeStyles[0];
  return <div className="web-theme" ref={container}>
    <div className="visitor-theme-sample">
      <span aria-hidden>{active.colors.map((color, i) => <i key={i} style={{ backgroundColor: color }}/>)}</span>
      {trial ? '正在试用' : '当前主题'} · {active.name}
    </div>
    <small>只更改本浏览器的{label}外观，其他访客页面保持不变。</small>
    <label className="portal-theme">主题风格
      <select aria-label={label+'主题风格'} value={selected} onChange={event=>{
        const option=themeStyle(event.target.value);
        if(option)setTrial({target,key:option.key ?? option.id});
      }}>
        {!selected && <option value="" disabled>按明暗分别设置</option>}
        {themeStyles.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
    <label className="portal-theme">应用范围
      <select aria-label={label+'应用范围'} value={target} onChange={e=>{setTrial('');setTarget(e.target.value as ThemeTarget)}}>
        <option value="both">明暗都使用</option><option value="light">仅浅色</option><option value="dark">仅深色</option>
      </select>
    </label>
    <div className="choice-field portal-theme"><span>明暗主题</span>
      <SegmentedControl label={label+'主题'} value={mode} onChange={next=>{setTrial('');if(write(key,next))setMode(next)}}
        options={[{value:'system',label:'跟随系统'},{value:'light',label:'浅色主题'},{value:'dark',label:'深色主题'}]}/>
    </div>
    {trial && <div className="web-theme-actions" role="status"><small>试用中 · <TrialCountdown trial={trial}/></small>
      <button type="button" onClick={()=>setTrial('')}>取消试用</button>
      <button type="button" disabled={!themeStyle(trial.key)} onClick={()=>{
        if(!write(pairKey,JSON.stringify(pair)))return;
        try {localStorage.setItem(styleKey,normalizeThemeStyle(pair.light))}catch { /* The pair is already saved. */ }
        setSaved(pair);setTrial('');
      }}>应用主题</button>
    </div>}
    {error && <small role="alert">{error}</small>}
  </div>;
}

export function TransferAppearance(){
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const element = menu.current;
      if (element?.open && !event.composedPath().includes(element) &&
        !(event.target instanceof Element && event.target.closest('.select-menu'))) element.open = false;
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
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
  return <details ref={menu} className="transfer-appearance" onKeyDown={event=>{
    if (event.key === 'Escape' && !(event.target instanceof HTMLOptionElement) && event.currentTarget.open) {
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary>外观</summary>
    <WebTheme surface="transfer" extensions={extensions}/>
  </details>;
}
