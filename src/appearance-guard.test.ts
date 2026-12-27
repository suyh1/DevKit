import {afterEach, beforeEach, expect, it, vi} from 'vitest';

const key='devkit:appearance:boot';
const storage=new Map<string,string>();
let frames:(()=>void)[]=[];
beforeEach(()=>{
  vi.useFakeTimers();
  vi.resetModules();
  storage.clear();
  storage.set('draft','keep me');
  frames=[];
  vi.stubGlobal('localStorage',{
    getItem:(k:string)=>storage.get(k),
    setItem:(k:string,v:string)=>storage.set(k,v),
    removeItem:(k:string)=>storage.delete(k),
  });
  vi.stubGlobal('document',{documentElement:{dataset:{}}});
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setTimeout}));
  vi.stubGlobal('requestAnimationFrame',(fn:()=>void)=>frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame',(i:number)=>{frames[i-1]=()=>{}});
});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()});

it('recovers when a selected extension never paints and permits a clean retry',async()=>{
  const guard=await import('./appearance-guard');
  guard.watchAppearance(['Theme','Layout']);
  vi.advanceTimersByTime(5000);
  expect(JSON.parse(storage.get(key)!)).toMatchObject({stopped:true,names:['Theme','Layout']});
  guard.resumeAppearance();
  guard.watchAppearance(['Theme']);
  frames.at(-1)!();frames.at(-1)!();
  vi.advanceTimersByTime(5000);
  expect(storage.has(key)).toBe(false);
  expect(storage.get('draft')).toBe('keep me');
});

it('two interrupted starts suspend the combination without changing user data',async()=>{
  storage.set('devkit:preferences',JSON.stringify({themeStyle:'example'}));
  for (let i=1;i<=2;i++) {
    vi.resetModules();
    const guard=await import('./appearance-guard');
    guard.markAppearanceStartup();
    expect(JSON.parse(storage.get(key)!).attempts).toBe(i);
    vi.clearAllTimers();
  }
  vi.resetModules();
  const guard=await import('./appearance-guard');
  expect(guard.watchAppearance(['Example'])).toBeUndefined();
  guard.resumeAppearance();
  guard.watchAppearance(['Example']);
  window.dispatchEvent(new Event('pagehide'));
  expect(storage.has(key)).toBe(false);
  expect(storage.get('draft')).toBe('keep me');
});

it.each([
  ['{"theme":"dark"}',false,'dark'],
  ['{"theme":"light"}',true,'light'],
  ['{"theme":"system"}',true,'dark'],
  ['{"theme":"system"}',false,'light'],
  ['{"theme":"invalid"}',true,'dark'],
  ['{',false,'light'],
] as const)('applies %s on a system with dark=%s before any plugin paints',async(saved,system,expected)=>{
  storage.set('devkit:preferences',saved);
  vi.stubGlobal('matchMedia',()=>({matches:system}));
  const guard=await import('./appearance-guard');
  guard.markAppearanceStartup();
  expect(document.documentElement.dataset.theme).toBe(expected);
  expect(storage.get('devkit:preferences')).toBe(saved);
});

it('uses the original dark preference during recovery without retrying a suspended style',async()=>{
  storage.set('devkit:dark','true');
  storage.set(key,JSON.stringify({attempts:2,names:['Example']}));
  const guard=await import('./appearance-guard');
  guard.markAppearanceStartup();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(JSON.parse(storage.get(key)!)).toEqual({attempts:2,names:['Example']});
});
