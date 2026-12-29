import { useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronDown, Search, Star, History } from 'lucide-react';
import { useActiveCatalog } from './active-catalog';
import ActionPopover from './ActionPopover';
import { aliases } from './catalog';
import { modShortcut, shiftEnterShortcut } from './platform-keys';
import SegmentedControl from './SegmentedControl';
import type { ToolId } from './tools';
import type { Preferences } from './workbench';
import type { Palette } from './AppearanceExtensions';

const modes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const;

export function AppearanceModes({ theme, light, dark, onChange }: {
  theme: Preferences['theme']; light: Palette; dark: Palette; onChange: (theme: Preferences['theme']) => void;
}) {
  const sample = (colors: Palette) => <span className="mode-sample" aria-hidden style={{
    '--sample-bg': colors.bg, '--sample-panel': colors.surface, '--sample-key': colors.accent,
    '--sample-line': colors.line, '--sample-text': colors.text,
  } as CSSProperties}><i/><i/><i/><i/></span>;
  return <SegmentedControl label="明暗模式" className="preference-modes" value={theme} onChange={onChange}
    options={modes.map(item => ({ ...item, content: <>
      <span className="mode-preview" data-mode={item.value}>
        {item.value !== 'dark' && sample(light)}
        {item.value !== 'light' && sample(dark)}
      </span>
      <span className="mode-title"><i>{theme === item.value && <Check size={11} strokeWidth={3}/>}</i>{item.label}</span>
    </> }))} />;
}

export function StartupSetting({ value, onChange, recent, favorites }: {
  value: Preferences['startup']; onChange: (tool: ToolId) => void; recent: ToolId[]; favorites: ToolId[];
}) {
  const { tools, hasTool } = useActiveCatalog();
  const [query, setQuery] = useState('');
  const results = useRef<HTMLDivElement>(null);
  const byId = new Map(tools.map(tool => [tool.id, tool]));
  const enabled = value === 'home' || hasTool(value);
  const label = value === 'home' ? '工作台总览' : byId.get(value)?.name || '启动工具不可用';
  const order = new Set([...recent, ...favorites, ...byId.keys()]);
  const term = query.trim().toLocaleLowerCase();
  const visible = [...order].flatMap(id => {
    const tool = byId.get(id);
    if (!tool) return [];
    if (!term) return [tool];
    const acronym = tool.english.split(/[\s\-/]+/).map(word => word[0]).join('');
    const text = [tool.name, tool.english, acronym, tool.id, tool.category, aliases[tool.id]].join(' ').toLocaleLowerCase();
    return text.includes(term) ? [tool] : [];
  });
  const choose = (tool: ToolId) => {
    setQuery('');
    onChange(tool);
  };
  return <div className="setting-row">
    <span><strong>启动页面</strong><small>{enabled ? '启动时打开所选工具，输入内容仅保留在本次会话。' :
      '原工具已停用或未安装，当前启动时打开工作台总览。'}</small></span>
    <ActionPopover label={'启动页面，' + label} className="startup-picker" triggerClassName="secondary-button"
      onDismiss={() => { setQuery(''); results.current?.scrollTo(0, 0); }}
      trigger={<><span>{label}</span><ChevronDown size={15}/></>}>
      <div className="startup-search">
        <Search size={15} aria-hidden/>
        <input type="search" aria-label="搜索启动工具" placeholder="名称、简称或分类" value={query}
          onChange={event => { setQuery(event.target.value); results.current?.scrollTo(0, 0); }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault();
              const first = results.current?.querySelector<HTMLButtonElement>(term ? 'button[data-tool]' : 'button');
              if (event.key === 'Enter') first?.click();
              else first?.focus();
            }
          }}/>
      </div>
      <div ref={results} className="startup-results">
        <button type="button" onClick={() => choose('home')} aria-pressed={value === 'home'}>
          工作台总览{value === 'home' && <Check size={15}/>}
        </button>
        {!enabled && <button type="button" disabled><span>{value}<small>工具不可用，已停用或未安装</small></span></button>}
        {!visible.length && <p role="status">没有匹配的工具</p>}
        {visible.map(tool => <button type="button" key={tool.id} data-tool={tool.id}
          onClick={() => choose(tool.id)} aria-pressed={value === tool.id}>
          {recent.includes(tool.id) ? <History size={14} aria-label="最近使用"/> :
            favorites.includes(tool.id) ? <Star size={14} aria-label="收藏"/> : null}
          <span>{tool.name}<small>{tool.category}</small></span>
          {value === tool.id && <Check size={15}/>}
        </button>)}
      </div>
    </ActionPopover>
  </div>;
}

export function EditorPreview({ previewText, preferences }: { previewText?: string; preferences: Preferences }) {
  const [showCurrent, setShowCurrent] = useState(false);
  return <>
    {previewText && <button type="button" className="text-button" aria-pressed={showCurrent}
      onClick={() => setShowCurrent(value => !value)}>{showCurrent ? '使用示例预览' : '预览当前输入（前 240 个字符）'}</button>}
    <pre tabIndex={0} className="preference-code" aria-label="编辑器示例"
    style={{ fontSize: preferences.fontSize, tabSize: Number(preferences.indent), whiteSpace: preferences.wrap ? 'pre-wrap' : 'pre',
      overflowWrap: preferences.wrap ? 'anywhere' : 'normal' }}>
    {showCurrent && previewText ? <code>{previewText.slice(0, 240)}</code> : <code><b>const</b>{' project = "项目说明 · Documentation"\n\t'}<b>const</b>{' url = "https://example.org/projects/devkit/documentation/reference?language=zh-CN&section=editor-preferences"'}</code>}
  </pre></>;
}

export function KeyboardSettings() {
  const sections = [
    ['找工具', ['搜索工具、任务和共享资源', modShortcut('K')], ['搜索中为工具新建任务', shiftEnterShortcut()]],
    ['切换与返回', ['关闭当前浮层', 'Esc'], ['切换任务标签', '←', '→'], ['首个或末个标签', 'Home', 'End']],
    ['编辑器', ['查找文本', modShortcut('F')], ['离开编辑区', 'Esc', 'Tab']],
    ['处理与结果', ['执行当前任务', modShortcut('↵')], ['复制已选结果', modShortcut('C')], ['关闭选中标签', 'Delete']],
  ] as const;
  return <>{sections.map(([title, ...commands]) => <div className="preference-group" key={title}>
    <h3>{title}</h3>
    <dl className="shortcut-list">{commands.map(([name, ...keys]) =>
      <div key={name}><dt>{name}</dt><dd>{keys.map((key, index) =>
        <span key={key}>{index > 0 && (name === '离开编辑区' ? ' 再 ' : ' 或 ')}<kbd>{key}</kbd></span>)}</dd></div>)}</dl>
  </div>)}</>;
}
