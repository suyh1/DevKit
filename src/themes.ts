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
  {
    id: 'minimal',
    name: '极简扁平',
    tag: '极简',
    description: '纯粹黑白灰、零阴影与利落边线',
    colors: ['#fafafa', '#27272a', '#111113'],
    preview: {
      light: { bg: '#fafafa', surface: '#ffffff', accent: '#27272a', line: '#d8d8de', text: '#18181b' },
      dark: { bg: '#111113', surface: '#19191c', accent: '#e4e4e7', line: '#303036', text: '#f4f4f5' },
    },
  },
  {
    id: 'organic',
    name: '自然有机',
    tag: '温润',
    description: '暖米林纸、森林青绿与舒缓大圆角',
    colors: ['#f4f2e8', '#2f6842', '#131b16'],
    preview: {
      light: { bg: '#f4f2e8', surface: '#fffef9', accent: '#2f6842', line: '#d1d8c5', text: '#233629' },
      dark: { bg: '#131b16', surface: '#1c2820', accent: '#9fd49a', line: '#3a4e3e', text: '#edf1e6' },
    },
  },
  {
    id: 'editorial',
    name: '编辑杂志',
    tag: '刊物',
    description: '温润书纸、酒红点缀与衬线排版',
    colors: ['#f7f0e6', '#96384d', '#1d1619'],
    preview: {
      light: { bg: '#f7f0e6', surface: '#fffcf6', accent: '#96384d', line: '#d8cabd', text: '#302426' },
      dark: { bg: '#1d1619', surface: '#282024', accent: '#f0a3b3', line: '#513e44', text: '#f6ece4' },
    },
  },
  {
    id: 'brutalist',
    name: '新野兽派',
    tag: '撞色',
    description: '粗墨边框、实色位移阴影与明快撞色',
    colors: ['#fff8e6', '#5638c5', '#16141d'],
    preview: {
      light: { bg: '#fff8e6', surface: '#fffef7', accent: '#5638c5', line: '#2a2434', text: '#211c29' },
      dark: { bg: '#16141d', surface: '#24202e', accent: '#d4baff', line: '#baa9cc', text: '#fff7de' },
    },
  },
  {
    id: 'soft',
    name: '柔和界面',
    tag: '柔感',
    description: '低饱和藕紫、圆润浮岛与柔弹光影',
    colors: ['#f6f1f8', '#7e4d75', '#1a1520'],
    preview: {
      light: { bg: '#f6f1f8', surface: '#fffcfe', accent: '#7e4d75', line: '#ddd0e3', text: '#35293a' },
      dark: { bg: '#1a1520', surface: '#272030', accent: '#e5aad6', line: '#4d3d59', text: '#f5eaf7' },
    },
  },
  {
    id: 'glass',
    name: 'macOS 毛玻璃',
    tag: '材质',
    description: '冰川冷灰、通透毛玻璃与高光折边',
    colors: ['#ebf1f8', '#276499', '#131b25'],
    preview: {
      light: { bg: '#ebf1f8', surface: '#f8fbff', accent: '#276499', line: '#c1d0e1', text: '#213347' },
      dark: { bg: '#131b25', surface: '#202c3a', accent: '#96c7f5', line: '#41566e', text: '#edf4fd' },
    },
  },
  {
    id: 'gradient',
    name: '现代渐变',
    tag: '光影',
    description: '紫青弥散画布、通透面板与流光按钮',
    colors: ['#f0f1fd', '#5e3ec0', '#151428'],
    preview: {
      light: { bg: '#f0f1fd', surface: '#fcfcff', accent: '#5e3ec0', line: '#d0c9e8', text: '#2b2646' },
      dark: { bg: '#151428', surface: '#23203b', accent: '#c2aeff', line: '#4b436b', text: '#f2edff' },
    },
  },
  {
    id: 'retro',
    name: '复古怀旧',
    tag: '经典',
    description: '奶油纸纹、铜橙浮雕影与经典衬线',
    colors: ['#f4ead6', '#9a4f20', '#1e1814'],
    preview: {
      light: { bg: '#f4ead6', surface: '#fff8e9', accent: '#9a4f20', line: '#c5ae86', text: '#3b2f21' },
      dark: { bg: '#1e1814', surface: '#2d241c', accent: '#f0b476', line: '#6b553b', text: '#f8ecce' },
    },
  },
  {
    id: 'nord',
    name: '北欧极光',
    tag: '护眼',
    description: '极地雪灰与峡湾青蓝，冷静护眼层次',
    colors: ['#edf2f7', '#2d6b85', '#1d222c'],
    preview: {
      light: { bg: '#edf2f7', surface: '#fafcff', accent: '#2d6b85', line: '#cad6e2', text: '#243242' },
      dark: { bg: '#1d222c', surface: '#252c38', accent: '#88c0d0', line: '#3e4a5d', text: '#eceff4' },
    },
  },
  {
    id: 'cyber',
    name: '赛博终端',
    tag: '极客',
    description: '细网格底纹、青碧荧光与利落工程边角',
    colors: ['#edf5f4', '#0d7a6b', '#0d1319'],
    preview: {
      light: { bg: '#edf5f4', surface: '#f9fdfc', accent: '#0d7a6b', line: '#bdd5d2', text: '#162d2c' },
      dark: { bg: '#0d1319', surface: '#141e28', accent: '#52e5c6', line: '#2b444c', text: '#e7f5f2' },
    },
  },
  {
    id: 'sunset',
    name: '落日余晖',
    tag: '暖调',
    description: '暖杏暮色底、珊瑚橙红与柔和晚霞光晕',
    colors: ['#fcf2ea', '#bf472a', '#1f1614'],
    preview: {
      light: { bg: '#fcf2ea', surface: '#fffaf5', accent: '#bf472a', line: '#e3c9b9', text: '#3c251d' },
      dark: { bg: '#1f1614', surface: '#2d201d', accent: '#ffa180', line: '#5a4139', text: '#fceddf' },
    },
  },

];
export const themeStyles=base.slice();

export type ThemeStyle = typeof themeStyles[number]['id'];
export function syncThemes(extensions: Extension[]) {
  const items:Style[]=[];
  const rules:string[]=[];
  for(const entry of extensions) {
    if(!('tokensVersion' in entry) || entry.id==='default' || !/^[a-z][a-z0-9-]*$/.test(entry.id)) continue;
    const {id,name,description,light,dark}=entry;
    items.push({id,name,description,tag:'插件',colors:[light.bg,light.accent,dark.bg],preview:{light,dark}});
    for(const [mode,tokens] of Object.entries({light,dark})) {
      const pairs=Object.entries(tokens).filter(([k,v])=>/^[a-z-]+$/.test(k)&&/^#[a-f0-9]{6}$/i.test(v));
      rules.push(':root[data-theme-style="'+id+'"][data-theme="'+mode+'"]{'+pairs.map(([k,v])=>'--'+k+':'+v).join(';')+'}');
    }
  }
  themeStyles.splice(0,themeStyles.length,...base.filter(b=>!items.some(item=>item.id===b.id)),...items);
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
