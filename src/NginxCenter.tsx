import { Modal as WorkspaceDialog } from './project-components';
import { TextArea, TextInput } from './TextControl';
import { navigateTabList } from './tab-navigation';
import InstanceForm, { Modal } from './NginxInstanceForm';
import { type ArgumentDraft, type FieldEditor, type FieldResult, useConfigFields, ConfigTree } from './NginxFields';
import { basename, dirname, nginxLineCount, nginxLocation, nginxDelta } from './nginx-presentation';
import ActionPopover from './ActionPopover';
import FloatingDetails from './FloatingDetails';
import PathSummary, { indexPathSuffixes } from './PathSummary';
import Skeleton from './Skeleton';
import { WorkspaceShortcuts, RelatedLink, useRelatedCreation, useWorkspaceGuard } from './related-workspaces';
import LegacySshImport from './LegacySshImport';
import { groupInstances, lanHostRevision, targetGroup, hostAccessLabel, hostRole } from './lan-api';
import { HostProgress, useHostInventory } from './HostInventory';
import {
  inventoryLinkStatus,
  missingResourceLink,
  openWorkspaceLink,
  ResourceLink,
  useWorkspaceResource,
} from './workspace-links';
import { usePerformanceMode } from './DisplayMode';
import { remoteAccess, canWriteWorkspace, canOperateNginx, canReadWorkspaceLogs } from './workspace-remote';
import { MotionButton, MotionGroup, MotionPresence } from './Motion';
import { buttonFeedback } from './motion-primitives';
import { lazy, Suspense, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  CloudUpload,
  FolderOpen,
  Plus,
  RefreshCw,
  Save,
  Play,
  Square,
  CheckCircle2,
  Settings2,
  Trash2,
  ChevronDown,
  Search,
  Ellipsis,
  History,
  Server,
  PanelLeft,
  GitCompareArrows,
  ScrollText,
} from 'lucide-react';
import CodeEditor from './CodeEditor';
import { editArguments, type ArgumentChanges } from './nginx-arguments';
import { insertNginx, flattenNginx } from '../shared/nginx.mjs';
import type { NginxNode } from '../shared/nginx.mjs';
import { nginxRequest } from './nginx-api';
import type {
  NginxApply,
  NginxBackup,
  NginxCommand,
  NginxDocument,
  NginxFiles,
  NginxInstance,
  NginxState,
  NginxStatus,
} from './nginx-api';
import './nginx.css';
import './operation-views.css';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import NginxHelpTip from './NginxHelpTip';
import { NginxCommandOutput, NginxEffects, type NginxOutput } from './NginxControls';
import NginxLogs from './NginxLogs';
import ImpactGraph from './ImpactGraph';
import ChangePreview from './ChangePreview';
import NginxReviewExport from './NginxReviewExport';
import { canReadReview, requireReviewAccess, type Review } from './nginx-review';
import type { NginxReview } from './nginx-api';
import './features.css';

const NginxDeploy = lazy(() => import('./NginxDeploy'));
const statusNames = { running: '运行中', stopped: '已停止', unknown: '待确认', platform: '其他系统' };

type Confirmation = { title: string; detail: React.ReactNode; confirm: string; cancel?: string; action: () => void };
type Mode = 'fields' | 'source';
type InstanceDraft = {
  files: NginxDocument[];
  drafts: Record<string, string>;
  file: string;
  warnings: string[];
  mode: Mode;
  fieldDrafts: Map<string, ArgumentDraft>;
  query: string;
  output: NginxOutput | null;
  fieldScroll: number;
  active?: number;
  position?: number;
};

export default function NginxCenter({ active, scrollRoot }: { active: boolean; scrollRoot?: HTMLElement | null }) {
  const performanceMode = usePerformanceMode();
  const editorHelpId = useId(),
    searchHelpId = useId(),
    snippetHelpId = useId();
  useEffect(() => {
    if (!active) document.querySelectorAll<HTMLElement>('.ng-help-popover:popover-open').forEach((popup) => popup.hidePopover());
  }, [active]);
  const [state, setState] = useState<NginxState | null>(null),
    [statuses, setStatuses] = useState<NginxStatus[]>([]);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const directory = useRef<HTMLElement>(null);
  const [fileDrawer, showFileDrawer] = useState(false);
  const [browseInstances, setBrowseInstances] = useState(false),
    [narrow, setNarrow] = useState(false);
  const root = useRef<HTMLElement>(null),
    fieldsBody = useRef<HTMLDivElement>(null);
  const parked = useRef(new Map<string, InstanceDraft>());
  const views = useRef(new Map<string, { file: string; mode: Mode; fieldScroll: number }>());
  const [activeBlock, setActiveBlock] = useState<number>();
  const [targetOffset, setTargetOffset] = useState<number>();
  const position = useRef<number | undefined>(undefined);
  const returning = useRef<number | undefined>(undefined);
  const restoringFields = useRef<Map<string, ArgumentDraft> | undefined>(undefined);
  const needFocus = useRef(false),
    aiming = useRef(false);
  useLayoutEffect(() => {
    const host = root.current;
    const panel = scrollRoot || host?.closest<HTMLElement>('.nginx-workspace');
    if (!active || !host || !panel) return;
    function measure() {
      if (!host || !panel || !panel.clientWidth) return;
      const panelRect = panel.getBoundingClientRect();
      const top = host.getBoundingClientRect().top - panelRect.top + panel.scrollTop;
      const bottom = parseFloat(getComputedStyle(panel).paddingBottom);
      host.style.setProperty('--ng-available', `${Math.max(400, panel.clientHeight - top - bottom)}px`);
      setNarrow(host.clientWidth < 930);
    }
    let frame = 0;
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    resize.observe(panel);
    resize.observe(host);
    measure();
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [active, scrollRoot]);
  useEffect(() => {
    if (!narrow) setBrowseInstances(false);
  }, [narrow]);
  useEffect(() => {
    if (!browseInstances) return;
    const frame = requestAnimationFrame(() =>
      directory.current?.querySelector<HTMLButtonElement>('.ng-instance-select[aria-pressed=true]')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [browseInstances]);
  const editor = useRef<import('@codemirror/view').EditorView | null>(null);
  const cursors = useRef(new Map<string, { anchor: number; scroll: number }>());
  const editorScroll = useRef(new WeakMap<HTMLElement, number>());
  const jump = useRef<{ path: string; line: number; offset?: number } | null>(null);
  function revealLine() {
    const view = editor.current,
      position = jump.current;
    if (!view || !position) return;
    jump.current = null;
    const anchor =
      position.offset !== undefined
        ? Math.min(view.state.doc.length, position.offset)
        : view.state.doc.line(Math.max(1, Math.min(position.line, view.state.doc.lines))).from;
    view.dispatch({ selection: { anchor }, scrollIntoView: true });
    view.focus();
    view.dom.scrollIntoView({ block: 'nearest' });
  }
  function bindEditor(view: import('@codemirror/view').EditorView | null) {
    const key = selected + '\0' + file;
    if (!view && editor.current) {
      cursors.current.set(key, {
        anchor: editor.current.state.selection.main.head,
        scroll: editorScroll.current.get(editor.current.scrollDOM) ?? editor.current.scrollDOM.scrollTop,
      });
      if (cursors.current.size > 120) cursors.current.delete(cursors.current.keys().next().value!);
    }
    editor.current = view;
    if (view) {
      const pane = view.scrollDOM;
      pane.addEventListener(
        'scroll',
        () => {
          if (pane.clientHeight) editorScroll.current.set(pane, pane.scrollTop);
        },
        { passive: true },
      );
    }
    if (view && jump.current?.path === file) requestAnimationFrame(revealLine);
    else if (view) {
      const old = cursors.current.get(key);
      if (old) {
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, old.anchor) } });
        editorScroll.current.set(view.scrollDOM, old.scroll);
        view.requestMeasure({
          read: () => old.scroll,
          write: (scroll) => {
            if (editor.current === view) view.scrollDOM.scrollTo({ top: scroll, behavior: 'instant' });
          },
        });
      }
      if (needFocus.current && mode === 'source') {
        requestAnimationFrame(() => {
          if (editor.current !== view) return;
          needFocus.current = false;
          view.focus();
        });
      }
    }
  }
  const [selected, setSelected] = useState(''),
    [documents, setDocuments] = useState<NginxDocument[]>([]),
    [drafts, setDrafts] = useState<Record<string, string>>({});
  const [file, setFile] = useState(''),
    [warnings, setWarnings] = useState<string[]>([]),
    [mode, setMode] = useState<Mode>('source');
  const [reviewMessage, setReviewMessage] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [query, setQuery] = useState('');
  const [detailFocus, setDetailFocus] = useState<{
    id: string;
    origin: Element | null;
    opener?: Element | null;
    failed?: boolean;
  }>();
  // A refreshed list can leave an h1 until the selected detail commits its h2.
  // Wait for that commit and the directory dialog's focus restoration.
  useEffect(() => {
    if (!detailFocus || busy) return;
    setDetailFocus(undefined);
    const { id, origin, opener, failed } = detailFocus;
    const title = detailTitle.current;
    if (!active || !title || title.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
    const focused = document.activeElement;
    if (failed) {
      // A disabled instance button can lose focus while the read is pending.
      if (focused === document.body && origin instanceof HTMLButtonElement && origin.isConnected &&
          origin.matches('.ng-instance-select:enabled') && origin.closest<HTMLElement>('[data-instance-id]')?.dataset.instanceId === id) {
        origin.focus({ preventScroll: true });
      }
      return;
    }
    if (id !== selected || title.tagName !== 'H2') return;
    if (focused !== document.body && focused !== origin && focused !== opener) return;
    title.focus({ preventScroll: true });
    title.scrollIntoView({ block: 'nearest' });
  }, [detailFocus, active, selected, busy]);
  const [instanceForm, setInstanceForm] = useState<'new' | 'create' | NginxInstance | null>(null);
  const requestConfirmation = useConfirmation();
  function setConfirmation(options: Confirmation) {
    void requestConfirmation({ ...options, context: 'Nginx 配置', cancel: options.cancel || '取消' }).then((allow) => {
      if (allow) options.action();
    });
  }
  const [snippet, setSnippet] = useState<{ parent: NginxNode | null; value: string } | null>(null),
    [backups, setBackups] = useState<NginxBackup[] | null>(null);
  const [pendingFields, setPendingFields] = useState(false),
    [epoch, setEpoch] = useState(0);
  const fieldDrafts = useMemo(() => restoringFields.current ?? new Map<string, ArgumentDraft>(), [selected, file, epoch]);
  useLayoutEffect(() => {
    restoringFields.current = undefined;
  }, [selected, file, epoch]);
  const [batch, setBatch] = useState<{
    file: string;
    epoch: number;
    base: string;
    fields: FieldResult;
    source: string;
    changes: ArgumentChanges;
  }>();
  const [output, setOutput] = useState<NginxOutput | null>(null);
  const [rollback, setRollback] = useState<{ id: string; backupId: string } | null>(null);
  const [recovery, setRecovery] = useState<{ id: string; backupId: string } | null>(null);
  const [deployment, setDeployment] = useState<{ instance: NginxInstance; title: string }>();
  const [logsOpen, setLogsOpen] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [statusTime, setStatusTime] = useState(0),
    [statusError, setStatusError] = useState(''),
    [statusChecking, setStatusChecking] = useState(false);
  const statusGeneration = useRef(0);
  const statusStale = !!statusError || !statusTime;
  const locked = useRef(false),
    loadedHostRevision = useRef<number | null>(null),
    polling = useRef(false);
  const statusById = useMemo(() => new Map(statuses.map((item) => [item.id, item])), [statuses]);
  const current = state?.instances.find((instance) => instance.id === selected),
    rawStatus = statusById.get(selected);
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
    return { byHost };
  }, [state?.instances]);
  const fileLabels = useMemo(
    () =>
      indexPathSuffixes(
        documents.map((doc) => doc.path),
        true,
      ),
    [documents],
  );
  const hostFor = (item?: NginxInstance) => targetGroup(state?.groups, item?.hostId);

  const canEdit = (item?: NginxInstance) => canWriteWorkspace('nginx') && (hostFor(item)?.edit ?? true);
  const currentEdit = canEdit(current),
    currentControl = canOperateNginx() && (hostFor(current)?.control ?? true);
  const guard = useWorkspaceGuard();
  const finishCreation = useRelatedCreation('nginx', active && !!state && !busy && canWriteWorkspace('nginx'), () =>
    setInstanceForm('new'),
  );
  function closeInstanceForm() {
    setInstanceForm(null);
    finishCreation();
  }
  const readLogs = canReadWorkspaceLogs('nginx');
  const status =
    statusStale && rawStatus
      ? { ...rawStatus, state: 'unknown' as const, detail: '状态尚未重新确认；下方为上次读取的信息。' }
      : rawStatus;
  const content = drafts[file] ?? '',
    dirtyFiles = documents.filter((doc) => drafts[doc.path] !== doc.content);
  const dirty = dirtyFiles.length > 0 || pendingFields;
  const location = !output || output.ok ? undefined : nginxLocation(output.output, documents);
  const lines = useMemo(() => nginxLineCount(content), [content]);
  const [quietDraft, setQuietDraft] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuietDraft(content), 180);
    return () => clearTimeout(timer);
  }, [content]);
  const original = documents.find((doc) => doc.path === file)?.content;
  const changedLines = useMemo(
    () => (original === undefined || original === quietDraft ? 0 : nginxDelta(original, quietDraft)),
    [original, quietDraft],
  );
  const groupHost = hostFor(current)?.name || (remoteAccess() ? '共享主机' : '本机');
  const targetLabel = [
    hostFor(current)?.name || (remoteAccess() ? '共享主机' : '本机'),
    current?.name,
    dirty ? '有未保存草稿' : '已读取',
  ].join(' · ');
  const resource = useWorkspaceResource('nginx'),
    linkedHandled = useRef('');
  const hostLink = resource?.startsWith('host:') ? resource.slice(5) : undefined;
  const linked = hostLink ? undefined : resource;
  const hosts = useHostInventory(
    'nginx',
    nginxRequest,
    state,
    setState,
    setStatuses,
    active,
    hostLink || (linked?.includes(':') ? linked.split(':')[0] : current?.hostId || listHost),
  );
  const selectedListHost = listHost === hostLink || hostGroups.some((group) => group.id === listHost) ? listHost : null;
  useEffect(() => {
    if (active && hostLink) setListHost(hostLink);
  }, [active, hostLink]);
  useEffect(() => {
    if (active && linked) setListHost(null);
  }, [active, linked]);
  const linkStatus = linked && state ? inventoryLinkStatus(linked, state.instances, state.groups) : undefined;
  useEffect(() => {
    if (!active || !linked) {
      linkedHandled.current = '';
      return;
    }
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
  useEffect(() => {
    if (batch && !waiting) setBatch(undefined);
  }, [batch, waiting]);
  const fieldEditor: FieldEditor = {
    structureLocked: pendingFields || !!waiting,
    active: activeBlock,
    target: targetOffset,
    focus(node, field) {
      let parent: NginxNode | undefined;
      let list = fields?.nodes;
      for (const index of field.split('/').slice(1).map(Number)) {
        const item: NginxNode | undefined = list?.[index];
        if (!item?.block) break;
        parent = item;
        list = item.children;
      }
      setActiveBlock(parent?.id);
      position.current = node.start;
    },
    drafts: fieldDrafts,
    pending: setPendingFields,
    changes: waiting?.changes,
    commit(node, value) {
      if (!fields) return;
      const next = editArguments(base, waiting?.changes, node, value);
      setBatch({ file, epoch, base, fields, ...next });
      changeContent(next.source);
    },
  };
  useLayoutEffect(() => {
    if (mode !== 'fields' || !fields || !fieldsBody.current) return;
    const pane = fieldsBody.current;
    if (returning.current !== undefined) {
      pane.scrollTop = returning.current;
      returning.current = undefined;
    }
    if (targetOffset !== undefined && aiming.current) {
      aiming.current = false;
      const node = flattenNginx(fields.nodes)
        .filter((item) => item.start <= targetOffset && targetOffset < item.end)
        .at(-1);
      if (node) {
        const field = pane.querySelector<HTMLElement>(`[data-node="${node.id}"]`);
        if (field) {
          const parents: HTMLDetailsElement[] = [];
          let ancestor = field.parentElement;
          while (ancestor && ancestor !== pane) {
            if (ancestor instanceof HTMLDetailsElement) parents.push(ancestor);
            ancestor = ancestor.parentElement;
          }
          for (const detail of parents) detail.open = true;
          requestAnimationFrame(() => {
            field.focus();
            field.scrollIntoView({ block: 'nearest' });
          });
        }
      }
    } else if (needFocus.current) pane.querySelector('input')?.focus();
    needFocus.current = false;
  }, [fields, mode, targetOffset, selected, file]);
  function switchMode(next: Mode) {
    if (mode === next || pendingFields) return;
    const view = editor.current;
    if (next === 'source' && position.current !== undefined) {
      const offset = content.slice(0, position.current).replaceAll('\r\n', '\n').length;
      jump.current = { path: file, line: 1, offset };
      requestAnimationFrame(revealLine);
    } else if (next === 'fields' && view) {
      const head = view.state.selection.main.head,
        line = view.state.doc.lineAt(head);
      const extra = content.includes('\r\n') ? line.number - 1 : 0;
      const indent = line.text.match(/^\s*/)?.[0].length ?? 0;
      aiming.current = true;
      setTargetOffset(Math.max(line.from + indent, head) + extra);
      setQuery('');
    }
    setMode(next);
  }
  function selectFile(path: string, focus = false) {
    if (pendingFields || busy) return;
    if (file !== path) {
      needFocus.current = focus;
      position.current = undefined;
      setTargetOffset(undefined);
      setActiveBlock(undefined);
      setFile(path);
      setPendingFields(false);
      setQuery('');
      if (fieldsBody.current) fieldsBody.current.scrollTop = 0;
    } else if (focus) {
      requestAnimationFrame(() =>
        mode === 'source' ? editor.current?.focus() : fieldsBody.current?.querySelector('input')?.focus(),
      );
    }
    showFileDrawer(false);
  }
  async function task(action: () => Promise<unknown>) {
    if (locked.current) return;
    const feedback = buttonFeedback();
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await action();
      feedback(!(result && typeof result === 'object' && 'ok' in result && result.ok === false));
    } catch (failure) {
      setError((failure as Error).message);
      feedback(false);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function refreshStatuses() {
    const generation = ++statusGeneration.current;
    setStatusChecking(true);
    try {
      await hosts.statuses(current?.hostId);
      if (generation === statusGeneration.current) {
        setStatusTime(Date.now());
        setStatusError('');
      }
    } catch (failure) {
      if (generation === statusGeneration.current) setStatusError('无法确认主机运行状态，请检查连接或重新登录后重试。');
      throw failure;
    } finally {
      if (generation === statusGeneration.current) setStatusChecking(false);
    }
  }
  function selectConfiguration(id: string) {
    const focus = {
      id,
      origin: document.activeElement,
      opener: browseInstances ? root.current?.querySelector('.ng-browse-instances') : undefined,
    };
    setBrowseInstances(false);
    if (id === selected) setDetailFocus(focus);
    else
      void task(async () => {
        try {
          await load(id);
          setDetailFocus(focus);
        } catch (failure) {
          setDetailFocus({ ...focus, failed: true });
          throw failure;
        }
      });
  }
  // Documents and original hashes stay together in memory. Switching
  // instances must neither persist drafts nor rebase over external edits.
  async function load(id: string, forget = false) {
    requireReviewAccess();
    const switching = id !== selected;
    const cached = switching ? parked.current.get(id) : undefined;
    const result = cached || (await nginxRequest<NginxFiles>('documents', { id }));
    if (switching && selected && !forget) {
      const view = { file, mode, fieldScroll: fieldsBody.current?.scrollTop ?? 0 };
      views.current.set(selected, view);
      if (dirty)
        parked.current.set(selected, {
          ...view,
          files: documents,
          drafts,
          warnings,
          fieldDrafts,
          query,
          output,
          active: activeBlock,
          position: position.current,
        });
    }
    parked.current.delete(id);
    const previous = switching ? views.current.get(id) : { file, mode, fieldScroll: 0 };
    const path = result.files.find((doc) => doc.path === previous?.file)?.path ?? result.files[0]?.path ?? '';
    restoringFields.current = cached?.fieldDrafts;
    returning.current = previous?.fieldScroll;
    position.current = cached?.position;
    jump.current = null;
    setLogsOpen(false);
    setReview(null);
    showFileDrawer(false);
    setTargetOffset(undefined);
    setActiveBlock(cached?.active);
    setSelected(id);
    setDocuments(result.files);
    setDrafts(cached?.drafts ?? Object.fromEntries(result.files.map((doc) => [doc.path, doc.content])));
    setFile(path);
    setMode(previous?.mode ?? 'source');
    setWarnings(result.warnings);
    setPendingFields(!!cached?.fieldDrafts.size);
    setEpoch((value) => value + 1);
    setOutput(cached?.output ?? null);
    setQuery(cached?.query ?? '');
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
    const available = next.instances.filter((item) => !item.hostId || item.id === preferred);
    const id = available.some((item) => item.id === preferred) ? preferred : available[0]?.id;
    if (id) await load(id);
    else {
      setSelected('');
      setDocuments([]);
      setDrafts({});
      setFile('');
    }
    await refreshStatuses();
  }
  function deleteInstance(instance: NginxInstance) {
    if (busy || !state) return;
    const deletingCurrent = instance.id === selected;
    setConfirmation({
      title: '删除实例？',
      detail: (
        <>
          <strong>{instance.name}</strong>
          <p>移除工作区记录，保留配置文件和备份。</p>
          <p>正在运行的 Nginx 将继续运行。要停止进程，请先取消并优雅停止。</p>
          {((deletingCurrent && dirty) || parked.current.has(instance.id)) && (
            <p className="ng-error">确认后会同时丢弃此实例未保存的草稿。</p>
          )}
        </>
      ),
      confirm: '删除实例',
      cancel: '取消',
      action: () =>
        void task(async () => {
          const index = state.instances.findIndex((item) => item.id === instance.id);
          await nginxRequest<NginxState>('remove', {
            id: instance.id,
            revision: hostFor(instance)?.revision ?? state.revision,
            forgetOnly: true,
          });
          parked.current.delete(instance.id);
          views.current.delete(instance.id);
          const next = await inventory();
          setStatuses((values) => values.filter((item) => item.id !== instance.id));
          if (!next) return;
          if (deletingCurrent) {
            const available = next.instances.filter((item) => !targetGroup(next.groups, item.hostId)?.error);
            const neighbor = available[Math.min(index, available.length - 1)];
            if (neighbor) await load(neighbor.id, true);
            else {
              setSelected('');
              setDocuments([]);
              setDrafts({});
              setFile('');
              setWarnings([]);
              setPendingFields(false);
              setOutput(null);
              setQuery('');
            }
          }
          setNotice(`已删除实例“${instance.name}”，配置文件和备份已保留。`);
        }),
    });
  }
  function discardThen(action: () => void, next = '重新读取磁盘文件') {
    if (dirty)
      setConfirmation({
        title: '放弃未保存的配置？',
        detail: `${groupHost} · ${current?.name}\n未保存草稿 · ${dirtyFiles.map((doc) => basename(doc.path)).join('、') || basename(file)}\n放弃后将${next}，磁盘文件保持原样。`,
        confirm: '放弃草稿并继续',
        cancel: '继续编辑',
        action,
      });
    else action();
  }
  // If a previous activation is still unwinding, wait for its lock. A failed
  // read must not immediately restart itself on every busy-state transition.
  const opening = useRef(true);
  useEffect(
    () => () => {
      opening.current = true;
    },
    [active],
  );
  useEffect(() => {
    if (!active || !opening.current || busy || locked.current || (!window.devkitNginx && !remoteAccess())) return;
    let disposed = false;
    // Defer until the activation is committed. Strict Mode may tear down
    // and immediately recreate the inventory before the first request.
    queueMicrotask(() => {
      if (disposed || locked.current) return;
      opening.current = false;
      if (loadedHostRevision.current === lanHostRevision()) hosts.resume();
      else void task(dirty ? inventory : () => refresh());
    });
    return () => {
      disposed = true;
    };
  }, [active, busy]);
  useEffect(() => {
    if (!active || !state) return;
    if (!locked.current && !polling.current) {
      polling.current = true;
      void refreshStatuses()
        .catch(() => {})
        .finally(() => {
          polling.current = false;
        });
    }
    const timer = setInterval(
      () => {
        if (locked.current || polling.current || document.hidden) return;
        polling.current = true;
        void hosts
          .poll()
          .then(() => {
            setStatusTime(Date.now());
            setStatusError('');
          })
          .catch(() => setStatusError('无法确认共享主机运行状态。'))
          .finally(() => {
            polling.current = false;
          });
      },
      performanceMode ? 45000 : 15000,
    );
    return () => clearInterval(timer);
  }, [active, !!state, performanceMode]);
  useBeforeUnload(dirty || parked.current.size > 0);
  function changeContent(value: string) {
    setNotice('');
    setDrafts((values) => ({ ...values, [file]: value }));
    setOutput(null);
  }
  async function save() {
    if (!current || pendingFields) throw new Error('请先完成字段编辑，按 Enter 或移出输入框提交；无效字段可按 Esc 恢复。');
    const result = await nginxRequest<NginxFiles>('save-files', {
      id: current.id,
      files: dirtyFiles.map((doc) => ({ ...doc, content: drafts[doc.path] })),
    });
    setDocuments(result.files);
    setDrafts(Object.fromEntries(result.files.map((doc) => [doc.path, doc.content])));
    setWarnings(result.warnings);
    setPendingFields(false);
    setEpoch((value) => value + 1);
    setNotice(`已保存 ${dirtyFiles.length} 个文件。原文件备份：${result.backup}`);
    setOutput(null);
    await refreshStatuses();
  }
  function adoptFiles(result: NginxApply) {
    if (!result.files) return;
    setDocuments(result.files);
    setDrafts(Object.fromEntries(result.files.map((doc) => [doc.path, doc.content])));
    setWarnings(result.warnings || []);
    setFile((value) => (result.files?.some((doc) => doc.path === value) ? value : result.files?.[0]?.path || ''));
    setPendingFields(false);
    setEpoch((value) => value + 1);
  }
  async function checkDraft(apply = false) {
    if (!current || pendingFields) return;
    const payload = { id: current.id, files: dirtyFiles.map((doc) => ({ ...doc, content: drafts[doc.path] })) };
    const checked = await nginxRequest<NginxApply>('apply-draft', payload);
    setOutput({ ...checked, command: checked.phase });
    if (!checked.ok || !apply) return checked;
    const approved = await requestConfirmation({
      title: '保存已检查的草稿并应用？',
      detail: (
        <>
          <strong>{targetLabel}</strong>
          <p>临时草稿检查通过，保存 {dirtyFiles.length} 个文件并备份原件。</p>
          <NginxEffects items={checked.affected} />
        </>
      ),
      confirm: '保存并应用',
      cancel: '取消',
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
    if (!checked.ok || checked.files)
      setOutput({ ...checked, command: checked.phase, conclusion: checked.ok ? '磁盘文件已与备份一致' : undefined });
    if (checked.ok && checked.files) {
      adoptFiles(checked);
      setRollback(null);
      return checked;
    }
    if (
      !checked.ok ||
      !(await requestConfirmation({
        title: '第 1 步 · 恢复磁盘文件？',
        detail: (
          <>
            <strong>本步只恢复磁盘文件，运行进程维持当前配置。</strong>
            <p>{checked.output}</p>
            <p>受影响实例 · {checked.affected.map((item) => item.name).join('、')}</p>
            {backups
              ?.find((item) => item.id === backupId)
              ?.files.map((item) => (
                <code key={item.path}>
                  {item.path}
                  {'\n'}
                </code>
              ))}
            <p>下一步可单独确认进程并重载。</p>
          </>
        ),
        confirm: '恢复此版本到磁盘',
        cancel: '取消',
      }))
    )
      return checked;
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
    if (!checked.ok) setOutput({ ...checked, command: checked.phase });
    if (
      !checked.ok ||
      !(await requestConfirmation({
        title: '第 2 步 · 确认进程并重载？',
        detail: <NginxEffects items={checked.affected} restore />,
        confirm: '确认并重载',
        cancel: '取消',
      }))
    )
      return checked;
    const result = await nginxRequest<NginxApply>('reload-restored', { ...payload, confirmed: true, affected: checked.affected });
    setOutput({ ...result, command: result.phase });
    if (result.ok) setRecovery(null);
    await refreshStatuses().catch(() => {});
    return result;
  }
  async function previewChanges(backupId?: string, apply = false) {
    if (!current || pendingFields) throw new Error('请先完成当前字段编辑。');
    requireReviewAccess();
    const data = await nginxRequest<NginxReview>('review', { id: current.id });
    requireReviewAccess();
    const backup = backupId
      ? await nginxRequest<{ files: { path: string; content: string }[] }>('backup-files', { id: current.id, backupId })
      : null;
    requireReviewAccess();
    const byPath = new Map(data.files.map((item) => [item.path, item]));
    const hashes = new Map(documents.map((item) => [item.path, item.hash]));
    const files = (backup?.files || dirtyFiles).map((doc) => {
      const disk = byPath.get(doc.path);
      return {
        path: doc.path,
        before: backup ? doc.content : (disk?.content ?? ''),
        after: backup ? (disk?.content ?? '') : drafts[doc.path],
        conflict: !disk || (!backup && disk.hash !== hashes.get(doc.path)),
      };
    }).filter(item => item.conflict || item.before !== item.after);
    setReviewMessage('');
    setBackups(null);
    setReview({
      instance: current,
      apply,
      date: backups?.find((item) => item.id === backupId)?.createdAt,
      title: backup ? '备份与当前磁盘对比' : '草稿变更预览',
      data,
      files,
    });
  }
  async function command(action: NginxCommand) {
    if (!current) return;
    if (dirty) throw new Error('请先保存配置或重新读取以放弃草稿，再执行命令。');
    const result = await nginxRequest<NginxOutput & { status: NginxStatus }>('command', { id: current.id, command: action });
    setOutput(result);
    if (result.status) setStatuses((values) => [...values.filter((item) => item.id !== result.status.id), result.status]);
    return result;
  }
  const reviewBlocks =
    review?.files.filter((item) => item.conflict || (review.apply && drafts[item.path] !== item.after)).length || 0;
  const runDisabled = busy || dirty || statusStale || statusChecking || !currentControl;
  const canCheck = currentControl && (!dirty || currentEdit) && status?.state !== 'platform';
  const duplicateNames = useMemo(() => {
    const seen = new Set<string>(),
      duplicates = new Set<string>();
    for (const item of state?.instances || []) {
      if (seen.has(item.name)) duplicates.add(item.name);
      seen.add(item.name);
    }
    return duplicates;
  }, [state?.instances]);
  if (!window.devkitNginx && !remoteAccess())
    return (
      <section className="ng-center">
        <header className="ng-heading workspace-banner">
          <Server />
          <div>
            <h1>Nginx 配置</h1>
            <p>可视化编辑配置文件，按主配置管理本机 Nginx 实例。</p>
          </div>
        </header>
        <p className="ng-warning">请使用 DevKit Windows / Linux 桌面端打开此功能。</p>
      </section>
    );
  const showEditor = current && (selectedListHost === null || selectedListHost === (current.hostId || ''));
  const directoryList = state && (
    <aside ref={directory} className="ng-instances" aria-label="Nginx 实例列表">
      {hostGroups.length > 1 && (
        <label className="ng-list-host">
          实例主机
          <select
            value={selectedListHost ?? 'all'}
            onChange={(event) => setListHost(event.target.value === 'all' ? null : event.target.value)}
          >
            <option value="all">全部主机</option>
            {hostGroups.map((host) => (
              <option key={host.id} value={host.id}>
                {hostRole(host)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="ng-instance-groups">
        {hostGroups
          .filter((group) => (selectedListHost === null ? group.items.length : group.id === selectedListHost))
          .map((group) => (
            <section className="ng-host-group" key={group.id}>
              {hostGroups.length > 1 && (
                <h3>
                  {group.id ? (
                    <RelatedLink page="lan-hosts" id={group.id}>
                      {group.name}
                    </RelatedLink>
                  ) : (
                    group.name
                  )}
                </h3>
              )}
              {!group.items.length && <p>此主机暂无可查看的实例。</p>}
              {group.items.map((instance) => {
                const modified = selected === instance.id ? dirty : parked.current.has(instance.id);
                const suffix = mainLabels.byHost.get(group.id)?.get(instance.main) ?? instance.main;
                const repeated = duplicateNames.has(instance.name);
                return (
                  <div
                    className={`ng-instance ${selected === instance.id ? 'selected' : ''}`}
                    data-instance-id={instance.id}
                    key={instance.id}
                  >
                    <button
                      type="button"
                      className="ng-instance-select"
                      title={`${group.name} · ${instance.name}\n${instance.main}`}
                      aria-pressed={selected === instance.id}
                      disabled={busy || !!hostFor(instance)?.error}
                      onClick={() => selectConfiguration(instance.id)}
                    >
                      <span>
                        <strong>{instance.name}</strong>
                        {modified && (
                          <small className="ng-draft-dot" aria-label="未保存草稿">
                            ●
                          </small>
                        )}
                      </span>
                      {repeated && <code title={instance.main}>{suffix}</code>}
                    </button>
                  </div>
                );
              })}
            </section>
          ))}
      </div>
    </aside>
  );
  const Heading = showEditor ? 'h2' : 'h1';
  const hostHeading = showEditor ? `${groupHost}　/　${current.name}` : 'Nginx 配置';
  return (
    <section ref={root} className="ng-center" aria-label="Nginx 配置工作区" data-narrow={narrow}>
      {showEditor && <h1 className="sr-only">Nginx 配置</h1>}
      <header className="ng-heading ng-instance-heading">
        {narrow && !!state?.instances.length && (
          <button
            type="button"
            className="text-button ng-browse-instances"
            aria-expanded={browseInstances}
            onClick={() => setBrowseInstances(true)}
          >
            <PanelLeft size={15} />
            实例
          </button>
        )}
        <Heading ref={detailTitle} tabIndex={-1}>
          <span title={hostHeading}>{hostHeading}</span>
          {showEditor && (
            <span className={`ng-status ${status?.state || 'unknown'}`}>
              {statusStale ? '待重新确认' : status ? statusNames[status.state] : '待检测'}
            </span>
          )}
        </Heading>
        <div className="ng-actions">
          <MotionButton
            busy={busy}
            className={showEditor ? 'secondary-button ng-add' : 'run-button ng-add'}
            disabled={busy || !state || !canWriteWorkspace('nginx')}
            onClick={() => setInstanceForm('new')}
          >
            <Plus size={15} />
            添加实例
          </MotionButton>
          {showEditor && (
            <>
              <MotionButton
                busy={busy}
                className="secondary-button"
                disabled={busy}
                onClick={() =>
                  void task(async () => setBackups(await nginxRequest<NginxBackup[]>('backups', { id: current.id })))
                }
              >
                <History size={15} />
                备份
              </MotionButton>
              {readLogs && (
                <button className="secondary-button" aria-expanded={logsOpen} onClick={() => setLogsOpen(true)}>
                  <ScrollText size={15} />
                  查看日志
                </button>
              )}
              <button className="secondary-button ng-deploy-enter" disabled={busy || !!deployment}
                onClick={() => {
                  const problem = dirty ? '请先保存或放弃配置草稿，再核对磁盘上的部署目标。'
                    : !currentEdit || !currentControl || (remoteAccess() && !remoteAccess()?.services?.nginx.deploy)
                      ? '部署前端需要编辑、运行管理和前端部署权限。' : '';
                  if (problem) void requestConfirmation({ title:'无法部署前端',detail:problem,confirm:'知道了',dismissOnly:true });
                  else setDeployment({ instance:current, title:hostHeading });
                }}>
                <CloudUpload size={15}/>部署前端
              </button>
              <ActionPopover
                className="ng-control"
                label="运行控制"
                triggerClassName="secondary-button"
                trigger={
                  <>
                    运行控制 <ChevronDown size={14} />
                  </>
                }
              >
                <strong>{current.name}</strong>
                <small>
                  {status?.detail}
                  {status?.pid ? ` · PID ${status.pid}` : ''}
                </small>
                <button
                  className="text-button"
                  disabled={runDisabled || status?.state !== 'stopped'}
                  onClick={() => void task(() => command('start'))}
                >
                  <Play size={15} />
                  启动
                </button>
                <button
                  className="text-button"
                  disabled={runDisabled || status?.state !== 'running'}
                  onClick={() => void task(() => command('reload'))}
                >
                  <RefreshCw size={15} />
                  重载
                </button>
                <button
                  className="text-button"
                  disabled={runDisabled || status?.state !== 'running'}
                  onClick={() =>
                    setConfirmation({
                      title: '优雅停止 Nginx？',
                      detail: `${current.name}\n${current.main}\n向主进程发送 quit，等待现有连接完成后再退出。`,
                      confirm: '停止 Nginx',
                      action: () => void task(() => command('stop')),
                    })
                  }
                >
                  <Square size={15} />
                  停止
                </button>
                {dirty && <small>先保存或放弃草稿再操作进程。</small>}
                {!currentControl && <small>当前主机未授予运行权限。</small>}
              </ActionPopover>
            </>
          )}
          {state?.instances.length ? (
            <ActionPopover label="实例菜单" className="ng-more" triggerClassName="icon-button" trigger={<Ellipsis size={17} />}>
              {showEditor && (
                <>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy || dirty || !currentEdit}
                    onClick={() => setInstanceForm(current)}
                  >
                    <Settings2 size={15} />
                    实例设置
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => guard('logs', 'nginx') && openWorkspaceLink('logs', `instance:${current.id}`)}
                  >
                    日志中心
                  </button>
                  <WorkspaceShortcuts from="nginx" resource={current.id} />
                  <ResourceLink page="nginx" id={current.id} />
                </>
              )}
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() =>
                  void task(async () => {
                    await inventory();
                    await refreshStatuses();
                  })
                }
              >
                <RefreshCw size={15} />
                刷新实例列表
              </button>
              <div className="ng-storage" data-keep-open>
                <PathSummary label={remoteAccess() ? '共享主机登记与备份' : '本机登记与备份'} path={state.directory} />
              </div>
              {showEditor && (
                <button
                  className="text-button ng-instance-delete"
                  disabled={busy || !currentEdit}
                  onClick={() => deleteInstance(current)}
                >
                  <Trash2 size={15} />
                  删除实例
                </button>
              )}
            </ActionPopover>
          ) : (
            <button className="text-button" disabled={busy} onClick={() => void task(() => refresh())}>
              <RefreshCw size={15} />
              刷新
            </button>
          )}
        </div>
      </header>
      {deployment && (
        <Suspense fallback={<Skeleton kind="list" label="正在载入部署工具…" />}>
          <NginxDeploy instance={deployment.instance} title={deployment.title} active={active} close={() => setDeployment(undefined)} />
        </Suspense>
      )}
      {narrow && browseInstances && (
        <WorkspaceDialog
          title="Nginx 实例"
          closeLabel="返回配置"
          close={() => setBrowseInstances(false)}
          className="ng-directory-dialog"
        >
          {directoryList}
        </WorkspaceDialog>
      )}
      {current && readLogs && logsOpen && (
        <WorkspaceDialog
          wide
          title="实例日志"
          description={hostHeading}
          closeLabel="关闭实例日志"
          className="ng-log-dialog"
          close={() => setLogsOpen(false)}
        >
          <NginxLogs key={current.id} id={current.id} active={active} />
        </WorkspaceDialog>
      )}
      {error && (
        <p className="ng-error ng-message" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="ng-notice ng-message" role="status">
          {notice}
        </p>
      )}
      {busy && (
        <p className="ng-busy" role="status">
          正在处理…
        </p>
      )}
      <HostProgress label="Nginx 配置" groups={state?.groups} retry={(id) => void hosts.retry(id)} />
      {hostLink && state && !state.groups?.some((group) => group.id === hostLink) && (
        <p className="pc-notice" role="status">
          {missingResourceLink('主机')}
        </p>
      )}
      {linkStatus === 'missing' && (
        <p className="pc-notice" role="status">
          {missingResourceLink(' Nginx 实例')}
        </p>
      )}
      {linkStatus === 'failed' && (
        <p className="pc-notice" role="status">
          无法读取链接中的 Nginx 实例，请重试连接目标主机。
        </p>
      )}
      {window.devkitNginx && state && (
        <LegacySshImport
          module="nginx"
          groups={state.groups}
          disabled={busy || dirty}
          refresh={() => void task(() => refresh())}
        />
      )}
      {!state ? (
        busy ? (
          <Skeleton kind="list" label="正在读取实例…" />
        ) : (
          <div className="ng-empty-loading" role="status">
            请刷新以读取实例列表。
          </div>
        )
      ) : !state.instances.length ? (
        <div className="ng-empty">
          <span className="ng-empty-icon">
            <Server size={28} />
          </span>
          <h2>尚未添加 Nginx 实例</h2>
          <p>
            每个实例使用一份主配置，可关联多份附属文件。
            <br />
            Windows 和 Linux 均支持相同的多文件配置。
          </p>
          {canWriteWorkspace('nginx') && (
            <>
              <div className="ng-empty-actions">
                <MotionButton
                  busy={busy}
                  className="run-button"
                  disabled={busy || !canWriteWorkspace('nginx')}
                  onClick={() => setInstanceForm('create')}
                >
                  <Plus size={16} />
                  新建配置
                </MotionButton>
                <MotionButton
                  busy={busy}
                  className="secondary-button"
                  disabled={busy || !canWriteWorkspace('nginx')}
                  onClick={() => setInstanceForm('new')}
                >
                  <FolderOpen size={16} />
                  导入已有文件
                </MotionButton>
              </div>
              <small>
                {remoteAccess()
                  ? '填写共享主机目录以生成配置，或登记主机已有配置。'
                  : '可选择目录生成一套配置，或将已有配置加入工作区。'}
              </small>
            </>
          )}
        </div>
      ) : (
        <div className="ng-layout" data-many={state.instances.length > 5 || state.instances.some((item) => item.name.length > 7)}>
          {!narrow && directoryList}
          {showEditor ? (
            <div className="ng-detail">
              <div className="ng-control-dock" role="region" aria-label="Nginx 实例操作">
                <div className="ng-toolbar" role="group" aria-label="配置文件操作">
                  <div className="ng-file-title">
                    <strong title={file}>{file ? basename(file) : '尚未读取文件'}</strong>
                    {dirty && <small className="ng-draft-chip">草稿</small>}
                    {!currentEdit && <small>只读</small>}
                  </div>
                  <div className="ng-actions">
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => discardThen(() => void task(() => load(current.id)))}
                    >
                      <RefreshCw size={15} />
                      重新读取文件
                    </button>
                    <MotionButton
                      busy={busy}
                      className="secondary-button"
                      disabled={busy || pendingFields || !canCheck || !file}
                      onClick={() => void task(() => (dirty ? checkDraft() : command('test')))}
                    >
                      <CheckCircle2 size={15} />
                      检查配置
                    </MotionButton>
                    <MotionButton
                      busy={busy}
                      className="run-button"
                      disabled={busy || pendingFields || !dirty || !currentEdit || !canCheck}
                      onClick={() => void task(() => previewChanges(undefined, true))}
                    >
                      应用配置
                    </MotionButton>
                  </div>
                </div>
                <div className="ng-editor-heading">
                  <FloatingDetails className="ng-runtime" panelTitle="实例路径与状态">
                    <summary title={file}>
                      <span>{file || current.main}</span>
                      <ChevronDown size={14} />
                    </summary>
                    <dl>
                      {hostFor(current) && (
                        <>
                          <dt>目标主机</dt>
                          <dd>
                            {groupHost} · {hostRole(hostFor(current)!)} · {hostAccessLabel(hostFor(current)!)}
                          </dd>
                        </>
                      )}
                      <dt>当前文件</dt>
                      <dd>{file}</dd>
                      <dt>主配置</dt>
                      <dd>{current.main}</dd>
                      <dt>运行目录</dt>
                      <dd>{current.prefix}</dd>
                      <dt>Nginx 程序</dt>
                      <dd>{current.executable || '自动检测'}</dd>
                      {status?.pidPath && (
                        <>
                          <dt>PID 文件</dt>
                          <dd>{status.pidPath}</dd>
                        </>
                      )}
                      {status?.detail && (
                        <>
                          <dt>运行状态</dt>
                          <dd>
                            {status.detail}
                            {status.pid ? ` · PID ${status.pid}` : ''}
                          </dd>
                        </>
                      )}
                    </dl>
                    <div className="ng-status-connection" role="status" data-stale={statusStale}>
                      <span>
                        {statusError || (statusChecking ? '正在读取运行状态…' : '状态信息已更新')}
                        {statusTime > 0 && <small>上次读取 {new Date(statusTime).toLocaleTimeString()}</small>}
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || statusChecking}
                        onClick={() => void task(refreshStatuses)}
                      >
                        重新确认状态
                      </button>
                    </div>
                  </FloatingDetails>
                  {documents.length > 1 && (
                    <button
                      className="text-button ng-browse-files"
                      disabled={busy || pendingFields}
                      onClick={() => showFileDrawer(true)}
                    >
                      切换配置文件 ({documents.length})
                    </button>
                  )}
                  <span className="sr-only" id={editorHelpId}>
                    全文编辑填写完整指令。字段编辑只填参数，按 Enter 或离开字段提交草稿。附属文件是否生效由 include 决定。
                  </span>
                  <MotionGroup className="ng-actions ng-mode" role="group" aria-label="配置编辑方式">
                    <button
                      className="text-button"
                      aria-label="字段配置"
                      disabled={pendingFields}
                      aria-pressed={mode === 'fields'}
                      onClick={() => switchMode('fields')}
                    >
                      结构
                    </button>
                    <button
                      className="text-button"
                      aria-label="全文编辑"
                      disabled={pendingFields}
                      aria-pressed={mode === 'source'}
                      onClick={() => switchMode('source')}
                    >
                      全文
                    </button>
                  </MotionGroup>
                </div>
                {documents.length > 1 && !narrow && (
                  <MotionGroup className="ng-file-tabs" role="tablist" onKeyDown={navigateTabList} aria-label="配置文件">
                    {documents.map((doc) => (
                      <button
                        key={doc.path}
                        title={doc.path}
                        aria-description={doc.path}
                        role="tab"
                        aria-selected={file === doc.path}
                        tabIndex={file === doc.path ? 0 : -1}
                        disabled={busy || pendingFields}
                        onClick={() => selectFile(doc.path)}
                      >
                        <FileCode2 size={14} />
                        <span>{fileLabels.get(doc.path) ?? doc.path}</span>
                        <small data-changed={drafts[doc.path] !== doc.content}>
                          {doc.path === current.main ? '主' : '附属'}
                          {drafts[doc.path] !== doc.content ? ' ●' : ''}
                        </small>
                      </button>
                    ))}
                  </MotionGroup>
                )}
                {(statusError ||
                  warnings.length > 0 ||
                  content.startsWith('\uFEFF') ||
                  output ||
                  rollback?.id === current.id ||
                  recovery?.id === current.id) && (
                  <div className="ng-actions ng-feedback">
                    {statusError && (
                      <span className="ng-error" role="status">
                        {statusError}
                      </span>
                    )}
                    {warnings.length > 0 && (
                      <FloatingDetails className="ng-warnings">
                        <summary>读取提示 ({warnings.length})</summary>
                        {warnings.map((warning, index) => (
                          <p key={index}>{warning}</p>
                        ))}
                      </FloatingDetails>
                    )}
                    {content.startsWith('\uFEFF') && (
                      <button
                        className="text-button"
                        disabled={busy || pendingFields || !currentEdit}
                        onClick={() => changeContent(content.slice(1))}
                      >
                        移除 UTF-8 BOM
                      </button>
                    )}
                    {output && <NginxCommandOutput output={output} />}
                    {location && (
                      <button
                        className="text-button ng-go-line"
                        disabled={busy || pendingFields}
                        onClick={() => {
                          jump.current = location;
                          setMode('source');
                          setFile(location.path);
                          setQuery('');
                          if (file === location.path) requestAnimationFrame(revealLine);
                        }}
                      >
                        定位至 {basename(location.path)} 第 {location.line} 行
                      </button>
                    )}
                    {rollback?.id === current.id && (
                      <button
                        className="secondary-button"
                        disabled={busy || dirty || !currentEdit || !currentControl}
                        onClick={() => void task(() => restoreDisk(rollback.backupId))}
                      >
                        第 1 步 · 恢复磁盘文件
                      </button>
                    )}
                    {recovery?.id === current.id && (
                      <button
                        className="secondary-button"
                        disabled={busy || dirty || !currentControl}
                        onClick={() => void task(() => reloadRestored(recovery.backupId))}
                      >
                        第 2 步 · 确认进程并重载
                      </button>
                    )}
                  </div>
                )}
              </div>
              {fileDrawer && (
                <WorkspaceDialog
                  title="切换配置文件"
                  description={targetLabel}
                  close={() => showFileDrawer(false)}
                  closeLabel="返回配置编辑"
                >
                  <div className="ng-file-picker">
                    {documents.map((doc) => (
                      <button
                        key={doc.path}
                        className="secondary-button"
                        aria-pressed={doc.path === file}
                        onClick={() => selectFile(doc.path, true)}
                      >
                        <strong>{basename(doc.path)}</strong>
                        <small>
                          {doc.path === current.main ? '主配置' : '附属'}
                          {drafts[doc.path] !== doc.content ? ' · 未保存' : ''}
                        </small>
                        <code>{dirname(doc.path)}</code>
                      </button>
                    ))}
                  </div>
                </WorkspaceDialog>
              )}
              {file && (
                <>
                  <div className="ng-editor-fieldset" aria-describedby={editorHelpId}>
                    <div
                      hidden={mode !== 'source'}
                      inert={mode !== 'source'}
                      className="ng-source motion-mode"
                      style={{ height: `${(lines + 6) * 24 + 16}px` }}
                      role="group"
                      aria-label="全文配置编辑"
                      aria-describedby={editorHelpId}
                    >
                      <CodeEditor
                        key={selected + file + epoch}
                        onReady={bindEditor}
                        label="Nginx 配置源码"
                        value={content}
                        onChange={changeContent}
                        readOnly={busy || !currentEdit}
                        language="nginx"
                        wrap
                      />
                    </div>
                    <div
                      hidden={mode !== 'fields'}
                      inert={mode !== 'fields'}
                      ref={fieldsBody}
                      className="ng-fields motion-mode"
                      aria-busy={mode === 'fields' && !parsed}
                    >
                      <fieldset disabled={busy || !currentEdit}>
                        <div className="ng-field-tools">
                          <label>
                            <Search size={14} />
                            <TextInput
                              aria-label="搜索配置字段"
                              aria-describedby={searchHelpId}
                              placeholder="搜索指令、端口、域名或路径"
                              value={query}
                              onChange={(event) => setQuery(event.target.value)}
                            />
                            <span className="sr-only" id={searchHelpId}>
                              仅筛选当前文件的显示内容，不修改配置。
                            </span>
                          </label>
                          <button
                            className="text-button"
                            disabled={!parsed || !!parsed.error || pendingFields}
                            onClick={() => setSnippet({ parent: null, value: 'worker_processes auto;' })}
                          >
                            <Plus size={14} />
                            添加到主层级
                          </button>
                        </div>
                        {mode !== 'fields' ? null : !fields ? (
                          <p role="status">正在解析当前配置…</p>
                        ) : fields.error ? (
                          <p className="ng-error" role="alert">
                            {fields.error}。切换全文编辑修复后即可恢复字段视图。
                          </p>
                        ) : (
                          <ConfigTree
                            key={file + epoch}
                            paths={{ prefix: current.prefix, main: current.main }}
                            nodes={fields.nodes}
                            source={base}
                            editor={fieldEditor}
                            query={query.trim().toLowerCase()}
                            add={(parent) =>
                              setSnippet({
                                parent,
                                value:
                                  parent.name === 'http'
                                    ? 'server {\n    listen 8080;\n    server_name localhost;\n    location / {\n        root html;\n        index index.html;\n    }\n}'
                                    : parent.name === 'server'
                                      ? 'location /api/ {\n    proxy_pass http://127.0.0.1:9000;\n}'
                                      : 'include common_proxy.conf;',
                              })
                            }
                            remove={(node) =>
                              setConfirmation({
                                title: `删除${node.block ? '配置块' : '指令'} ${node.name}？`,
                                detail: (
                                  <>
                                    <code>{node.args || node.name}</code>
                                    {node.block && <p>同时移除块内 {flattenNginx(node.children).length} 项内容。</p>}
                                    <p>仅修改当前草稿，保存文件后才会写入磁盘。</p>
                                  </>
                                ),
                                confirm: '从草稿删除',
                                action: () => {
                                  setTargetOffset(undefined);
                                  setActiveBlock(undefined);
                                  changeContent(content.slice(0, node.start) + content.slice(node.end));
                                },
                              })
                            }
                          />
                        )}
                      </fieldset>
                    </div>
                  </div>
                  <footer className="ng-editor-footer">
                    <span className="ng-scope" data-dirty={dirty}>
                      {pendingFields
                        ? '请先完成字段编辑，Esc 可还原当前字段'
                        : dirty
                          ? `未保存草稿 · ${dirtyFiles.length} 个文件${quietDraft === content && changedLines ? ` · 本文件改动 ${changedLines} 行` : ''} · 尚未应用至运行实例`
                          : `磁盘版本 · ${documents.length} 个文件`}
                    </span>
                    <div className="ng-actions">
                      {dirty && (
                        <button
                          className="text-button"
                          disabled={busy || pendingFields || !currentEdit}
                          onClick={() => void task(save)}
                        >
                          <Save size={15} />
                          保存文件 ({dirtyFiles.length})
                        </button>
                      )}
                      <button
                        className="text-button ng-preview"
                        disabled={busy || pendingFields}
                        onClick={() => void task(() => previewChanges())}
                      >
                        <GitCompareArrows size={15} />
                        {dirty ? '预览差异' : '查看引用'}
                      </button>
                    </div>
                  </footer>
                </>
              )}
            </div>
          ) : (
            <div className="ng-empty" role="status">
              选择实例以读取配置文件。
              {narrow && (
                <button className="secondary-button" onClick={() => setBrowseInstances(true)}>
                  选择实例
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <MotionPresence kind="dialog" present={!!instanceForm}>
        {instanceForm && (
          <InstanceForm
            active={active}
            instance={typeof instanceForm === 'string' ? undefined : instanceForm}
            initialSetup={instanceForm === 'create' ? 'create' : 'existing'}
            platform={state?.platform || 'win32'}
            groups={state?.groups}
            busy={busy}
            error={error}
            task={task}
            close={closeInstanceForm}
            create={async (settings, hostId) => {
              const result = await nginxRequest<NginxState>('create', {
                ...settings,
                hostId,
                revision: targetGroup(state?.groups, hostId)?.revision ?? state?.revision,
              });
              closeInstanceForm();
              await refresh(result.instances.at(-1)?.id);
              setNotice('主文件、附属文件和运行目录已创建，可直接编辑，检查后启动。');
            }}
            submit={async (instance, hostId) => {
              const result = await nginxRequest<NginxState>('upsert', {
                hostId,
                revision: targetGroup(state?.groups, hostId)?.revision ?? state?.revision,
                instance,
              });
              const id = instance.id || result.instances.at(-1)?.id;
              closeInstanceForm();
              await refresh(id);
            }}
          />
        )}
      </MotionPresence>
      <MotionPresence kind="dialog" present={!!snippet}>
        {snippet && (
          <Modal
            title={`添加到 ${snippet.parent?.name || '主层级'}`}
            description={
              snippet.parent
                ? `${basename(file)} · 第 ${snippet.parent.line} 行 · ${snippet.parent.name} ${snippet.parent.args}`
                : basename(file)
            }
            close={() => {
              setError('');
              setSnippet(null);
            }}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  const offset = snippet.parent?.bodyEnd ?? content.length;
                  const next = insertNginx(content, snippet.parent, snippet.value);
                  aiming.current = true;
                  setQuery('');
                  setTargetOffset(offset + (next.slice(offset).match(/^\s*/)?.[0].length ?? 0));
                  changeContent(next);
                  setSnippet(null);
                  setError('');
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            >
              <label>
                指令或配置块
                <NginxHelpTip label="新增指令的填写规则" id={snippetHelpId}>
                  这里填写完整语法，例如 <code>include common_proxy.conf;</code>，普通指令以分号结束，配置块使用花括号。当前层级为{' '}
                  {snippet.parent?.name || '主层级'}；http 下可加 server，server 下可加 location，location 内可加
                  proxy_pass。示例需按实际情况调整；“加入草稿”不写入磁盘，之后还需保存并检查配置。
                </NginxHelpTip>
                <TextArea
                  required
                  rows={10}
                  aria-label="新增 Nginx 指令"
                  aria-describedby={snippetHelpId}
                  value={snippet.value}
                  onChange={(event) => setSnippet({ ...snippet, value: event.target.value })}
                />
              </label>
              {error && (
                <p className="ng-error" role="alert">
                  {error}
                </p>
              )}
              <footer>
                <button
                  className="text-button"
                  type="button"
                  onClick={() => {
                    setError('');
                    setSnippet(null);
                  }}
                >
                  取消
                </button>
                <MotionButton className="run-button" type="submit">
                  加入草稿
                </MotionButton>
              </footer>
            </form>
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence kind="dialog" present={!!review && canReadReview() && review.instance.id === current?.id}>
        {review && canReadReview() && review.instance.id === current?.id && (
          <WorkspaceDialog
            wide
            closeLabel="返回编辑"
            title={review.title}
            close={() => setReview(null)}
            className="ng-review-modal"
            description={targetLabel}
            footer={
              <footer>
                <span className="ng-export" role="status">
                  {reviewMessage || (reviewBlocks ? '请先合并外部改动再继续' : '')}
                </span>
                <NginxReviewExport review={review} onResult={setReviewMessage} />
                <button className="secondary-button" onClick={() => setReview(null)}>
                  返回编辑
                </button>
                {review.apply && (
                  <button
                    className="run-button"
                    disabled={busy || !currentEdit || !currentControl || !review.files.length || !!reviewBlocks}
                    onClick={() => {
                      setReview(null);
                      void task(() => checkDraft(true));
                    }}
                  >
                    已核对差异，继续检查
                  </button>
                )}
              </footer>
            }
          >
            <div className="ng-review-count">
              <strong>
                {review.date
                  ? `备份 · ${new Date(review.date).toLocaleString()} → 当前磁盘`
                  : `${review.files.length} 个改动文件 · ${reviewBlocks} 项阻塞`}
              </strong>
              <span>
                涉及{' '}
                {review.data.impacts
                  .filter(
                    (impact) =>
                      !review.files.length || impact.files.some((path) => review.files.some((file) => file.path === path)),
                  )
                  .map((item) => item.name)
                  .join('、') || '当前实例'}
              </span>
              {review.apply && (
                <span>
                  {output?.command === '检查草稿'
                    ? output.ok
                      ? '上次草稿检查通过，应用前将重新检查。'
                      : '上次检查未通过，请先修改配置。'
                    : '继续将先检查临时草稿，检查通过后需另行确认。'}
                </span>
              )}
            </div>
            <p className="ng-help">
              草稿对比以当前磁盘为基准；仅扫描已登记实例的实际 include，动态引用或扫描失败会列出提示。保存仍会再次检查文件版本。
            </p>
            {review.data.warnings.map((warning, i) => (
              <p key={i} className="ng-warning">
                {warning}
              </p>
            ))}
            {!review.files.length && <p>{review.date ? '备份与当前磁盘内容一致。' : '尚无草稿修改。'}以下展示当前文件的引用关系。</p>}
            {review.files.map((item) => (
              <section key={item.path}>
                <h3>{item.path}</h3>
                {item.conflict && <p className="ng-error">文件已被外部修改或当前不可读取，请先合并，不能直接保存。</p>}
                <ChangePreview
                  before={item.before}
                  after={item.after}
                  original={review.date ? '备份' : '当前磁盘'}
                  updated={review.date ? '当前磁盘' : '草稿'}
                />
              </section>
            ))}
            <h3>配置引用与影响范围</h3>
            <ImpactGraph review={review.data} paths={review.files.map((item) => item.path)} />
            {review.data.impacts
              .filter(
                (item) => !review.files.length || item.files.some((path) => review.files.some((file) => file.path === path)),
              )
              .map((item) => (
                <section className="ng-impact" tabIndex={-1} id={'impact-' + item.id} key={item.id}>
                  <strong>{item.name}</strong>
                  {item.files
                    .filter((path) => !review.files.length || review.files.some((file) => file.path === path))
                    .map((path) => (
                      <div key={path}>
                        <button
                          className="text-button"
                          onClick={() => {
                            setReview(null);
                            if (item.id === selected && documents.some((doc) => doc.path === path)) {
                              selectFile(path, true);
                            } else
                              void task(async () => {
                                const loaded = await load(item.id);
                                setListHost(null);
                                if (
                                  loaded.files.some((doc) => doc.path === path) &&
                                  !('fieldDrafts' in loaded && loaded.fieldDrafts.size)
                                )
                                  setFile(path);
                                else setNotice('请先检查未提交的字段或附属文件的登记范围：' + path);
                              });
                          }}
                        >
                          {path}
                        </button>
                        {item.references
                          .filter((ref) => ref.to === path)
                          .map((ref, i) => (
                            <small key={i}>
                              {ref.context} · {ref.from}:{ref.line}
                            </small>
                          ))}
                      </div>
                    ))}
                </section>
              ))}
          </WorkspaceDialog>
        )}
      </MotionPresence>
      <MotionPresence kind="dialog" present={!!backups}>
        {backups && (
          <Modal title="配置文件备份" close={() => setBackups(null)}>
            <p className="ng-help">
              每次保存前备份原文件。载入只替换草稿；检查后保存才会写入原路径。备份保存在 configs/nginx/backups，可手动归档。
            </p>
            {error && (
              <p className="ng-error" role="alert">
                {error}
              </p>
            )}
            {dirty && <p className="ng-warning">当前草稿尚未保存，可对比备份。载入或恢复前请先保存或放弃草稿。</p>}
            {!backups.length && <p>尚无备份。</p>}
            <div className="ng-backups">
              {backups.map((backup) => (
                <div key={backup.id}>
                  <div className="ng-backup-details">
                    <strong>{new Date(backup.createdAt).toLocaleString()}</strong>
                    <small>{backup.files.map((item) => basename(item.path)).join('、')}</small>
                    <small>{backup.restoredFrom ? '磁盘已恢复 · 可核对进程' : '恢复磁盘文件后须单独确认重载'}</small>
                  </div>
                  <div className="ng-actions">
                    <MotionButton
                      busy={busy}
                      className="text-button"
                      disabled={busy}
                      onClick={() => void task(() => previewChanges(backup.id))}
                    >
                      对比当前
                    </MotionButton>
                    {backup.files.every((item) => !!item.savedHash) && (
                      <MotionButton
                        className="text-button"
                        busy={busy}
                        disabled={busy || dirty || !currentEdit || !currentControl}
                        onClick={() => {
                          setBackups(null);
                          void task(() => restoreDisk(backup.id));
                        }}
                      >
                        恢复此版本到磁盘
                      </MotionButton>
                    )}
                    {backup.restoredFrom && (
                      <MotionButton
                        className="text-button"
                        busy={busy}
                        disabled={busy || dirty || !currentControl}
                        onClick={() => {
                          setBackups(null);
                          void task(() => reloadRestored(backup.id));
                        }}
                      >
                        确认进程并重载
                      </MotionButton>
                    )}
                    <MotionButton
                      busy={busy}
                      className="secondary-button"
                      disabled={busy || dirty || !currentEdit}
                      onClick={() =>
                        void task(async () => {
                          const result = await nginxRequest<{ files: { path: string; content: string }[] }>('backup-files', {
                            id: selected,
                            backupId: backup.id,
                          });
                          const allowed = new Set(documents.map((doc) => doc.path));
                          if (result.files.some((doc) => !allowed.has(doc.path)))
                            throw new Error('此备份包含已取消登记的文件，请先在实例设置中重新添加对应路径。');
                          setDrafts((values) => ({
                            ...values,
                            ...Object.fromEntries(result.files.map((doc) => [doc.path, doc.content])),
                          }));
                          setEpoch((value) => value + 1);
                          setBackups(null);
                          setNotice('备份已载入草稿，请核对内容后保存。');
                        })
                      }
                    >
                      载入草稿
                    </MotionButton>
                  </div>
                </div>
              ))}
            </div>
            <footer>
              <button className="text-button" onClick={() => setBackups(null)}>
                关闭
              </button>
            </footer>
          </Modal>
        )}
      </MotionPresence>
    </section>
  );
}
