// A boot is complete only after the browser has had a chance to paint twice.
// Keep recovery state separate from preferences, plugin grants and task data.
import { useSyncExternalStore } from 'react';

const key = 'devkit:appearance:boot';
type Attempt = { attempts:number; names:string[]; stopped?:boolean };
function read():Attempt | undefined {
  try {
    const data=JSON.parse(localStorage.getItem(key) || 'null');
    if(data && Number.isInteger(data.attempts) && data.attempts>0 &&
      Array.isArray(data.names) && data.names.every((n:unknown)=>typeof n==='string')) return data;
  } catch { /* Storage may be unavailable in a restricted session. */ }
}
function persist(state?:Attempt){
  try {
    if(state)localStorage.setItem(key,JSON.stringify(state));
    else localStorage.removeItem(key);
  } catch { /* The in-memory fallback still works. */ }
}
const previous=read();
let attempts=previous?.attempts ?? 0;
let stopped=previous && (previous.stopped || attempts>=2) ? previous.names : undefined;
let cancel=()=>{};
const subscribers=new Set<()=>void>();
const subscribe=(fn:()=>void)=>{subscribers.add(fn);return ()=>{subscribers.delete(fn)}};
export const useAppearanceFailure=()=>useSyncExternalStore(subscribe,()=>stopped,()=>undefined);
function notify(){ for(const fn of subscribers)fn(); }
export function suspendAppearance(names:string[]){
  cancel();
  stopped=names;
  persist({attempts:Math.max(1,attempts),names,stopped:true});
  notify();
}
export function resumeAppearance(){
  attempts=0;
  stopped=undefined;
  persist();
  notify();
}

export function readPreference(key:string):unknown {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
}

// The plugin snapshot may arrive after the first paint. Apply the base colors
// even in recovery mode, without activating an unvalidated extension.
export function markAppearanceStartup(){
  const prefs=readPreference('devkit:preferences') as {
    theme?:unknown; themePair?:{ light?:unknown; dark?:unknown }; themeStyle?:unknown;
  } | null;
  const mode=prefs?.theme ?? (!prefs && readPreference('devkit:dark')===true ? 'dark' : 'system');
  const dark=mode==='dark' || (mode!=='light' && typeof matchMedia!=='undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
  if(typeof document!=='undefined')document.documentElement.dataset.theme=dark?'dark':'light';
  if(stopped)return;
  try {
    const style=prefs?.themePair?.[dark?'dark':'light'] ?? prefs?.themeStyle;
    const layout=JSON.parse(localStorage.getItem('devkit:layout:1')||'{}');
    const ids=Object.values(layout).flat().filter((x):x is string=>typeof x==='string')
      .map(key=>key.split('|')[1]).filter(Boolean);
    if(typeof style==='string' && style!=='default')ids.unshift(style);
    if(!ids.length)return;
    persist({attempts:attempts+1,names:ids});
    window.addEventListener('pagehide',()=>{if(!stopped)persist()}, {once:true});
  } catch { /* Invalid preferences are handled by the app's normal validators. */ }
}

export function watchAppearance(names:string[]){
  cancel();
  if(stopped)return;
  if(!names.length){persist();attempts=0;return}
  persist({attempts:attempts+1,names});
  let frame=0;
  const timer=window.setTimeout(()=>suspendAppearance(names),5000);
  frame=requestAnimationFrame(()=>{
    frame=requestAnimationFrame(()=>{
      clearTimeout(timer);
      attempts=0;
      persist();
    });
  });
  // Ordinary close or reload before the first paint is not a renderer crash.
  const leave=()=>persist();
  window.addEventListener('pagehide',leave);
  return cancel=()=>{
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    window.removeEventListener('pagehide',leave);
  };
}
