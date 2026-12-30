import { sessionCaption } from './session-presentation';
import {savedConnection} from './lan-protocols';
import { measureDirectoryRoom, updateDirectoryRoom } from './directory-room';
import { SessionDock, SessionToolTarget } from './SessionDock';
import { SessionTransfers } from './session-transfers';
import { SessionFullscreen } from './session-fullscreen';
import FullscreenSessions from './FullscreenSessions';
import { createPortal } from 'react-dom';
import { ToastStack, type Notice, type NoticeKind, type Notify } from './ToastStack';
import HostEditor from './LanHostEditor';
import { empty, titles, useSessionProfiles } from './lan-session-profiles';
import LanHostMenu, { type HostMenuPosition } from './LanHostMenu';
import { TextInput } from './TextControl';
import { DirectorySplitter, HostGrip, SessionRows, treeKeys, useDirectorySettings } from './HostSessionTree';
import { afterSessionClose, connectionLabels, directorySection, inverseHostMove, sessionName, sessionToResume, summaryState,
  type ConnectionState, type HostMove, type SessionEntry } from './host-tree';
import Skeleton from './Skeleton';
import { Fragment, useCallback, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, LocateFixed, PanelLeftClose, PanelLeftOpen, RefreshCw, Cable, Ellipsis, Maximize, Check, Monitor, Pencil, Pin, Plus, Power, Radar, Search, Server, Terminal, Trash2, Upload, X } from 'lucide-react';
import { Modal, ModalCancel } from './project-components';
import { useConfirmation } from './Confirmation';
import LanHostImport from './LanHostImport';
import LanDiscovery from './LanDiscovery';
import { groupLanHosts, lanMonitorLabels, lanRequest, migrateLanHosts } from './lan-api';
import type { HostDiagnostic, HostDraft, LanHost, ManagedModule } from './lan-api';
import { jarRequest } from './jar-api';
import { nginxRequest } from './nginx-api';
import type { HostGroup } from './lan-api';
import { ensureLanMonitor, monitorRequest, type LanMonitorStatus } from './monitor-api';
import { usePerformanceMode } from './DisplayMode';
import { remoteAccess } from './workspace-remote';
import { sharedLanInventory } from './lan-api';
import { useRelatedCreation, useWorkspaceFeedback, useWorkspaceGuard } from './related-workspaces';
import { missingResourceLink, openWorkspaceLink, useWorkspaceResource } from './workspace-links';
import './lan-hosts.css';
import './lan-directory.css';

import { workspacePlugin } from './WorkspacePlugin';
import { openPluginManager, useOfficialPlugins } from './official-plugins';
import type { SessionField } from '../shared/workspace-plugins.mjs';

export function fileSessionLabel(name: string, fields: SessionField[] = [], options?: LanHost['options']) {
  const labels = fields.flatMap(field => {
    if (!field.identity || !field.choices) return [];
    const choice = field.choices.find(entry => entry.value === (options?.[field.key] ?? field.default));
    return choice ? [choice.label] : [];
  });
  if (labels.length === 1 && labels[0].startsWith(name)) return labels[0];
  return [name, ...labels].join(' · ');
}

type DisplayTabProps = {
  id: string; name: string; endpoint: string; portal: boolean; fullscreen: boolean;
  summaryTarget: HTMLDivElement | null; onHostsChanged: (hosts: LanHost[]) => void;
  onConnectionState?: (state: ConnectionState) => void;
};
type RemoteDesktopProps = { host: LanHost; close: () => void; direct: () => void };
const SftpSession = lazy(() => import('./SftpSession'));
const SshTerminal = lazy(() => import('./SshTerminal'));
const networkEndpoint = (host: LanHost) => host.mode === 'share' ? host.address : `${host.user ? `${host.user}@` : ''}${host.address.includes(':') ? `[${host.address}]` : host.address}:${host.port}`;
const loopback = /^(localhost\.?|127\.(?:\d+\.){2}\d+|\[::1\])$/i;
function workbenchLink(address: string) {
  try {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || ['0.0.0.0', '[::]'].includes(url.hostname)) return undefined;
    return !loopback.test(url.hostname) || loopback.test(location.hostname) ? url.origin : undefined;
  } catch { return undefined; }
}
let nextTab = 1;

// Confirmation resolves before the dialog's exit animation finishes. Until
// its native close event, the tree is inert and focus() is silently ignored.
function focusAfterCommit(focus: () => void) {
  requestAnimationFrame(() => {
    const closing = document.querySelector<HTMLDialogElement>('.motion-presence[data-state=closing] > .confirm-dialog[open]');
    if (closing) closing.addEventListener('close', focus, { once: true });
    else focus();
  });
}

export default function LanHosts({ active, onOpenMonitor, onNotice, initialDraft, consumeDraft, portal = false }: { onNotice?: Notify; initialDraft?: Partial<HostDraft>; consumeDraft?: () => void; active: boolean; onOpenMonitor: (id: string) => void; portal?: boolean }) {
  const services = remoteAccess()?.services;
  const { registry, plugins } = useOfficialPlugins();
  const { protocols } = registry;
  const {profiles,protocolIcon,protocolName}=useSessionProfiles();
  const endpoint=(host:LanHost)=>{
    const profile=profiles[host.mode], summary=profile?.summary;
    if (summary && host.options?.[summary.key]!=null) return host.address+' · '+host.options[summary.key]+' '+summary.unit;
    return profile?.kind==='device' ? host.address : networkEndpoint(host);
  };
  const fileMode=(mode:string)=>mode==='sftp'||profiles[mode]?.kind==='files';
  const terminalMode=(mode:string)=>mode==='ssh'||['terminal','device'].includes(profiles[mode]?.kind);
  const modes = useMemo(() => Object.keys(protocols).filter((mode): mode is HostDraft['mode'] =>
    Object.hasOwn(protocolIcon, mode) && (!portal || profiles[mode]?.kind !== 'device')), [protocols, portal, profiles, protocolIcon]);
  const secondary=Object.values(profiles).find(p=>p.kind==='display' && p.secondary);
  const isDisplay=(mode:string)=>profiles[mode]?.kind==='display';
  const displayPanels=useMemo(()=>Object.fromEntries(Object.values(profiles)
    .filter(p=>p.component && protocols[p.slot]).map(p=>[p.slot,workspacePlugin<DisplayTabProps>(protocols[p.slot],p.component!)])),[profiles,protocols]);
  const available = portal ? !!services?.['lan-hosts'].enabled : !!window.devkitDesktop?.lanHosts;
  const allowed = (key: 'edit' | 'diagnose' | 'terminal' | 'files' | 'discover' | 'wake') => !portal || services?.['lan-hosts'][key] === true;
  const monitorAvailable = portal ? !!services?.monitor.enabled : !!window.devkitMonitor;
  const guard = useWorkspaceGuard();
  const feedback = useWorkspaceFeedback();
  const statusSeconds = usePerformanceMode() ? 15 : 5;
  const [statuses, setStatuses] = useState<LanMonitorStatus[]>([]);
  const [inventory, setHosts] = useState<LanHost[]>([]);
  const hosts = useMemo(() => inventory.filter(host => modes.includes(host.mode)), [inventory, modes]);
  const inventoryIndex = useMemo(() => new Map(inventory.map(host => [host.id, host])), [inventory]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<LanHost | 'new' | null>(null);
  const [selectJump, setSelectJump] = useState<((id: string) => void) | null>(null);
  const [seed, setSeed] = useState<Partial<HostDraft>>();
  useEffect(() => {
    if (active && loaded && initialDraft) {
      consumeDraft?.();
      if (!initialDraft.mode || modes.includes(initialDraft.mode)) {
        setSeed(initialDraft); setError(''); setEditing('new');
      }
    }
  }, [active, loaded, initialDraft, consumeDraft, modes]);
  const [discovering, setDiscovering] = useState(false);
  const [importing, setImporting] = useState(false);
  const [diagnostic, setDiagnostic] = useState<{ host: LanHost; result: HostDiagnostic }>();
  const [displayHost, setDisplayHost] = useState<LanHost>();
  const dialogProfile=displayHost && isDisplay(displayHost.mode) ? profiles[displayHost.mode] : secondary;
  const RemoteDesktop=useMemo(()=>dialogProfile?.dialog && protocols[dialogProfile.slot] &&
    workspacePlugin<RemoteDesktopProps>(protocols[dialogProfile.slot],dialogProfile.dialog),[dialogProfile,protocols]);
  const [lastImport, setLastImport] = useState<{ ids: string[]; total: number; only: boolean }>();
  const [filterGroup,setFilterGroup]=useState('');
  const [filterMode,setFilterMode]=useState('');
  const [connectionError,setConnectionError]=useState<{id:string;message:string}>();
  const [query, setQuery] = useState(''), [busy, setBusy] = useState(false);
  const [notice, setToast] = useState<Notice | null>(null), nextNotice = useRef(0);
  const [error, setError] = useState(''), [inventoryError, setInventoryError] = useState('');
  function setNotice(message: string, kind: NoticeKind = 'success') {
    if (onNotice && !document.fullscreenElement) onNotice(message, kind);
    else setToast({ message, kind, id: ++nextNotice.current });
  }
  useEffect(() => { if (!active) setToast(null); }, [active]);
  const [browsing, setBrowsing] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const layout = useDirectorySettings();
  const center = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const recent = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const element = center.current;
    if (!element || !active) return;
    const measure = () => { if (element.clientWidth) setNarrow(element.clientWidth < 746); };
    const observer = new ResizeObserver(measure);
    measure(); observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  function expandHost(id: string) {
    setCollapsed(prev => { if (!prev.has(id)) return prev; const next = new Set(prev); next.delete(id); return next; });
  }
  const [focusedHost, setFocusedHost] = useState('');
  const [menu, setMenu] = useState<HostMenuPosition | null>(null);
  useEffect(() => { if (!active) setMenu(null); }, [active]);
  const linked = useWorkspaceResource('lan-hosts'), linkedRow = useRef<HTMLLIElement>(null);
  const linkedExists = hosts.some(host => host.id === linked);
  useEffect(() => {
    if (active && linked && linkedExists) { setLastImport(undefined); setQuery(''); setFilterGroup(''); setFilterMode(''); if (!narrow) layout.update({ collapsed: false }); setBrowsing(true); setFocusedHost(linked); setMenu({ id: linked }); }
  }, [active, linked, linkedExists]);
  useEffect(() => { if (active && linked && focusedHost === linked) linkedRow.current?.scrollIntoView({ block: 'nearest' }); }, [active, linked, focusedHost, query]);
  const connections = useRef<HTMLElement>(null), terminalArea = useRef<HTMLElement>(null);
  const openingTerminal = useRef<{ tab: number; origin: Element | null } | null>(null);
  function focusSession() {
    focusAfterCommit(() => {
      if (document.querySelector('dialog[open]')) return;
      const panel = terminalArea.current?.querySelector<HTMLElement>('[data-session-panel]:not([hidden])');
      const view = panel?.querySelector<HTMLElement>('.xterm-helper-textarea:not([hidden] *),[data-session-focus]:not([hidden]) canvas');
      (view || panel)?.focus({ preventScroll: true });
    });
  }
  function focusHost(id: string) {
    focusAfterCommit(() => {
      const target = connections.current?.querySelector<HTMLElement>(`[data-host-id="${CSS.escape(id)}"] .lan-connection-select`)
        ?? connections.current?.querySelector<HTMLInputElement>('.lan-search input');
      const split = target?.closest<HTMLElement>('.lan-layout');
      if (split) updateDirectoryRoom(split);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // After a fullscreen session closes the directory is measured at its
      // restored size on the next paint. Keep the focused host in that view.
      requestAnimationFrame(() => {
        if (!target || document.activeElement !== target) return;
        const rect = target.getBoundingClientRect();
        const bounds = target.closest('.workspace, .portal-content')?.getBoundingClientRect();
        if (rect.bottom > (bounds?.bottom ?? innerHeight) || rect.top < (bounds?.top ?? 0))
          target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      });
    });
  }
  const [sessions, setTabs] = useState<SessionEntry[]>([]), [selectedId, setSelected] = useState<number>();
  const sessionState=useCallback((id:number,state:ConnectionState)=>{
    setTabs(rows=>rows.some(item=>item.id===id && item.state!==state)
      ? rows.map(item=>item.id===id?{...item,state}:item):rows);
  },[]);
  const tabs = sessions.filter(tab => available && protocols[tab.host.mode] === tab.provider &&
    canConnect(tab.host.mode) && inventoryIndex.get(tab.host.id)?.mode === tab.host.mode &&
      (!portal || !isDisplay(tab.host.mode) || inventoryIndex.get(tab.host.id)?.canDisplay));
  const selected = tabs.some(tab => tab.id === selectedId) ? selectedId : tabs.at(-1)?.id;
  const currentTab=tabs.find(item=>item.id===selected);
  const byHost = new Map<string, SessionEntry[]>();
  for (const entry of tabs) {
    const rows = byHost.get(entry.host.id) ?? [];
    rows.push(entry); byHost.set(entry.host.id, rows);
  }
  function label(entry: SessionEntry) {
    const name = sessionName(entry, protocolName[entry.host.mode] || entry.host.mode);
    return entry.alias && tabs.some(t => t.id !== entry.id && t.alias === entry.alias) ? name + ' #' + entry.id : name;
  }
  const transferSummaries = useRef(new Map<number, string>());
  const liveTabs = useRef({ tabs, selected });
  useLayoutEffect(() => { liveTabs.current = { tabs, selected }; });
  const filesAllowed = allowed('files');
  const previouslyAllowed = useRef(filesAllowed);
  useEffect(() => {
    if (previouslyAllowed.current && !filesAllowed && sessions.some(tab => tab.host.mode === 'ssh' || fileMode(tab.host.mode))) {
      feedback('文件传输权限已收回，会话中的文件队列已关闭。请核对目标文件后再安排传输。');
    }
    previouslyAllowed.current = filesAllowed;
  }, [filesAllowed, sessions]);
  function selectSession(id:number){
    const tab = tabs.find(item => item.id === id);
    if (!tab) return;
    recent.current.set(tab.host.id, id);
    setSelected(id); setFocusedHost(tab.host.id); setBrowsing(false);
    expandHost(tab.host.id); focusSession();
  }
  // The terminal chunk may still be loading. Give its panel the initial
  // focus, so the terminal can take it on mount without mistaking a directory
  // row selected by the user for a temporary focus target.
  useLayoutEffect(() => {
    const opening = openingTerminal.current;
    if (!opening) return;
    openingTerminal.current = null;
    if (opening.tab !== selected || !active || browsing && narrow) return;
    const transferFocus = () => {
      const current = document.activeElement;
      if (current && current !== document.body && current !== opening.origin) return;
      if (current?.closest('dialog, .lan-session-dock, .lan-search')) return;
      const panel = terminalArea.current?.querySelector<HTMLElement>('[data-session-panel]:not([hidden])');
      (panel?.querySelector<HTMLElement>('.xterm-helper-textarea') ?? panel)?.focus({ preventScroll: true });
    };
    // A fast fingerprint check can finish while the native modal is still
    // closing. Wait for its focus restoration, never for the server greeting.
    const closing = document.querySelector<HTMLDialogElement>('.motion-presence[data-state=closing] > .confirm-dialog[open]');
    if (!closing) return transferFocus();
    closing.addEventListener('close', transferFocus, { once: true });
    return () => closing.removeEventListener('close', transferFocus);
  }, [selected, active, browsing]);
  const requestVersion = useRef(0), working = useRef(false);
  const confirm = useConfirmation();
  const finishCreation = useRelatedCreation('lan-hosts', active && loaded && allowed('edit') && !busy, from => {
    setError('');
    setSeed(from === 'jar' || from === 'nginx' ? { modules: { jar: from === 'jar', nginx: from === 'nginx' } } : undefined);
    setEditing('new');
  });
  function closeEditor() { if (editing && editing !== 'new') focusHost(editing.id); setSelectJump(null); setEditing(null); setError(''); finishCreation(); }
  async function load(signal?: AbortSignal) {
    const version = ++requestVersion.current;
    if (portal) {
      const { hosts, statuses } = await sharedLanInventory(signal);
      if (version !== requestVersion.current || signal?.aborted) return;
      setHosts(hosts.map(host => ({ ...empty, hasPassword: false, ...host })));
      setStatuses(statuses);
    } else {
      const saved = await lanRequest<LanHost[]>('list');
      if (version !== requestVersion.current || signal?.aborted) return;
      setHosts(saved);
    }
    setInventoryError(''); setLoaded(true);
  }
  useEffect(() => {
    if (!available || !active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(initial = false) {
      try {
        if (!portal) await migrateLanHosts();
        if (initial || !document.hidden && !working.current) await load(controller.signal);
      } catch (error) { if (!controller.signal.aborted && !working.current) setInventoryError((error as Error).message); }
      finally { if (portal && !controller.signal.aborted) timer = setTimeout(() => void refresh(), statusSeconds * 1000); }
    }
    void refresh(true);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, available, portal, statusSeconds]);
  useEffect(() => {
    if (!active || !monitorAvailable || portal) return;
    let mounted = true;
    const refresh = () => { void monitorRequest<LanMonitorStatus[]>('lan-statuses').then(result => { if (mounted) setStatuses(result); }).catch(() => {}); };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, statusSeconds * 1000);
    return () => { mounted = false; clearInterval(timer); };
  }, [active, monitorAvailable, portal, statusSeconds]);
  async function task(run: () => Promise<void>, inlineError = false) {
    if (working.current) return;
    working.current = true; requestVersion.current++;
    setBusy(true); setError('');
    try { await run(); } catch (failure) {
      const message = (failure as Error).message;
      if (inlineError) setError(message); else setNotice(message, 'error');
    }
    finally { working.current = false; setBusy(false); }
  }
  async function verify(host: LanHost) {
    const result = await lanRequest<{ message?: string; fingerprint?: string }>('test', { id: host.id });
    if (!result.fingerprint) { if (result.message) setNotice(result.message); return true; }
    const accepted = await confirm({ title: `信任 ${host.name} 的 SSH 主机指纹？`, detail: <span className="lan-fingerprint"><span>{endpoint(host)}</span><code>{result.fingerprint}</code><span>请与服务器管理员提供的指纹核对。</span></span>, confirm: '信任并连接', primary:true, cancel: '取消连接' });
    if (!accepted) return false;
    try {
      const verified = await lanRequest<{ message: string }>('test', { id: host.id, fingerprint: result.fingerprint });
      setNotice(verified.message); return true;
    } finally { await load(); }
  }
  const preparation = !portal && diagnostic?.result.preparation;
  const suggested = preparation && plugins.find(item => item.id === preparation.id &&
    item.platforms?.includes(preparation.target) && (item.status === 'available' || item.status === 'disabled'));
  async function diagnose(host: LanHost) {
    const result = await lanRequest<HostDiagnostic>('diagnose', { id: host.id });
    setDiagnostic({ host, result });
  }
  function viewInstances(module: ManagedModule, host: LanHost) {
    if (!guard(module)) return;
    const go = () => openWorkspaceLink(module, `host:${host.id}`);
    if (!portal || allowed('edit')) { go(); return; }
    const origin = location.hash;
    void task(async () => {
      const request = module === 'jar' ? jarRequest : nginxRequest;
      const state = await request<{ groups?: HostGroup[] }>('get', { scope: 'inventory-local' });
      if (location.hash !== origin) return;
      if (state.groups?.some(group => group.id === host.id)) go();
      else feedback(`此主机没有向当前访客提供${titles[module]}实例列表。`);
    });
  }
  const restoring = useRef(false);
  const [summaryTarget, setSummaryTarget] = useState<HTMLDivElement | null>(null);
  const [toolTarget, setToolTarget] = useState<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const drawer = (fullscreen || narrow) && !!currentTab;
  const expanded = !drawer && layout.collapsed && !!currentTab;
  const listVisible = !currentTab || (drawer ? browsing : !expanded);
  useEffect(() => { if (!active || !drawer) setBrowsing(false); }, [active, drawer]);
  const [sessionFullscreen] = useState(() => new SessionFullscreen());
  useEffect(() => {
    const update = () => {
      setFullscreen(!!document.fullscreenElement && document.fullscreenElement === terminalArea.current);
      setBrowsing(false);
    };
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  useEffect(() => {
    if (expanded || fullscreen || restoring.current) {
      terminalArea.current?.querySelector<HTMLElement>('[data-session-panel]:not([hidden]) :is(.xterm-helper-textarea, [data-session-focus]:not([hidden]) canvas)')?.focus({ preventScroll: true });
    }
    restoring.current = fullscreen;
  }, [expanded, fullscreen]);
  async function exitSessionFullscreen() {
    if (document.fullscreenElement === terminalArea.current && terminalArea.current) {
      try { await sessionFullscreen.exit(terminalArea.current); }
      catch { setNotice('未能退出全屏，请再试一次。', 'error'); return false; }
    }
    return true;
  }
  async function returnToList(id?: string) {
    if (document.fullscreenElement && !await exitSessionFullscreen()) return;
    setBrowsing(false);
    if (id) focusHost(id);
  }
  // Retire sessions when their provider leaves. Re-registering a protocol must
  // restore the saved profiles without reconnecting to any of them.
  useEffect(() => {
    if (tabs.length !== sessions.length) {
      feedback('连接方式或权限已变化，已关闭 ' + (sessions.length - tabs.length) + ' 个会话。恢复权限后请重新选择连接。');
      setTabs(tabs);
      setSelected(selected);
      if (!tabs.length) returnToList();
    }
    if (displayHost && (!RemoteDesktop || !available || !dialogProfile || !canConnect(dialogProfile.slot) || portal && !inventory.some(h => h.id === displayHost.id && h.canDisplay))) setDisplayHost(undefined);
  }, [sessions, tabs.length, protocols, selected, displayHost, RemoteDesktop]);
  async function closeTab(id: number) {
    const entry = tabs.find(tab => tab.id === id);
    if (!entry) return;
    const host = entry.host;
    const summary = transferSummaries.current.get(id);
    if ((summary || !['failed', 'disconnected'].includes(entry.state)) && !(await confirm({
      title: `关闭 ${host.name} · ${label(entry)}？`,
      context: endpoint(host),
      detail: summary ? `${summary}。关闭会中止当前传输并移除本会话队列，已写入的文件会保留。`
        : '仅断开此会话，其他会话将继续运行。',
      cancel: '保留会话',
      confirm: summary ? '取消传输并关闭' : '关闭会话',
    }))) return;
    if (!summary && transferSummaries.current.has(id)) return void closeTab(id);
    const live = liveTabs.current;
    if (!live.tabs.some(tab => tab.id === id)) return;
    const remaining = live.tabs.filter(tab => tab.id !== id);
    setTabs(items => items.filter(tab => tab.id !== id));
    if (live.selected === id) {
      const next=afterSessionClose(remaining, host.id);
      setSelected(next?.id);
      if(next) {
        recent.current.set(next.host.id, next.id); expandHost(next.host.id); setFocusedHost(next.host.id);
      }
    }
    if (!remaining.length) void returnToList(host.id);
    else if (listVisible) {
      const target = live.selected === id ? afterSessionClose(remaining, host.id) : remaining.find(t => t.id === live.selected);
      focusAfterCommit(() => {
        const button = connections.current?.querySelector<HTMLElement>(`[data-session-id="${target?.id}"]`);
        if (button) button.focus(); else focusHost(host.id);
      });
    } else if (live.selected === id) focusSession();
  }
  function openTab(host: LanHost, origin = document.activeElement) {
    if (!canConnect(host.mode)) return;
    if (!isDisplay(host.mode) && tabs.filter(t => !isDisplay(t.host.mode) && (t.state === 'connected' || t.state === 'connecting')).length >= 16) {
      setNotice('最多同时打开 16 个终端，请先关闭其他会话。', 'info'); return;
    }
    setBrowsing(false); setFocusedHost(host.id); setMenu(null); expandHost(host.id);
    const id = nextTab++;
    recent.current.set(host.id, id);
    setTabs(items => [...items, { id, host, provider: protocols[host.mode], state: isDisplay(host.mode) ? 'open' : 'connecting' }]); setSelected(id);
    openingTerminal.current = terminalMode(host.mode) ? { tab: id, origin } : null;
    if (!openingTerminal.current) focusSession();
  }
  function canConnect(mode: HostDraft['mode']) {
    if (mode === 'share' || !modes.includes(mode)) return false;
    if (profiles[mode]) return !portal || !!profiles[mode].grants?.every(key=>services?.['lan-hosts'][key]===true);
    return allowed('terminal') && (!fileMode(mode) || allowed('files'));
  }
  async function openDesktop(host: LanHost) {
    const display=isDisplay(host.mode)?profiles[host.mode]:secondary;
    if (!display || !canConnect(display.slot)) return;
    if (portal) setDisplayHost(host);
    else if (display.component) openTab(host);
    else if (display.launch) {
      await lanRequest('protocol-call', { slot:display.slot, action:display.launch, payload:{id:host.id} });
      setFocusedHost(host.id);
      focusHost(host.id);
      setNotice(`已请求 ${display.name} 客户端打开 ${host.name}。`);
    }
  }
  function connectionBlock(host: LanHost) {
    if (host.mode === 'share') return portal && !workbenchLink(host.address) ? '当前浏览器无法打开此工作台地址。' : '';
    if (!canConnect(host.mode) || portal && isDisplay(host.mode) && !host.canDisplay) return '当前访客没有此会话的连接权限。';
    if (['ssh', 'sftp'].includes(host.mode) && !host.fingerprint && !(allowed('edit') && allowed('diagnose'))) return '首次连接需由有权限的用户核对 SSH 指纹。';
    return '';
  }
  async function connectProfile(host: LanHost) {
    const origin = document.activeElement;
    setConnectionError(undefined);setFocusedHost(host.id);
    try {
      const reason = connectionBlock(host);
      if (reason) { setNotice(reason, 'info'); return; }
      if (host.mode === 'share') {
        // Keep focus on the source row while the launch button is disabled.
        // The separate workbench can close long after this request resolves.
        if (origin?.matches('.lan-connect-selected')) {
          origin.closest('[data-host-id]')?.querySelector<HTMLButtonElement>('.lan-connection-select')?.focus({ preventScroll: true });
        }
        if (portal) window.open(workbenchLink(host.address), '_blank', 'noopener,noreferrer');
        else {
          const result = await window.devkitDesktop?.openLanHost?.(host.address, host.modules.nginx && !host.modules.jar ? 'nginx' : 'jar');
          if (!result || result.error) throw new Error(result?.error || '远程工作台不可用。');
        }
      } else if (isDisplay(host.mode)) await openDesktop(host);
      else if (!['ssh','sftp'].includes(host.mode) || host.fingerprint || await verify(host)) openTab(host, origin);
    } catch (failure) {
      const message=(failure as Error).message;
      setConnectionError({id:host.id,message});setNotice(`${host.name} · ${message}`,'error');focusHost(host.id);
    }
  }
  async function saveProfile(value: HostDraft, connect = false) {
    const original = editing && editing !== 'new' ? editing : undefined;
    const next = await lanRequest<LanHost[]>('save', { ...value, id: original?.id, revision: original?.revision });
    setHosts(next);

    // Match the normalized endpoint even when editing an address assigns a new profile ID.
    const saved = savedConnection(next, value, inventoryIndex, original?.id, profiles[value.mode]);
    if (!saved) throw new Error('主机已保存，但无法唯一确认对应的连接。未发起连接，请刷新列表后核对账号与跳板机。');
    closeEditor();
    setLastImport(undefined);
    if (filterGroup && filterGroup!==saved.group || filterMode && filterMode!==saved.mode || query && !groupLanHosts([saved],query,endpoint).length){
      setQuery('');setFilterGroup('');setFilterMode('');
    }
    setFocusedHost(saved.id);
    if(connect)await connectProfile(saved);
    else { if (!drawer) layout.update({ collapsed: false }); setBrowsing(true); focusHost(saved.id); }
    if(!connect)setNotice('连接已保存。');
  }
  const showSessions = tabs.length > 0;
  const firstUse = loaded && !hosts.length && !inventoryError;
  const groupChoices=useMemo(()=>[...new Set(hosts.map(item=>item.group).filter((v):v is string=>!!v))].sort((a,b)=>a.localeCompare(b)),[hosts]);
  const grouped = groupLanHosts(lastImport?.only ? hosts.filter(item => lastImport.ids.includes(item.id))
    : hosts.filter(item => (!filterGroup || item.group === filterGroup) && (!filterMode || item.mode === filterMode)),
    lastImport?.only ? '' : query,
    host => [protocolName[host.mode], endpoint(host), ...(byHost.get(host.id) ?? []).map(s => label(s) + ' #' + s.id)].join(' '));
  const filtered = !!(query.trim() || filterGroup || filterMode || lastImport?.only);
  function moveHost(request: HostMove, undoing = false) {
    if (busy || !allowed('edit')) return;
    const order = groupLanHosts(hosts, '', endpoint).flatMap(([, entries]) => entries);
    void task(async () => {
      try {
        const result = await lanRequest<LanHost[]>('move-host', request);
        const updated = result.map(h => portal ? { ...empty, ...h } : h);
        setHosts(updated);
        const moved = updated.find(h => h.id === request.id);
        if (!moved?.layoutRevision) { await load(); return; }
        const reverse = inverseHostMove(order, request, moved.layoutRevision);
        const visible = updated.filter(h => modes.includes(h.mode) && directorySection(h) === directorySection(moved));
        const position = groupLanHosts(visible, '', endpoint)[0]?.[1].findIndex(h => h.id === request.id) ?? -1;
        setToast({ kind: 'success', id: ++nextNotice.current,
          message: undoing ? '已撤销主机顺序调整。' : `${moved.name} 已移至${moved.pinned ? '置顶区' : moved.group || '未分组'}第 ${position + 1} 位。`,
          undo: reverse && !undoing ? () => moveHost(reverse, true) : undefined });
        focusHost(request.id);
      } catch (error) {
        try { await load(); } catch { setInventoryError('暂时无法确认主机顺序，请重新加载。'); }
        throw error;
      }
    });
  }
  function locateSession() {
    if (!currentTab) return;
    clearFilters(); expandHost(currentTab.host.id); setFocusedHost(currentTab.host.id);
    requestAnimationFrame(() => connections.current?.querySelector<HTMLElement>(`[data-session-id="${currentTab.id}"]`)?.focus());
  }
  function clearFilters(){setLastImport(undefined);setQuery('');setFilterGroup('');setFilterMode('');connections.current?.querySelector<HTMLInputElement>('.lan-search input')?.focus()}
  const statusByHost = useMemo(() => new Map(statuses.map(item => [item.hostId, item])), [statuses]);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const returnToRefresh = useRef(false);
  useLayoutEffect(() => {
    if (!returnToRefresh.current || busy) return;
    returnToRefresh.current = false;
    // Retry and refresh replace each other. A later keystroke takes priority.
    if (!active || document.activeElement !== document.body) return;
    (refreshButton.current ?? connections.current?.querySelector<HTMLButtonElement>('.lan-welcome .run-button'))?.focus();
  });
  function refreshHosts(event: React.MouseEvent<HTMLButtonElement>) {
    returnToRefresh.current = document.activeElement === event.currentTarget;
    void task(async () => {
      try { await load(); } catch (failure) { setInventoryError((failure as Error).message); }
    });
  }
  const actions = <>
    {!!hosts.length && !inventoryError && <button className="secondary-button" ref={refreshButton} disabled={busy} onClick={refreshHosts}><RefreshCw size={15}/>刷新</button>}
    {allowed('edit') && <button className="secondary-button" disabled={busy} onClick={()=>setImporting(true)}><Upload size={15}/>导入主机</button>}
    {allowed('discover') && <button className={allowed('edit')?'secondary-button':'run-button'} disabled={busy} onClick={()=>setDiscovering(true)}><Radar size={15}/>发现主机</button>}
    {allowed('edit') && <button className="run-button" disabled={busy || !loaded} onClick={()=>{setError('');setSeed(undefined);setEditing('new')}}><Plus size={16}/>添加主机</button>}
    {portal && !hosts.length && !inventoryError && <button className="secondary-button" ref={refreshButton} disabled={busy} onClick={refreshHosts}>刷新</button>}
  </>;
  function showDirectory() {
    if (drawer) setBrowsing(true);
    else layout.update({ collapsed: false });
    requestAnimationFrame(() => connections.current?.querySelector<HTMLInputElement>('.lan-search input')?.focus());
  }
  function hideDirectory() {
    if (drawer) setBrowsing(false);
    else layout.update({ collapsed: true });
    focusSession();
  }
  const directory = <>
    {drawer && browsing && <button type="button" className="lan-tree-shade" aria-label="收起主机列表" tabIndex={-1} onClick={hideDirectory} />}
    <aside ref={connections} hidden={!listVisible} data-overlay={drawer} onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented && drawer && !(event.target as Element).closest('.lan-host-menu,dialog')) {
        event.preventDefault(); hideDirectory();
      }
    }} className={`lan-connections${firstUse ? ' lan-first-use' : ''}`} aria-label="保存的主机连接">
        {!!hosts.length && <div className="lan-directory-heading">
          <h2>保存的连接</h2>
          {showSessions && <>
            <button type="button" className="icon-button" title="定位活动会话" aria-label="定位活动会话" onClick={locateSession}><LocateFixed size={16} /></button>
            <button type="button" className="icon-button" title="收起列表" aria-label="收起列表" onClick={hideDirectory}>
              {drawer ? <X size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </>}
        </div>}
        {!portal && loaded && hosts.length < inventory.length && <p className="lan-note" role="status">
          {inventory.length - hosts.length} 个连接需要启用对应的连接能力。已保存的档案仍保留。
        </p>}
        {firstUse && <div className="lan-welcome">
          <div className="lan-welcome-art" aria-hidden="true"><Server /><Terminal /><Check /></div>
          <div>
            <h2>{allowed('edit') ? '添加第一台主机' : allowed('discover') ? '发现可用主机' : '暂无可用连接'}</h2>
            <p>{allowed('edit') ? '保存连接后，可以在这里管理远程主机。' : allowed('discover') ? '查找当前网络中的设备，查看可用的连接方式。' : '当前没有向你开放的主机。共享方更新后可刷新查看。'}</p>
            <div className="lan-heading-actions">{actions}</div>
          </div>
        </div>}
        {!!hosts.length && !lastImport?.only && <>
          <div className="lan-filter-row">
            <label className="lan-search"><Search size={16} /><TextInput embedded aria-label="搜索主机" disabled={lastImport?.only} placeholder="主机、地址或会话" title="按名称、协议、地址、标签、分组或会话编号搜索" value={query} onChange={event=>{setMenu(null);setQuery(event.target.value)}}/></label>
            <select aria-label="协议筛选" disabled={lastImport?.only} value={filterMode} onChange={e=>{setMenu(null);setFilterMode(e.target.value)}}>
              <option value="">协议</option>
              {modes.map(id=><option key={id} value={id}>{protocolName[id]}</option>)}
            </select>
            {!lastImport?.only && (filterMode||filterGroup||query) && <button className="icon-button" aria-label="重置主机筛选" title="清空关键词、协议和分组" onClick={clearFilters}><X size={16}/></button>}
          </div>
        </>}
        {lastImport && <div className="lan-note" role="status">
          已导入 {lastImport.ids.length} 条，跳过或未选择 {lastImport.total - lastImport.ids.length} 条。
          {!!lastImport.ids.length && <button type="button" className="text-button" onClick={() => {
            setMenu(null);
            setLastImport({ ...lastImport, only: !lastImport.only });
            if (!lastImport.only) focusHost(lastImport.ids[0]);
          }}>{lastImport.only ? '恢复原筛选' : '只看本次导入'}</button>}
          <button type="button" className="text-button" onClick={() => setLastImport(undefined)}>收起并返回列表</button>
        </div>}
        {linked && loaded && !linkedExists && <p className="pc-notice" role="status">{missingResourceLink('主机')}</p>}
        {inventoryError && <p className="lan-note" role="alert">{inventoryError} <button className="text-button" ref={refreshButton} disabled={busy} onClick={refreshHosts}>重新加载</button></p>}
        {!!hosts.length && !grouped.length && <p className="lan-note" role="status">没有匹配的主机。<button className="text-button" onClick={() => {
          clearFilters();
        }}>清空筛选</button></p>}
        <ul className="lan-host-list" onKeyDown={treeKeys}>{grouped.map(([key, entries]) => <Fragment key={key}>
          {key !== 'group:' || grouped.length > 1 ? <li className="lan-group-label">{key === 'pinned' ? <><Pin size={13} />置顶</> : entries[0].group || '未分组'} <span>{entries.length}</span></li> : null}
          {entries.map((host, index) => {
            const status = statusByHost.get(host.id);
            const Icon = protocolIcon[host.mode] ?? Cable;
            const sshProfile = host.mode === 'ssh' || host.mode === 'sftp';
            const open = active && menu?.id === host.id;
            const blocked = connectionBlock(host);
            const own = byHost.get(host.id) || [];
            const connected = sessionToResume(own, recent.current.get(host.id));
            const state = summaryState(own);
            const opened = !collapsed.has(host.id) || !!query.trim();
            const sortable = allowed('edit') && !!host.layoutRevision;
            const start = () => void task(() => connectProfile(host));
            const launch = () => {
              if (busy) return;
              if (!connected) return start();
              selectSession(connected.id);
            };
            const protocol=profiles[host.mode]?.kind==='files'?fileSessionLabel(protocolName[host.mode],profiles[host.mode].fields,host.options):protocolName[host.mode];
            const platform=sshProfile && (!portal||allowed('edit'))?({linux:'Linux',win32:'Windows',darwin:'macOS'}[host.platform]):null;
            const showMenu = (x?: number, y?: number) => { setFocusedHost(host.id); setMenu({ id: host.id, x, y }); };
            const launchLabel = host.mode === 'ssh' ? '打开终端' : host.mode === 'share' ? '打开工作台'
              : profiles[host.mode]?.launch ? profiles[host.mode].detail : '打开 ' + protocolName[host.mode];
            return <li key={host.id} data-current={focusedHost===host.id} data-host-id={host.id} data-section={key} ref={host.id === linked ? linkedRow : undefined}
              onContextMenu={event => {
                if ((event.target as Element).closest('.lan-host-menu')) return;
                event.preventDefault();
                if (event.clientX || event.clientY) showMenu(event.clientX, event.clientY); else showMenu();
              }}>
          <header data-selected={focusedHost === host.id}>
          {sortable && <HostGrip host={host} disabled={filtered || busy || !active || !listVisible} entries={entries} move={moveHost}
            blocked={message => setNotice(message, 'info')} />}
          {own.length ? <button type="button" className="lan-child-toggle" aria-expanded={opened}
            aria-label={(opened ? '收起会话 · ' : '展开会话 · ') + host.name}
            onClick={() => {
              if (query.trim()) setQuery('');
              setCollapsed(prev => {
                const next = new Set(prev);
                if (opened) next.add(host.id); else next.delete(host.id);
                return next;
              });
            }}>{opened ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
            : <span className="lan-child-toggle" aria-hidden="true"><Icon size={14} /></span>}
          <button type="button" className="lan-connection-select"
            aria-current={focusedHost === host.id || undefined} title={connected ? '双击或按回车返回已有会话' : blocked || '选择主机或双击连接，更多操作在行末菜单'}
            onClick={event => { setFocusedHost(host.id); if (event.detail === 0) launch(); }}
            onDoubleClick={launch}
            onKeyDown={event => {
              if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); showMenu(); }
              if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
            }}>
            <span className="lan-row-text">
              <span className="lan-row-title"><strong title={host.name}>{host.name}</strong>{host.pinned&&<Pin size={13}/>}</span>
              <small title={endpoint(host) + ' · ' + protocol + (platform ? ' · ' + platform : '')}>{host.address} · {protocol}
                {sshProfile && !host.fingerprint && allowed('diagnose') && <span className="lan-trust-caption"> · 待验证</span>}</small>
            </span>
          </button>
          <button type="button" className="text-button lan-connect-selected" data-state={state}
            aria-label={connected?`返回会话 · ${host.name}`:`${launchLabel} · ${host.name}`}
            disabled={busy || !!blocked} title={blocked || (connected?'切换至当前主机会话':launchLabel)}
            onClick={launch}>
              <i className="lan-state-dot" aria-hidden="true" />{connected ? connectionLabels[state] : host.mode === 'share' ? '打开' : '未连接'}</button>
          <button type="button" className="icon-button lan-host-more" aria-label={`管理 ${host.name}`} aria-haspopup="menu" aria-expanded={open}
            onClick={() => open ? setMenu(null) : showMenu()}><Ellipsis size={16} /></button>
          </header>
          {connectionError?.id===host.id && <p role="alert" className="pc-error">{connectionError.message}</p>}
          {focusedHost === host.id && blocked && <p className="lan-note lan-blocked">{blocked}</p>}
          {open && <LanHostMenu position={menu} label={`${host.name} 的操作`} close={() => setMenu(current => current?.id === host.id ? null : current)}>
          <div className="lan-menu-heading"><strong>{host.name} · {protocol}</strong>
          <code className="lan-detail-endpoint">{endpoint(host)}</code>
          <p className="lan-note">{sshProfile ? (!portal || allowed('edit') ? `${host.platform === 'win32' ? 'Windows' : host.platform === 'darwin' ? 'macOS' : 'Linux'} · ${host.auth === 'password' ? '密码' : '密钥'} · ${host.fingerprint ? '已信任' : '待验证指纹'}` : `${protocolName[host.mode]}${host.fingerprint ? ' · 已信任' : ''}`) : protocolName[host.mode]}{(Object.keys(titles) as ManagedModule[]).filter(module => host.modules[module]).map(module => ` · ${titles[module]}`).join('')}</p>
          {!!host.tags?.length && <div className="lan-host-tags">{host.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          </div>
          <div className="lan-menu-actions">
            <button role="menuitem" type="button" disabled={busy || !!blocked} title={blocked || undefined} onClick={start}><Icon size={14} />{connected ? '新建另一会话' : launchLabel}</button>
            {allowed('edit') && sortable && <p className="lan-note">置顶和排序将更新共享主机顺序。{filtered && '请先清空筛选再排序。'}</p>}
            {allowed('edit') && <div className="lan-profile-actions">
            <button role="menuitem" className="text-button" disabled={busy}
              aria-label={`${host.pinned ? '取消置顶' : '置顶'} ${host.name}`} aria-pressed={!!host.pinned}
              onClick={() => {
                if (host.layoutRevision) moveHost({ id: host.id, layoutRevision: host.layoutRevision, pinned: !host.pinned });
                else void task(async () => {
                  setHosts(await lanRequest<LanHost[]>('save', { ...host, pinned: !host.pinned }));
                  focusHost(host.id);
                });
              }}><Pin size={14} />{host.pinned ? '取消置顶' : '置顶'}</button>
            {sortable && [false, true].map(after => {
              const anchor = entries[index + (after ? 1 : -1)];
              return <button role="menuitem" type="button" className="text-button" key={String(after)} disabled={busy || filtered || !anchor}
                onClick={() => moveHost({ id: host.id, anchor: anchor.id, after, layoutRevision: host.layoutRevision! })}>
                {after ? <ArrowDown size={14} /> : <ArrowUp size={14} />}{after ? '下移' : '上移'}</button>;
            })}
            <button role="menuitem" className="text-button" disabled={busy} aria-label={`编辑 ${host.name}`} onClick={() => { setError(''); setEditing(host); }}><Pencil size={14} />编辑连接</button></div>}
            {(['jar', 'nginx'] as const).filter(module => host.modules[module] || portal && !allowed('edit') && (host.mode === 'ssh' || host.mode === 'share')).map(module =>
              <button role="menuitem" type="button" className="text-button" key={module} disabled={busy} onClick={() => viewInstances(module, host)}>{module === 'jar' ? '查看应用服务' : '查看 Nginx 实例'}</button>)}
            {profiles[host.mode]?.kind !== 'device' && allowed('diagnose') && <button role="menuitem" className="text-button" disabled={busy} onClick={() => void task(() => diagnose(host))}>测试连接</button>}
            {host.jumpHostId && <button role="menuitem" type="button" onClick={() => { if (guard('lan-hosts')) openWorkspaceLink('lan-hosts', host.jumpHostId); }}>查看跳板机</button>}
            {profiles[host.mode]?.kind !== 'device' && (portal || monitorAvailable) && <button role="menuitem" className="text-button" disabled={busy} onClick={() => { if (status ? guard('monitor') : guard('monitor', 'edit', 'control')) void task(async () => onOpenMonitor(status?.id || await ensureLanMonitor(host))); }}>{status ? '监控历史' : '启用端口监控'}</button>}
            {(portal || host.hasLogs) && <button role="menuitem" className="text-button" disabled={busy} onClick={() => {
              if (!guard('logs')) return;
              if (host.hasLogs) openWorkspaceLink('logs', `host:${host.id}`);
              else feedback('此主机没有向当前访客开放的日志来源。');
            }}>查看日志</button>}
            {secondary && !isDisplay(host.mode) && (portal ? canConnect(secondary.slot) && host.canDisplay : (!!host.displayPort || host.platform === secondary.secondary?.platform && host.mode === 'ssh')) && <button role="menuitem" className="text-button" disabled={busy} onClick={() => {
              void task(() => openDesktop(host));
            }}><Monitor size={14} />{portal ? '连接远程桌面' : '远程桌面'}</button>}
            {allowed('wake') && (host.canWake || host.mac) && <button role="menuitem" className="text-button" disabled={busy} onClick={() => void task(async () => {
              const result = await lanRequest<{ broadcast: string }>('wake', { id: host.id });
              setNotice(`已向 ${host.name} 发送唤醒包（${result.broadcast}）。`);
            })}><Power size={14} />网络唤醒</button>}
            {host.fingerprint && allowed('diagnose') && allowed('edit') && <button role="menuitem" title={host.fingerprint} className="text-button" disabled={busy} onClick={() => void task(async () => {
              if (await confirm({ title: `重置 ${host.name} 的 SSH 指纹？`, detail: <span className="lan-fingerprint"><span>{endpoint(host)}</span><code>{host.fingerprint}</code><span>下次连接时需要重新核对指纹。</span></span>, confirm: '重置指纹' })) {setHosts(await lanRequest<LanHost[]>('reset-trust', { id: host.id })); focusHost(host.id);}
            })}>重置指纹</button>}
            {allowed('edit') && <button role="menuitem" className="lan-menu-remove" disabled={busy} aria-label={`移除 ${host.name}`} onClick={() => void task(async () => {
              const queues = tabs.filter(tab => tab.host.id === host.id).map(tab => transferSummaries.current.get(tab.id)).filter(Boolean);
              if (await confirm({ title: `移除 ${host.name}？`, detail: <span className="lan-fingerprint"><span>{endpoint(host)}</span><span>从当前工作台移除此连接及其关联应用。</span><span>目标主机上的应用和配置会保留。</span>
                {queues.length > 0 && <span>{queues.join('。')}。移除连接会中止传输并移除这些队列。</span>}</span>, confirm: queues.length ? '取消传输并移除连接' : '移除连接' })) {
                const remaining = await lanRequest<LanHost[]>('remove', portal ? { id: host.id, revision: host.revision } : host.id);
                const order=grouped.flatMap(([,items])=>items);
                const at=order.findIndex(item=>item.id===host.id);
                const neighbor=order[at+1] ?? order[at-1];
                setHosts(remaining);
                setFocusedHost(neighbor?.id ?? '');
                if(remaining.length)focusHost(neighbor?.id??'');
                else requestAnimationFrame(()=>connections.current?.querySelector<HTMLButtonElement>('.run-button')?.focus());
                setTabs(items => items.filter(tab => tab.host.id !== host.id));
                setSelected(current => tabs.find(tab => tab.id === current)?.host.id === host.id ? tabs.filter(tab => tab.host.id !== host.id).at(-1)?.id : current);
              }
            })}><Trash2 size={15} />移除连接</button>}
          </div>
          </LanHostMenu>}
          {status && <p className="lan-monitor-status"><span className={`monitor-status ${status.state}`}>{lanMonitorLabels[status.state]}</span>{status.checkedAt && <small>最近检测 {new Date(status.checkedAt).toLocaleString()}{status.elapsed === undefined ? '' : ` · ${status.elapsed} ms`}</small>}</p>}

          {opened && !!own.length && <SessionRows sessions={own} selected={selected} active={active} label={label}
            select={selectSession} close={id => void closeTab(id)}
            rename={(id, alias) => {
              setTabs(rows => rows.map(entry => entry.id === id ? { ...entry, alias } : entry));
              if (query.trim()) setQuery('');
              setNotice('已更新会话名称。');
            }} />}
        </li>; })}</Fragment>)}</ul>
    </aside>
  </>;
  const navigation = !fullscreen && currentTab && <div className="lan-session-controls">
    {!listVisible && <button type="button" className="icon-button" title="主机与会话" aria-label="主机与会话" onClick={showDirectory}><PanelLeftOpen size={16} /></button>}
    <span title={currentTab.host.name + ' · ' + label(currentTab)}>{label(currentTab)}</span>
    {document.fullscreenEnabled && <button type="button" className="icon-button" aria-label="会话全屏" title="会话全屏" onClick={() => {
      if (terminalArea.current) void sessionFullscreen.enter(terminalArea.current).catch(() => {
        layout.update({ collapsed: true }); setNotice('无法进入全屏，已展开工作区。', 'info');
      });
    }}><Maximize size={15} /></button>}
  </div>;
  return <section ref={center} className="lan-center lan-workbench" aria-label="远程主机与终端" data-many={hosts.length>5}>
    <h1 className="sr-only">远程主机与终端</h1>
    {available && !!hosts.length && <header className="lan-heading">
      <div className="lan-index">
        <strong>主机 {hosts.length}</strong><span aria-hidden="true">/</span><span>会话 {tabs.length}</span>
        <select aria-label="主机分组" disabled={lastImport?.only} value={filterGroup} onChange={e=>{setMenu(null);setFilterGroup(e.target.value)}}>
          <option value="">全部分组</option>
          {groupChoices.map(group=><option key={group} value={group}>{group}</option>)}
          {filterGroup&&!groupChoices.includes(filterGroup)&&<option value={filterGroup}>{filterGroup} · 已移除</option>}
        </select>
      </div>
      <div className="lan-heading-actions">{actions}</div>
    </header>}
    {!available ? <p className="lan-note">远程主机与终端暂不可用。</p> :
    !loaded && !inventoryError ? <Skeleton kind="list" label="正在读取主机清单…" /> :
    <div ref={measureDirectoryRoom} className={`lan-layout ${expanded ? 'lan-layout-expanded' : ''} ${showSessions ? 'lan-layout-session' : 'lan-layout-list'}`}
      data-split={showSessions && listVisible && !drawer} style={{ '--lan-directory-width': layout.width + 'px' } as React.CSSProperties}>
      {!fullscreen && directory}
      {showSessions && listVisible && !drawer && <DirectorySplitter width={layout.width} change={width => layout.update({ width })} />}
      {showSessions && <section ref={terminalArea} className="lan-terminal-area" aria-label="远程会话">
        {fullscreen && directory}
        {fullscreen && <SessionDock full>
          <FullscreenSessions entries={tabs.map(entry => ({
            id: entry.id, name: entry.host.name + ' · ' + label(entry), protocol: protocolName[entry.host.mode], address: endpoint(entry.host),
          }))} selected={selected} select={selectSession} tools={setToolTarget} summary={setSummaryTarget}
            directory={showDirectory} exit={() => void exitSessionFullscreen()} />
        </SessionDock>}
        {currentTab && isDisplay(currentTab.host.mode) && navigation}
        {tabs.map(tab => <div key={tab.id} id={`lan-tab-${tab.id}`} role="region" data-session-panel={tab.id} tabIndex={-1}
          aria-label={tab.host.name + ' · ' + label(tab)} hidden={selected !== tab.id} inert={selected !== tab.id || (drawer && browsing)}>
          <SessionTransfers.Provider value={{ id: tab.id, summaries: transferSummaries.current }}>
          <SessionToolTarget.Provider value={fullscreen && selected === tab.id ? toolTarget : null}>
            <Suspense fallback={<Skeleton kind="editor" label="正在加载会话…" />}>
              {canConnect(tab.host.mode) && (()=>{ const Panel=displayPanels[tab.host.mode]; return Panel && <Panel id={tab.host.id}
                name={tab.host.name} endpoint={endpoint(tab.host)} portal={portal} onHostsChanged={setHosts}
                onConnectionState={state => sessionState(tab.id, state)}
                fullscreen={fullscreen && selected === tab.id} summaryTarget={selected === tab.id ? summaryTarget : null}/>; })()}
              {fileMode(tab.host.mode) && allowed('files') && <SftpSession navigation={selected === tab.id && navigation} tab={tab.id} sessionState={sessionState} name={tab.host.name} label={fileSessionLabel(protocolName[tab.host.mode], profiles[tab.host.mode]?.fields, tab.host.options)} id={tab.host.id} portal={portal} />}
              {terminalMode(tab.host.mode) && allowed('terminal') && <SshTerminal navigation={selected === tab.id && navigation} tab={tab.id} sessionState={sessionState} endpoint={endpoint(tab.host)} name={tab.host.name}
                protocol={profiles[tab.host.mode]?.detail} parameters={sessionCaption(profiles[tab.host.mode],tab.host.options)} id={tab.host.id} active={active && !(drawer && browsing) && selected === tab.id} allowFiles={tab.host.mode === 'ssh' && allowed('files')} portal={portal} />}
            </Suspense>
          </SessionToolTarget.Provider>
          </SessionTransfers.Provider>
        </div>)}
      </section>}
    </div>}
    {active && notice && createPortal(<ToastStack items={[notice]} dismiss={id => setToast(current => current?.id === id ? null : current)} />, document.fullscreenElement || document.body)}
    {diagnostic && <Modal active={active} title={`连接诊断 · ${diagnostic.host.name}`} closeLabel="关闭连接诊断" close={() => { focusHost(diagnostic.host.id); setDiagnostic(undefined); setError(''); }} busy={busy}>
      <p className="lan-note">检测时间 {new Date(diagnostic.result.checkedAt).toLocaleString()}</p>
      {diagnostic.host.mode === 'ssh' && (diagnostic.host.modules.jar || diagnostic.host.modules.nginx) &&
        <p className="lan-note">远程托管 · {([diagnostic.host.modules.jar && titles.jar, diagnostic.host.modules.nginx && titles.nginx]).filter(Boolean).join('、')}</p>}
      <ul className="lan-diagnostic" aria-label="诊断结果">{diagnostic.result.checks.map(check => <li key={check.name}>
        <strong>{check.name}</strong>
        <span data-state={check.state === 'fail' && check.detail === diagnostic.result.fingerprint ? 'review' : check.state}>
          {check.state === 'pass' ? '通过' : check.state === 'skip' ? '跳过' : check.detail === diagnostic.result.fingerprint ? '待核对' : '失败'}
        </span>
        <small data-fingerprint={check.detail === diagnostic.result.fingerprint || undefined}>{check.detail}</small>
      </li>)}</ul>
      {error && <p className="pc-error" role="alert">{error}</p>}
      <footer>
        <ModalCancel />
        {suggested && preparation && <button className="secondary-button" disabled={busy} onClick={() => openPluginManager(suggested.id, suggested.status === 'disabled' ? 'local' : undefined)}>
          准备运行时 · {preparation.target}
        </button>}
        {!diagnostic.result.fingerprint && <button className="run-button" disabled={busy} onClick={() => void task(() => diagnose(diagnostic.host),true)}>{busy ? '正在检测…' : '重新检测'}</button>}
        {diagnostic.result.fingerprint && allowed('edit') && <button className="run-button" disabled={busy} onClick={() => void task(async () => {
        if (await verify(diagnostic.host)) await diagnose(diagnostic.host);
      }, true)}>核对指纹并继续</button>}</footer>
    </Modal>}
    {editing && <HostEditor active={active} protocols={modes} newJump={select => { setError(''); setSelectJump(() => select); }} portal={portal} host={editing === 'new' ? undefined : editing} seed={editing === 'new' ? seed : undefined} hosts={hosts} error={error} busy={busy} close={closeEditor} canConnect={mode => canConnect(mode) && (!portal || !['ssh','sftp'].includes(mode) || (allowed('edit') && allowed('diagnose')))} save={(value, connect) => void task(() => saveProfile(value, connect), true)} />}
    {importing && <LanHostImport protocols={modes} close={() => setImporting(false)} onImport={(updated, ids, total) => {
      setHosts(updated);
      setImporting(false);
      setLastImport(ids ? { ids, total, only: false } : undefined);
      if (!ids) setNotice('导入已处理。主机未返回新增清单，请在列表中核对。', 'info');
    }} />}
    {editing && selectJump && <HostEditor active={active} protocols={modes} portal={portal} hosts={hosts} busy={busy} error={error}
      close={() => { setSelectJump(null); setError(''); }}
      save={value => void task(async () => {
        const next = await lanRequest<LanHost[]>('save', value);
        setHosts(next);
        const added = savedConnection(next, value, inventoryIndex);
        if (added?.mode !== 'ssh') throw new Error('跳板机已保存，但无法唯一确认对应的连接。未选择跳板机，请刷新列表后核对。');
        selectJump(added.id);
        setSelectJump(null);
      }, true)} />}
    {discovering && <LanDiscovery close={() => setDiscovering(false)} onChoose={allowed('edit') ? draft => { setDiscovering(false); setSeed(draft); setError(''); setEditing('new'); } : undefined} />}
    {RemoteDesktop && displayHost && active && <Suspense fallback={<p className="lan-note" role="status">正在加载远程桌面…</p>}><RemoteDesktop host={displayHost} direct={() => { openTab(displayHost); setDisplayHost(undefined); }} close={() => {focusHost(displayHost.id);setDisplayHost(undefined)}} /></Suspense>}
  </section>;
}
