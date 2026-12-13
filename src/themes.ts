import type { Extension,Palette } from './AppearanceExtensions';
type Style = { id:string; name:string; description:string; tag:string; colors:string[]; preview:{light:Palette;dark:Palette} };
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
function materialVariables(t: Palette) {
  const rules:string[]=[];
  for(const key of ['panel-radius','control-radius','work-panel-radius']) {
    if(/^(?:[0-9]|1[0-9]|2[0-4])px$/.test(t[key])) rules.push('--'+key+':'+t[key]);
  }
  switch(t.finish) {
    case 'flat': rules.push('--panel-shadow:none');break;
    case 'outline': rules.push('--panel-shadow:3px 3px 0 var(--line)','--panel-stroke:2px');break;
    case 'raised': rules.push('--panel-shadow:0 6px 20px color-mix(in srgb,var(--text) 10%,transparent)');break;
    case 'translucent': rules.push('--panel-filter:blur(24px) saturate(145%)','--panel-color:color-mix(in srgb,var(--surface) 78%,transparent)',
      '--app-background:radial-gradient(ellipse at 10% 4%,var(--tint),transparent 65%),var(--bg)');break;
    case 'blend': rules.push('--hero-image:linear-gradient(122deg,var(--tint),var(--surface) 60%,var(--soft))',
      '--app-background:linear-gradient(135deg,var(--bg),var(--soft),var(--tint))');break;
    case 'double': rules.push('--hero-border:3px double var(--line)');break;
  }
  if(t.heading==='serif') rules.push('--heading-font:Georgia,"Songti SC",SimSun,serif','--heading-spacing:.02em');
  if(t.heading==='compact') rules.push('--heading-spacing:-.02em');
  return rules;
}
export function syncThemes(extensions: Extension[]) {
  const items:Style[]=[];
  const rules:string[]=[];
  for(const entry of extensions) {
    if(!('tokensVersion' in entry) || entry.id==='default' || !/^[a-z][a-z0-9-]*$/.test(entry.id)) continue;
    const {id,name,description,light,dark}=entry;
    items.push({id,name,description,tag:'插件',colors:[light.bg,light.accent,dark.bg],preview:{light,dark}});
    for(const [mode,tokens] of Object.entries({light,dark})) {
      const pairs=Object.entries(tokens).filter(([k,v])=>/^[a-z-]+$/.test(k)&&/^#[a-f0-9]{6}$/i.test(v));
      rules.push(':root[data-theme-style="'+id+'"][data-theme="'+mode+'"]{'+pairs.map(([k,v])=>'--'+k+':'+v).concat(materialVariables(tokens)).join(';')+'}');
    }
  }
  themeStyles.splice(0,themeStyles.length,...base,...items);
  if(typeof document==='undefined' || !document.head) return;
  document.getElementById('installed-theme-tokens')?.remove();
  if(!rules.length)return;
  const style=document.createElement('style');
  style.id='installed-theme-tokens';
  style.textContent=rules.join('\n');
  document.head.append(style);
}
export function normalizeThemeStyle(value: unknown): ThemeStyle {
  return themeStyles.find(style => style.id === value)?.id ?? 'default';
}
