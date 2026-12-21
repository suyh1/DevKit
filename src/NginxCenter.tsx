import { Modal as WorkspaceDialog } from './project-components';
import { TextArea, TextInput } from './TextControl';
import { navigateTabList } from './tab-navigation';
import PathSummary, { indexPathSuffixes } from './PathSummary';
import Skeleton from './Skeleton';
import { WorkspaceShortcuts, RelatedLink, useRelatedCreation, useWorkspaceGuard } from './related-workspaces';
import HostPathPicker, { HostSelect } from './HostPathPicker';
import LegacySshImport from './LegacySshImport';
import { groupInstances, lanHostRevision, targetGroup, hostAccessLabel, hostRole } from './lan-api';
import { HostProgress, useHostInventory } from './HostInventory';
import { inventoryLinkStatus, missingResourceLink, openWorkspaceLink, ResourceLink, useWorkspaceResource } from './workspace-links';
import type { HostGroup, RemoteDirectory } from './lan-api';
import { usePerformanceMode } from './DisplayMode';
import { remoteAccess, canWriteWorkspace, canOperateNginx, canReadWorkspaceLogs } from './workspace-remote';
import { MotionButton, MotionGroup, MotionDetails, MotionPresence } from './Motion';
import { buttonFeedback } from './motion-primitives';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FileCode2, FolderOpen, Plus, RefreshCw, Save, Play, Square, CheckCircle2, Settings2, Trash2, ChevronRight, Search, X, History, Server } from 'lucide-react';
import CodeEditor from './CodeEditor';
import { editArguments, type ArgumentChanges } from './nginx-arguments';
import { insertNginx, nginxFields, parseNginx } from '../shared/nginx.mjs';
import type { NginxNode } from '../shared/nginx.mjs';
import { nginxRequest } from './nginx-api';
import type { NginxApply, NginxBackup, NginxCommand, NginxCreation, NginxDetection, NginxDocument, NginxFiles, NginxInstance, NginxState, NginxStatus } from './nginx-api';
import './nginx.css';
import './operation-views.css';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { directiveHint, instanceHints } from './nginx-help';
import NginxHelpTip from './NginxHelpTip';
import { NginxControlDock, NginxCommandOutput, type NginxOutput } from './NginxControls';
import NginxLogs from './NginxLogs';
import ImpactGraph from './ImpactGraph';
import ChangePreview from './ChangePreview';
import { saveText } from './files';
import type { NginxReview } from './nginx-api';
import './features.css';

const basename = (file: string) => file.split(/[\\/]/).at(-1) || file;
const dirname = (file: string) => file.replace(/[\\/][^\\/]*$/, '');
const statusNames = { running: '运行中', stopped: '已停止', unknown: '待确认', platform: '其他系统' };

type Confirmation = { title: string; detail: string; confirm: string; cancel?: string; action: () => void };
function Modal({ title, children, close, description, className = '', busy = false, active = true }: { active?: boolean; title: string; children: React.ReactNode; close: () => void; description?: string; className?: string; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement, dialog = ref.current;
    dialog?.showModal(); if (className === 'ng-form-modal') dialog?.querySelector<HTMLInputElement>('input')?.focus();
    return () => { dialog?.close(); if (previous instanceof HTMLElement && previous.isConnected && !document.querySelector('dialog[open]')) previous.focus({ preventScroll: true }); };
  }, [active]);
  return <dialog className={`ng-modal ${className}`} aria-labelledby={heading} ref={ref} onKeyDown={event => { if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('dialog') === event.currentTarget && !(event.target instanceof HTMLOptionElement) && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); close(); }}><header>{description && <span className="ng-dialog-icon"><Server size={21} /></span>}<div><h2 id={heading}>{title}</h2>{description && <p>{description}</p>}</div><MotionButton busy={busy} type="button" className="icon-button"  aria-label="关闭对话框" disabled={busy} onClick={close}><X size={18} /></MotionButton></header><div className="ng-modal-content">{children}</div></dialog>;
}

function InstanceForm({ active, instance, platform, groups, busy, error, submit, create, close, task, initialSetup = 'existing' }: {
  active: boolean; instance?: NginxInstance; platform: string; groups?: HostGroup[]; busy: boolean; error: string; submit: (instance: Partial<NginxInstance>, hostId: string) => Promise<void>; create: (settings: NginxCreation, hostId: string) => Promise<void>; close: () => void;
  initialSetup?: 'existing' | 'create';
  task: (action: () => Promise<void>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Partial<NginxInstance>>(instance ? { ...instance } : { name: '', main: '', prefix: '', executable: '', files: [], platform: platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux' });
  type FileKind = 'main' | 'files' | 'prefix' | 'executable' | 'directory';
  const [hostId, setHostId] = useState(instance?.hostId || ''), [picker, setPicker] = useState<FileKind | null>(null);
  const host = targetGroup(groups, hostId), canPick = !!hostId || !!window.devkitNginx;
  const hostName = host?.name || (remoteAccess() ? '共享主机' : '本机');
  const [warnings, setWarnings] = useState<string[]>([]), [detection, setDetection] = useState('');
  const [manualFiles, setManualFiles] = useState(instance?.files.join('\n') || '');
  const [setup, setSetup] = useState<'existing' | 'create'>(initialSetup);
  const [directory, setDirectory] = useState(''), [mainName, setMainName] = useState('nginx.conf'), [commonName, setCommonName] = useState('common_proxy.conf'), [port, setPort] = useState('8080');
  const helpId = useId();
  const hintId = (key: keyof typeof instanceHints) => `${helpId}-${key}`;
  const hint = (key: keyof typeof instanceHints) => <NginxHelpTip id={hintId(key)} label={({ name: '实例名称', platform: '目标系统', directory: '配置目录', mainName: '主文件名', commonName: '附属文件名', port: '监听端口', main: '主配置文件', prefix: '运行目录', executable: 'nginx 程序路径', files: '附属文件' })[key]}>{instanceHints[key]}</NginxHelpTip>;
  const values = JSON.stringify([hostId, setup, draft.name, draft.main, draft.prefix, draft.executable, draft.platform, manualFiles, directory, mainName, commonName, port]);
  const baseline = useRef(values);
  const changed = baseline.current !== values;
  const confirm = useConfirmation();
  useBeforeUnload(changed);
  const patch = (values: Partial<NginxInstance>) => setDraft(current => ({ ...current, ...values }));
  const closeForm = async () => {
    if (busy) return;
    if (!changed || await confirm({ context: instance ? '实例设置' : '添加实例', title: '放弃当前编辑？', detail: '当前设置尚未保存。继续编辑可保留已填写的内容，放弃后本次修改不会保存。', confirm: '放弃更改' })) close();
  };
  async function scan(main = draft.main) {
    if (!main) throw new Error('请先选择或填写主配置文件。');
    const result = await nginxRequest<{ main: string; files: string[]; warnings: string[] }>('discover', { main, hostId });
    const files = [...new Set([...manualFiles.split(/\r?\n/).map(item => item.trim()).filter(Boolean), ...result.files])];
    setManualFiles(files.join('\n')); patch({ main: result.main, files }); setWarnings(result.warnings);
  }
  async function applyPaths(kind: FileKind, files: string[]) {
    if (!files.length) return;
    if (kind === 'files') { setManualFiles(current => [...new Set([...current.split('\n').filter(Boolean), ...files])].join('\n')); }
    else if (kind === 'main') { patch({ main: files[0], name: draft.name || basename(files[0]), prefix: draft.prefix || dirname(files[0]) }); await scan(files[0]); }
    else if (kind === 'directory') { setDirectory(files[0]); }
    else patch({ [kind]: files[0] });
  }
  function pickSystem(kind: FileKind) {
    setPicker(null);
    void task(async () => applyPaths(kind, await nginxRequest<string[]>('pick', { kind })));
  }
  const pickKind = picker === 'directory' || picker === 'prefix' ? 'directory' : 'file';
  return <Modal active={active} title={instance ? '实例设置' : '添加 Nginx 实例'} description={instance ? '管理此实例的配置文件与运行环境。' : '新建一套配置，或将已有配置加入工作区。'} className="ng-form-modal" busy={busy} close={() => void closeForm()}><form className="ng-instance-form" onSubmit={event => { event.preventDefault(); void task(() => setup === 'create' ? create({ name: draft.name || '', platform: draft.platform!, executable: draft.executable || '', directory, mainName, commonName, port: Number(port) }, hostId) : submit({ ...draft, files: manualFiles.split(/\r?\n/).map(file => file.trim()).filter(Boolean) }, hostId)); }}><div className="ng-form-scroll">
    <fieldset disabled={busy}>
      {!!groups?.length && <HostSelect module="nginx" groups={groups} id={hostId} locked={!!instance} change={id => { const hostPlatform = targetGroup(groups, id)?.platform ?? platform; setHostId(id); patch({ platform: hostPlatform === 'win32' ? 'win32' : hostPlatform === 'darwin' ? 'darwin' : 'linux', main: '', prefix: '', executable: '', files: [] }); setDirectory(''); setManualFiles(''); setWarnings([]); setDetection(''); }} />}
      {(hostId || remoteAccess()) && <p className="ng-warning">文件、目录和程序路径均属于 {hostName}。</p>}
      {error && <p className="ng-error" role="alert">{error}</p>}
      {!instance && <MotionGroup className="ng-setup-tabs" role="group" aria-label="配置来源"><button type="button" aria-pressed={setup === 'existing'} className="text-button"  onClick={() => setSetup('existing')}>使用已有文件</button><button type="button" aria-pressed={setup === 'create'} className="text-button"  onClick={() => setSetup('create')}>新建配置</button></MotionGroup>}
      <h3 className="ng-form-section">基本信息</h3><div className="ng-form-grid"><label>实例名称<TextInput required maxLength={100} aria-describedby={hintId('name')} value={draft.name} onChange={event => patch({ name: event.target.value })} />{hint('name')}</label><label>目标系统<select aria-describedby={hintId('platform')} value={draft.platform} onChange={event => patch({ platform: event.target.value as NginxInstance['platform'] })}><option value="win32">Windows</option><option value="linux">Linux</option><option value="darwin">macOS</option><option value="any">跟随本机</option></select>{hint('platform')}</label></div><h3 className="ng-form-section">配置文件与运行目录</h3>
      {setup === 'create' && <><label>配置目录<div className="ng-path-input"><TextInput required aria-describedby={hintId('directory')} spellCheck={false} value={directory} placeholder="填写存放新配置的已有目录" onChange={event => { setDirectory(event.target.value); }} /><button type="button" hidden={!canPick} className="file-pick-button" onClick={() => setPicker('directory')}><FolderOpen size={15} />选择目录</button></div>{hint('directory')}</label>
        <div className="ng-form-grid"><label>主文件名<TextInput required aria-describedby={hintId('mainName')} maxLength={100} value={mainName} onChange={event => { setMainName(event.target.value); }} />{hint('mainName')}</label><label>附属文件名<TextInput required aria-describedby={hintId('commonName')} maxLength={100} value={commonName} onChange={event => { setCommonName(event.target.value); }} />{hint('commonName')}</label></div>
        <label>监听端口<input required aria-describedby={hintId('port')} type="number" min={1} max={65535} step={1} value={port} onChange={event => { setPort(event.target.value); }} />{hint('port')}</label>
        <div className="ng-create-preview"><strong>将创建并登记</strong><pre>{`${mainName}  → include ${commonName}\n${commonName}  → /api/ 公共代理规则\nhtml/index.html  → 默认首页\nlogs/  → 日志与 PID\ntemp/  → 请求与代理临时目录`}</pre></div></>}
      {(setup === 'create' ? ['executable'] as const : ['main', 'prefix', 'executable'] as const).map(key => <label key={key}>{({ main: '主配置文件', prefix: '运行目录（-p prefix）', executable: 'nginx 程序路径（留空自动检测）' })[key]}<div className="ng-path-input"><TextInput required={key !== 'executable'} aria-describedby={hintId(key)} spellCheck={false} value={draft[key]} onChange={event => patch({ [key]: event.target.value })} placeholder={key === 'main' ? ((host?.platform ?? platform) === 'win32' ? 'D:\\workspace\\nginx\\nginx-win.conf' : '/etc/nginx/nginx.conf') : key === 'prefix' ? 'nginx 安装目录或自定义运行前缀' : '自动检测 PATH 与常见安装位置'} /><button type="button" hidden={!canPick} className="file-pick-button" onClick={() => setPicker(key)}><FolderOpen size={15} />选择</button></div>{hint(key)}</label>)}
      <div className="ng-actions">{setup === 'existing' && <button type="button" className="text-button"  onClick={() => void task(() => scan())}><Search size={14} />解析附属文件</button>}<button type="button" className="text-button" disabled={!(host?.control ?? canOperateNginx())} onClick={() => void task(async () => {
        const found = await nginxRequest<NginxDetection>('detect', { ...draft, hostId }); setDetection(found.output);
        if (found.found) patch({ executable: found.executable, ...(setup === 'existing' ? { prefix: found.prefix } : {}) });
      })}><Search size={14} />{setup === 'create' ? '检测 nginx' : '检测 nginx 并填入运行目录'}</button></div>
      {detection && <details className="ng-detection-panel"><summary>{detection.split(/\r?\n/)[0]}<small>查看详情</small></summary><pre className="ng-detection">{detection}</pre></details>}
      {setup === 'existing' && <><label>附属文件（每行一个绝对路径）<TextArea rows={4} aria-describedby={hintId('files')} value={manualFiles} onChange={event => setManualFiles(event.target.value)} placeholder="可自动解析 include，也可手动添加未引用的配置文件" />{hint('files')}</label>
      <button type="button" hidden={!canPick} className="file-pick-button" onClick={() => setPicker('files')}><Plus size={14} />选择附属文件</button>
      {warnings.length > 0 && <div className="ng-warning">{warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}</>}
    </fieldset>
  </div><footer className="ng-form-footer"><span>保存到 {hostName}</span><MotionButton busy={busy} type="button" className="secondary-button"  disabled={busy} onClick={() => void closeForm()}>取消</MotionButton><MotionButton busy={busy} className="run-button"  disabled={busy} type="submit">{setup === 'create' ? '创建文件并添加实例' : '保存实例'}</MotionButton></footer></form>
    {picker && <HostPathPicker name={hostName} systemPicker={!hostId && window.devkitNginx ? () => pickSystem(picker) : undefined} kind={pickKind} request={directory => nginxRequest<RemoteDirectory>('browse', { hostId, directory, kind: pickKind })} close={() => setPicker(null)} select={filename => { setPicker(null); void task(() => applyPaths(picker, [filename])); }} />}
  </Modal>;
}

type ArgumentDraft = { value: string; error?: string };
type FieldEditor = {
  structureLocked: boolean;
  drafts: Map<string, ArgumentDraft>;
  pending: (value: boolean) => void;
  changes?: ArgumentChanges;
  commit: (node: NginxNode, value: string) => void;
};
function ArgumentField({ node, field, editor, parent = '', paths }: {
  node: NginxNode; field: string; editor: FieldEditor; parent?: string; paths: { prefix: string; main: string };
}) {
  const [draft, setDraft] = useState(() => editor.drafts.get(field));
  const saved = editor.changes?.get(node.id)?.value ?? node.args;
  const value = draft?.value ?? saved, error = draft?.error;
  const hintId = useId(), help = directiveHint(node, parent);
  function update(next?: ArgumentDraft) {
    if (next) editor.drafts.set(field, next);
    else editor.drafts.delete(field);
    editor.pending(editor.drafts.size > 0);
    setDraft(next);
  }
  function commit() {
    if (!draft) return;
    try {
      editor.commit(node, value);
      update();
    } catch (failure) { update({ value, error: (failure as Error).message }); }
  }
  return <label className="ng-argument"><span>{node.name === 'server' && !node.block && parent.split('/').at(-1) === 'upstream' ? '后端节点地址' : nginxFields[node.name]?.[0] || (node.block ? '匹配参数' : '指令参数')} <span className="ng-argument-tools"><small>第 {node.line} 行</small><NginxHelpTip id={hintId} label={`${node.name} 填写提示`}>{help.detail}{help.example && <p>示例参数：<code>{help.example}</code></p>}{help.base && <p>可填绝对路径；相对路径基于{help.base === 'prefix' ? '运行目录' : '主配置所在目录'}：<code>{help.base === 'prefix' ? paths.prefix : dirname(paths.main)}</code>。</p>}</NginxHelpTip></span></span>
    <TextInput aria-label={`${node.name} 第${node.line}行`} aria-describedby={hintId} title={help.detail} placeholder={help.example || (node.block && node.name === 'server' ? '通常留空，在子项中配置服务' : '填写参数，保留原始 Nginx 语法')} value={value} spellCheck={false} onChange={event => update(event.target.value === saved ? undefined : { value: event.target.value })} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } if (event.key === 'Escape') update(); }} aria-invalid={!!error} />
    {error && <small className="ng-error">{error}（Esc 恢复此字段）</small>}</label>;
}

type FieldResult = { nodes: NginxNode[]; error: string };

function parseFields(source: string): FieldResult {
  try { return { nodes: parseNginx(source), error: '' }; }
  catch (failure) { return { nodes: [], error: (failure as Error).message }; }
}

function useConfigFields(source: string | null) {
  const background = source !== null && source.length >= 32768 && typeof Worker !== 'undefined';
  const [completed, setCompleted] = useState<{ source: string; fields: FieldResult }>();
  useEffect(() => {
    if (!background || source === null) { setCompleted(undefined); return; }
    let live = true, worker: Worker | undefined;
    const finish = (fields: FieldResult) => {
      worker?.terminate();
      if (live) setCompleted({ source, fields });
    };
    try {
      worker = new Worker(new URL('./nginx-parse.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<FieldResult>) => finish(event.data);
      worker.onerror = event => { event.preventDefault(); if (live) finish(parseFields(source)); };
      worker.postMessage(source);
    } catch { finish(parseFields(source)); }
    return () => { live = false; worker?.terminate(); };
  }, [source, background]);
  return useMemo(() => source === null ? undefined : background
    ? completed?.source === source ? completed.fields : undefined
    : parseFields(source), [source, background, completed]);
}

function ConfigTree({ nodes, source, editor, add, remove, query, paths, parent = '', depth = 0, address = '' }: {
  nodes: NginxNode[]; source: string; editor: FieldEditor; add: (parent: NginxNode) => void; remove: (node: NginxNode) => void;
  address?: string; query: string; paths: { prefix: string; main: string }; parent?: string; depth?: number;
}) {
  const [limit, setLimit] = useState(100);
  const [visited, setVisited] = useState<Set<number>>(() => new Set());
  // Argument edits shift offsets. Sibling positions remain stable, even
  // with repeated directives and a filter hiding preceding siblings.
  const searchable = !!query;
  const segments = useMemo(() => searchable
    ? nodes.map(node => source.slice(node.start, node.end).toLowerCase()) : null, [nodes, source, searchable]);
  const matches = useMemo(() => segments?.flatMap((text, index) => text.includes(query) ? [index] : []), [segments, query]);
  const count = matches?.length ?? nodes.length;
  return <div className="ng-tree">{Array.from({ length: Math.min(limit, count) }, (_, row) => {
    const index = matches?.[row] ?? row, node = nodes[index], field = address + '/' + index;
    if (node.block) {
      const title = node.name === 'server' ? node.children.filter(item => ['listen', 'server_name'].includes(item.name)).map(item => item.args).join(' · ') : node.args;
      const expanded = !!query || depth < 2;
      return <MotionDetails className="ng-block" key={index} open={expanded} onToggle={event => {
        if (event.currentTarget.open && !visited.has(index)) setVisited(old => new Set(old).add(index));
      }}><summary><ChevronRight size={14} /><strong>{node.name}</strong><span>{title || '配置块'}</span><small>{node.children.length} 项</small></summary><div className="ng-block-body">
        {!['http', 'events', 'stream', 'types'].includes(node.name) && <ArgumentField node={node} field={field} editor={editor} paths={paths} parent={parent} />}
        {(expanded || visited.has(index)) && <ConfigTree nodes={node.children} source={source} address={field} editor={editor} add={add} remove={remove} query={query} paths={paths} parent={[parent, node.name].filter(Boolean).join('/')} depth={depth + 1} />}
        <div className="ng-actions"><button className="text-button" disabled={editor.structureLocked} onClick={() => add(node)}><Plus size={13} />添加指令 / 子块</button><button className="text-button" disabled={editor.structureLocked} onClick={() => remove(node)}><Trash2 size={13} />删除配置块</button></div>
      </div></MotionDetails>;
    }
    return <div className="ng-directive" key={index}><code>{node.name}</code><ArgumentField node={node} field={field} editor={editor} paths={paths} parent={parent} /><button className="icon-button" disabled={editor.structureLocked} aria-label={`删除 ${node.name} 第${node.line}行`} onClick={() => remove(node)}><Trash2 size={13} /></button></div>;
  })}{count > limit && <button className="text-button" onClick={() => setLimit(n => n + 100)}>
    显示更多字段（还剩 {count - limit} 项）</button>}</div>;
}

export default function NginxCenter({ active, scrollRoot }: { active: boolean; scrollRoot?: HTMLElement | null }) {
  const performanceMode = usePerformanceMode();
  const editorHelpId = useId(), searchHelpId = useId(), snippetHelpId = useId();
  useEffect(() => {
    if (!active) document.querySelectorAll<HTMLElement>('.ng-help-popover:popover-open').forEach(popup => popup.hidePopover());
  }, [active]);
  const [state, setState] = useState<NginxState | null>(null), [statuses, setStatuses] = useState<NginxStatus[]>([]);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const directory = useRef<HTMLElement>(null);
  const [folded, fold] = useState(false), [fileDrawer, showFileDrawer] = useState(false);
  const editor = useRef<import('@codemirror/view').EditorView | null>(null);
  const cursors = useRef(new Map<string,number>());
  const jump = useRef<{path:string;line:number} | null>(null);
  function revealLine() {
    const view=editor.current, position=jump.current;
    if(!view||!position)return;
    jump.current=null;
    const anchor=view.state.doc.line(Math.max(1,Math.min(position.line,view.state.doc.lines))).from;
    view.dispatch({selection:{anchor},scrollIntoView:true});
    view.focus();
    view.dom.scrollIntoView({block:'nearest'});
  }
  function bindEditor(view: import('@codemirror/view').EditorView | null) {
    const key=selected+'\0'+file;
    if(!view && editor.current) {
      cursors.current.set(key,editor.current.state.selection.main.head);
      if(cursors.current.size>120)cursors.current.delete(cursors.current.keys().next().value!);
    }
    editor.current=view;
    if(view&&jump.current?.path===file) requestAnimationFrame(revealLine);
    else if(view&&cursors.current.has(key)) view.dispatch({selection:{anchor:Math.min(view.state.doc.length,cursors.current.get(key)!)},scrollIntoView:true});
  }
  function focusConfiguration() {
    requestAnimationFrame(() => {
      detailTitle.current?.focus({ preventScroll: true });
      detailTitle.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  const [selected, setSelected] = useState(''), [documents, setDocuments] = useState<NginxDocument[]>([]), [drafts, setDrafts] = useState<Record<string, string>>({});
  const [file, setFile] = useState(''), [warnings, setWarnings] = useState<string[]>([]), [mode, setMode] = useState<'fields' | 'source'>('fields');
  const [reviewMessage, setReviewMessage] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [query, setQuery] = useState('');
  const [instanceForm, setInstanceForm] = useState<'new' | 'create' | NginxInstance | null>(null);
  const requestConfirmation = useConfirmation();
  function setConfirmation(options: Confirmation) {
    void requestConfirmation({ ...options, context: 'Nginx 配置', cancel: options.cancel || '取消' }).then(allow => { if (allow) options.action(); });
  }
  const [snippet, setSnippet] = useState<{ parent: NginxNode | null; value: string } | null>(null), [backups, setBackups] = useState<NginxBackup[] | null>(null);
  const [pendingFields, setPendingFields] = useState(false), [epoch, setEpoch] = useState(0);
  const fieldDrafts = useMemo(() => new Map<string, ArgumentDraft>(), [file, epoch]);
  const [batch, setBatch] = useState<{
    file: string; epoch: number; base: string; fields: FieldResult; source: string; changes: ArgumentChanges;
  }>();
  const [output, setOutput] = useState<NginxOutput | null>(null);
  const [rollback, setRollback] = useState<{ id: string; backupId: string } | null>(null);
  const [recovery, setRecovery] = useState<{ id: string; backupId: string } | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [review, setReview] = useState<{ apply?: boolean; title: string; data: NginxReview; files: { path: string; before: string; after: string; conflict: boolean }[] } | null>(null);
  const [statusTime, setStatusTime] = useState(0), [statusError, setStatusError] = useState(''), [statusChecking, setStatusChecking] = useState(false);
  const statusGeneration = useRef(0);
  const statusStale = !!statusError || !statusTime;
  const locked = useRef(false), loadedHostRevision = useRef<number | null>(null), polling = useRef(false);
  const statusById = useMemo(() => new Map(statuses.map(item => [item.id, item])), [statuses]);
  const current = state?.instances.find(instance => instance.id === selected), rawStatus = statusById.get(selected);
  const [listHost, setListHost] = useState<string | null>(null);
  const hostGroups = useMemo(() => groupInstances(state?.instances || [], state?.groups), [state?.instances, state?.groups]);
  const mainLabels = useMemo(() => {
    const paths = new Map<string, string[]>();
    for (const instance of state?.instances || []) {
      const host = instance.hostId || '';
      const group = paths.get(host) || [];
      group.push(instance.main);
      paths.set(host, group);
    }
    const byHost = new Map([...paths].map(([id, group]) => [id, indexPathSuffixes(group)]));
    const all = paths.size === 1 ? byHost.values().next().value! : indexPathSuffixes([...paths.values()].flat());
    return { byHost, all };
  }, [state?.instances]);
  const fileLabels = useMemo(() => indexPathSuffixes(documents.map(doc => doc.path), true), [documents]);
  const hostFor = (item?: NginxInstance) => targetGroup(state?.groups, item?.hostId);

  const canEdit = (item?: NginxInstance) => canWriteWorkspace('nginx') && (hostFor(item)?.edit ?? true);
  const currentEdit = canEdit(current), currentControl = canOperateNginx() && (hostFor(current)?.control ?? true);
  const guard = useWorkspaceGuard();
  const finishCreation = useRelatedCreation('nginx', active && !!state && !busy && canWriteWorkspace('nginx'), () => discardThen(() => setInstanceForm('new')));
  function closeInstanceForm() { setInstanceForm(null); finishCreation(); }
  const readLogs = canReadWorkspaceLogs('nginx');
  const status = statusStale && rawStatus ? { ...rawStatus, state: 'unknown' as const, detail: '状态尚未重新确认；下方为上次读取的信息。' } : rawStatus;
  const content = drafts[file] ?? '', dirtyFiles = documents.filter(doc => drafts[doc.path] !== doc.content);
  const dirty = dirtyFiles.length > 0 || pendingFields;
  const location = !output || output.ok ? undefined : documents.map(doc=>{
    const text=output.output.replaceAll('\\','/'), token=doc.path.replaceAll('\\','/')+':';
    const index=text.indexOf(token);
    const line=index>=0?Number(/^\d+/.exec(text.slice(index+token.length))?.[0]):0;
    return line ? {path:doc.path,line} : undefined;
  }).find(Boolean);
  const targetLabel = [hostFor(current)?.name || (remoteAccess() ? '共享主机' : '本机'),current?.name,dirty?'有未保存草稿':'已读取'].join(' · ');
  const resource = useWorkspaceResource('nginx'), linkedHandled = useRef('');
  const hostLink = resource?.startsWith('host:') ? resource.slice(5) : undefined;
  const linked = hostLink ? undefined : resource;
  const hosts = useHostInventory('nginx', nginxRequest, state, setState, setStatuses, active, hostLink || (linked?.includes(':') ? linked.split(':')[0] : current?.hostId || listHost));
  const selectedListHost = listHost === hostLink || hostGroups.some(group => group.id === listHost) ? listHost : null;
  useEffect(() => { if (active && hostLink) setListHost(hostLink); }, [active, hostLink]);
  useEffect(() => { if (active && linked) setListHost(null); }, [active, linked]);
  const linkStatus = linked && state ? inventoryLinkStatus(linked, state.instances, state.groups) : undefined;
  useEffect(() => {
    if (!active || !linked) { linkedHandled.current = ''; return; }
    if (busy || linkStatus !== 'found' || linkedHandled.current === linked) return;
    linkedHandled.current = linked;
    selectConfiguration(linked);
  }, [active, linked, linkStatus, busy, selected]);
  const parsed = useConfigFields(mode === 'fields' && file ? content : null);
  // Keep the same tree mounted for argument-only edits. A structural change
  // or file switch must never borrow positions from a previous snapshot.
  const waiting = !parsed && batch?.file === file && batch.epoch === epoch && batch.source === content ? batch : undefined;
  const fields = parsed ?? waiting?.fields;
  const base = waiting?.base ?? content;
  useEffect(() => { if (batch && !waiting) setBatch(undefined); }, [batch, waiting]);
  const fieldEditor: FieldEditor = {
    structureLocked: pendingFields || !!waiting,
    drafts: fieldDrafts, pending: setPendingFields, changes: waiting?.changes,
    commit(node, value) {
      if (!fields) return;
      const next = editArguments(base, waiting?.changes, node, value);
      setBatch({ file, epoch, base, fields, ...next });
      changeContent(next.source);
    },
  };
  async function task(action: () => Promise<unknown>) {
    if (locked.current) return;
    const feedback = buttonFeedback();
    locked.current = true; setBusy(true); setError(''); setNotice('');
    try { const result = await action(); feedback(!(result && typeof result === 'object' && 'ok' in result && result.ok === false)); } catch (failure) { setError((failure as Error).message); feedback(false); }
    finally { locked.current = false; setBusy(false); }
  }
  async function refreshStatuses() {
    const generation = ++statusGeneration.current; setStatusChecking(true);
    try {
      await hosts.statuses(current?.hostId);
      if (generation === statusGeneration.current) { setStatusTime(Date.now()); setStatusError(''); }
    } catch (failure) {
      if (generation === statusGeneration.current) setStatusError('无法确认主机运行状态，请检查连接或重新登录后重试。');
      throw failure;
    } finally { if (generation === statusGeneration.current) setStatusChecking(false); }
  }
  function selectConfiguration(id: string) {
    if (id === selected) focusConfiguration();
    else discardThen(() => void task(async () => { await load(id); focusConfiguration(); }));
  }
  async function load(id: string) {
    setLogsOpen(false); setReview(null);
    const result = await nginxRequest<NginxFiles>('documents', { id });
    setSelected(id); setDocuments(result.files); setDrafts(Object.fromEntries(result.files.map(doc => [doc.path, doc.content])));
    setFile(id === selected && result.files.some(doc => doc.path === file) ? file : result.files[0]?.path || ''); setWarnings(result.warnings); setPendingFields(false); setEpoch(value => value + 1); setOutput(null); setQuery('');
    return result;
  }
  async function inventory() {
    const revision = lanHostRevision();
    loadedHostRevision.current = null;
    const next = await hosts.inventory();
    if (next) loadedHostRevision.current = revision;
    return next;
  }
  async function refresh(preferred = selected) {
    const next = await inventory();
    if (!next) return;
    const available = next.instances.filter(item => !item.hostId || item.id === preferred);
    const id = available.some(item => item.id === preferred) ? preferred : available[0]?.id;
    if (id) await load(id); else { setSelected(''); setDocuments([]); setDrafts({}); setFile(''); }
    await refreshStatuses();
  }
  function deleteInstance(instance: NginxInstance) {
    if (busy || !state) return;
    const deletingCurrent = instance.id === selected;
    setConfirmation({
      title: `删除实例“${instance.name}”？`,
      detail: `将从工作区删除此实例记录，配置文件和备份会保留。已经启动的 Nginx 会继续运行；需要停止时，请先取消并停止实例。${deletingCurrent && dirty ? '当前实例有未保存的修改，确认删除会一并放弃这些草稿。' : ''}`,
      confirm: '删除实例', cancel: '取消',
      action: () => void task(async () => {
        const index = state.instances.findIndex(item => item.id === instance.id);
        await nginxRequest<NginxState>('remove', { id: instance.id, revision: hostFor(instance)?.revision ?? state.revision, forgetOnly: true });
        const next = await inventory();
        setStatuses(values => values.filter(item => item.id !== instance.id));
        if (!next) return;
        if (deletingCurrent) {
          const available = next.instances.filter(item => !targetGroup(next.groups, item.hostId)?.error);
          const neighbor = available[Math.min(index, available.length - 1)];
          if (neighbor) await load(neighbor.id);
          else { setSelected(''); setDocuments([]); setDrafts({}); setFile(''); setWarnings([]); setPendingFields(false); setOutput(null); setQuery(''); }
        }
        setNotice(`已删除实例“${instance.name}”，配置文件和备份已保留。`);
      }),
    });
  }
  function discardThen(action: () => void) {
    if (dirty) setConfirmation({ title: '放弃未保存的配置？', detail: '当前修改仅保留在草稿中。放弃后将重新读取磁盘文件。', confirm: '放弃草稿并继续', cancel: '继续编辑', action });
    else action();
  }
  // If a previous activation is still unwinding, wait for its lock. A failed
  // read must not immediately restart itself on every busy-state transition.
  const opening = useRef(true);
  useEffect(() => () => { opening.current = true; }, [active]);
  useEffect(() => {
    if (!active || !opening.current || busy || locked.current || (!window.devkitNginx && !remoteAccess())) return;
    opening.current = false;
    if (loadedHostRevision.current === lanHostRevision()) hosts.resume();
    else void task(dirty ? inventory : () => refresh());
  }, [active, busy]);
  useEffect(() => {
    if (!active || !state) return;
    if (!locked.current && !polling.current) { polling.current = true; void refreshStatuses().catch(() => {}).finally(() => { polling.current = false; }); }
    const timer = setInterval(() => {
      if (locked.current || polling.current || document.hidden) return;
      polling.current = true; void hosts.poll().then(() => { setStatusTime(Date.now()); setStatusError(''); }).catch(() => setStatusError('无法确认共享主机运行状态。')).finally(() => { polling.current = false; });
    }, performanceMode ? 45000 : 15000);
    return () => clearInterval(timer);
  }, [active, !!state, performanceMode]);
  useBeforeUnload(dirty);
  function changeContent(value: string) { setNotice(''); setDrafts(values => ({ ...values, [file]: value })); setOutput(null); }
  async function save() {
    if (!current || pendingFields) throw new Error('请先完成字段编辑，按 Enter 或移出输入框提交；无效字段可按 Esc 恢复。');
    const result = await nginxRequest<NginxFiles>('save-files', { id: current.id, files: dirtyFiles.map(doc => ({ ...doc, content: drafts[doc.path] })) });
    setDocuments(result.files); setDrafts(Object.fromEntries(result.files.map(doc => [doc.path, doc.content]))); setWarnings(result.warnings);
    setPendingFields(false); setEpoch(value => value + 1); setNotice(`已保存 ${dirtyFiles.length} 个文件。原文件备份：${result.backup}`); setOutput(null); await refreshStatuses();
  }
  function adoptFiles(result: NginxApply) {
    if (!result.files) return;
    setDocuments(result.files); setDrafts(Object.fromEntries(result.files.map(doc => [doc.path, doc.content]))); setWarnings(result.warnings || []);
    setFile(value => result.files?.some(doc => doc.path === value) ? value : result.files?.[0]?.path || '');
    setPendingFields(false); setEpoch(value => value + 1);
  }
  async function checkAndApply() {
    if (!current || pendingFields) return;
    const payload = { id: current.id, files: dirtyFiles.map(doc => ({ ...doc, content: drafts[doc.path] })) };
    const checked = await nginxRequest<NginxApply>('apply-draft', payload);
    setOutput({ ...checked, command: checked.phase });
    if (!checked.ok) return checked;
    const approved = await requestConfirmation({
      title: '保存已检查的草稿并应用？',
      detail: targetLabel+'\n'+checked.affected.map(item => `${item.name} · ${item.state === 'running' ? '发送重载信号' : '更新文件，保持停止'}`).join('\n'),
      confirm: '保存并应用',
    });
    if (!approved) return;
    const result = await nginxRequest<NginxApply>('apply-draft', { ...payload, confirmed: true, affected: checked.affected });
    setOutput({ ...result, command: result.phase });
    if (result.files) {
      adoptFiles(result);
      setRecovery(null);
      setRollback(result.backupId && !result.ok ? { id: current.id, backupId: result.backupId } : null);
      await refreshStatuses().catch(() => {});
    }
    return result;
  }
  async function restoreDisk(backupId: string) {
    if (!current || dirty) return;
    const payload = { id: current.id, backupId };
    const checked = await nginxRequest<NginxApply>('restore-disk', payload);
    setOutput({ ...checked, command: checked.phase });
    if (checked.ok && checked.files) {
      adoptFiles(checked);
      setRollback(null);
      return checked;
    }
    if (!checked.ok || !await requestConfirmation({
      title: '第 1 步 · 恢复磁盘文件？',
      detail: `${checked.output}\n受影响实例：${checked.affected.map(item => item.name).join('、')}。运行进程维持当前配置，稍后可单独确认并重载。`,
      confirm: '恢复磁盘文件',
    })) return checked;
    const result = await nginxRequest<NginxApply>('restore-disk', { ...payload, confirmed: true });
    setOutput({ ...result, command: result.phase });
    if (result.ok) {
      adoptFiles(result);
      setRollback(null);
      if (result.recoveryId) setRecovery({ id: current.id, backupId: result.recoveryId });
    }
    return result;
  }
  async function reloadRestored(backupId: string) {
    if (!current || dirty) return;
    const payload = { id: current.id, backupId };
    const checked = await nginxRequest<NginxApply>('reload-restored', payload);
    setOutput({ ...checked, command: checked.phase });
    if (!checked.ok || !await requestConfirmation({
      title: '第 2 步 · 确认进程并重载？',
      detail: checked.affected.map(item => `${item.name} · ${item.state === 'running' ? `PID ${item.pid}，检查配置并重载` : '已停止'}`).join('\n'),
      confirm: '确认并重载',
    })) return checked;
    const result = await nginxRequest<NginxApply>('reload-restored', { ...payload, confirmed: true, affected: checked.affected });
    setOutput({ ...result, command: result.phase });
    if (result.ok) setRecovery(null);
    await refreshStatuses().catch(() => {});
    return result;
  }
  async function previewChanges(backupId?: string, apply=false) {
    if (!current || pendingFields) throw new Error('请先完成当前字段编辑。');
    const data = await nginxRequest<NginxReview>('review', { id: current.id });
    const backup = backupId ? await nginxRequest<{ files: { path: string; content: string }[] }>('backup-files', { id: current.id, backupId }) : null;
    const byPath = new Map(data.files.map(item => [item.path, item]));
    const hashes = new Map(documents.map(item => [item.path, item.hash]));
    const files = (backup?.files || dirtyFiles).map(doc => {
      const disk = byPath.get(doc.path);
      return { path: doc.path, before: backup ? doc.content : disk?.content ?? '', after: backup ? disk?.content ?? '' : drafts[doc.path], conflict: !disk || !backup && disk.hash !== hashes.get(doc.path) };
    });
    setReviewMessage('');
    setBackups(null); setReview({ apply, title: backup ? '备份与当前磁盘对比' : '草稿变更预览', data, files });
  }
  async function command(action: NginxCommand) {
    if (!current) return;
    if (dirty) throw new Error('请先保存配置或重新读取以放弃草稿，再执行命令。');
    const result = await nginxRequest<NginxOutput & { status: NginxStatus }>('command', { id: current.id, command: action });
    setOutput(result); if (result.status) setStatuses(values => [...values.filter(item => item.id !== result.status.id), result.status]);
    return result;
  }
  if (!window.devkitNginx && !remoteAccess()) return <section className="ng-center"><header className="ng-heading workspace-banner"><Server /><div><h1>Nginx 配置</h1><p>可视化编辑配置文件，按主配置管理本机 Nginx 实例。</p></div></header><p className="ng-warning">请使用 DevKit Windows / Linux 桌面端打开此功能。</p></section>;
  return <section className="ng-center" aria-label="Nginx 配置工作区">
    <header className="ng-heading workspace-banner"><span className="ng-heading-icon"><Server size={25} /></span><div><h1>Nginx 配置</h1></div><div className="ng-actions"><MotionButton busy={busy} className="text-button"  disabled={busy} onClick={() => discardThen(() => void task(() => refresh()))}><RefreshCw size={15} />刷新</MotionButton><MotionButton busy={busy} className="run-button"  disabled={busy || !state || dirty || !canWriteWorkspace('nginx')} onClick={() => setInstanceForm('new')}><Plus size={16} />添加实例</MotionButton></div></header>
    {error && <p className="ng-error ng-message" role="alert">{error}</p>}{notice && <p className="ng-notice ng-message" role="status">{notice}</p>}
    {busy && <p className="ng-busy" role="status">正在处理…</p>}
    <HostProgress groups={state?.groups} retry={id => void hosts.retry(id)} />
    {hostLink && state && !state.groups?.some(group => group.id === hostLink) && <p className="pc-notice" role="status">{missingResourceLink('主机')}</p>}
    {linkStatus === 'missing' && <p className="pc-notice" role="status">{missingResourceLink(' Nginx 实例')}</p>}
    {linkStatus === 'failed' && <p className="pc-notice" role="status">无法读取链接中的 Nginx 实例，请重试连接目标主机。</p>}
    {window.devkitNginx && state && <LegacySshImport module="nginx" groups={state.groups} disabled={busy || dirty} refresh={() => void task(() => refresh())} />}
    {!state ? busy ? <Skeleton kind="list" label="正在读取实例…" /> : <div className="ng-empty-loading" role="status">请刷新以读取实例列表。</div> : !state.instances.length ? <div className="ng-empty"><span className="ng-empty-icon"><Server size={28} /></span><h2>尚未添加 Nginx 实例</h2><p>每个实例使用一份主配置，可关联多份附属文件。<br />Windows 和 Linux 均支持相同的多文件配置。</p>{canWriteWorkspace('nginx') && <><div className="ng-empty-actions"><MotionButton busy={busy} className="run-button"  disabled={busy || !canWriteWorkspace('nginx')} onClick={() => setInstanceForm('create')}><Plus size={16} />新建配置</MotionButton><MotionButton busy={busy} className="secondary-button"  disabled={busy || !canWriteWorkspace('nginx')} onClick={() => setInstanceForm('new')}><FolderOpen size={16} />导入已有文件</MotionButton></div><small>{remoteAccess() ? "填写共享主机目录以生成配置，或登记主机已有配置。" : "可选择目录生成一套配置，或将已有配置加入工作区。"}</small></>}</div> : <div className="ng-layout"><aside ref={directory} className="ng-instances" aria-label="Nginx 实例列表">
      {hostGroups.length > 1 && <label className="ng-list-host">实例主机<select value={selectedListHost ?? "all"} onChange={event => setListHost(event.target.value === "all" ? null : event.target.value)}>
        <option value="all">全部主机</option>{hostGroups.map(host => <option key={host.id} value={host.id}>{hostRole(host)}</option>)}
      </select></label>}
      <div className="ng-instance-groups">{hostGroups.filter(group => selectedListHost === null ? group.items.length : group.id === selectedListHost).map(group => <section className="ng-host-group" key={group.id}><h3>{group.id ? <RelatedLink page="lan-hosts" id={group.id}>{group.name}</RelatedLink> : group.name}</h3>{!group.items.length && <p>此主机暂无可查看的实例。</p>}{group.items.map(instance => {
      const itemStatus = statusStale ? undefined : statusById.get(instance.id);
      return <div className={`ng-instance ${selected === instance.id ? 'selected' : ''}`} data-instance-id={instance.id} key={instance.id}><MotionButton busy={busy} type="button" className="ng-instance-select" title={instance.name} aria-pressed={selected === instance.id} disabled={busy || !!hostFor(instance)?.error} onClick={() => selectConfiguration(instance.id)}><span><strong>{instance.name}</strong><small className={`ng-status ${itemStatus?.state || 'unknown'}`}>{statusStale ? '待重新确认' : itemStatus ? statusNames[itemStatus.state] : '待检测'}</small></span><code title={instance.main}>{mainLabels.byHost.get(group.id)?.get(instance.main) ?? instance.main}</code></MotionButton><div className="ng-instance-footer"><small>{instance.platform === 'any' ? '跟随主机' : instance.platform === 'win32' ? 'Windows' : instance.platform === 'darwin' ? 'macOS' : 'Linux'} · {instance.files.length + 1} 个文件</small><MotionButton busy={busy} type="button" className="text-button ng-instance-delete" disabled={busy || !canEdit(instance)} aria-label={`删除实例：${instance.name}`} onClick={() => deleteInstance(instance)}><Trash2 size={13} />删除</MotionButton></div></div>;
    })}</section>)}</div><div className="ng-storage"><PathSummary label={remoteAccess() ? '共享主机登记与备份' : '本机登记与备份'} path={state.directory} /></div></aside>
    {current && (selectedListHost === null || selectedListHost === (current.hostId || '')) && <div className="ng-detail">
      <NginxControlDock active={active} scrollRoot={scrollRoot}>{stuck => <>
        <div className="ng-dock-details" inert={stuck}>
          <div>
            <header className="ng-instance-heading">
              <div>
                <h2 ref={detailTitle} tabIndex={-1}>{current.name}<span className={`ng-status ${status?.state || 'unknown'}`}>{statusStale ? '待重新确认' : status ? statusNames[status.state] : '待检测'}{status?.pid ? ` · PID ${status.pid}` : ''}</span></h2>
              </div>
              <div className="ng-actions">
                <button className="text-button" onClick={() => directory.current?.querySelector<HTMLButtonElement>('.ng-instance-select[aria-pressed=true]')?.focus()}>返回实例列表</button>
                <MotionButton busy={busy} className="text-button" disabled={busy || dirty || !currentEdit} onClick={() => setInstanceForm(current)}><Settings2 size={15} />实例设置</MotionButton>
                <MotionButton busy={busy} type="button" className="text-button ng-instance-delete" disabled={busy || !currentEdit} onClick={() => deleteInstance(current)}><Trash2 size={15} />删除实例</MotionButton>
              </div>
            </header>
            <MotionDetails key={current.id} className="ng-runtime">
              <summary><ChevronRight size={14} /><strong>实例路径</strong><span>{hostFor(current)?.name || (remoteAccess() ? '共享主机' : '本机')} · {mainLabels.all.get(current.main) ?? current.main}</span></summary>
              <dl className="disclosure-scroll">
                {hostFor(current) && <><dt>目标主机</dt><dd>{hostFor(current)!.name} · {hostRole(hostFor(current)!)} · {hostAccessLabel(hostFor(current)!)}</dd></>}
                <dt>主配置</dt><dd>{current.main}</dd>
                <dt>运行目录</dt><dd>{current.prefix}</dd>
                <dt>Nginx 程序</dt><dd>{current.executable || '自动检测'}</dd>
                {status?.pidPath && <><dt>PID 文件</dt><dd>{status.pidPath}</dd></>}
                {status?.detail && <><dt>运行状态</dt><dd>{status.detail}</dd></>}
              </dl>
            </MotionDetails>
            <div className="ng-status-connection" role="status" data-stale={statusStale}>
              <span>{statusError || (statusChecking ? '正在读取运行状态…' : '状态信息已更新')}{statusTime > 0 && <small>上次读取：{new Date(statusTime).toLocaleTimeString()}</small>}</span>
              <button type="button" className="text-button" disabled={busy || statusChecking} onClick={() => void task(refreshStatuses)}>重新确认状态</button>
            </div>
          </div>
        </div>
        <div className="ng-toolbar" role="group" aria-label="实例主要操作">
          {stuck && <span className="ng-pinned-target" title={targetLabel}>{targetLabel}</span>}
          <MotionButton busy={busy} className="text-button" disabled={busy || dirty || !currentControl || status?.state === 'platform'} onClick={() => void task(() => command('test'))}><CheckCircle2 size={15} />检查配置</MotionButton>
          <MotionButton busy={busy} className="text-button" disabled={busy || dirty || statusStale || statusChecking || !currentControl || status?.state !== 'stopped'} onClick={() => void task(() => command('start'))}><Play size={15} />启动</MotionButton>
          <MotionButton busy={busy} className="text-button" disabled={busy || dirty || statusStale || statusChecking || !currentControl || status?.state !== 'running'} onClick={() => void task(() => command('reload'))}><RefreshCw size={15} />重载</MotionButton>
          <MotionButton busy={busy} className="text-button" disabled={busy || dirty || statusStale || statusChecking || !currentControl || status?.state !== 'running'} onClick={() => setConfirmation({ title: `优雅停止 ${current.name}？`, detail: '向此主配置对应的 Nginx 主进程发送 quit，等待现有连接完成。', confirm: '停止 Nginx', action: () => void task(() => command('stop')) })}><Square size={15} />停止</MotionButton>
          <MotionButton busy={busy} className="run-button" disabled={busy || !dirty || !currentEdit} onClick={() => void task(save)}><Save size={15} />保存文件{dirtyFiles.length ? ` (${dirtyFiles.length})` : ''}</MotionButton>
        </div>
        <div className="ng-dock-details" inert={stuck}>
          <div>
            {dirty && <p className="ng-warning ng-message">有未保存的修改。“检查并应用”会先测试临时草稿，再请你确认受影响的实例。{pendingFields && '请移出字段或按 Enter 完成编辑。'}</p>}
            <div className="ng-actions ng-change-actions" role="group" aria-label="配置变更">
              <MotionButton busy={busy} className="text-button" disabled={busy || dirty} onClick={() => void task(async () => setBackups(await nginxRequest<NginxBackup[]>('backups', { id: current.id })))}><History size={15} />备份</MotionButton>
              <MotionButton busy={busy} className="text-button" disabled={busy} onClick={() => discardThen(() => void task(() => load(current.id)))}>重新读取</MotionButton>
              <MotionButton busy={busy} className="secondary-button" disabled={busy || pendingFields} onClick={() => void task(() => previewChanges())}>变更与引用预览</MotionButton>
              {dirty && <MotionButton busy={busy} className="secondary-button" disabled={busy || pendingFields || !currentEdit || !currentControl} onClick={() => void task(() => previewChanges(undefined,true))}><CheckCircle2 size={15} />检查并应用</MotionButton>}
              {rollback?.id === current.id && <MotionButton busy={busy} className="secondary-button" disabled={busy || dirty || !currentEdit || !currentControl} onClick={() => void task(() => restoreDisk(rollback.backupId))}><History size={15} />第 1 步 · 恢复磁盘文件</MotionButton>}
              {recovery?.id === current.id && <MotionButton busy={busy} className="secondary-button" disabled={busy || dirty || !currentControl} onClick={() => void task(() => reloadRestored(recovery.backupId))}>第 2 步 · 确认进程并重载</MotionButton>}
            </div>
            {output && <NginxCommandOutput output={output} />}
          </div>
        </div>
      </>}</NginxControlDock>
      {warnings.length > 0 && <div className="ng-warning">{warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}
      <div className="feature-toolbar">{readLogs && <button className="secondary-button" aria-expanded={logsOpen} onClick={() => setLogsOpen(value => !value)}>{logsOpen ? '收起日志' : '查看日志'}</button>}<button className="text-button" onClick={() => guard('logs', 'nginx') && openWorkspaceLink('logs', `instance:${current.id}`)}>日志中心</button><WorkspaceShortcuts from="nginx" resource={current.id} /><ResourceLink page="nginx" id={current.id} /></div>{readLogs && logsOpen && <WorkspaceDialog title="实例日志" description={current.name} closeLabel="关闭实例日志" close={() => setLogsOpen(false)}><NginxLogs key={current.id} id={current.id} active={active} /></WorkspaceDialog>}
      <div className="ng-file-selector">
        <button className="text-button ng-fold-files" aria-expanded={!folded} onClick={()=>fold(!folded)}>
          {folded?'显示':'收起'}配置文件 ({documents.length})
        </button>
        <button className="text-button ng-browse-files" disabled={busy||pendingFields} onClick={()=>showFileDrawer(true)}>切换配置文件 ({documents.length})</button>
        {location && <button className="text-button" disabled={busy||pendingFields} onClick={()=>{
          jump.current=location;setMode('source');setFile(location.path);setQuery('');
          if(file===location.path) requestAnimationFrame(revealLine);
        }}>定位至 {basename(location.path)} 第 {location.line} 行</button>}
      </div>
      {fileDrawer&&<WorkspaceDialog title="切换配置文件" description={targetLabel} close={()=>showFileDrawer(false)} closeLabel="返回配置编辑">
        <div className="ng-file-picker">{documents.map(doc=><button key={doc.path} className="secondary-button" aria-pressed={doc.path===file}
          onClick={()=>{setFile(doc.path);setQuery('');setPendingFields(false);showFileDrawer(false)}}>
          {doc.path===current.main?'主配置':'附属'}{drafts[doc.path]!==doc.content?' · 未保存':''}　{doc.path}
        </button>)}</div>
      </WorkspaceDialog>}
      <MotionGroup className={`ng-file-tabs${folded?' ng-files-folded':''}`} role="tablist" onKeyDown={navigateTabList} aria-label="配置文件">{documents.map(doc => <button key={doc.path} title={doc.path} aria-description={doc.path} role="tab" aria-selected={file === doc.path} tabIndex={file === doc.path ? 0 : -1} disabled={busy || pendingFields} onClick={() => { setFile(doc.path); setPendingFields(false); setQuery(''); }}><FileCode2 size={14} /><span>{fileLabels.get(doc.path) ?? doc.path}</span><small data-changed={drafts[doc.path] !== doc.content}>{doc.path === current.main ? '主' : '附属'}{drafts[doc.path] !== doc.content ? ' ●' : ''}</small></button>)}</MotionGroup>
      {file && <><div className="ng-editor-heading"><code title={file}>{file}</code><small data-changed={dirty}>{dirty ? '未保存草稿' : '已读取文件'}</small><span className="sr-only" id={editorHelpId}>全文编辑填写完整指令；字段编辑只填参数，Enter或离开字段提交草稿，保存后再检查与重载。附属文件是否生效由include决定。</span><MotionGroup className="ng-actions" role="group" aria-label="配置编辑方式">{content.startsWith('\uFEFF') && <MotionButton busy={busy} className="text-button" disabled={busy || pendingFields || !currentEdit}  onClick={() => changeContent(content.slice(1))}>移除 UTF-8 BOM</MotionButton>}<button className={`text-button ${mode === 'fields' ? 'selected' : ''}`} disabled={pendingFields}  aria-pressed={mode === 'fields'} onClick={() => setMode('fields')}>字段配置</button><button className={`text-button ${mode === 'source' ? 'selected' : ''}`} disabled={pendingFields}  aria-pressed={mode === 'source'} onClick={() => setMode('source')}>全文编辑</button></MotionGroup></div>
      <fieldset className="ng-editor-fieldset" aria-describedby={editorHelpId} disabled={busy || !currentEdit}>
        <div hidden={mode !== 'source'} inert={mode !== 'source'} className="ng-source motion-mode" role="group" aria-label="全文配置编辑" aria-describedby={editorHelpId}><CodeEditor key={selected+file + epoch} onReady={bindEditor} label="Nginx 配置源码" value={content} onChange={changeContent} readOnly={busy || !currentEdit} language="nginx" wrap /></div><div hidden={mode !== "fields"} inert={mode !== "fields"} className="ng-fields motion-mode" aria-busy={mode === 'fields' && !parsed}><div className="ng-field-tools"><label><Search size={14} /><TextInput aria-label="搜索配置字段" aria-describedby={searchHelpId} placeholder="搜索指令、端口、域名或路径" value={query} onChange={event => setQuery(event.target.value)} /><span className="sr-only" id={searchHelpId}>仅筛选当前文件的显示内容，不修改配置。</span></label><button className="text-button"  disabled={!parsed || !!parsed.error || pendingFields} onClick={() => setSnippet({ parent: null, value: 'worker_processes auto;' })}><Plus size={14} />添加指令 / 配置块</button></div>
        {mode !== 'fields' ? null : !fields ? <p role="status">正在解析当前配置…</p> : fields.error ? <p className="ng-error" role="alert">{fields.error}。切换全文编辑修复后即可恢复字段视图。</p> : <ConfigTree key={file + epoch} paths={{ prefix: current.prefix, main: current.main }} nodes={fields.nodes} source={base} editor={fieldEditor} query={query.trim().toLowerCase()} add={parent => setSnippet({ parent, value: parent.name === 'http' ? 'server {\n    listen 8080;\n    server_name localhost;\n    location / {\n        root html;\n        index index.html;\n    }\n}' : parent.name === 'server' ? 'location /api/ {\n    proxy_pass http://127.0.0.1:9000;\n}' : 'include common_proxy.conf;' })} remove={node => setConfirmation({ title: `删除 ${node.name} ${node.args}？`, detail: '仅从当前草稿删除这条指令或整个配置块。保存文件后才会写入磁盘。', confirm: '从草稿删除', action: () => changeContent(content.slice(0, node.start) + content.slice(node.end)) })} />}
        </div>
      </fieldset></>}
    </div>}</div>}
    <MotionPresence kind="dialog" present={!!(instanceForm)}>{instanceForm && <InstanceForm active={active} instance={typeof instanceForm === 'string' ? undefined : instanceForm} initialSetup={instanceForm === 'create' ? 'create' : 'existing'} platform={state?.platform || 'win32'} groups={state?.groups} busy={busy} error={error} task={task} close={closeInstanceForm} create={async (settings, hostId) => {
      const result = await nginxRequest<NginxState>('create', { ...settings, hostId, revision: targetGroup(state?.groups, hostId)?.revision ?? state?.revision });
      closeInstanceForm(); await refresh(result.instances.at(-1)?.id); setNotice('主文件、附属文件和运行目录已创建，可直接编辑，检查后启动。');
    }} submit={async (instance, hostId) => {
      const result = await nginxRequest<NginxState>('upsert', { hostId, revision: targetGroup(state?.groups, hostId)?.revision ?? state?.revision, instance });
      const id = instance.id || result.instances.at(-1)?.id; closeInstanceForm(); await refresh(id);
    }} />}</MotionPresence>
    <MotionPresence kind="dialog" present={!!(snippet)}>{snippet && <Modal title={`添加到 ${snippet.parent?.name || '主层级'}`} close={() => setSnippet(null)}><form onSubmit={event => { event.preventDefault(); try { changeContent(insertNginx(content, snippet.parent, snippet.value)); setSnippet(null); setError(''); } catch (failure) { setError((failure as Error).message); } }}><label>指令或配置块<NginxHelpTip label="新增指令的填写规则" id={snippetHelpId}>这里填写完整语法，例如 <code>include common_proxy.conf;</code>，普通指令以分号结束，配置块使用花括号。当前层级为 {snippet.parent?.name || '主层级'}；http 下可加 server，server 下可加 location，location 内可加 proxy_pass。示例需按实际情况调整；“加入草稿”不写入磁盘，之后还需保存并检查配置。</NginxHelpTip><TextArea required rows={10} aria-label="新增 Nginx 指令" aria-describedby={snippetHelpId} value={snippet.value} onChange={event => setSnippet({ ...snippet, value: event.target.value })} /></label>{error && <p className="ng-error" role="alert">{error}</p>}<footer><button className="text-button"  type="button" onClick={() => setSnippet(null)}>取消</button><MotionButton className="run-button"  type="submit">加入草稿</MotionButton></footer></form></Modal>}</MotionPresence>
    <MotionPresence kind="dialog" present={!!(review)}>{review && <WorkspaceDialog wide closeLabel="返回编辑" title={review.title} close={() => setReview(null)} className="ng-review-modal" description={targetLabel}
      footer={<footer>
        <button className="text-button" onClick={() => void saveText(JSON.stringify(review, null, 2), 'nginx-change-review.json').then(setReviewMessage, error => setReviewMessage(error.message))}>导出审阅报告</button>
        <button className="secondary-button" onClick={() => setReview(null)}>返回编辑</button>
        {review.apply&&<button className="run-button" disabled={busy||!currentEdit||!currentControl||!review.files.length||review.files.some(item=>item.conflict||drafts[item.path]!==item.after)}
          onClick={()=>{setReview(null);void task(checkAndApply)}}>已核对差异，继续检查</button>}
      </footer>}>{reviewMessage && <p role="status">{reviewMessage}</p>}<p className="ng-help">草稿对比以当前磁盘为基准；仅扫描已登记实例的实际 include，动态引用或扫描失败会列出提示。保存仍会再次检查文件版本。</p>{review.data.warnings.map((warning, i) => <p key={i} className="ng-warning">{warning}</p>)}{!review.files.length && <p>尚无草稿修改。以下展示当前文件的引用关系。</p>}{review.files.map(item => <section key={item.path}><h3>{item.path}</h3>{item.conflict && <p className="ng-error">文件已被外部修改或当前不可读取，请先合并，不能直接保存。</p>}<ChangePreview before={item.before} after={item.after} /></section>)}<h3>配置引用与影响范围</h3><ImpactGraph review={review.data} paths={review.files.map(item => item.path)} />{review.data.impacts.map(item => <section className="ng-impact" tabIndex={-1} id={'impact-' + item.id} key={item.id}><strong>{item.name}</strong>{item.files.filter(path => !review.files.length || review.files.some(file => file.path === path)).map(path => <div key={path}><button className="text-button" onClick={() => { setReview(null); if (item.id === selected && documents.some(doc => doc.path === path)) { setFile(path); setQuery(''); } else discardThen(() => void task(async () => { const loaded = await load(item.id); if (loaded.files.some(doc => doc.path === path)) setFile(path); else setNotice('引用目标未登记为可编辑文件，请先在实例设置中添加：' + path); })); }}>{path}</button>{item.references.filter(ref => ref.to === path).map((ref, i) => <small key={i}>{ref.context} · {ref.from}:{ref.line}</small>)}</div>)}</section>)}</WorkspaceDialog>}</MotionPresence>
    <MotionPresence kind="dialog" present={!!backups}>{backups && <Modal title="配置文件备份" close={() => setBackups(null)}>
      <p className="ng-help">每次保存前备份原文件。载入只替换草稿；检查后保存才会写入原路径。备份保存在 configs/nginx/backups，可手动归档。</p>
      {error && <p className="ng-error" role="alert">{error}</p>}
      {!backups.length && <p>尚无备份。</p>}
      <div className="ng-backups">{backups.map(backup => <div key={backup.id}>
        <div className="ng-backup-details"><strong>{new Date(backup.createdAt).toLocaleString()}</strong><small>{backup.files.map(item => basename(item.path)).join('、')}</small></div>
        <div className="ng-actions">
          <MotionButton busy={busy} className="text-button" disabled={busy} onClick={() => void task(() => previewChanges(backup.id))}>对比当前</MotionButton>
          {backup.files.every(item => !!item.savedHash) && <MotionButton className="text-button" busy={busy} disabled={busy || !currentEdit || !currentControl} onClick={() => { setBackups(null); void task(() => restoreDisk(backup.id)); }}>恢复磁盘文件</MotionButton>}
          {backup.restoredFrom && <MotionButton className="text-button" busy={busy} disabled={busy || !currentControl} onClick={() => { setBackups(null); void task(() => reloadRestored(backup.id)); }}>确认进程并重载</MotionButton>}
          <MotionButton busy={busy} className="secondary-button" disabled={busy || !currentEdit} onClick={() => void task(async () => {
            const result = await nginxRequest<{ files: { path: string; content: string }[] }>('backup-files', { id: selected, backupId: backup.id });
            const allowed = new Set(documents.map(doc => doc.path));
            if (result.files.some(doc => !allowed.has(doc.path))) throw new Error('此备份包含已取消登记的文件，请先在实例设置中重新添加对应路径。');
            setDrafts(values => ({ ...values, ...Object.fromEntries(result.files.map(doc => [doc.path, doc.content])) }));
            setEpoch(value => value + 1); setBackups(null); setNotice('备份已载入草稿，请核对内容后保存。');
          })}>载入草稿</MotionButton>
        </div>
      </div>)}</div>
      <footer><button className="text-button" onClick={() => setBackups(null)}>关闭</button></footer>
    </Modal>}</MotionPresence>
  </section>;
}
