import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Columns2, Copy, FolderKanban, GitCompare, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings2, Trash2, Variable } from 'lucide-react';
import type { Profile } from '../shared/projects.mjs';
import { Modal } from './project-components';
import { TextInput } from './TextControl';
import ActionPopover from './ActionPopover';
import SegmentedControl from './SegmentedControl';
import { profilePresentation } from './project-directory';

const collapseKey = 'devkit:project-profiles-collapsed';
function initiallyCollapsed() {
  try { return localStorage.getItem(collapseKey) === '1'; } catch { return false; }
}

type ProfileActions = {
  busy: boolean;
  create: () => void;
  edit: () => void;
  copy: () => void;
  variables: () => void;
  remove: () => void;
  canRemove: boolean;
};

function ManageProfiles({ actions, includeCreate }: { actions: ProfileActions; includeCreate: boolean }) {
  const { busy, create, edit, copy, variables, remove, canRemove } = actions;
  return <ActionPopover className="pc-profile-tools" triggerClassName="secondary-button" label="管理档案"
    trigger={<><Settings2 size={15} />管理档案</>}>
    {includeCreate && <button type="button" disabled={busy} onClick={create}><Plus size={15}/>新建配置档案</button>}
    <button type="button" disabled={busy} onClick={edit}><Settings2 size={15}/>编辑当前档案</button>
    <button type="button" disabled={busy} onClick={variables}><Variable size={15}/>管理变量</button>
    <button type="button" disabled={busy} onClick={copy}><Copy size={15}/>复制档案</button>
    <button type="button" className="pc-delete" disabled={busy || !canRemove}
      title={canRemove ? undefined : '至少保留一份配置档案'} onClick={remove}><Trash2 size={15}/>删除档案</button>
  </ActionPopover>;
}

function Directory({ profiles, profile, search, filter, choose, collapse, actions, busy, scoped, temporary }: {
  profiles: Profile[]; profile: Profile; search: string;
  filter: (value: string) => void; choose: (id: string) => void; collapse: () => void;
  actions?: ProfileActions; busy: boolean; scoped: boolean; temporary: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const term = search.trim().toLocaleLowerCase();
  const matches = profiles.filter(item => item.name.toLocaleLowerCase().includes(term));
  useLayoutEffect(() => {
    const selected = list.current?.querySelector('.selected');
    if (selected) selected.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    else if (list.current) list.current.scrollTop = 0;
  }, [search, profile.id]);
  return <aside className="pc-profiles" aria-label="配置档案">
    {!temporary && <header>
      <strong>配置档案</strong><small>{profiles.length}</small>
      <button type="button" className="icon-button" title="收起档案栏" aria-label="收起档案栏" onClick={collapse}>
        <PanelLeftClose size={16}/>
      </button>
    </header>}
    <label className="pc-directory-query"><Search size={15}/>
      <TextInput type="search" aria-label="搜索档案" placeholder="搜索档案" value={search}
        onChange={event => filter(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            list.current?.querySelector<HTMLButtonElement>('.pc-profile:not(:disabled)')?.focus();
          }
        }}/>
    </label>
    <div className="pc-profile-results" ref={list} role="group" aria-label="切换配置档案"
      onKeyDown={event => {
        if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key) || event.altKey || event.metaKey) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.pc-profile:not(:disabled)'));
        if (!buttons.length) return;
        event.preventDefault();
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
        buttons[(next + buttons.length) % buttons.length].focus();
      }}>
      {matches.map(item => <button key={item.id} type="button" disabled={busy}
        className={'pc-profile' + (profile.id === item.id ? ' selected' : '')}
        aria-pressed={profile.id === item.id} title={[item.name,item.description].filter(Boolean).join(' · ')}
        onClick={() => choose(item.id)}>
        <FolderKanban size={17}/>
        <span><strong>{item.name}</strong>
          <small>{item.projects.length} 个项目{!scoped && ' · ' + item.variables.length + ' 个变量'}</small>
        </span>
        {profile.id === item.id && <Check size={15} aria-hidden/>}
      </button>)}
      {!matches.length && <div className="pc-no-profiles" role="status">
        <p>没有匹配的档案</p><button className="text-button" onClick={() => filter('')}>清除搜索</button>
      </div>}
    </div>
    {actions && !temporary && <footer>
      <button type="button" className="text-button" disabled={busy} onClick={actions.create}><Plus size={15}/>新建档案</button>
      <ManageProfiles actions={actions} includeCreate={false}/>
    </footer>}
  </aside>;
}

export default function ProjectProfiles({ profiles, profile, select, compare, actions, busy, scoped, dataActions,
  notices, children, active }: {
  profiles: Profile[]; profile: Profile; select: (id: string) => void; compare: () => void;
  actions?: ProfileActions; busy: boolean; scoped: boolean; active: boolean; dataActions: ReactNode;
  notices: ReactNode; children: ReactNode;
}) {
  const [preference, setPreference] = useState<'auto'|'expand'|'collapse'>(() => initiallyCollapsed() ? 'collapse' : 'auto');
  const [temporary, setTemporary] = useState(false);
  const [query, setQuery] = useState('');
  const [size, setSize] = useState({ narrow: false, fits: true });
  const header = useRef<HTMLElement>(null);
  const sample = useRef<HTMLDivElement>(null);
  const fixed = useRef<HTMLDivElement>(null);
  const switcher = useRef<HTMLButtonElement>(null);
  const { narrow, fits } = size;
  const mode = profilePresentation(profiles.length, narrow, fits, preference);
  const popup = narrow || !actions;
  const expanded = !popup && mode === 'sidebar';
  const inline = !actions ? !narrow && fits && profiles.length > 1 && profiles.length <= 5 : mode === 'inline';
  const several = profiles.length > 1;
  const shortList = several && profiles.length <= 5;
  // The sample has the same type, padding and spacing as the direct controls.
  // Measure the complete names, even while showing the sidebar or a single label.
  useLayoutEffect(() => {
    const row = header.current, names = sample.current, tools = fixed.current;
    if (!row || !names || !tools) return;
    function measure() {
      if (!row?.clientWidth || !names || !tools) return;
      const narrow = row.clientWidth < 960;
      const fits = names.scrollWidth + tools.scrollWidth + 16 <= row.clientWidth;
      setSize(old => old.narrow === narrow && old.fits === fits ? old : { narrow, fits });
    }
    const observer = new ResizeObserver(measure);
    for (const element of [row,names,tools]) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!popup || !active) setTemporary(false);
  }, [popup, active]);
  useEffect(() => {
    if (!profiles.some(item => item.id === profile.id && item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))) {
      setQuery('');
    }
  }, [profile.id]);
  function toggle(open: boolean) {
    if (popup) setTemporary(open);
    else {
      setPreference(open ? 'expand' : 'collapse');
      try {
        if (open) localStorage.removeItem(collapseKey);
        else localStorage.setItem(collapseKey,'1');
      } catch { /* Local view preference only. */ }
    }
    requestAnimationFrame(() => {
      if (open && !popup) {
        header.current?.parentElement?.querySelector<HTMLInputElement>('.pc-directory-query input')?.focus({ preventScroll:true });
      } else if (!open) switcher.current?.focus({ preventScroll: true });
    });
  }
  function choose(id: string) {
    if (profile.id !== id) select(id);
    if (popup) toggle(false);
  }
  const directory = <Directory profiles={profiles} profile={profile} actions={actions} scoped={scoped}
    filter={setQuery} search={query} busy={busy} temporary={popup} collapse={() => toggle(false)} choose={choose}/>;
  const options = shortList ? profiles.map(item => ({ value: item.id, label: item.name })) : [];
  const compareAction = several && <button className="secondary-button pc-compare-trigger" type="button" disabled={busy}
    title="对比方案" aria-label="对比方案" onClick={compare}><GitCompare size={15}/><span>对比方案</span></button>;
  const summary = <small className="pc-total" title={profile.description}>{profile.projects.length} 个项目</small>;
  return <>
    <header className="pc-directory-head" ref={header}>
      <h1 className="pc-accessible-name">项目中心</h1>
      <div className="pc-measure-window" aria-hidden inert>
        <div className="pc-profile-sample" ref={sample}>
          <PanelLeftOpen size={30}/>
          {shortList && <div className="segmented-control pc-inline-profiles">
            {options.map(item => <button type="button" key={item.value} tabIndex={-1}>{item.label}</button>)}
          </div>}
          {actions && <span className="secondary-button"><Settings2 size={15}/>管理档案</span>}
          {several && <span className="secondary-button"><GitCompare size={15}/>对比方案</span>}
          {summary}
        </div>
      </div>
      <div className="pc-profile-picker">
        {actions && (inline || expanded) ?
          <button ref={switcher} type="button" className="icon-button pc-profile-switch"
            aria-label={expanded ? '收起档案栏' : '展开档案栏'} title={expanded ? '收起档案栏' : '展开档案栏'}
            aria-expanded={expanded} onClick={() => toggle(!expanded)}>
            {expanded ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}
          </button> : null}
        {!actions && !several ? <h2 className="pc-current-profile" title={profile.name}>{profile.name}</h2>
          : inline ? <SegmentedControl label="切换配置档案" className="pc-inline-profiles" options={options}
          disabled={busy} value={profile.id} onChange={choose}/> : expanded ?
          <h2 className="pc-current-profile" tabIndex={0} title={[profile.name,profile.description].filter(Boolean).join(' · ')}>{profile.name}</h2> :
          <button ref={switcher} type="button" className="pc-profile-switch pc-current-profile"
            title={[profile.name,profile.description].filter(Boolean).join(' · ')}
            aria-haspopup={popup ? 'dialog' : undefined} aria-expanded={temporary}
            aria-label={'切换配置档案，当前为' + profile.name} onClick={() => toggle(true)}>
            <Columns2 size={16}/><strong>{profile.name}</strong>
            {several && <small>{profiles.length} 份档案</small>}<ChevronDown size={14}/>
          </button>}
        {!expanded && actions && <ManageProfiles actions={actions} includeCreate/>}
        {compareAction}
        {summary}
      </div>
      <div className="pc-directory-commands" ref={fixed}>{dataActions}</div>
    </header>
    {notices}
    <div className="pc-shell" data-profiles-open={expanded}>
      {expanded && directory}
      {children}
    </div>
    {popup && temporary && <Modal className="pc-profile-dialog" title={'切换配置档案 · ' + profiles.length}
      close={() => toggle(false)} closeLabel="关闭档案列表">{directory}</Modal>}
  </>;
}
