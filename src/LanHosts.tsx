import { measureDirectoryRoom } from './directory-room';
import { SessionDock, SessionToolTarget } from './SessionDock';
import FullscreenSessions from './FullscreenSessions';
import { createPortal } from 'react-dom';
import { ToastStack, type Notice, type NoticeKind, type Notify } from './ToastStack';
import SessionProtocolFields, { DeviceAddress } from './SessionProtocolFields';
import LanHostMenu, { type HostMenuPosition } from './LanHostMenu';
import { TextInput } from './TextControl';
import { navigateTabList } from './tab-navigation';
import Skeleton from './Skeleton';
import SegmentedControl from './SegmentedControl';
import { Fragment, lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Cable, Ellipsis, Maximize, Minimize, Check, ServerCog, Eye, EyeOff, Globe, FolderOpen, Monitor, Pencil, Pin, Plus, Power, Radar, Search, Server, ShieldCheck, Terminal, Trash2, Upload, X } from 'lucide-react';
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

import { defaultPort, protocolName as baseNames, displayEndpoint } from './lan-protocols';
import { workspacePlugin } from './WorkspacePlugin';
import { useOfficialPlugins } from './official-plugins';
import type { SessionField } from '../shared/workspace-plugins.mjs';

export function fileSessionLabel(name: string, fields: SessionField[] = [], options?: LanHost['options']) {
  const labels = fields.flatMap(field => {
    if (!field.identity || !field.choices) return [];
    const choice = field.choices.find(entry => entry.value === (options?.[field.key] ?? field.default));
    return choice ? [choice.label] : [];
  });
  if (labels.length === 1 && labels[0].startsWith(name + '（')) return labels[0];
  return [name, ...labels].join(' · ');
}

type DisplayTabProps = { id: string; portal: boolean; onHostsChanged: (hosts: LanHost[]) => void };
type RemoteDesktopProps = { host: LanHost; close: () => void; direct: () => void };
const SftpSession = lazy(() => import('./SftpSession'));
const baseIcons:Record<string,typeof Terminal> = { ssh: Terminal, sftp: FolderOpen, share: Globe };
const baseDetails:Record<string,string> = { ssh: '登录远程终端', sftp: '浏览与传输文件', share: '接入远程工作台' };
const SshTerminal = lazy(() => import('./SshTerminal'));
const empty: HostDraft = { mode: 'ssh', name: '', address: '', user: '', port: 22, platform: 'linux', auth: 'password', modules: { jar: false, nginx: false } };
const titles = { jar: '服务管理', nginx: 'Nginx 配置' };
function useSessionProfiles() {
  const {registry:{sessions}}=useOfficialPlugins();
  return useMemo(()=>{
    const protocolIcon={...baseIcons}, protocolDetail={...baseDetails}, protocolName={...baseNames};
    for (const [slot,profile] of Object.entries(sessions ?? {})) {
      protocolIcon[slot]=profile.kind==='display'?Monitor:profile.kind==='device'?Cable:profile.kind==='files'?FolderOpen:Terminal;
      protocolDetail[slot]=profile.detail;
      protocolName[slot]=profile.name;
    }
    return {profiles:sessions ?? {},protocolIcon,protocolName,protocolDetail};
  },[sessions]);
}
const networkEndpoint = (host: LanHost) => host.mode === 'share' ? host.address : `${host.user ? `${host.user}@` : ''}${host.address.includes(':') ? `[${host.address}]` : host.address}:${host.port}`;
const loopback = /^(localhost\.?|127\.(?:\d+\.){2}\d+|\[::1\])$/i;
function workbenchLink(address: string) {
  try {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || ['0.0.0.0', '[::]'].includes(url.hostname)) return undefined;
    return !loopback.test(url.hostname) || loopback.test(location.hostname) ? url.origin : undefined;
  } catch { return undefined; }
}
type Tab = { id: number; host: LanHost; provider: string };
let nextTab = 1;

function HostEditor({ active, host, seed, hosts, protocols, close, save, canConnect, busy, error, portal, newJump }: { active: boolean; newJump?: (select: (id: string) => void) => void; host?: LanHost; seed?: Partial<HostDraft>; hosts: LanHost[]; protocols: HostDraft['mode'][]; close: () => void; save: (value: HostDraft, connect?: boolean) => void; canConnect?: (mode: HostDraft['mode']) => boolean; busy: boolean; error: string; portal: boolean }) {
  const [draft, setDraft] = useState<HostDraft>({ ...empty, ...seed, ...host, password: '' });
  const [revealed, setRevealed] = useState(false);
  const [tags, setTags] = useState(host?.tags?.join('，') || '');
  const [keyError, setKeyError] = useState('');
  const [keyName, setKeyName] = useState('');
  const [readingKey, setReadingKey] = useState(false);
  const keyPicker = useRef<HTMLInputElement>(null);
  const modeName = useId(), formError = useRef<HTMLParagraphElement>(null);
  const patch = (values: Partial<HostDraft>) => setDraft(current => ({ ...current, ...values }));
  const ssh = draft.mode === 'ssh' || draft.mode === 'sftp';
  const {profiles,protocolIcon,protocolName,protocolDetail}=useSessionProfiles();
  const profile=profiles[draft.mode], login=profile?.login, device=profile?.kind==='device';
  const displayNumbers=profile?.displayNumbers ?? 0;
  const displayTarget=displayNumbers ? displayEndpoint(draft.address,profile.port,displayNumbers) : undefined;
  const share = draft.mode === 'share', management = share || draft.mode === 'ssh';
  const ProtocolIcon = protocolIcon[draft.mode] ?? Cable;
  const sameIdentity = !!host && host.mode === draft.mode && host.address === draft.address.trim() &&
    (profile?.passwordLabel ? host.port === draft.port : login ? host.user === (draft.user.trim() || login.user) && host.port === draft.port && profile.fields.every(f=>!f.identity || host.options?.[f.key]===draft.options?.[f.key]) : ssh ? host.user === draft.user.trim() && host.port === draft.port && host.auth === draft.auth && host.keyPath === draft.keyPath && host.jumpHostId === draft.jumpHostId : (host.visitor || '') === (draft.visitor || '').trim());
  const savedKey = sameIdentity && !!host?.hasStoredKey && !draft.clearKey;
  const customKey = ssh && draft.auth === 'key' && (!!draft.keyPath || !!draft.privateKey || savedKey);
  const hasCredential = sameIdentity && !!host?.hasPassword && !draft.privateKey && !draft.clearKey;
  const managesApps = draft.modules.jar || draft.modules.nginx;
  const jumps = hosts.filter(candidate => candidate.mode === 'ssh' && candidate.id !== host?.id);
  const available = protocols.includes(draft.mode);
  const desktopPort = management && protocols.map(id=>profiles[id]).find(p=>p?.secondary);

  useEffect(() => { if (error) formError.current?.focus(); }, [error]);

  return <Modal active={active} title={host ? '编辑主机连接' : newJump ? '添加主机连接' : '新建跳板机'} closeLabel="关闭主机设置" close={close} busy={busy} draft={{ ...draft, tags }}
    className="lan-host-dialog" icon={<ProtocolIcon size={19} />}>
    <form className="lan-host-form" onSubmit={event => { event.preventDefault(); if (available && !readingKey) save({ ...draft, ...displayTarget, tags: tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean) }, ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'connect'); }}>
      <div className="lan-host-body">
        <fieldset className="lan-host-section">
          <legend>连接方式</legend>
          <div className="lan-host-choices">
            {protocols.filter(value => newJump || value === 'ssh').map(value => {
              const Icon = protocolIcon[value];
              return <label className="lan-choice lan-protocol" key={value}>
              <input type="radio" name={modeName} value={value} checked={draft.mode === value} onChange={() => {
                setRevealed(false); setKeyName(''); setKeyError('');
                patch({ mode: value, options: undefined, port: profiles[value]?.port ?? defaultPort[value], address: share || device || value === 'share' || profiles[value]?.kind === 'device' ? '' : draft.address, user: '', visitor: undefined, displayPort: undefined, modules: { jar: false, nginx: false }, password: '', keyPath: undefined, privateKey: undefined, clearKey: false, jumpHostId: undefined, clearPassword: false });
              }} />
              <span className="lan-choice-icon"><Icon size={17} /></span>
              <span className="lan-protocol-copy"><strong>{protocolName[value]}</strong><small>{protocolDetail[value]}</small></span>
              <span className="lan-choice-mark" aria-hidden="true"><Check size={12} /></span>
            </label>; })}
          </div>
        </fieldset>

        {!available ? <p className="lan-note" role="status">当前连接方式已停用，已保留填写的内容。</p> : <>
        <fieldset className="lan-host-section">
          <legend>连接信息</legend>
          <div className={`lan-host-fields ${!share ? 'lan-host-fields-ssh' : ''}`}>
            {device ? <DeviceAddress profile={profile} draft={draft} patch={patch} /> : <label className="lan-field lan-address"><span>{!share ? '主机名或 IP' : '共享地址'}</span>
              <TextInput data-modal-focus required autoComplete="off" spellCheck={false} value={draft.address} onChange={event => patch({ address: event.target.value })}
                placeholder={displayNumbers ? '192.168.1.20 或 192.168.1.20:1' : !share ? '192.168.1.20' : 'http://192.168.1.20:8765'} />
            </label>}
            {!share && !device && <label className="lan-field lan-port"><span>{displayNumbers ? 'TCP 端口' : '端口'}</span><input required type="number" min={1} max={65535} readOnly={!!displayTarget} value={displayTarget?.port ?? (draft.port || '')} onChange={event => patch({ port: Number(event.target.value) })} /></label>}
            <label className="lan-field lan-host-name"><span>显示名称 <small>选填</small></span><TextInput value={draft.name} onChange={event => patch({ name: event.target.value })} maxLength={120} placeholder="例如：测试服务器" /></label>
            {ssh && <div className="lan-field lan-platform"><span>目标系统</span><SegmentedControl label="目标系统" value={draft.platform} options={[{ value: 'linux', label: 'Linux' }, { value: 'win32', label: 'Windows' }, { value: 'darwin', label: 'macOS' }]} onChange={platform => patch({ platform })} /></div>}
          </div>
        </fieldset>

        {displayNumbers>0 && !displayTarget && draft.port > 0 && draft.port < displayNumbers && <p className="lan-note">当前将连接 TCP 端口 {draft.port}。如果系统客户端填写的是显示号 :{draft.port}，<button type="button" className="text-button" onClick={() => patch({ port: profile.port + draft.port })}>改用端口 {profile.port + draft.port}</button>。</p>}
        <SessionProtocolFields profile={profile} draft={draft} patch={patch} />
        {(ssh || share || login || profile?.passwordLabel && !portal) && <fieldset className="lan-host-section">
          <legend>登录凭据</legend>
          <div className="lan-host-fields">
            {share && <label className="lan-field"><span>访客名称（选填）</span><TextInput autoComplete="off" value={draft.visitor || ''} maxLength={48} onChange={event => patch({ visitor: event.target.value })} /></label>}
            {ssh && <>
              <label className="lan-field"><span>用户名</span><TextInput required autoComplete="off" value={draft.user} maxLength={120} onChange={event => patch({ user: event.target.value })} /></label>
              <label className="lan-field"><span>认证方式</span>
                <select value={draft.auth} onChange={event => { setRevealed(false); setKeyError(''); setKeyName(''); patch({ auth: event.target.value as HostDraft['auth'], keyPath: undefined, privateKey: undefined, clearKey: false, password: '', clearPassword: false }); }}>
                  <option value="password">用户名与密码</option><option value="key">{portal ? 'SSH 私钥' : 'SSH Agent 或私钥'}</option>
                </select>
              </label>
            </>}
            {ssh && draft.auth === 'key' && <div className="lan-key-picker">
              <span className="lan-note" title={draft.keyPath}>{keyName || draft.keyPath || (savedKey ? '已配置私钥' : portal || host?.explicitKeyOnly ? '选择私钥文件' : '使用 SSH Agent 或默认密钥')}</span>
              {portal && <input type="file" hidden ref={keyPicker} onChange={event => {
                const input = event.currentTarget, file = input.files?.[0]; input.value = '';
                if (!file) return;
                if (file.size > 262144) { setKeyError('私钥文件最多 256 KiB。'); return; }
                setReadingKey(true); setKeyError('');
                void file.text().then(privateKey => {
                  if (!privateKey.trim()) throw new Error('私钥文件为空。');
                  setKeyName(file.name); patch({ privateKey, clearKey: false, password: '', clearPassword: false });
                }).catch(failure => setKeyError(failure.message)).finally(() => setReadingKey(false));
              }} />}
              <button type="button" className="secondary-button" disabled={readingKey} onClick={() => {
                setKeyError('');
                if (portal) keyPicker.current?.click();
                else void lanRequest<string | null>('pick-ssh-key').then(keyPath => { if (keyPath) patch({ keyPath, clearKey: false, password: '', clearPassword: false }); }).catch(error => setKeyError(error.message));
              }}>选择私钥文件</button>
              {customKey && <button type="button" className="text-button" onClick={() => { setKeyName(''); patch({ keyPath: undefined, privateKey: undefined, clearKey: true, password: '', clearPassword: false }); }}>移除指定私钥</button>}
              {keyError && <small role="alert">{keyError}</small>}
            </div>}
            {(!ssh || draft.auth === 'password' || customKey) && <div className="lan-password-row">
              <label className="lan-field"><span>{customKey ? '私钥解锁口令（选填）' : ssh ? 'SSH 密码' : login ? login.passwordLabel : profile?.passwordLabel ?? '目标共享口令'}</span><span className="lan-password">
                <TextInput type={revealed ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} value={draft.password} maxLength={share ? 128 : 4096}
                  onChange={event => patch({ password: event.target.value, clearPassword: false })} placeholder={hasCredential && !draft.clearPassword ? '已保存，留空沿用' : undefined} />
              </span></label>
              <button type="button" className="icon-button lan-password-toggle" aria-label={revealed ? '隐藏密码' : '显示密码'} onClick={() => setRevealed(value => !value)}>
                {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>}
            {hasCredential && <label className="lan-clear-credential"><input className="form-check" type="checkbox" checked={!!draft.clearPassword} onChange={event => { setRevealed(false); patch({ clearPassword: event.target.checked, password: '' }); }} />清除已保存的凭据</label>}
            {ssh && <div className="lan-jump-row">
              <label className="lan-field"><span>SSH 跳板机 <small>选填</small></span>
                <select value={draft.jumpHostId || ''} onChange={event => patch({ jumpHostId: event.target.value || undefined })}>
                  <option value="">直接连接</option>
                  {draft.jumpHostId && !jumps.some(candidate => candidate.id === draft.jumpHostId) && <option value={draft.jumpHostId}>原跳板机已移除</option>}
                  {jumps.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}{candidate.fingerprint ? '' : '（待验证指纹）'}</option>)}
                </select>
              </label>
              {newJump && <button type="button" className="secondary-button" onClick={() => newJump(id => patch({ jumpHostId: id }))}><Plus size={14} />新建跳板机</button>}
            </div>}
          </div>
        </fieldset>}

        {management && <fieldset className="lan-host-section lan-module-settings">
          <legend>显示在管理列表 <small>选填</small></legend>
          <div className="lan-host-choices">
            {([['jar', ServerCog], ['nginx', Server]] as const).map(([module, Icon]) => <label className="lan-choice lan-module" key={module}>
              <input type="checkbox" checked={draft.modules[module]} onChange={event => patch({ modules: { ...draft.modules, [module]: event.target.checked } })} />
              <span className="lan-choice-icon"><Icon size={16} /></span>
              <strong>{titles[module]}</strong><span className="lan-choice-mark" aria-hidden="true"><Check size={12} /></span>
            </label>)}
          </div>
          {managesApps && <p className="lan-host-hint">{ssh ? '首次管理时自动识别目标平台并部署便携 Node.js。运行 JAR 需要 Java，运行 npm 项目需要 Node.js 和 npm，启用 Nginx 配置需要目标机安装 nginx。' : '请在目标 DevKit 开放对应栏目，并授予所需权限。'}</p>}
        </fieldset>}
        <fieldset className="lan-host-section">
          <legend>分组与标签 <small>选填</small></legend>
          <div className="lan-host-fields">
            <label className="lan-field"><span>分组</span><TextInput value={draft.group || ''} maxLength={60} onChange={event => patch({ group: event.target.value })} placeholder="例如：生产环境" /></label>
            <label className="lan-field"><span>标签</span><TextInput value={tags} maxLength={490} onChange={event => setTags(event.target.value)} placeholder="以逗号分隔" /></label>
          </div>
        </fieldset>
        {!device && <fieldset className="lan-host-section">
          <legend>{desktopPort ? '远程桌面与唤醒' : '网络唤醒'} <small>选填</small></legend>
          <div className="lan-host-fields">
            {desktopPort && <label className="lan-field"><span>远程桌面端口</span><input type="number" min={1} max={65535} value={draft.displayPort || ''} onChange={event => patch({ displayPort: Number(event.target.value) || undefined })} placeholder={(ssh && draft.platform === desktopPort.secondary?.platform ? '默认 ' : '例如：')+desktopPort.port} /></label>}
            <label className="lan-field"><span>设备 MAC 地址</span><TextInput value={draft.mac || ''} onChange={event => patch({ mac: event.target.value })} maxLength={17} spellCheck={false} placeholder="00:11:22:33:44:55" /></label>
          </div>
        </fieldset>}
        {error && <p className="lan-host-error" ref={formError} tabIndex={-1} role="alert">{error}</p>}
        </>}
      </div>
      <footer className="lan-host-footer">
        {ssh && <span className="lan-host-security"><ShieldCheck size={15} />首次连接需核对 SSH 指纹</span>}
        <div className="lan-host-actions">
          <ModalCancel />
          <button type="submit" className="run-button" disabled={!available || readingKey}>{busy ? '保存中…' : '保存连接'}</button>
          {canConnect?.(draft.mode) && <button type="submit" value="connect" className="secondary-button" disabled={readingKey}>保存并连接</button>}
        </div>
      </footer>
    </form>
  </Modal>;
}

export default function LanHosts({ active, onOpenMonitor, onNotice, initialDraft, consumeDraft, portal = false }: { onNotice?: Notify; initialDraft?: Partial<HostDraft>; consumeDraft?: () => void; active: boolean; onOpenMonitor: (id: string) => void; portal?: boolean }) {
  const services = remoteAccess()?.services;
  const { registry } = useOfficialPlugins();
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
  const [query, setQuery] = useState(''), [busy, setBusy] = useState(false);
  const [notice, setToast] = useState<Notice | null>(null), nextNotice = useRef(0);
  const [error, setError] = useState(''), [inventoryError, setInventoryError] = useState('');
  function setNotice(message: string, kind: NoticeKind = 'success') {
    if (onNotice && !document.fullscreenElement) onNotice(message, kind);
    else setToast({ message, kind, id: ++nextNotice.current });
  }
  useEffect(() => { if (!active) setToast(null); }, [active]);
  const [browsing, setBrowsing] = useState(false);
  const [focusedHost, setFocusedHost] = useState('');
  const [menu, setMenu] = useState<HostMenuPosition | null>(null);
  useEffect(() => { if (!active) setMenu(null); }, [active]);
  const linked = useWorkspaceResource('lan-hosts'), linkedRow = useRef<HTMLLIElement>(null);
  const linkedExists = hosts.some(host => host.id === linked);
  useEffect(() => {
    if (active && linked && linkedExists) { setQuery(''); setExpanded(false); setBrowsing(true); setFocusedHost(linked); setMenu({ id: linked }); }
  }, [active, linked, linkedExists]);
  useEffect(() => { if (active && linked && focusedHost === linked) linkedRow.current?.scrollIntoView({ block: 'nearest' }); }, [active, linked, focusedHost, query]);
  const connections = useRef<HTMLElement>(null), terminalArea = useRef<HTMLElement>(null);
  const openingTerminal = useRef<{ tab: number; origin: Element | null } | null>(null);
  function focusSession() {
    requestAnimationFrame(() => {
      terminalArea.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus();
    });
  }
  function focusHost(id: string) {
    requestAnimationFrame(() => {
      const target = connections.current?.querySelector<HTMLElement>(`[data-host-id="${CSS.escape(id)}"] .lan-connection-select`)
        ?? connections.current?.querySelector<HTMLInputElement>('.lan-search input');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  const [sessions, setTabs] = useState<Tab[]>([]), [selectedId, setSelected] = useState<number>();
  const tabs = sessions.filter(tab => available && protocols[tab.host.mode] === tab.provider &&
    canConnect(tab.host.mode) && (!portal || inventoryIndex.get(tab.host.id)?.mode === tab.host.mode &&
      (!isDisplay(tab.host.mode) || inventoryIndex.get(tab.host.id)?.canDisplay)));
  const selected = tabs.some(tab => tab.id === selectedId) ? selectedId : tabs.at(-1)?.id;
  // The terminal chunk may still be loading. Give its panel the initial
  // focus, so the terminal can take it on mount without mistaking a session
  // tab selected by the user for a temporary focus target.
  useLayoutEffect(() => {
    const opening = openingTerminal.current;
    if (!opening) return;
    openingTerminal.current = null;
    if (opening.tab !== selected || !active || browsing) return;
    const current = document.activeElement;
    if (current && current !== document.body && current !== opening.origin) return;
    if (current?.closest('dialog, .lan-session-dock, .lan-search')) return;
    terminalArea.current?.querySelector<HTMLElement>('[role=tabpanel]:not([hidden])')?.focus({ preventScroll: true });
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
    const accepted = await confirm({ title: `信任 ${host.name} 的 SSH 主机指纹？`, detail: `${endpoint(host)}\n${result.fingerprint}\n请与服务器管理员提供的指纹核对。`, confirm: '信任并连接', cancel: '取消连接' });
    if (!accepted) return false;
    try {
      const verified = await lanRequest<{ message: string }>('test', { id: host.id, fingerprint: result.fingerprint });
      setNotice(verified.message); return true;
    } finally { await load(); }
  }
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
  const [toolTarget, setToolTarget] = useState<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false), [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement && document.fullscreenElement === terminalArea.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  useEffect(() => {
    if (expanded || fullscreen) terminalArea.current?.querySelector<HTMLElement>('[role=tabpanel]:not([hidden]) :is(.xterm-helper-textarea, canvas)')?.focus({ preventScroll: true });
  }, [expanded, fullscreen]);
  function returnToList(id?: string) {
    setExpanded(false); setBrowsing(true);
    if (document.fullscreenElement === terminalArea.current && terminalArea.current) {
      void document.exitFullscreen().finally(() => { if (id) focusHost(id); });
    } else if (id) focusHost(id);
  }
  // Retire sessions when their provider leaves. Re-registering a protocol must
  // restore the saved profiles without reconnecting to any of them.
  useEffect(() => {
    if (tabs.length !== sessions.length) {
      setTabs(tabs);
      setSelected(selected);
      if (!tabs.length) returnToList();
    }
    if (displayHost && (!RemoteDesktop || !available || !dialogProfile || !canConnect(dialogProfile.slot) || portal && !inventory.some(h => h.id === displayHost.id && h.canDisplay))) setDisplayHost(undefined);
  }, [sessions, tabs.length, protocols, selected, displayHost, RemoteDesktop]);
  function closeTab(id: number) {
    const remaining = tabs.filter(tab => tab.id !== id);
    setTabs(remaining);
    if (selected === id) setSelected(remaining.at(-1)?.id);
    if (remaining.length && !fullscreen) focusSession();
    else if (!remaining.length && tabs[0]) returnToList(tabs[0].host.id);
  }
  function openTab(host: LanHost) {
    if (!canConnect(host.mode)) return;
    setBrowsing(false); setFocusedHost(host.id); setMenu(null);
    const id = nextTab++;
    setTabs(items => [...items, { id, host, provider: protocols[host.mode] }]); setSelected(id);
    openingTerminal.current = terminalMode(host.mode) ? { tab: id, origin: document.activeElement } : null;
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
    else if (display.launch) { await lanRequest('protocol-call', {slot:display.slot,action:display.launch,payload:{id:host.id}}); setNotice('已打开 '+display.name+' 客户端。'); }
  }
  function connectionBlock(host: LanHost) {
    if (host.mode === 'share') return portal && !workbenchLink(host.address) ? '当前浏览器无法打开此工作台地址。' : '';
    if (!canConnect(host.mode) || portal && isDisplay(host.mode) && !host.canDisplay) return '当前访客没有此会话的连接权限。';
    if (['ssh', 'sftp'].includes(host.mode) && !host.fingerprint && !(allowed('edit') && allowed('diagnose'))) return '首次连接需由有权限的用户核对 SSH 指纹。';
    return '';
  }
  async function connectProfile(host: LanHost) {
    try {
      const reason = connectionBlock(host);
      if (reason) { setNotice(reason, 'info'); return; }
      if (host.mode === 'share') {
        if (portal) window.open(workbenchLink(host.address), '_blank', 'noopener,noreferrer');
        else {
          const result = await window.devkitDesktop?.openLanHost?.(host.address, host.modules.nginx && !host.modules.jar ? 'nginx' : 'jar');
          if (!result || result.error) throw new Error(result?.error || '远程工作台不可用。');
        }
      } else if (isDisplay(host.mode)) await openDesktop(host);
      else if (!['ssh','sftp'].includes(host.mode) || host.fingerprint || await verify(host)) openTab(host);
    } catch (failure) { setNotice(`${host.name} · ${(failure as Error).message}`, 'error'); }
  }
  async function saveProfile(value: HostDraft, connect = false) {
    const original = editing && editing !== 'new' ? editing : undefined;
    const next = await lanRequest<LanHost[]>('save', { ...value, id: original?.id, revision: original?.revision });
    setHosts(next); closeEditor();
    if (!connect) { setNotice('连接已保存。'); return; }
    // Match the normalized endpoint even when editing an address assigns a new profile ID.
    const device = value.address.trim();
    const address = profiles[value.mode]?.kind === 'device' ? (/^com/i.test(device) ? device.toUpperCase() : device) : device.toLowerCase().replace(/^\[|\]$/g, '');
    const saved = next.find(host => host.mode === value.mode && host.address === address && host.port === value.port &&
      (!profiles[host.mode]?.login || host.user === (value.user.trim() || profiles[host.mode].login?.user)) &&
      (host.mode !== 'ssh' && host.mode !== 'sftp' || host.user === value.user.trim() && host.jumpHostId === value.jumpHostId));
    if (saved) await connectProfile(saved);
  }
  const showSessions = tabs.length > 0;
  const directoryOnly = !showSessions || browsing;
  const firstUse = loaded && !hosts.length && !inventoryError;
  const grouped = useMemo(() => groupLanHosts(hosts, query, host => protocolName[host.mode] + ' ' + endpoint(host)),
    [hosts, query, protocolName, profiles]);
  const statusByHost = useMemo(() => new Map(statuses.map(item => [item.hostId, item])), [statuses]);
  function refreshHosts() {
    void task(async () => {
      try { await load(); } catch (failure) { setInventoryError((failure as Error).message); }
    });
  }
  const actions = <>
    {allowed('edit') && <>
      <button className="run-button" disabled={busy || !loaded} onClick={() => { setError(''); setSeed(undefined); setEditing('new'); }}><Plus size={16} />添加主机</button>
      <button className="secondary-button" disabled={busy} onClick={() => setImporting(true)}><Upload size={15} />导入主机</button>
    </>}
    {allowed('discover') && <button className={allowed('edit') ? 'text-button' : 'run-button'} disabled={busy} onClick={() => setDiscovering(true)}><Radar size={15} />发现主机</button>}
    {portal && !inventoryError && <button className="secondary-button" disabled={busy} onClick={refreshHosts}>刷新</button>}
  </>;
  return <section className="lan-center">
    <header className="lan-heading workspace-banner"><div><h1>远程主机与终端</h1></div>
      {available && !!hosts.length && <div className="lan-heading-actions">{actions}</div>}
    </header>
    {!available ? <p className="lan-note">远程主机与终端暂不可用。</p> :
    !loaded && !inventoryError ? <Skeleton kind="list" label="正在读取主机清单…" /> :
    <div ref={measureDirectoryRoom} className={`lan-layout${directoryOnly ? ' lan-layout-list' : expanded ? ' lan-layout-expanded' : ' lan-layout-session'}`}>
      <aside ref={connections} className={`lan-connections${firstUse ? ' lan-first-use' : ''}`} aria-label="保存的主机连接">
        {showSessions && browsing && <button type="button" className="secondary-button lan-resume" onClick={() => { setBrowsing(false); focusSession(); }}>
          <Terminal size={15} />返回会话（{tabs.length}）
        </button>}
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
        {!!hosts.length && <>
          <div className="lan-directory-heading"><h2>保存的连接</h2><span aria-label={`${hosts.length} 个连接`}>{hosts.length}</span></div>
          <label className="lan-search"><Search size={16} /><TextInput embedded aria-label="搜索主机" placeholder="搜索连接" title="按名称、协议、地址或标签搜索" value={query} onChange={event => { setMenu(null); setQuery(event.target.value); }} /></label>
        </>}
        {linked && loaded && !linkedExists && <p className="pc-notice" role="status">{missingResourceLink('主机')}</p>}
        {inventoryError && <p className="lan-note" role="alert">{inventoryError} <button className="text-button" disabled={busy} onClick={refreshHosts}>重新加载</button></p>}
        {!!hosts.length && !grouped.length && <p className="lan-note" role="status">没有匹配的主机。<button className="text-button" onClick={() => {
          setQuery(''); connections.current?.querySelector<HTMLInputElement>('.lan-search input')?.focus();
        }}>清空筛选</button></p>}
        <ul className="lan-host-list">{grouped.map(([key, entries]) => <Fragment key={key}>
          {key !== 'group:' || grouped.length > 1 ? <li className="lan-group-label">{key === 'pinned' ? '置顶' : entries[0].group || '未分组'}</li> : null}
          {entries.map(host => {
            const status = statusByHost.get(host.id);
            const Icon = protocolIcon[host.mode] ?? Cable;
            const sshProfile = host.mode === 'ssh' || host.mode === 'sftp';
            const open = active && menu?.id === host.id;
            const blocked = connectionBlock(host);
            const launch = () => void task(() => connectProfile(host));
            const showMenu = (x?: number, y?: number) => { setFocusedHost(host.id); setMenu({ id: host.id, x, y }); };
            const launchLabel = host.mode === 'ssh' ? '打开终端' : host.mode === 'share' ? '打开工作台'
              : profiles[host.mode]?.launch ? profiles[host.mode].detail : '打开 ' + protocolName[host.mode];
            return <li key={host.id} data-host-id={host.id} ref={host.id === linked ? linkedRow : undefined}
              onContextMenu={event => {
                if ((event.target as Element).closest('.lan-host-menu')) return;
                event.preventDefault();
                if (event.clientX || event.clientY) showMenu(event.clientX, event.clientY); else showMenu();
              }}>
          <header data-selected={focusedHost === host.id}><button type="button" className="lan-connection-select"
            aria-current={focusedHost === host.id || undefined} title={blocked || '选择主机或双击连接，更多操作在行末菜单'}
            onClick={event => { setFocusedHost(host.id); if (event.detail === 0) launch(); }}
            onDoubleClick={launch}
            onKeyDown={event => {
              if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); showMenu(); }
              if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
            }}>
            <span className="lan-protocol-glyph" aria-hidden="true"><Icon size={16} /></span>
            <span className="lan-row-text">
              <span className="lan-row-title"><strong title={host.name}>{host.name}</strong><span className="lan-protocol-label">{profiles[host.mode]?.kind === 'files' ? fileSessionLabel(protocolName[host.mode], profiles[host.mode].fields, host.options) : protocolName[host.mode]}</span></span>
              <small title={endpoint(host)}>{endpoint(host)}</small>
            </span>
          </button>
          <button type="button" className="text-button lan-connect-selected" aria-label={`${launchLabel} · ${host.name}`}
            disabled={busy || !!blocked} title={blocked || launchLabel} onClick={launch}>{launchLabel}</button>
          <button type="button" className="icon-button lan-host-more" aria-label={`管理 ${host.name}`} aria-haspopup="menu" aria-expanded={open}
            onClick={() => open ? setMenu(null) : showMenu()}><Ellipsis size={16} /></button>
          </header>
          {focusedHost === host.id && blocked && <p className="lan-note lan-blocked">{blocked}</p>}
          {open && <LanHostMenu position={menu} label={`${host.name} 的操作`} close={() => setMenu(current => current?.id === host.id ? null : current)}>
          <div className="lan-menu-heading"><strong>{host.name}</strong>
          <code className="lan-detail-endpoint">{endpoint(host)}</code>
          <p className="lan-note">{sshProfile ? (!portal || allowed('edit') ? `${host.platform === 'win32' ? 'Windows' : host.platform === 'darwin' ? 'macOS' : 'Linux'} · ${host.auth === 'password' ? '密码' : '密钥'} · ${host.fingerprint ? '已信任' : '待验证指纹'}` : `${protocolName[host.mode]}${host.fingerprint ? ' · 已信任' : ''}`) : protocolName[host.mode]}{(Object.keys(titles) as ManagedModule[]).filter(module => host.modules[module]).map(module => ` · ${titles[module]}`).join('')}</p>
          {!!host.tags?.length && <div className="lan-host-tags">{host.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          </div>
          <div className="lan-menu-actions">
            <button role="menuitem" type="button" disabled={busy || !!blocked} title={blocked || undefined} onClick={launch}><Icon size={14} />{launchLabel}</button>
            {allowed('edit') && <div className="lan-profile-actions"><button role="menuitem" className="text-button" disabled={busy} aria-label={`${host.pinned ? '取消置顶' : '置顶'} ${host.name}`} aria-pressed={!!host.pinned} onClick={() => void task(async () => {
              setHosts(await lanRequest<LanHost[]>('save', { ...host, pinned: !host.pinned }));
              focusHost(host.id);
            })}><Pin size={14} />{host.pinned ? '取消置顶' : '置顶'}</button>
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
              if (await confirm({ title: `重置 ${host.name} 的 SSH 指纹？`, detail: '下次连接时需要重新核对指纹。', confirm: '重置指纹' })) setHosts(await lanRequest<LanHost[]>('reset-trust', { id: host.id }));
            })}>重置指纹</button>}
            {allowed('edit') && <button role="menuitem" className="lan-menu-remove" disabled={busy} aria-label={`移除 ${host.name}`} onClick={() => void task(async () => {
              if (await confirm({ title: `移除 ${host.name}？`, detail: '此主机及其应用将从当前工作台列表移除，目标机上的应用和配置会保留。', confirm: '移除连接' })) {
                setHosts(await lanRequest<LanHost[]>('remove', portal ? { id: host.id, revision: host.revision } : host.id));
                setTabs(items => items.filter(tab => tab.host.id !== host.id));
                setSelected(current => tabs.find(tab => tab.id === current)?.host.id === host.id ? tabs.filter(tab => tab.host.id !== host.id).at(-1)?.id : current);
              }
            })}><Trash2 size={15} />移除连接</button>}
          </div>
          </LanHostMenu>}
          {status && <p className="lan-monitor-status"><span className={`monitor-status ${status.state}`}>{lanMonitorLabels[status.state]}</span>{status.checkedAt && <small>最近检测 {new Date(status.checkedAt).toLocaleString()}{status.elapsed === undefined ? '' : ` · ${status.elapsed} ms`}</small>}</p>}

        </li>; })}</Fragment>)}</ul>
      </aside>
      {showSessions && <section ref={terminalArea} className="lan-terminal-area" hidden={browsing} aria-label="远程会话">
        <SessionDock full={fullscreen}>
          {fullscreen ? <FullscreenSessions entries={tabs.map(({ id, host }) => ({
            id, name: host.name, protocol: protocolName[host.mode], address: endpoint(host),
          }))} selected={selected} select={setSelected} close={closeTab} tools={setToolTarget}
            back={() => returnToList(tabs.find(tab => tab.id === selected)?.host.id)} exit={() => void document.exitFullscreen()} /> : <>
            <div className="lan-session-controls">
              <button className="text-button" onClick={() => returnToList(tabs.find(item => item.id === selected)?.host.id)}>返回主机列表</button>
              <button className="text-button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize size={14} /> : <Maximize size={14} />}{expanded ? '还原布局' : '展开工作区'}</button>
              {document.fullscreenEnabled && <button className="secondary-button" onClick={() => {
                void terminalArea.current?.requestFullscreen().catch(() => { setExpanded(true); setNotice('已展开工作区。'); });
              }}>会话全屏</button>}
            </div>
            <div role="tablist" onKeyDown={navigateTabList} aria-label="远程会话标签" className="lan-terminal-tabs">
              {tabs.map(tab => <div key={tab.id} className={selected === tab.id ? 'selected' : ''}>
                <button type="button" role="tab" aria-selected={selected === tab.id} tabIndex={selected === tab.id ? 0 : -1}
                  aria-controls={`lan-tab-${tab.id}`} onClick={() => setSelected(tab.id)}>
                  <strong>{protocolName[tab.host.mode]}</strong><span title={tab.host.name}>{tab.host.name}</span><small>{endpoint(tab.host)}</small>
                </button>
                <button type="button" className="icon-button" aria-label={`关闭 ${tab.host.name} 的会话`} onClick={() => closeTab(tab.id)}><X size={14} /></button>
              </div>)}
            </div>
          </>}
        </SessionDock>
        {tabs.map(tab => <div key={tab.id} id={`lan-tab-${tab.id}`} role="tabpanel" tabIndex={-1} aria-label={tab.host.name} hidden={selected !== tab.id}>
          <SessionToolTarget.Provider value={fullscreen && selected === tab.id ? toolTarget : null}>
            <Suspense fallback={<Skeleton kind="editor" label="正在加载会话…" />}>
              {canConnect(tab.host.mode) && (()=>{ const Panel=displayPanels[tab.host.mode]; return Panel && <Panel id={tab.host.id} portal={portal} onHostsChanged={setHosts}/>; })()}
              {fileMode(tab.host.mode) && allowed('files') && <SftpSession label={fileSessionLabel(protocolName[tab.host.mode], profiles[tab.host.mode]?.fields, tab.host.options)} id={tab.host.id} portal={portal} />}
              {terminalMode(tab.host.mode) && allowed('terminal') && <SshTerminal id={tab.host.id} active={active && !browsing && selected === tab.id} allowFiles={tab.host.mode === 'ssh' && allowed('files')} portal={portal} />}
            </Suspense>
          </SessionToolTarget.Provider>
        </div>)}
      </section>}
    </div>}
    {active && notice && createPortal(<ToastStack items={[notice]} dismiss={id => setToast(current => current?.id === id ? null : current)} />, document.fullscreenElement || document.body)}
    {diagnostic && <Modal title={`连接诊断 · ${diagnostic.host.name}`} closeLabel="关闭连接诊断" close={() => { focusHost(diagnostic.host.id); setDiagnostic(undefined); setError(''); }} busy={busy}>
      <p className="lan-note">检测时间 {new Date(diagnostic.result.checkedAt).toLocaleString()}</p>
      <ul className="lan-diagnostic" aria-label="诊断结果">{diagnostic.result.checks.map(check => <li key={check.name}>
        <strong>{check.name}</strong>
        <span data-state={check.state === 'fail' && check.detail === diagnostic.result.fingerprint ? 'review' : check.state}>
          {check.state === 'pass' ? '通过' : check.state === 'skip' ? '跳过' : check.detail === diagnostic.result.fingerprint ? '待核对' : '失败'}
        </span>
        <small data-fingerprint={check.detail === diagnostic.result.fingerprint || undefined}>{check.detail}</small>
      </li>)}</ul>
      {error && <p className="pc-error" role="alert">{error}</p>}
      <footer><ModalCancel />{diagnostic.result.fingerprint && allowed('edit') && <button className="run-button" disabled={busy} onClick={() => void task(async () => {
        if (await verify(diagnostic.host)) await diagnose(diagnostic.host);
      }, true)}>核对指纹并继续</button>}</footer>
    </Modal>}
    {editing && <HostEditor active={active} protocols={modes} newJump={select => { setError(''); setSelectJump(() => select); }} portal={portal} host={editing === 'new' ? undefined : editing} seed={editing === 'new' ? seed : undefined} hosts={hosts} error={error} busy={busy} close={closeEditor} canConnect={mode => canConnect(mode) && (!portal || !['ssh','sftp'].includes(mode) || (allowed('edit') && allowed('diagnose')))} save={(value, connect) => void task(() => saveProfile(value, connect), true)} />}
    {importing && <LanHostImport protocols={modes} close={() => setImporting(false)} onImport={updated => { setHosts(updated); setImporting(false); setNotice('所选主机连接已导入。'); }} />}
    {editing && selectJump && <HostEditor active={active} protocols={modes} portal={portal} hosts={hosts} busy={busy} error={error}
      close={() => { setSelectJump(null); setError(''); }}
      save={value => void task(async () => {
        const next = await lanRequest<LanHost[]>('save', value);
        setHosts(next);
        const added = next.find(host => host.mode === 'ssh' && host.address === value.address.trim() && host.port === value.port && host.user === value.user.trim() && host.jumpHostId === value.jumpHostId);
        if (added) selectJump(added.id);
        setSelectJump(null);
      }, true)} />}
    {discovering && <LanDiscovery close={() => setDiscovering(false)} onChoose={allowed('edit') ? draft => { setDiscovering(false); setSeed(draft); setError(''); setEditing('new'); } : undefined} />}
    {RemoteDesktop && displayHost && active && <Suspense fallback={<p className="lan-note" role="status">正在加载远程桌面…</p>}><RemoteDesktop host={displayHost} direct={() => { openTab(displayHost); setDisplayHost(undefined); }} close={() => setDisplayHost(undefined)} /></Suspense>}
  </section>;
}
