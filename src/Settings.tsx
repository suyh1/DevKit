import './surface-navigation.css';
import './preferences.css';
import { TrialCountdown } from './TrialCountdown';
import { AppearanceModes, StartupSetting, EditorPreview, KeyboardSettings } from './PreferenceControls';
import { isProjectDesktop } from './project-api';
import { focusVisible, useContentWidth } from './surface-layout';
import { useConfirmation } from './Confirmation';
import { LayoutSettings, type ShowLayout } from './AppearanceExtensions';
import { ThemeVisibility } from './ThemeVisibility';
import FloatingDetails from './FloatingDetails';
import { openPluginManager } from './official-plugins';
import type { NoticeKind } from './ToastStack';
import SegmentedControl from './SegmentedControl';
import { normalizeThemeStyle, selectTheme, themePair, themePreferences, themeStyle, themeStyles, useThemeMode, type ThemeTarget, type ThemeTrial } from './themes';
import { ThemeSamples } from './ThemeSamples';
import { useOfficialPlugins } from './official-plugins';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, Monitor, Download, Upload, RotateCcw, ShieldCheck, Keyboard, Info, Check, BookOpen, ArrowUpRight, Palette, PanelsTopLeft, Package, Gauge, Code2, FolderCog, Save, FolderOpen } from 'lucide-react';
import { useActiveCatalog } from './active-catalog';
import { normalizeSharedModuleOrder, type SharedModuleGroupId, type WorkspaceModuleId } from './catalog';
import { defaultPreferences, validatePreferences, normalizeFavorites, savedPreferences } from './workbench';
import { toolAddress } from './entry-routes';
import type { Preferences } from './workbench';
import type { ToolId } from './tools';
import { saveText } from './files';
import { WindowCloseSetting } from './DesktopClose';
import AboutDetails from './AboutDetails';


// Keep related swatches together and preserve their keyboard order when a
// trial temporarily changes the active light/dark mode.
function paletteOrder(style: typeof themeStyles[number]) {
  if (!style.key && style.id === 'default') return -1;
  const rgb = Number.parseInt(style.preview.light.accent.slice(1), 16);
  const r = rgb >> 16, g = (rgb >> 8) & 255, b = rgb & 255;
  if (Math.max(r, g, b) - Math.min(r, g, b) < 16) return 2 * Math.PI;
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) + 2 * Math.PI) % (2 * Math.PI);
}

export type GuideLaunchOptions = {
  tab?: 'shared' | 'tools';
  group?: SharedModuleGroupId | 'all';
  moduleId?: WorkspaceModuleId;
  toolId?: ToolId;
};

export default function Settings({
  previewText, performanceVisit, trial, setTrial, preferences, onChange, favorites, onFavorites, recentTools, onNotice, onOpenGuide,
  canSave, onSave, onRestore, onPreviewLayout,
}: {
  onPreviewLayout?: ShowLayout;
  recentTools: ToolId[]; canSave: boolean; onSave: () => void; onRestore: () => void;
  previewText?: string; performanceVisit?: number; trial?:ThemeTrial; setTrial?:(value:ThemeTrial)=>void; preferences: Preferences; onChange: (value: Preferences) => void; favorites: ToolId[]; onFavorites: (value: ToolId[]) => void; onNotice: (message: string, kind?: NoticeKind, undo?: () => void) => void; onOpenGuide?: (options?: GuideLaunchOptions) => void }) {
  const { tools, workspaceModules, sharedModuleGroups } = useActiveCatalog();
  const file = useRef<HTMLInputElement>(null);
  const confirm = useConfirmation();
  const panel = useRef<HTMLDivElement>(null);
  const width = useContentWidth(panel);
  const [current, setCurrent] = useState(performanceVisit ? 'performance' : 'appearance');
  const single = width > 0 && width < 900;
  const [importError, setImportError] = useState('');
  const importButton = useRef<HTMLButtonElement>(null);
  const focusedVisit = useRef(0);
  // A hidden pane keeps its previous width. Wait for the right layout and the
  // requested section to be visible before consuming a status-bar shortcut.
  useLayoutEffect(() => {
    if (!performanceVisit || performanceVisit === focusedVisit.current || !width) return;
    if (current !== 'performance') {
      setCurrent('performance');
      return;
    }
    const root = panel.current;
    if (!root) return;
    const actualWidth = root.getBoundingClientRect().width;
    if (!actualWidth || single !== (actualWidth < 900)) return;
    focusedVisit.current = performanceVisit;
    focusVisible(root.querySelector<HTMLElement>('#preference-performance'), 'start');
  }, [performanceVisit, current, single, width]);
  function showGroup(key: string, preserveFocus = false) {
    focusedVisit.current = performanceVisit || 0;
    if (key !== 'appearance') setTrial?.('');
    const trigger = document.activeElement;
    setCurrent(key);
    requestAnimationFrame(() => {
      if (!panel.current?.getClientRects().length || panel.current.dataset.section !== key) return;
      panel.current.closest('.workspace')?.scrollTo({ top: 0, behavior: 'instant' });
      if (!preserveFocus && document.activeElement === trigger) {
        document.getElementById('preference-' + key)?.focus({ preventScroll: true });
      }
    });
  }
  async function reviewPreferences(next: Preferences, nextFavorites?: ToolId[]) {
    const labels: Record<keyof Preferences, string> = {
      themeStyle:'主题', themePair:'明暗主题', theme:'颜色模式', fontSize:'代码字号', indent:'缩进',
      wrap:'自动换行', layout:'编辑区布局', density:'界面密度', library:'工具展示方式', startup:'启动页面',
      displayMode:'性能', sharedModuleOrder:'共享栏目顺序', pinnedSharedModules:'置顶栏目', sharedNavView:'共享导航',
    };
    // Plugins can add entries after startup. Compare the effective order shown
    // in the sidebar so a fresh export imported unchanged is a no-op.
    const comparable = (value: Preferences, key: keyof Preferences) =>
      JSON.stringify(key === 'sharedModuleOrder' ? normalizeSharedModuleOrder(value[key]) : value[key]);
    const changes = (Object.keys(labels) as (keyof Preferences)[])
      .filter(key => comparable(preferences, key) !== comparable(next, key)).map(key => labels[key]);
    if (nextFavorites && JSON.stringify(nextFavorites) !== JSON.stringify(favorites)) {
      const diff = nextFavorites.length - favorites.length;
      changes.push('收藏 ' + favorites.length + ' → ' + nextFavorites.length +
        (diff ? '（' + (diff > 0 ? '+' : '') + diff + '）' : '（条目或顺序变化）'));
    }
    if (!changes.length) { onNotice('当前设置与目标设置一致。'); return false; }
    return confirm({
      title: nextFavorites ? '导入设置与收藏？' : '恢复默认偏好？',
      detail: <div className="preference-changes">
        <strong>{nextFavorites ? '将导入' : '将恢复'} {changes.length} 项变更</strong>
        <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>
        <p>确认后立即生效，已打开的任务和未保存内容会保留。</p>
      </div>,
      primary: !!nextFavorites, confirm: nextFavorites ? '导入设置' : '恢复默认偏好', cancel: '取消',
    });
  }
  const latest = useRef({ preferences, favorites });
  latest.current = { preferences, favorites };
  const undoPreferences = (before: Preferences, applied: Preferences) => {
    const current = latest.current.preferences;
    const patch = Object.fromEntries((Object.keys(applied) as (keyof Preferences)[])
      .filter(key => JSON.stringify(current[key]) === JSON.stringify(applied[key]))
      .map(key => [key, before[key]]));
    onChange({ ...current, ...patch });
  };
  const update = (patch: Partial<Preferences>) => onChange({ ...preferences, ...patch });
  const {plugins,ready}=useOfficialPlugins();
  const [target,setTarget]=useState<ThemeTarget>('both');
  const library = useRef<HTMLElement>(null);
  const themeOpener = useRef<HTMLButtonElement | null>(null);
  const [showSamples, setShowSamples] = useState(false);
  const sampleId = useId();
  const [undo,setUndo]=useState<ReturnType<typeof themePair>>();
  useLayoutEffect(() => {
    const host = library.current?.closest('details');
    if (!host?.open) return;
    const list = host.querySelector<HTMLElement>('.theme-picker-scroll');
    const active = document.activeElement;
    const wasRadio = active instanceof HTMLInputElement && active.name === 'theme-style' && list?.contains(active);
    const selected = list?.querySelector<HTMLInputElement>('input:checked');
    const item = selected ?? list?.querySelector<HTMLInputElement>('input[type=radio]');
    if (!list || !item || (!wasRadio && active !== document.body)) return;
    if (!trial && active !== item) item.focus({ preventScroll: true });
    if (item !== document.activeElement) return;
    // The fixed trial footer can shrink the scroll area after a native radio
    // change. Reveal the whole card without moving the settings page.
    const view = list.getBoundingClientRect(), card = item.getBoundingClientRect();
    if (card.top < view.top + 4) list.scrollTop += card.top - view.top - 4;
    else if (card.bottom > view.bottom - 4) list.scrollTop += card.bottom - view.bottom + 4;
  }, [trial, undo]);
  useEffect(()=>{
    if(!trial || !trial.fromStore)return;
    setCurrent("appearance");
    setTarget(trial.target);
    const host=library.current?.closest('details');
    if(host)host.open=true;
  },[trial]);
  const mode=useThemeMode(preferences.theme,trial);
  const pair=themePair(preferences);
  const preview=selectTheme(pair,trial || '');
  const light=themeStyle(preview.light) ?? themeStyles[0];
  const dark=themeStyle(preview.dark) ?? themeStyles[0];
  const activeTheme=mode==='dark'?dark:light;
  const appliedName = (key: string) => (themeStyle(key) ?? themeStyles[0]).name;
  const ordered = [...themeStyles].sort((a, b) => paletteOrder(a) - paletteOrder(b));
  const targetLabel = { both: '明暗', light: '仅浅色', dark: '仅深色' }[target];
  const densityExample = tools.find(tool => tool.id === recentTools[0]) || tools[0];
  const missing=ready ? [...new Set(Object.values(pair))].filter(key=>!themeStyle(key)) : [];
  function applyTheme(next:typeof pair){
    setTrial?.('');
    update(themePreferences({themePair:next}));
  }
  async function exportSettings() {
    try { await saveText(JSON.stringify({ format: 'devkit-preferences', version: 1, preferences:savedPreferences(preferences), favorites:favorites.map(toolAddress) }, null, 2), 'devkit-settings.json', onNotice); }
    catch (error) { onNotice(`导出失败：${String(error)}`, 'error'); }
  }
  async function importSettings(source?: File) {
    setImportError('');
    importButton.current?.focus({ preventScroll: true });
    if (!source) return;
    try {
      if (source.size > 100_000) throw new Error('设置文件过大');
      const data = JSON.parse(await source.text());
      if (data?.format === 'devkit-workspace') throw new Error('这是文本工作区文件。请在「工作区」选择「恢复工作区」。');
      if (data?.format !== 'devkit-preferences' || data.version !== 1 || !data.preferences || !Array.isArray(data.favorites)) throw new Error('不是有效的 DevKit 设置文件');
      const old = preferences, oldFavorites = favorites;
      const next = validatePreferences(data.preferences), nextFavorites = normalizeFavorites(data.favorites);
      if (!await reviewPreferences(next, nextFavorites)) return;
      setUndo(undefined);
      onChange(next); onFavorites(nextFavorites);
      onNotice('设置已导入', 'success', () => {
        const current = latest.current;
        undoPreferences(old, next);
        if (JSON.stringify(current.favorites) === JSON.stringify(nextFavorites)) onFavorites(oldFavorites);
      });
    } catch (error) {
      setImportError(error instanceof SyntaxError ? '请选择导出的 DevKit 设置 JSON 文件。' : String(error));
      importButton.current?.focus();
    }
  }
  const sections = [
    ['appearance', '外观', Palette], ['editor', '编辑器', Code2],
    ...(window.devkitDesktop ? [['window', '窗口与托盘', PanelsTopLeft] as const] : []),
    ['performance', '性能', Gauge], ['data', '数据与偏好', ShieldCheck], ['keys', '键盘操作', Keyboard],
    ['guide', '使用说明', BookOpen], ['about', '关于 DevKit', Info],
  ] as const;
  return <div className="settings-page" ref={panel} data-section={current} data-single={single}>
    {single && <div className="settings-picker">
      <label htmlFor="preference-group">设置分组</label>
      <select id="preference-group" value={current} onChange={event => showGroup(event.target.value, true)}>
        {sections.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {window.devkitPlugins && <button className="text-button" type="button" onClick={() => openPluginManager()}>官方插件</button>}
    </div>}
    <nav hidden={single} className="settings-index" aria-label="偏好设置目录">
      {sections.map(([key, label, Icon], index) => <button key={key} type="button"
        aria-current={current === key ? 'location' : undefined} aria-controls={'preference-' + key}
        onClick={() => showGroup(key)} onKeyDown={event => {
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 :
            event.key === 'ArrowUp' ? (index + sections.length - 1) % sections.length :
              event.key === 'ArrowDown' ? (index + 1) % sections.length : -1;
          if (next < 0) return;
          event.preventDefault();
          showGroup(sections[next][0], true);
          event.currentTarget.parentElement?.querySelectorAll('button')[next].focus();
        }}><Icon size={16}/>{label}</button>)}
      {window.devkitPlugins && <button type="button" onClick={() => openPluginManager()}><Package size={16}/>官方插件</button>}
    </nav>
    <div className="settings-content">
    <section id="preference-appearance" tabIndex={-1} className="settings-section">
      <div className="preference-heading">
        <h2>外观与布局</h2>
        {undo && !trial && <button type="button" className="text-button"
          onClick={() => { applyTheme(undo); setUndo(undefined); }}>撤销上次主题更改</button>}
        <button type="button" className="run-button" aria-haspopup="dialog"
          onClick={event => { themeOpener.current = event.currentTarget; library.current?.click(); }}><Palette size={15}/>选择主题</button>
      </div>
      <div className="preference-group theme-group">
      <AppearanceModes theme={preferences.theme} light={light.preview.light} dark={dark.preview.dark}
        onChange={theme => update({ theme })} />
      {missing.map(key=>{
        const matches=plugins.filter(p=>p.contributes?.themes?.some(raw=>{
          const t=raw as {id:string;surfaces:string[]};
          return t.surfaces.includes('desktop') && (key===t.id || key===[p.publisher,p.logicalId,'themes',t.id].join('/'));
        }));
        const plugin=matches.length===1 ? matches[0] : undefined;
        const label=pair.light===pair.dark?'明暗':pair.light===key?'浅色':'深色';
        return <div className="theme-missing" key={key} role="status">
          <span>{label}主题「{plugin?.name ?? key.split('/').at(-1)}」暂不可用，已改用默认配色。</span>
          {window.devkitPlugins && <button type="button" className="text-button" onClick={()=>openPluginManager(plugin?.id,plugin?.status==='disabled'?'local':'catalog')}>
            {plugin?.status==='disabled'?'去启用':plugin?'去安装':'查找可安装的主题'}</button>}
          <button type="button" className="text-button" onClick={()=>applyTheme({light:pair.light===key?'default':pair.light,dark:pair.dark===key?'default':pair.dark})}>保留默认配色</button>
        </div>;
      })}
      <FloatingDetails className="setting-theme-library" panelTitle="主题风格" onToggle={event => {
        if (event.currentTarget.open) return;
        setShowSamples(false);
        setTrial?.('');
        if (document.activeElement === document.body || document.activeElement === library.current) {
          (themeOpener.current || library.current)?.focus({ preventScroll: true });
        }
        themeOpener.current = null;
      }}>
        <summary ref={library}>
          <span className="setting-theme-label">
            <strong>主题风格</strong>
            <small>浅色 · {light.name}　深色 · {dark.name}</small>
          </span>
          <span className="setting-theme-pill">
            <span className="theme-swatches" aria-hidden="true">
              {activeTheme.colors.map(color => <i key={color} style={{ background: color }} />)}
            </span>
            <span>{activeTheme.name}</span>
          </span>
        </summary>
        <div className="theme-picker" role="group" aria-label="主题风格">
          <div className="theme-picker-header">
            <div className="theme-picker-summary">
              <strong>{pair.light === pair.dark ? '当前主题 · ' + appliedName(pair.light) :
                '当前浅色 · ' + appliedName(pair.light) + '　深色 · ' + appliedName(pair.dark)}</strong>
              <p>选择配色试用，应用后保存在本机。</p>
            </div>
            <SegmentedControl label="应用范围" className="theme-picker-mode" value={target} onChange={value=>{setTrial?.('');setTarget(value)}}
              options={[{value:'both',label:'明暗'},{value:'light',label:'仅浅色'},{value:'dark',label:'仅深色'}]}/>
          </div>
          <div className="theme-picker-scroll">
          <button className="theme-sample-toggle" type="button" aria-controls={sampleId}
            aria-expanded={showSamples} onClick={() => setShowSamples(open => !open)}>
            <ChevronDown size={14} aria-hidden/>明暗控件与代码示例
          </button>
          <div id={sampleId} hidden={!showSamples}>
            <ThemeSamples preview={{light:light.preview.light,dark:dark.preview.dark}}/>
          </div>
          <div className="theme-options" role="radiogroup" aria-label="主题配色" onKeyDown={event => {
            if (event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            const options = event.currentTarget.querySelectorAll<HTMLInputElement>('input[type=radio]');
            const next = options[event.key === 'Home' ? 0 : options.length - 1];
            next?.focus();
            next?.click();
          }}>{ordered.map(style => {
            const selected = target==='both' ? preview.light===preview.dark && normalizeThemeStyle(preview.light)===style.id
              : normalizeThemeStyle(preview[target])===style.id;
            const inLight = normalizeThemeStyle(pair.light) === style.id;
            const inDark = normalizeThemeStyle(pair.dark) === style.id;
            const applied = inLight && inDark ? '当前' : inLight ? '当前浅色' : inDark ? '当前深色' : '';
            return <label key={style.key || style.id} className="theme-option" data-preview-style={style.id}
              data-selected={selected ? 'true' : undefined} title={style.description}>
              <input type="radio" name="theme-style" value={style.id} checked={selected}
                aria-description={style.tag + ' · ' + style.description}
                onChange={() => setTrial?.({target,key:style.key ?? style.id})} />
              <span
                className="theme-preview"
                aria-hidden="true"
                style={{
                  '--preview-radius': style.preview.light['panel-radius'],
                  '--pv-l-bg': style.preview.light.bg,
                  '--pv-l-surface': style.preview.light.surface,
                  '--pv-l-accent': style.preview.light.accent,
                  '--pv-l-line': style.preview.light.line,
                  '--pv-l-text': style.preview.light.text,
                  '--pv-d-bg': style.preview.dark.bg,
                  '--pv-d-surface': style.preview.dark.surface,
                  '--pv-d-accent': style.preview.dark.accent,
                  '--pv-d-line': style.preview.dark.line,
                  '--pv-d-text': style.preview.dark.text,
                } as CSSProperties}
              >
                <i className="pv-side" />
                <span className="pv-main"><i className="pv-bar" /><i className="pv-card" /></span>
                <span className="theme-option-check"><Check size={11} strokeWidth={3} /></span>
              </span>
              <span className="theme-option-body">
                <span className="theme-option-head">
                  <span className="theme-option-title">
                    <strong>{style.name}</strong>
                    {applied && <span className="theme-option-tag">{applied}</span>}
                    {selected && trial && <span className="theme-option-tag">试用中</span>}
                  </span>
                </span>
              </span>
            </label>;
          })}</div>
          </div>
          {trial && <div className="theme-actions"><span>正在试用 · {targetLabel} · <TrialCountdown trial={trial}/></span>
            <button type="button" className="secondary-button" onClick={()=>setTrial?.('')}>取消试用</button>
            <button type="button" className="run-button primary-button" disabled={!themeStyle(trial.key)} onClick={()=>{setUndo(pair);applyTheme(preview)}}>应用主题</button></div>}
          {!trial && undo && <div className="theme-actions"><button type="button" className="text-button"
            onClick={()=>{applyTheme(undo);setUndo(undefined)}}>撤销上次主题更改</button></div>}
        </div>
      </FloatingDetails>
      </div>
      <h3>工作台与布局</h3>
      <div className="preference-group">
      <StartupSetting value={preferences.startup} onChange={startup => update({ startup })} recent={recentTools} favorites={favorites} />
      <div className="setting-row">
        <span><strong>界面密度</strong><small>调整工具列表和工作区的留白</small></span>
        {densityExample && <span className="density-sample" aria-label="工具示例" data-spacing={preferences.density}>
          <Code2 size={14}/>{densityExample.name}
        </span>}
        <SegmentedControl label="界面密度" value={preferences.density} onChange={(density) => update({ density })}
          options={[{ value: 'comfortable', label: '舒适' }, { value: 'compact', label: '紧凑' }]} />
      </div>
      <LayoutSettings onShow={onPreviewLayout} reset={()=>{setUndo(undefined);applyTheme({light:'default',dark:'default'})}} />
      </div>
      <ThemeVisibility/>
    </section>
    <section id="preference-editor" tabIndex={-1} className="settings-section">
      <h2>编辑器</h2>
      <EditorPreview key={previewText === undefined ? 'sample' : 'available'} previewText={previewText} preferences={preferences}/>
      <h3>同步到当前编辑器</h3>
      <div className="preference-group">
      <label className="setting-row"><span><strong>代码字号</strong><small>应用到所有任务和颜色代码区域</small></span><span className="font-slider"><input aria-label="代码字号" list="font-size-ticks" type="range" min={12} max={18} value={preferences.fontSize} onChange={event => update({ fontSize: Number(event.target.value) })} /><datalist id="font-size-ticks">{[12,13,14,15,16,17,18].map(size => <option key={size} value={size} />)}</datalist><output>{preferences.fontSize} px</output></span></label>
      <div className="setting-row">
        <span><strong>默认缩进</strong><small>Tab 缩进即时生效，新任务的格式化使用此默认值</small></span>
        <SegmentedControl label="默认缩进" value={preferences.indent} onChange={(indent) => update({ indent })}
          options={[{ value: '2', label: '2 空格' }, { value: '4', label: '4 空格' }]} />
      </div>
      <label className="setting-row"><span><strong>自动换行</strong><small>长行在编辑区内折行显示</small></span>
        <input className="liquid-toggle" role="switch" type="checkbox" checked={preferences.wrap} onChange={event => update({ wrap: event.target.checked })} />
      </label>
      </div>
      <h3>新任务默认值</h3>
      <div className="preference-group">
        <div className="setting-row">
          <span><strong>默认布局</strong><small>不更改已打开任务的布局。可在任务中切换或最大化编辑区。</small></span>
          <SegmentedControl label="默认布局" value={preferences.layout} onChange={layout => update({ layout })}
            options={[{ value: 'split', label: '左右分栏' }, { value: 'stack', label: '上下布局' }]} />
        </div>
      </div>
    </section>
    <WindowCloseSetting />
    <section id="preference-performance" tabIndex={-1} className="settings-section">
      <h2><Monitor size={17} />性能</h2>
      <div className="setting-row">
        <span><strong>运行模式</strong><small>正常模式保留完整动效和背景模糊。性能模式减少动效与模糊，降低状态和文件日志的自动刷新频率。处理结果和精度不变。</small></span>
        <SegmentedControl label="运行模式" value={preferences.displayMode} onChange={(displayMode) => update({ displayMode })}
          options={[{ value: 'normal', label: '正常模式' }, { value: 'performance', label: '性能模式' }]} />
      </div>
    </section>
    <section id="preference-data" tabIndex={-1} className="settings-section">
      <h2>数据与偏好</h2>
      <div className="setting-row">
        <strong>想带走什么？</strong>
        <div className="settings-buttons">{[
          ['设置和收藏', 'settings'],
          ['文本任务', 'tasks'],
          ...(isProjectDesktop() ? [['工作台配置', 'config']] : []),
        ].map(([label, key]) => <button type="button" className="text-button" key={key}
          onClick={event => {
            const row = event.currentTarget.closest('section')?.querySelector<HTMLElement>('[data-backup="' + key + '"]');
            row?.scrollIntoView({block: 'nearest'});
            const target = row?.querySelector<HTMLButtonElement>('button[data-export]:enabled') ?? row?.querySelector<HTMLButtonElement>('button:enabled');
            target?.focus();
          }}>{label}</button>)}</div>
      </div>
      <div className="preference-group">
        <div className="setting-row" data-backup="settings">
          <span><strong>设置与收藏</strong>
            <small>devkit-settings.json 包含本机主题、编辑器、展示偏好、共享栏目顺序和收藏标识，不含任务、托盘行为、插件包或配置目录。</small>
            {importError && <small role="alert">{importError}</small>}
          </span>
          <div className="settings-buttons">
            <button type="button" ref={importButton} className="secondary-button" onClick={() => file.current?.click()}><Upload size={14}/>导入设置</button>
            <button type="button" className="secondary-button" data-export onClick={() => void exportSettings()}><Download size={14}/>导出设置与收藏</button>
          </div>
          <input ref={file} hidden type="file" accept=".json" aria-label="导入设置文件"
            onChange={event => { void importSettings(event.target.files?.[0]); event.target.value = ''; }}/>
        </div>
        <div className="setting-row" data-backup="tasks">
          <span><strong>工作区</strong>
            <small>devkit-workspace.json 仅保存选中的文本任务。恢复时创建新任务，保留当前工作区。</small>
            <details><summary>哪些内容不会保存</summary>
              <p>密码、令牌、密钥、脱敏与还原、敏感扫描、环境配置、原始请求及相关后续任务默认排除。选回时输入、参数与结果会写入未加密文件。图片、文件和颜色任务需单独导出。</p>
            </details>
          </span>
          <div className="settings-buttons">
            <button type="button" className="secondary-button" onClick={onRestore}><FolderOpen size={14}/>恢复工作区</button>
            <button type="button" className="secondary-button" data-export disabled={!canSave} title={canSave ? '' : '没有可保存的文本任务'} onClick={onSave}>
              <Save size={14}/>保存工作区
            </button>
          </div>
        </div>
        {isProjectDesktop() && <div className="setting-row" data-backup="config">
          <span><strong>配置与备份</strong><small>选择 ZIP 或加密备份 .dkcfg。恢复前会先核对文件，确认后 DevKit 自动重启。</small></span>
          <button type="button" className="text-button" onClick={() => window.dispatchEvent(new Event('devkit:open-config-storage'))}>
            <FolderCog size={14}/>配置文件
          </button>
        </div>}
      </div>
      <div className="setting-row preference-reset">
        <span><strong>恢复默认偏好</strong><small>仅重置偏好设置，保留收藏、已打开的任务和配置文件。</small></span>
        <button type="button" className="text-button" onClick={async () => {
          const old = preferences;
          if (!await reviewPreferences(defaultPreferences)) return;
          setUndo(undefined);
          onChange(defaultPreferences);
          onNotice('偏好设置已恢复默认', 'success', () => undoPreferences(old, defaultPreferences));
        }}><RotateCcw size={14}/>恢复默认偏好</button>
      </div>
    </section>
    <section id="preference-keys" tabIndex={-1} className="settings-section">
      <h2>键盘操作</h2>
      <KeyboardSettings/>
    </section>
    <section id="preference-guide" tabIndex={-1} className="settings-section" aria-labelledby="devkit-guide-heading">
      <h2 id="devkit-guide-heading"><BookOpen size={17} aria-hidden="true" />使用说明</h2>
      <div className="settings-guide-card preference-group">
        <div className="setting-row">
          <span>
            <strong>共享栏目和本地工具</strong>
            <small>查阅 {workspaceModules.length} 个共享栏目的操作与权限，或按工具名称和用途搜索本地工具说明。</small>
          </span>
          <button type="button" className="run-button" aria-haspopup="dialog" onClick={() => onOpenGuide?.({ tab: 'shared' })}>
            <BookOpen size={14} aria-hidden="true" />
            <span>打开使用说明</span>
          </button>
        </div>
        <p>栏目右上角的「本栏说明」可直接打开对应章节。在任务标题旁可新建同类任务，中键点击任务标签可关闭它。</p>
        <div className="settings-guide-chips" role="group" aria-label="按分组打开使用说明">
          {sharedModuleGroups.map((grp) => (
            <button
              key={grp.id}
              type="button"
              className="secondary-button"
              onClick={() => onOpenGuide?.({ tab: 'shared', group: grp.id })}
            >
              <span>{grp.name} ({grp.ids.length})</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className="text-button"
            onClick={() => onOpenGuide?.({ tab: 'tools' })}
          >
            本地工具说明
          </button>
        </div>
      </div>
    </section>
    <section id="preference-about" tabIndex={-1} className="settings-section" aria-labelledby="devkit-about-heading">
      <h2 id="devkit-about-heading"><Info size={17} aria-hidden="true" />关于 DevKit</h2>
      <div className="preference-group"><AboutDetails onNotice={onNotice} /></div>
    </section>
    </div>
  </div>;
}
