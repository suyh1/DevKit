import { isEntryKey } from '../shared/workspace-plugins.mjs';
import { useSyncExternalStore } from 'react';
import type { Extension,Palette } from './AppearanceExtensions';
type Style = { id:string; key?:string; name:string; description:string; tag:string; colors:string[]; preview:{light:Palette;dark:Palette} };
const base:Style[] = [
  {
    id: 'default',
    name: '默认主题',
    tag: '标准',
    description: '雾蓝底色、深灰蓝与清晰的选中态',
    colors: ['#f3f5f7', '#20599a', '#161c24'],
    preview: {
      light: { bg: '#f3f5f7', surface: '#ffffff', accent: '#20599a', line: '#ccd4dc', text: '#192536' },
      dark: { bg: '#161c24', surface: '#1e2733', accent: '#9cc7ff', line: '#455363', text: '#ecf1f6' },
    },
  },

];
export const themeStyles=base.slice();

export type ThemeStyle = typeof themeStyles[number]['id'];
function materialVariables(t: Palette, dark: Palette) {
  const rules: string[] = [];
  for (const key of ['panel-radius', 'control-radius', 'work-panel-radius']) {
    if (/^(?:[0-9]|1[0-9]|2[0-4])px$/.test(t[key])) rules.push('--' + key + ':' + t[key]);
  }
  // A dark draft preview needs its own backdrop and matching syntax colors
  // even when the rest of the workbench is using the light palette.
  for (const key of ['surface', 'text', 'muted', 'syntax-key', 'syntax-number', 'syntax-string']) {
    if (/^#[a-f0-9]{6}$/i.test(dark[key])) rules.push('--draft-' + key + ':' + dark[key]);
  }
  switch (t.finish) {
    case 'flat':
      rules.push('--shadow:none', '--shadow-hover:none', '--tool-icon-bg:transparent');
      break;
    case 'outline':
      rules.push('--hero-border:2px solid var(--line)', '--hero-shadow:3px 3px var(--line)',
        '--layer-shadow:var(--hero-shadow)');
      break;
    case 'raised':
      rules.push('--layer-shadow:0 6px 20px color-mix(in srgb,var(--text) 14%,transparent)');
      break;
    case 'translucent':
      rules.push('--panel-filter:blur(20px) saturate(125%)',
        '--navigation-color:color-mix(in srgb,var(--surface) 91%,transparent)',
        '--layer-color:color-mix(in srgb,var(--surface-raised) 94%,transparent)',
        '--navigation-line:var(--line-strong)',
        '--app-background:radial-gradient(ellipse at 10% 4%,var(--tint),transparent 65%),var(--bg)');
      break;
    case 'blend':
      rules.push('--app-background:linear-gradient(135deg,var(--bg),var(--soft),var(--tint))');
      break;
    case 'double':
      rules.push('--hero-border:3px double var(--line-strong)');
      break;
  }
  if (t.heading === 'system' && (t.finish === 'plain' || t.finish === 'translucent')) {
    rules.push('--intake-flow:stacked');
  }
  if (t.heading === 'serif') {
    rules.push('--heading-font:Georgia,"Songti SC","Noto Serif CJK SC",SimSun,serif',
      '--heading-color:var(--accent)');
  }
  if (t.heading === 'compact') {
    rules.push('--heading-stretch:semi-condensed', '--input-marker:inset 3px 0 var(--accent)');
  }
  return rules;
}
export function themeLabel(entry:Extension,all:Extension[]) {
  const repeated=all.some(e=>e!==entry && 'tokensVersion' in e && e.name===entry.name);
  return repeated ? entry.name+' · '+(entry.provider || entry.key?.split('/')[1] || entry.id) : entry.name;
}
export function syncThemes(extensions: Extension[]) {
  const items:Style[]=[];
  const rules:string[]=[];
  for(const entry of extensions) {
    if(!('tokensVersion' in entry) || entry.id==='default' || !validStyle(entry.id) || (entry.key && !isEntryKey(entry.key,'themes'))) continue;
    const {id,description,light,dark}=entry;
    const name=themeLabel(entry,extensions);
    items.push({id,key:entry.key,name,description,tag:'插件',colors:[light.bg,light.accent,dark.bg],preview:{light,dark}});
    for(const [mode,tokens] of Object.entries({light,dark})) {
      const pairs=Object.entries(tokens).filter(([k,v])=>/^[a-z-]+$/.test(k)&&/^#[a-f0-9]{6}$/i.test(v));
      rules.push(':root[data-theme-style="'+id+'"][data-theme="'+mode+'"]{'+pairs.map(([k,v])=>'--'+k+':'+v).concat(materialVariables(tokens, dark)).join(';')+'}');
    }
  }
  themeStyles.splice(0,themeStyles.length,...base,...items);
  if(typeof document==='undefined' || !document.head) return;
  const previous=document.getElementById('installed-theme-tokens');
  const css=rules.join('\n');
  if(previous?.textContent===css)return;
  previous?.remove();
  if(!rules.length)return;
  const style=document.createElement('style');
  style.id='installed-theme-tokens';
  style.textContent=css;
  document.head.append(style);
}
export function normalizeThemeStyle(value: unknown): ThemeStyle {
  return themeStyle(value)?.id ?? 'default';
}

export type ThemeMode='light'|'dark';
export type ThemeTarget='both'|ThemeMode;
export type ThemePair=Record<ThemeMode,string>;
export type ThemeTrial=''|{target:ThemeTarget;key:string;fromStore?:boolean};
type Choice={themeStyle?:unknown;themePair?:unknown};
function validStyle(value:unknown):value is string {
  return typeof value==='string' && (isEntryKey(value,'themes') || /^[a-z][a-z0-9-]{0,63}$/.test(value));
}
export function themeStyle(id:unknown) {
  return validStyle(id) ? themeStyles.find(style=>style.id===id || style.key===id) : undefined;
}
// Keep an unavailable choice as data. Only authorized, currently loaded tokens
// can be applied. Local names from earlier settings resolve when unambiguous.
export function themePair({themeStyle:legacy,themePair:pair}:Choice):ThemePair {
  const choose=(mode:ThemeMode)=>{
    const id=pair && typeof pair==='object' ? (pair as Record<string,unknown>)[mode] : legacy;
    return validStyle(id) ? themeStyle(id)?.key ?? id : 'default';
  };
  return {light:choose('light'),dark:choose('dark')};
}
export function selectTheme(pair:ThemePair,trial:ThemeTrial) {
  if(!trial || !themeStyle(trial.key))return pair;
  const key=themeStyle(trial.key)?.key ?? trial.key;
  return trial.target==='both' ? {light:key,dark:key} : {...pair,[trial.target]:key};
}
export function themePreferences(value:Choice) {
  const pair=themePair(value);
  return {themeStyle:normalizeThemeStyle(pair.light),themePair:
    pair.light==='default' && pair.dark==='default' ? undefined : pair};
}
const systemDark=()=>typeof matchMedia!=='undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
function followSystem(notify:()=>void) {
  const media=typeof matchMedia==='undefined' ? undefined : matchMedia('(prefers-color-scheme: dark)');
  media?.addEventListener('change',notify);
  return ()=>media?.removeEventListener('change',notify);
}
export function useThemeMode(mode:ThemeMode|'system',trial?:ThemeTrial):ThemeMode {
  const dark=useSyncExternalStore(followSystem,systemDark,()=>false);
  if(trial && trial.target!=='both' && themeStyle(trial.key)) return trial.target;
  return mode==='system' ? dark?'dark':'light' : mode;
}
