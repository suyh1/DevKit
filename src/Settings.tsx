import './surface-navigation.css';
import { focusVisible, useContentWidth } from './surface-layout';
import { useConfirmation } from './Confirmation';
import { LayoutSettings } from './AppearanceExtensions';
import { ThemeVisibility } from './ThemeVisibility';
import FloatingDetails from './FloatingDetails';
import { openPluginManager } from './official-plugins';
import type { NoticeKind } from './ToastStack';
import SegmentedControl from './SegmentedControl';
import { normalizeThemeStyle, selectTheme, themePair, themePreferences, themeStyle, themeStyles, useThemeMode, type ThemeTarget, type ThemeTrial } from './themes';
import { ThemeSamples } from './ThemeSamples';
import { useOfficialPlugins } from './official-plugins';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Monitor, Download, Upload, RotateCcw, ShieldCheck, Keyboard, Info, Check, BookOpen, ArrowUpRight } from 'lucide-react';
import { useActiveCatalog } from './active-catalog';
import type { SharedModuleGroupId, WorkspaceModuleId } from './catalog';
import { defaultPreferences, validatePreferences, normalizeFavorites, savedPreferences } from './workbench';
import { toolAddress } from './entry-routes';
import type { Preferences } from './workbench';
import type { ToolId } from './tools';
import { saveText } from './files';
import { WindowCloseSetting } from './DesktopClose';
import AboutDetails from './AboutDetails';
import { modShortcut } from './platform-keys';

export type GuideLaunchOptions = {
  tab?: 'shared' | 'tools';
  group?: SharedModuleGroupId | 'all';
  moduleId?: WorkspaceModuleId;
};

export default function Settings({ performanceVisit, trial, setTrial, preferences, onChange, favorites, onFavorites, onNotice, onOpenGuide }: { performanceVisit?: number; trial?:ThemeTrial; setTrial?:(value:ThemeTrial)=>void; preferences: Preferences; onChange: (value: Preferences) => void; favorites: ToolId[]; onFavorites: (value: ToolId[]) => void; onNotice: (message: string, kind?: NoticeKind, undo?: () => void) => void; onOpenGuide?: (options?: GuideLaunchOptions) => void }) {
  const { tools, workspaceModules, sharedModuleGroups, hasTool } = useActiveCatalog();
  const file = useRef<HTMLInputElement>(null);
  const confirm = useConfirmation();
  const panel = useRef<HTMLDivElement>(null);
  const width = useContentWidth(panel);
  const [current, setCurrent] = useState(performanceVisit ? 'performance' : 'appearance');
  const single = width > 0 && width < 680;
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
    if (!actualWidth || single !== (actualWidth < 680)) return;
    focusedVisit.current = performanceVisit;
    focusVisible(root.querySelector<HTMLElement>('#preference-performance'), 'start');
  }, [performanceVisit, current, single, width]);
  useEffect(() => {
    const root = panel.current;
    if (!root || single) return;
    const viewport = root.closest('.workspace') ?? root.parentElement;
    if (!viewport) return;
    const sections = Array.from(root.querySelectorAll('.settings-section[id^="preference-"]'));
    let frame = 0;
    function schedule() {
      if (frame || !viewport) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!viewport.clientHeight || !root || root.hasAttribute('data-section')) return;
        const top = viewport.getBoundingClientRect().top + Math.min(130, viewport.clientHeight / 3);
        const last = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1;
        const hit = last ? sections.at(-1) : sections.find(section => section.getBoundingClientRect().bottom > top);
        if (hit) setCurrent(hit.id.slice('preference-'.length));
      });
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(viewport);
    viewport.addEventListener('scroll', schedule, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, [single]);
  function showGroup(key: string) {
    focusedVisit.current = performanceVisit || 0;
    setCurrent(key);
    requestAnimationFrame(() => focusVisible(document.getElementById('preference-' + key), 'start'));
  }
  async function reviewPreferences(next: Preferences, nextFavorites?: ToolId[]) {
    const labels: Record<keyof Preferences, string> = {
      themeStyle:'主题', themePair:'明暗主题', theme:'颜色模式', fontSize:'代码字号', indent:'缩进',
      wrap:'自动换行', layout:'编辑区布局', density:'界面密度', library:'工具展示方式', startup:'启动页面',
      displayMode:'性能', sharedModuleOrder:'共享栏目顺序', pinnedSharedModules:'置顶栏目', sharedNavView:'共享导航',
    };
    const changes = (Object.keys(labels) as (keyof Preferences)[])
      .filter(key => JSON.stringify(preferences[key]) !== JSON.stringify(next[key])).map(key => labels[key]);
    if (nextFavorites && JSON.stringify(nextFavorites) !== JSON.stringify(favorites)) {
      changes.push('收藏（' + favorites.length + ' → ' + nextFavorites.length + '）');
    }
    if (!changes.length) { onNotice('当前设置与目标设置一致。'); return false; }
    return confirm({
      title: nextFavorites ? '导入设置与收藏？' : '恢复默认偏好？',
      detail: <>{changes.join('、')}<br />确认后立即生效。当前打开的任务和未保存内容会保留。</>,
      confirm: nextFavorites ? '导入设置' : '恢复默认偏好', cancel: '取消',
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
  const library=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!trial || !trial.fromStore)return;
    setCurrent("appearance");
    setTarget(trial.target);
    const host=library.current?.closest('details');
    if(host)host.open=true;
  },[trial]);
  const [undo,setUndo]=useState<ReturnType<typeof themePair>>();
  const mode=useThemeMode(preferences.theme,trial);
  const pair=themePair(preferences);
  const preview=selectTheme(pair,trial || '');
  const light=themeStyle(preview.light) ?? themeStyles[0];
  const dark=themeStyle(preview.dark) ?? themeStyles[0];
  const activeTheme=mode==='dark'?dark:light;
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
    if (!source) return;
    try {
      if (source.size > 100_000) throw new Error('设置文件过大');
      const data = JSON.parse(await source.text());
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
    } catch (error) { onNotice(`导入失败：${String(error)}`, 'error'); }
  }
  const sections = [
    ['appearance', '外观'], ['editor', '编辑器'], ...(window.devkitDesktop ? [['window', '窗口与托盘']] : []),
    ['performance', '性能'], ['data', '数据与偏好'], ['keys', '键盘操作'], ['guide', '使用说明'], ['about', '关于'],
  ];
  return <div className="settings-page" ref={panel} data-section={single ? current : undefined}><div className="settings-heading"><h1>偏好设置</h1><p>偏好设置保存在本机，任务内容默认只留在内存中。</p></div>
    {single && <label className="settings-picker">
      <span>设置分组</span>
      <select value={current} onChange={event => showGroup(event.target.value)}>
        {sections.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {window.devkitPlugins && <button className="text-button" type="button" onClick={() => openPluginManager()}>官方插件</button>}
    </label>}
    <nav hidden={single} className="settings-index" aria-label="偏好设置目录">{sections.map(([key, label]) =>
      <button key={key} type="button" aria-current={current === key ? "location" : undefined} onClick={() => showGroup(key)}>{label}</button>)}{window.devkitPlugins && <button type="button" onClick={() => openPluginManager()}>官方插件</button>}</nav>
    <section id="preference-appearance" tabIndex={-1} className="settings-section"><h2><Monitor size={17} />外观</h2>
      <div className="setting-row">
        <span><strong>明暗模式</strong><small>跟随系统时会自动响应系统主题变化</small></span>
        <SegmentedControl label="明暗模式" value={preferences.theme} onChange={(theme) => update({ theme })}
          options={[{ value: 'system', label: '跟随系统' }, { value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }]} />
      </div>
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
      <FloatingDetails className="setting-theme-library" panelTitle="主题风格" onToggle={e=>{if(!e.currentTarget.open)setTrial?.('')}}>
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
          <div className="theme-picker-scroll">
          <div className="theme-picker-header">
            <div className="theme-picker-summary">
              <strong>当前主题：{activeTheme.name}</strong>
              <p>选择要调整的模式，再试用主题。应用后保存在本机。</p>
            </div>
            <SegmentedControl label="应用范围" className="theme-picker-mode" value={target} onChange={value=>{setTrial?.('');setTarget(value)}}
              options={[{value:'both',label:'明暗'},{value:'light',label:'仅浅色'},{value:'dark',label:'仅深色'}]}/>
          </div>
          <ThemeSamples preview={{light:light.preview.light,dark:dark.preview.dark}}/>
          <div className="theme-options">{themeStyles.map(style => {
            const selected = target==='both' ? preview.light===preview.dark && normalizeThemeStyle(preview.light)===style.id
              : normalizeThemeStyle(preview[target])===style.id;
            return <label key={style.id} className="theme-option" data-preview-style={style.id} data-selected={selected ? 'true' : undefined}>
              <input type="radio" name="theme-style" value={style.id} checked={selected} onChange={() => setTrial?.({target,key:style.key ?? style.id})} />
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
                    <span className="theme-option-tag">{selected?'已选':'试用'}</span>
                  </span>
                  <span className="theme-swatches" aria-hidden="true">
                    {style.colors.map(color => <i key={color} style={{ background: color }} />)}
                  </span>
                </span>
                <small>{style.description}</small>
              </span>
            </label>;
          })}</div>
          </div>
          {trial && <div className="theme-actions"><span>正在试用 · 30 秒后恢复</span>
            <button type="button" className="secondary-button" onClick={()=>setTrial?.('')}>取消试用</button>
            <button type="button" className="run-button primary-button" disabled={!themeStyle(trial.key)} onClick={()=>{setUndo(pair);applyTheme(preview)}}>应用主题</button></div>}
          {!trial && undo && <div className="theme-actions"><button type="button" className="text-button"
            onClick={()=>{applyTheme(undo);setUndo(undefined)}}>撤销上次主题更改</button></div>}
        </div>
      </FloatingDetails>
      <ThemeVisibility/>
      <LayoutSettings reset={()=>{setUndo(undefined);applyTheme({light:'default',dark:'default'})}} />
      <div className="setting-row">
        <span><strong>界面密度</strong><small>调整工具列表和工作区的留白</small></span>
        <SegmentedControl label="界面密度" value={preferences.density} onChange={(density) => update({ density })}
          options={[{ value: 'comfortable', label: '舒适' }, { value: 'compact', label: '紧凑' }]} />
      </div>
      <label className="setting-row"><span><strong>启动页面</strong><small>直接进入指定工具；不自动保存输入内容</small></span><select value={hasTool(preferences.startup) ? preferences.startup : 'home'} onChange={event => update({ startup: event.target.value as Preferences['startup'] })}><option value="home">工作台总览</option>{tools.map(tool => <option key={tool.id} value={tool.id}>{tool.name}</option>)}</select></label></section>
    <section id="preference-editor" tabIndex={-1} className="settings-section"><h2>编辑器</h2><label className="setting-row"><span><strong>代码字号</strong><small>应用到所有任务和颜色代码区域</small></span><span className="font-slider"><code style={{ fontSize: preferences.fontSize }}>Aa 01</code><input aria-label="代码字号" list="font-size-ticks" type="range" min={12} max={18} value={preferences.fontSize} onChange={event => update({ fontSize: Number(event.target.value) })} /><datalist id="font-size-ticks">{[12,13,14,15,16,17,18].map(size => <option key={size} value={size} />)}</datalist><output>{preferences.fontSize} px</output></span></label>
      <div className="setting-row">
        <span><strong>默认缩进</strong><small>Tab 缩进即时生效；格式化默认值用于新任务</small></span>
        <SegmentedControl label="默认缩进" value={preferences.indent} onChange={(indent) => update({ indent })}
          options={[{ value: '2', label: '2 空格' }, { value: '4', label: '4 空格' }]} />
      </div>
      <div className="setting-row">
        <span><strong>默认布局</strong><small>任务中可以单独切换或最大化编辑区</small></span>
        <SegmentedControl label="默认布局" value={preferences.layout} onChange={(layout) => update({ layout })}
          options={[{ value: 'split', label: '左右分栏' }, { value: 'stack', label: '上下布局' }]} />
      </div>
      <label className="setting-row"><span><strong>自动换行</strong><small>长行在编辑区内折行显示</small></span><input className="liquid-toggle" role="switch" type="checkbox" checked={preferences.wrap} onChange={event => update({ wrap: event.target.checked })} /></label></section>
    <WindowCloseSetting />
    <section id="preference-performance" tabIndex={-1} className="settings-section">
      <h2><Monitor size={17} />性能</h2>
      <div className="setting-row">
        <span><strong>运行模式</strong><small>性能模式减少动效与背景模糊，并降低状态和文件日志的自动刷新频率。</small></span>
        <SegmentedControl label="运行模式" value={preferences.displayMode} onChange={(displayMode) => update({ displayMode })}
          options={[{ value: 'normal', label: '正常模式' }, { value: 'performance', label: '性能模式' }]} />
      </div>
    </section>
    <section id="preference-data" tabIndex={-1} className="settings-section"><h2><ShieldCheck size={17} />数据与偏好</h2><p>“导出设置与收藏”生成 devkit-settings.json，包含偏好设置及收藏的工具标识，不含工作任务或插件安装包。</p><p>主题、编辑器设置、共享栏目顺序和收藏会自动保存。任务需通过顶部“保存工作区”主动导出，恢复时作为新任务打开。密码、JWT、HMAC、一次性验证码及从这些结果派生的任务默认从工作区文件中排除；颜色任务与图片不写入工作区文件。</p><div className="settings-buttons"><button className="secondary-button" onClick={() => void exportSettings()}><Download size={14} />导出设置与收藏</button><button className="file-pick-button" onClick={() => file.current?.click()}><Upload size={14} />导入设置</button><button className="text-button" onClick={async () => { const old = preferences; if (!await reviewPreferences(defaultPreferences)) return; setUndo(undefined); onChange(defaultPreferences); onNotice('偏好设置已恢复默认', 'success', () => undoPreferences(old, defaultPreferences)); }}><RotateCcw size={14} />恢复默认偏好</button></div><input ref={file} hidden type="file" accept=".json" aria-label="导入设置文件" onChange={event => { void importSettings(event.target.files?.[0]); event.target.value = ''; }} /></section>
    <section id="preference-keys" tabIndex={-1} className="settings-section"><h2><Keyboard size={17} />键盘操作</h2><dl className="shortcut-list"><div><dt>搜索工具、任务文件与共享资源</dt><dd><kbd>{modShortcut('K')}</kbd></dd></div><div><dt>执行当前任务</dt><dd><kbd>{modShortcut('↵')}</kbd></dd></div><div><dt>查找文本</dt><dd>编辑器内 <kbd>{modShortcut('F')}</kbd></dd></div><div><dt>新建同类任务</dt><dd>点击工具标题旁的「新任务」</dd></div><div><dt>任务标签导航</dt><dd>方向键 / Home / End，Delete 或中键关闭</dd></div><div><dt>离开编辑区</dt><dd>Esc，然后 Tab</dd></div></dl></section>
    <section id="preference-guide" tabIndex={-1} className="settings-section" aria-labelledby="devkit-guide-heading">
      <h2 id="devkit-guide-heading"><BookOpen size={17} aria-hidden="true" />使用说明</h2>
      <div className="settings-guide-card">
        <div className="setting-row">
          <span>
            <strong>全部共享栏目使用指南与实战接入方案</strong>
            <small>查阅 {workspaceModules.length} 个共享栏目的操作与权限，或按工具名称和用途搜索本地工具说明。</small>
          </span>
          <button type="button" className="run-button" aria-haspopup="dialog" onClick={() => onOpenGuide?.({ tab: 'shared' })}>
            <BookOpen size={14} aria-hidden="true" />
            <span>打开使用说明</span>
          </button>
        </div>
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
      <AboutDetails onNotice={onNotice} />
    </section>
  </div>;
}
