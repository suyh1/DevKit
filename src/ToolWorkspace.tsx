import { resultRoutes, toolClient, type ResultSource } from './tool-clients';
import DocumentDesk from './documents/DocumentDesk';
import { documentTools } from './documents/document-context';
import { selectedColumns, sheetFilename } from './documents/sheet-preview';
import ReportDesk from './analysis/ReportDesk';
import { reportTools } from './analysis/report-context';
import { useActiveCatalog } from './active-catalog';
import ActionPopover from './ActionPopover';
import FloatingDetails from './FloatingDetails';
import type { Notify } from './ToastStack';
import ToolRecipes from './ToolRecipes';
import './workbench-extensions.css';
import ResultSelection from './ResultSelection';
import SegmentedControl from './SegmentedControl';
import { MotionDetails, MotionDrop, MotionButton, MotionPresence } from './Motion';
import { copyText } from './motion-primitives';
import { modShortcut } from './platform-keys';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { ArrowLeftRight, ArrowRight, Check, Copy, Download, ClipboardPaste, FlaskConical, Trash2, WrapText, LoaderCircle, AlertCircle, TerminalSquare, Upload, Undo2, Maximize2, Minimize2, Columns2, Rows2, Square, Send, CircleDashed, RefreshCw, CircleStop } from 'lucide-react';
import CodeEditor from './CodeEditor';
import type { EditorLanguage } from './CodeEditor';
import FileMeta from './FileMeta';
import ToolOptions, { hasPanelOptions } from './ToolOptions';
import ToolInput from './ToolInput';
import { useFileAssignment } from './ToolFileAssignment';
import { inputHistory, inputLabel, reportedOffset } from './task-input';
import { readSessionClipboard } from './remote-clipboard';
import './tool-delivery.css';
import ToolResult from './ToolResult';
import { defaultOptions, tools } from './tools';
import { byAnalysis, stateDiagramExtension } from './analysis/catalog';
import UpgradePanel from './analysis/UpgradePanel';
import FileWorkbench from './analysis/FileWorkbench';
import {largeReports} from './analysis/large-reports';
import TableFields from './analysis/TableFields';
import VisualResults from './analysis/VisualResults';
import AnalysisTable, { AliasPreview } from './analysis/AnalysisTable';
import type { Options, ToolId } from './tools';
import type { Preferences, Task } from './workbench';
import { changeToolOption } from './workbench';
import { taskExample } from './task-example';
import { readText, saveText } from './files';
import { developerPresentation } from './tool-presentation';
import { canFocusResult, focusVisible, useContentWidth } from './surface-layout';
import { editorSplit, toolFamily } from './tool-layout';
import { experienceFor } from './tool-experience';
import { suggestedRecordPath } from './detection';
import { resultInputOptions } from './tool-routing';

type Props = { headingActions?: React.ReactNode; cursor?: import('./paused-tasks').TaskCursor; onMaximize?: (id: string, enabled: boolean) => void; onDebug?: (config: string) => void; task: Task; preferences: Preferences; onEdit: (patch: Partial<Task>) => void; onRun: () => void; onCancel: () => void; onNotice: Notify; onSend: (tool: ToolId, text: string, options: Options) => void };
const statusLabels = { idle: '等待处理', running: '正在处理', success: '已完成', stale: '结果待更新', error: '处理失败', cancelled: '已取消' };
const statusIcons = { idle: CircleDashed, running: LoaderCircle, success: Check, stale: RefreshCw, error: AlertCircle, cancelled: CircleStop };
const previewTools = ['json', 'yaml', 'csv-json', 'json-csv', 'jwt', 'regex', 'url-inspect', 'password', 'uuid', 'diff', 'hash', 'hmac', 'timestamp', 'radix', 'css-unit'];

function countLines(value: string) {
  let lines = 1;
  for (let i = value.indexOf('\n'); i !== -1; i = value.indexOf('\n', i + 1)) lines++;
  return lines;
}

export default function ToolWorkspace({ task, headingActions, cursor, preferences, onEdit, onRun, onCancel, onNotice, onSend, onDebug, onMaximize }: Props) {
  const assignFiles = useFileAssignment();
  const active = task.toolId, busy = task.status === 'running';
  const tool = tools.find(item => item.id === active)!;
  const experience = experienceFor(active, task.options), workflow = experience.workflow;
  const generated = workflow === 'generate', compact = ['lookup', 'calculate', 'permissions', 'schedule', 'inspect'].includes(workflow);
  const adjustable = ['convert', 'table', 'match'].includes(workflow);
  const [wrap, setWrap] = useState<boolean | null>(null), [layout, setLayout] = useState<'split' | 'stack' | null>(null);
  const [ratio, setRatio] = useState(50), [focus, setFocus] = useState(''), [preview, setPreview] = useState(true);
  const [documentTab, setDocumentTab] = useState('input'), [expected, setExpected] = useState('');
  const [undo, setUndo] = useState<Task | null>(null), [fileBusy, setFileBusy] = useState(false), [dragging, setDragging] = useState(false);
  const [destination, setDestination] = useState<ToolId>('base64');
  const [invalidDraft, setInvalidDraft] = useState(false);
  const [swaps, setSwaps] = useState(0);
  const inputFile = useRef<HTMLInputElement>(null), split = useRef<HTMLDivElement>(null);
  const edited = useRef<{ text: string; lines: number } | undefined>(undefined);
  const inputLines = useMemo(() => edited.current?.text === task.input ? edited.current.lines : countLines(task.input), [task.input]);
  const outputLines = useMemo(() => countLines(task.output), [task.output]);
  const sourceEditor = useRef<import('@codemirror/view').EditorView | null>(null);
  function bindSourceEditor(view: import('@codemirror/view').EditorView | null) {
    const before = sourceEditor.current;
    if (!view && before && cursor) {
      const { anchor, head } = before.state.selection.main;
      cursor.position = { anchor, head, top: before.scrollDOM.scrollTop, left: before.scrollDOM.scrollLeft };
    }
    sourceEditor.current = view;
    if (!view || !cursor?.focus) return;
    const position = cursor.position;
    if (position) {
      const length = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(position.anchor, length), head: Math.min(position.head, length) } });
      view.scrollDOM.scrollTop = position.top;
      view.scrollDOM.scrollLeft = position.left;
    }
    requestAnimationFrame(() => {
      if (view !== sourceEditor.current || view.dom.closest('[hidden],[inert]')) return;
      view.focus();
      cursor.focus = false;
    });
  }
  const [errorOffset, setErrorOffset] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    setErrorOffset(task.error && !/定义|模板|Schema|对照|右侧/i.test(task.error) ? reportedOffset(task.input, task.error) : null);
    if (active === 'xml' && task.error && task.input.length <= 200_000) {
      void import('@codemirror/lang-xml').then(({ xmlLanguage }) => {
        const cursor = xmlLanguage.parser.parse(task.input.replace(/\r\n?/g, '\n')).cursor();
        do {
          if (cursor.type.isError || cursor.name === 'MissingCloseTag' || cursor.name === 'MismatchedCloseTag') { if (live) setErrorOffset(cursor.from); break; }
        } while (cursor.next());
      }).catch(() => {});
    }
    return () => { live = false; };
  }, [active, task.error, task.input]);
  const rightFile = useRef<HTMLInputElement>(null);
  const secondKey = active === 'json-schema' ? 'schema' : 'target';
  const analysis = byAnalysis.get(active);
  const documentPanel = documentTools.has(active) || !!toolClient(active)?.Document;
  const reportOptions = toolClient(active)?.reportOptions?.(task.options);
  const compareFiles = active === 'diff' || (active === 'env' && task.options.mode === 'compare') || !!analysis?.second;
  const analysisExtension = active === 'secret-scan' && task.options.mode === 'redact' ? 'txt'
    : reportOptions?.extension ? reportOptions.extension
    : active === 'state-rbac-verify' ? stateDiagramExtension(task.options) ?? analysis?.ext
    : analysis?.ext === 'auto' ? /^\s*[[{]/.test(task.output) ? 'json' : 'csv' : analysis?.ext;
  const tableOutput = analysisExtension === 'csv';
  const secondLabel = reportOptions?.secondary || analysis?.second || ( active === 'json-schema' ? 'JSON Schema' : active === 'env' ? '右侧配置' : '修改后文本');
  const presentation = developerPresentation(active, task.options);
  const inputLanguage: EditorLanguage = presentation?.input ?? (active === 'yaml' ? task.options.mode === 'toml-yaml' ? 'toml' : task.options.mode === 'json-yaml' ? 'json' : 'yaml' : active === 'sql' ? 'sql' : ['json', 'json-code', 'json-csv'].includes(active) ? 'json' : 'text');
  useLayoutEffect(() => {
    if (cursor) cursor.language = inputLanguage;
  }, [cursor, inputLanguage]);
  const outputLanguage: EditorLanguage = presentation?.output ?? (active === 'yaml' ? task.options.mode === 'yaml-toml' ? 'toml' : task.options.mode === 'yaml-json' ? 'json' : 'yaml' : active === 'sql' || analysisExtension === 'sql' ? 'sql' : active === 'diff' ? 'diff' : analysisExtension === 'json' || ['json', 'jwt', 'regex', 'csv-json', 'url-inspect'].includes(active) ? 'json' : 'text');
  const canPreview = (active === 'pseudonym' || tableOutput || reportOptions?.preview || (presentation?.preview ?? previewTools.includes(active))) && !(active === 'yaml' && outputLanguage !== 'json') && !!task.output;
  const currentResult = task.status === 'success';
  const resultNote = currentResult && toolClient(active)?.result?.(task.options).note;
  const showPreview = preview && canPreview && currentResult;
  const family = toolFamily(active, task.options.mode);
  // Match the text-tool container query, including while resizing out of
  // narrow mode. Measuring the inner scroller would include its scrollbar.
  const workbench = useRef<HTMLDivElement>(null);
  const restoreScroll = useRef(false);
  useLayoutEffect(() => {
    if (!focus) return;
    const pane = workbench.current?.closest<HTMLElement>('.task-pane');
    const body = workbench.current?.querySelector<HTMLElement>('.tool-document');
    const position = [pane?.scrollTop ?? 0, body?.scrollTop ?? 0];
    onMaximize?.(task.id, true);
    if (pane) pane.scrollTop = 0;
    if (body) body.scrollTop = 0;
    return () => {
      onMaximize?.(task.id, false);
      if (!restoreScroll.current) return;
      restoreScroll.current = false;
      // Preserve CodeMirror's selection and scroll by keeping both views mounted.
      requestAnimationFrame(() => {
        if (pane && !pane.hidden) pane.scrollTop = position[0];
        if (body?.isConnected) body.scrollTop = position[1];
      });
    };
  }, [focus, onMaximize, task.id]);
  const width = useContentWidth(workbench);
  const divider = editorSplit(width, ratio);
  const narrow = !!width && !divider.available;
  const wrapping = wrap ?? preferences.wrap;
  const hasOutput = !!task.output || currentResult || busy;
  const canSplit = divider.available && !!hasOutput;
  const arrangement = canSplit ? layout ?? (family === 'table' ? 'stack' : preferences.layout) : 'stack';
  const compareSteps = narrow && workflow === 'compare';
  const compareTab = focus || (documentTab === 'target' && workflow !== 'compare' ? 'input' : documentTab);
  const lastStatus = useRef(task.status);
  const runOrigin = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const origin = runOrigin.current;
    if (!origin) return;
    // Disabling the active button blurs it. Respect any intervening focus change.
    if (busy) {
      const moved = () => { runOrigin.current = null; };
      document.addEventListener('focusin', moved, { once: true });
      return () => document.removeEventListener('focusin', moved);
    }
    runOrigin.current = null;
    if (document.activeElement === document.body && !origin.disabled && origin.getClientRects().length) {
      focusVisible(origin);
    }
  }, [busy]);
  const [revealResult, setRevealResult] = useState(false);
  useEffect(() => {
    const wasBusy = lastStatus.current === 'running';
    lastStatus.current = task.status;
    if (task.status === 'success') {
      setDocumentTab('output');
      if (focus === 'input') setFocus('');
      if ((wasBusy || focus === 'input') && (narrow || focus === 'input') && split.current?.getClientRects().length) {
        // Wait for the next commit: the result may still be inert until focus mode exits.
        setRevealResult(true);
        setFocus('');
      }
    } else if (task.status === 'error') {
      setDocumentTab('input');
      setFocus('');
    }
  }, [task.status]);
  const parsedOutput = useMemo(() => {
    if (!currentResult || !task.output || task.output.length > 300_000) return undefined;
    try { return JSON.parse(task.output) as unknown; } catch { return undefined; }
  }, [currentResult, task.output]);
  const jsonOutput = currentResult && (outputLanguage === 'json' || parsedOutput !== undefined);
  const recordPath = useMemo(() => suggestedRecordPath(parsedOutput), [parsedOutput]);
  const nextStep: ToolId | undefined = recordPath === '$[*]' ? 'json-csv' : recordPath !== '$' ? 'json-path' : undefined;
  const destinations = useActiveCatalog().tools.filter(item => ['base64', 'url', 'html', 'hash', 'text', 'text-stats', 'xml', 'gzip', 'regex', 'diff', 'unicode', 'type-json', ...(toolClient(active)?.destinations ?? []), ...(active === 'json-csv' ? ['csv-json', 'markdown-table'] : []), ...(active === 'markdown-table' && task.options.mode === 'delimited' ? ['csv-json'] : []), ...(jsonOutput ? ['json', 'json-code', 'json-csv', 'yaml', 'json-path', 'json-schema', ...(task.output.trimStart().startsWith('[') ? ['json-lines'] : [])] : [])].includes(item.id) || !!toolClient(item.id)?.receive);
  const selectedDestination = destinations.some(item => item.id === destination) ? destination : 'base64';

  function sendResult(target: ToolId) {
    const options = resultInputOptions(active, task.options, target, outputLanguage);
    if (target === 'json-path') options.path = recordPath;
    onSend(target, task.output, options);
  }
  const resultSource = { task, blocked: busy || fileBusy, destinations, send: sendResult };
  const liveResult = useRef<ResultSource | undefined>(undefined);
  useLayoutEffect(() => {
    liveResult.current = resultSource;
    return () => { liveResult.current = undefined; };
  });
  function jumpTo(area: 'input' | 'target' | 'output') {
    setDocumentTab(area);
    setFocus('');
    requestAnimationFrame(() => {
      const panel = split.current?.querySelector<HTMLElement>('.' + area + '-card');
      if (area === 'input' && sourceEditor.current && panel && !panel.inert) {
        panel.scrollIntoView?.({ block: 'start' });
        sourceEditor.current.focus();
      } else focusVisible(panel, 'start');
    });
  }

  async function copy(text: string, receipt?: string) {
    if (active === 'password' || active === 'otp-debug' || active === 'hmac' || active === 'jwt') {
      // Never expose a secret in the manual-copy fallback or in the toast.
      try { await navigator.clipboard.writeText(text); onNotice(receipt || '已复制到剪贴板', 'success'); }
      catch { onNotice('未能复制，请检查剪贴板权限后重试。', 'error'); }
      return;
    }
    try { await copyText(text); onNotice('已复制到剪贴板 · ' + text.length.toLocaleString() + ' 字符', 'success'); }
    catch { onNotice('剪贴板不可用，请选中文本后手动复制。', 'error'); }
  }
  async function load(incoming?: File | FileList, right = false) {
    if (!incoming || busy || fileBusy) return;
    const files = incoming instanceof File ? [incoming] : Array.from(incoming);
    if (!files.length) return;
    const pair = files.length > 1 && (compareFiles || (active === 'json-schema' && task.options.mode === 'validate')
      || (active === 'repro-anonymize' && task.options.mode === 'restore'));
    const labels = pair ? ['左侧 · ' + (analysis?.sources?.[0] || analysis?.inputLabel || experience.input),
      '右侧 · ' + (analysis?.sources?.[1] || secondLabel)] : [right ? secondLabel : experience.input];
    const selected = await assignFiles(files, labels, true);
    if (!selected.length || liveResult.current?.task !== task) return;
    setFileBusy(true);
    try {
      const contents = await Promise.all(selected.map(async file => {
        try { return { ...await readText(file), name: file.name }; }
        catch (error) { throw Error(file.name + ' · ' + (error instanceof Error ? error.message : '文件导入失败')); }
      }));
      if (liveResult.current?.task !== task) return;
      const first = contents[0], second = contents[1] ?? (right ? first : undefined);
      setUndo(task);
      onEdit({
        ...((pair || !right) && { input: first.text, fileName: first.name, encoding: first.encoding }),
        ...(second && { options: { ...task.options, [secondKey]: second.text, targetFileName: second.name, targetEncoding: second.encoding },
          inputMeta: { targetModified: false } }),
      });
      setDocumentTab(!pair && right ? 'target' : 'input');
      if (pair || (!reportTools.has(active) && !documentPanel)) onNotice('已导入 ' + contents.map(f => f.name + ' · ' + f.encoding).join(' → '), 'success');
    } catch (error) { onNotice(error instanceof Error ? error.message : '文件导入失败', 'error'); }
    finally { setFileBusy(false); }
  }
  function dropFile(event: DragEvent, right = false) {
    const files = event.dataTransfer.files;
    if (!files.length) return;
    // Take file drops before CodeMirror can insert their contents at the caret.
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (!generated) void load(files, right);
  }
  async function download() {
    const extension = (active==='tokens'&&task.options.format==='json'?'json':undefined) ?? analysisExtension ?? presentation?.extension ?? (active === 'json-csv' ? task.options.delimiter === 'tab' ? 'tsv' : 'csv' : outputLanguage === 'typescript' ? 'ts' : outputLanguage === 'diff' ? 'patch' : outputLanguage === 'text' ? 'txt' : outputLanguage);
    const root = /^[A-Za-z_$][A-Za-z\d_$]*$/.test(task.options.rootName || '') ? task.options.rootName : 'Root';
    const filename = active === 'json-csv' ? sheetFilename(task.options, task.fileName || task.originFile)
      : `${active === 'json-code' ? root : `devkit-${active}`}.${extension}`;
    try { await saveText(task.output, filename, onNotice); }
    catch (error) { onNotice(`保存失败：${String(error)}`, 'error'); }
  }
  function editInput(input: string) { onEdit({ input }); }
  function sample() {
    setUndo(task); setDocumentTab('input');
    onEdit({ ...taskExample(task), inputMeta: { kind: 'sample', modified: false, targetModified: false } });
  }
  const runShortcut = modShortcut('↵');
  const findShortcut = modShortcut('F');
  const pasteShortcut = modShortcut('V');
  const editorProps = { wrap: wrapping, tabSize: Number(preferences.indent) };
  const optionArea = (area: 'all' | 'toolbar' | 'input' | 'output', keys?: readonly string[]) => <ToolOptions keys={keys} area={area} toolId={active} options={task.options} busy={busy || fileBusy} onChange={(key, value) => {
    if (key === 'mode' && ['ulid', 'yaml', 'sql', 'json-schema', 'state-rbac-verify', 'cors-csp'].includes(active)) setUndo(task);
    onEdit(changeToolOption(task, key, value));
  }} />;
  const options=optionArea('toolbar');
  const panelOptions = (area: 'input' | 'output') => active !== 'json-code' && hasPanelOptions(active, area)
    ? <div className="document-options">{optionArea(area)}</div> : null;
  const runLabel = active === 'text' ? (['dedupe','sort','trim'].includes(task.options.mode) ? '整理行' : ['upper','lower'].includes(task.options.mode) ? '转换大小写' : '转换命名')
    : active === 'xml' ? task.options.mode === 'compact' ? '压缩 XML' : '整理 XML'
    : active === 'secret-scan' && task.options.mode === 'redact' ? '生成脱敏文本'
    : active === 'csv-json' ? '转为 JSON'
    : active === 'json-csv' && task.status === 'stale' && task.options.columns?.trim()
      ? '按 ' + selectedColumns(task.options.columns, []).length + ' 列重新生成'
    : active === 'json-csv' ? task.options.delimiter === 'tab' ? '转为 TSV' : '转为 CSV'
    : (active === 'env' || active === 'properties') && task.options.mode === 'decode' ? '转为 JSON'
    : active === 'yaml' ? '转为 ' + outputLanguage.toUpperCase()
    : active === 'repro-anonymize' ? (task.options.mode==='restore'?'生成还原正文':'生成脱敏正文') : experience.action;
  const run = <div className="run-actions">
    {(generated || busy) && <button className="secondary-button cancel-run" disabled={!busy} onClick={onCancel}><Square size={13} />取消</button>}
    <MotionButton trackBusy outcome={task.status === "success" ? "success" : task.status === "error" ? "error" : ""} busy={busy} className="run-button" disabled={busy || fileBusy || invalidDraft} onClick={event => {
      runOrigin.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
      onRun();
    }}>
      {busy ? <LoaderCircle size={15} className="spin" /> : <ArrowRight size={15} />}{busy ? '正在处理' : runLabel}<kbd>{runShortcut}</kbd>
    </MotionButton>
  </div>;
  async function pasteInput() {
    try {
      const text = await readSessionClipboard();
      if (liveResult.current?.task !== task) return;
      if (!text) { onNotice('剪贴板中没有文本，已保留当前输入。'); return; }
      const limit = toolClient(active)?.inputLimit ?? 2_000_000;
      if (text.length > limit) {
        onNotice('文本超过 ' + limit.toLocaleString() + ' 字符，已保留当前输入。', 'error');
        return;
      }
      setUndo(task);
      onEdit({ input: text, fileName: undefined, encoding: undefined, inputMeta: { kind: 'clipboard' } });
    } catch { onNotice(`请在编辑器内使用 ${pasteShortcut} 粘贴。`); }
  }
  const inputActions = !generated && <>
    <button className="icon-button" title="导入文本文件" aria-label="导入文本文件" disabled={busy || fileBusy}
      onClick={() => inputFile.current?.click()}><Upload size={14} /></button>
    <button className="icon-button" title="粘贴并替换全部输入（可撤销）" aria-label="粘贴输入内容" disabled={busy || fileBusy}
      onClick={pasteInput}><ClipboardPaste size={14} /></button>
    <button className="icon-button" title="清空输入（可撤销）" aria-label="清空输入" disabled={busy || fileBusy}
      onClick={() => { setUndo(task); onEdit({ input: '', fileName: undefined, encoding: undefined }); }}><Trash2 size={14} /></button>
  </>;
  const maximize = (area: string) => {
    const label = (focus === area ? "还原" : "最大化") + (area === "input" ? "输入区" : "结果区");
    return <button className="icon-button" title={label} aria-label={label} onClick={() => {
      restoreScroll.current = focus === area;
      setFocus(focus === area ? '' : area);
    }}>{focus === area ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>;
  };
  const inputHidden = focus === "output" || !focus && (workflow === "format" && compareTab === "output" || compareSteps && compareTab !== "input");
  const outputHidden = focus === "input" || !focus && (
    (compareSteps || workflow === "format") && compareTab !== 'output' ||
    !!family && (!generated || narrow) && !hasOutput && compareTab !== 'output' && !task.error
  );
  useLayoutEffect(() => {
    if (!revealResult || focus || outputHidden) return;
    const panel = split.current?.querySelector<HTMLElement>('.output-card');
    if (!panel?.getClientRects().length) { setRevealResult(false); return; }
    const frame = requestAnimationFrame(() => {
      setRevealResult(false);
      if (canFocusResult(workbench.current) && !panel.contains(document.activeElement)) focusVisible(panel, 'start');
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, outputHidden, compareTab, task.status, revealResult]);
  const targetHidden = !!focus || compareSteps && compareTab !== 'target';
  const formatSettings = ['json','sql','xml'].includes(active) || !!toolClient(active)?.formatSettings;
  const editorSettings = formatSettings && <ActionPopover className="json-editor-settings" label="编辑器设置" triggerClassName="secondary-button" trigger="编辑器设置" keepOpen>
        {optionArea('input')}<label className="sensitive-toggle"><input type="checkbox" checked={wrapping} onChange={event => setWrap(event.target.checked)} />自动换行</label>
      </ActionPopover>;
  const StatusIcon = statusIcons[task.status];
  const status = <span className={`task-status status-${task.status}`} role="status"><StatusIcon size={14} aria-hidden="true" />{statusLabels[task.status]}{currentResult && task.elapsed !== null && ` · ${task.elapsed || '<1'} ms`}</span>;
  const resultRouting = (task.output || currentResult) && <ActionPopover className="result-routing-popover" triggerClassName="secondary-button result-routing-trigger" label="发送到其他工具" trigger={<><Send size={13} /><span>发送到</span></>}><div className="result-routing"><span><Send size={13} />{tool.name} · 整份结果</span><select aria-label="结果发送目标" value={selectedDestination} onChange={event => setDestination(event.target.value as ToolId)}>{destinations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><p>{experienceFor(selectedDestination, { ...defaultOptions[selectedDestination], ...resultInputOptions(active, task.options, selectedDestination, outputLanguage) }).action}</p><button type="button" className="secondary-button" disabled={!currentResult || task.output.length > 2_000_000} onClick={() => sendResult(selectedDestination)}>在新任务中打开<ArrowRight size={13} /></button>{!currentResult ? <small>请重新处理后使用结果</small> : task.output.length > 2_000_000 && <small>超过 2,000,000 字符，请缩小结果后再发送。</small>}</div></ActionPopover>;
  const resultActions=<>{active!=='json-map' && nextStep && <button type="button" className="result-next" onClick={() => sendResult(nextStep)}>{nextStep === 'json-csv' ? '转为 CSV' : '提取记录'}<ArrowRight size={13} /></button>}{resultRouting}<MotionButton variant="copy" className="icon-button" title={'复制全文 · ' + task.output.length.toLocaleString() + ' 字符'} aria-label={active==='template-render'?'复制合并后的全文':'复制结果'} disabled={!currentResult} onClick={() => void copy(task.output)}><Copy size={14} /></MotionButton><button className="icon-button" title={'另存完整结果 · ' + task.output.length.toLocaleString() + ' 字符'} aria-label="导出结果文件" disabled={!currentResult} onClick={() => void download()}><Download size={14} /></button></>;
  const controls = {
    save: (text: string, filename: string) => {
      void saveText(text, filename, onNotice).catch(error => onNotice('保存失败 · ' + String(error), 'error'));
    },
    task, run, status, headingActions, onRun, onEdit, onCancel,
    saveUndo: () => setUndo(task), onSample: sample, busy: busy || fileBusy,
    undo: undo ? () => {
      onEdit(inputHistory(undo));
      setUndo(null);
    } : undefined,
    inputActions, resultActions, wrap: wrapping, toggleWrap: () => setWrap(!wrapping),
    tabSize: editorProps.tabSize, copy, download, load, inputFile, targetFile: rightFile, hint: experience.hint,
  };
  if (documentPanel) return <DocumentDesk {...controls} resultRouting={resultRouting} toolDescription={tool.description}
    routes={resultRoutes(resultSource, () => liveResult.current)} renderOptions={keys => optionArea('all', keys)}
    bindInput={bindSourceEditor} inputLanguage={inputLanguage} outputLanguage={outputLanguage} onNotice={onNotice}
    onMaximize={onMaximize} errorOffset={errorOffset} onSend={onSend} options={options}
    onDebug={onDebug} invalidDraft={invalidDraft} onValidityChange={setInvalidDraft}
    layout={layout ?? preferences.layout} setLayout={setLayout}
  />;
  if (analysis && reportTools.has(active)) return <ReportDesk {...controls} spec={analysis}
    asCsv={text=>onSend('json-csv',text.trimStart().startsWith('[')?text:'['+text+']',{})}
  />;
  const inputPanel = <section tabIndex={-1} aria-busy={fileBusy || busy} data-mode-hidden={inputHidden} inert={inputHidden} className={`editor-card input-card ${dragging ? 'dragging' : ''}`} onDragOver={event => { event.preventDefault(); if (!busy && !fileBusy && !generated) setDragging(true); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDropCapture={event => dropFile(event)}>
    <MotionDrop active={dragging} /><div className="editor-title"><div className="editor-label"><span className="panel-dot" /><strong key={swaps} className={swaps ? "swap-left" : undefined}>{experience.input}</strong>{!compact && !generated && <small>{inputLanguage.toUpperCase()}</small>}</div><div className="editor-actions">{inputActions}{maximize('input')}</div></div>
    {!formatSettings && panelOptions('input')}
    <input ref={inputFile} type="file" hidden aria-label="选择输入文件" accept={analysis ? undefined : ".json,.jsonl,.ndjson,.yaml,.yml,.csv,.tsv,.sql,.txt,.log,.xml,.md,.js,.ts,.java,.css,.html,.patch,.env,.properties,.scss,.jsx,.tsx,.sh"} onChange={event => { void load(event.target.files ?? undefined); event.target.value = ''; }} />
    {generated ? <div className="generator-config"><h2>{active === 'password' ? '按需构造随机密码' : '批量生成唯一标识'}</h2>{options}{active !== 'password' && <label>生成数量<input aria-label={`${active.toUpperCase()} 生成数量`} type="number" min="1" max="1000" disabled={busy} value={task.input} onChange={event => editInput(event.target.value)} /><small>每次 1–1,000 个</small></label>}{run}<small>{active === 'ulid' ? 'ULID 含可见时间，不用于密码或令牌。' : '使用系统安全随机源，生成结果默认不落盘。'}</small></div> : <>
      {inputLabel(task) && <FileMeta name={inputLabel(task)} encoding={task.encoding || '文本'} />}
      {compact ? <div className="compact-form" onKeyDown={event => { if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement && event.target.type !== 'checkbox' && !busy && !fileBusy) { event.preventDefault(); onRun(); } }}>{active !== 'cron' && <div className="compact-options">{options}</div>}<ToolInput id={active} value={task.input} options={task.options} label={experience.input} placeholder={experience.placeholder} disabled={busy || fileBusy} onChange={editInput} /><div className="compact-run">{run}</div>{active === 'cron' && <details className="cron-preview-options"><summary>预览设置</summary>{options}</details>}</div> : <div className="editor-body"><CodeEditor onReady={bindSourceEditor} label={active === 'diff' ? '原始文本' : '输入内容'} language={inputLanguage} value={task.input} onChange={text => {
          const doc = sourceEditor.current?.state.doc;
          edited.current = doc ? { text, lines: doc.lines } : undefined;
          editInput(text);
        }} readOnly={busy || fileBusy} {...editorProps} placeholder="粘贴内容，或拖入本地文本文件…" /></div>}
    </>}
    <div className="editor-footer"><span>{generated ? '本地生成' : `${inputLines} 行 · ${task.input.length.toLocaleString()} 字符`}</span><div>{undo && <button disabled={busy || fileBusy} onClick={() => { controls.undo?.(); }}><Undo2 size={13} />撤销</button>}{!generated && <button disabled={busy || fileBusy} onClick={sample}><FlaskConical size={13} />示例</button>}</div></div>
  </section>;
  const outputPanel = <section tabIndex={-1} data-mode-hidden={outputHidden} inert={outputHidden} className="editor-card output-card" data-result-state={task.status}><div className="editor-title"><div className="editor-label"><span className="panel-dot" /><strong>{experience.output}</strong>{!currentResult && !busy && task.output && <small className="previous-result">待更新</small>}{canPreview && <SegmentedControl className="result-view-choice" label="结果视图" value={showPreview ? 'preview' : 'source'}
      options={[{ value: 'source', label: '源码' }, { value: 'preview', label: '预览', disabled: !currentResult }]} onChange={value => setPreview(value === 'preview')} />}</div><div className="editor-actions">{resultActions}{maximize('output')}</div></div>
    {panelOptions('output')}
    {active === 'json-schema' && task.options.mode !== 'validate' && currentResult && <button className="secondary-button" onClick={() => onEdit({ options: { ...task.options, mode: 'validate', schema: task.output } })}>用此 Schema 校验样本</button>}
    {active === 'regex' && task.options.mode === 'replace' && currentResult && <p className="preview-note">{task.matchCount} 个匹配</p>}
    <ResultSelection onCopy={copy}><div className="raw-result motion-mode" inert={showPreview} hidden={showPreview}><CodeEditor label="处理结果" language={outputLanguage} value={task.output} readOnly {...editorProps} /></div>{showPreview && <div className="result-preview">{active === 'pseudonym' ? <AliasPreview text={task.output} fields={task.options.keys} namespace={task.options.salt} /> : tableOutput ? <AnalysisTable tool={active} text={task.output} reconcile={active === 'reconcile' ? { left: task.input, right: task.options.target } : undefined} /> : <ToolResult id={active} text={task.output} source={task.input} options={task.options} expected={expected} onExpected={setExpected} onCopy={text => void copy(text)} />}</div>}{!task.output && <div className="empty-state"><TerminalSquare size={28} strokeWidth={1.4} /><strong>{busy ? '正在你的设备上处理' : currentResult ? '处理完成，结果为空' : experience.output}</strong><p>{busy ? '可切换任务继续工作，也可以取消。' : currentResult ? '输出为 0 字符，可复制或导出空文本。' : generated ? '设置参数后生成，可逐项复制结果。' : experience.hint}</p>{!busy && !currentResult && !generated && !task.input && <div className="empty-state-actions"><button type="button" className="secondary-button" onClick={sample}><FlaskConical size={13} />填入示例</button></div>}</div>}</ResultSelection>
    {currentResult && active === 'text' && <small className="preview-note">输入 {inputLines} 行 · 输出 {outputLines} 行</small>}
    {resultNote && <small className="preview-note">{resultNote}</small>}
    {currentResult && workflow === 'codec' && <div className="conversion-summary"><span>输入 {task.input.length.toLocaleString()} 字符</span><ArrowRight size={13} /><span>输出 {task.output.length.toLocaleString()} 字符</span><small>差值 {task.output.length - task.input.length >= 0 ? '+' : ''}{(task.output.length - task.input.length).toLocaleString()}</small></div>}
    <div className="editor-footer"><span>{task.output.length.toLocaleString()} 字符 · {outputLanguage.toUpperCase()}</span>{currentResult ? <span className="success-text"><Check size={12} />当前结果</span> : task.output && <span className="previous-result">上次结果</span>}</div>
  </section>;
  return <div className={`text-workbench workflow-${workflow}`} ref={workbench} data-focus={focus || undefined} data-tool={active} data-family={family} data-format-settings={formatSettings || undefined} data-narrow={narrow || undefined}>
    <div className="tool-document">
    {!generated && !compact && <div className="toolbar">
      {focus && <strong className="focus-title" title={task.fileName || tool.name}>{tool.name}{task.fileName && ` · ${task.fileName}`}</strong>}
      {options}{!narrow && run}
    </div>}
    {largeReports.has(active) && <FloatingDetails className="workbench-disclosure"><summary>直接分析大文件（单文件最多 128 MiB）</summary><FileWorkbench id={active} preset={task.options}/></FloatingDetails>}
    {analysis && <TableFields id={active} input={task.input} options={task.options} onChange={(key,value)=>onEdit({options:{...task.options,[key]:value}})}/>}
    {analysis && (active==='css-grid'||active==='json-map'||currentResult) && <VisualResults onSelectArea={(from, to) => {
      const view = sourceEditor.current;
      if (view) view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    }} id={active} input={task.input} output={currentResult?task.output:''} options={task.options} onOption={(key,value)=>onEdit({options:{...task.options,[key]:value}})}/>}
    {(!formatSettings || workflow !== 'format') && <div className="workbench-controls">{status}<div>{editorSettings}{!formatSettings && !compact && !generated && <button className="text-button" onClick={() => setWrap(!wrapping)} aria-pressed={wrapping}><WrapText size={14} />换行</button>}{adjustable && canSplit && <button className="text-button" onClick={() => setLayout(arrangement === 'split' ? 'stack' : 'split')} aria-label="切换编辑区布局">{arrangement === 'split' ? <Rows2 size={14} /> : <Columns2 size={14} />}{arrangement === 'split' ? '上下布局' : '左右布局'}</button>}</div></div>}
    <MotionPresence kind="panel" present={!!(!currentResult && !busy && task.output)}>{!currentResult && !busy && task.output && <div className="stale-banner"><span>上次结果{task.outputOrigin && ' · ' + task.outputOrigin}。重新处理后更新。</span><button type="button" className="secondary-button" disabled={busy || fileBusy} onClick={onRun}>重新处理<kbd>{runShortcut}</kbd></button></div>}</MotionPresence>
    <MotionPresence kind="panel" present={!!(task.error)}>{task.error && <div className="task-error" role="alert"><AlertCircle size={17} /><div><strong>本次处理失败</strong><p>{task.error}</p></div>{errorOffset !== null && <button className="text-button" onClick={() => {
      setDocumentTab('input');
      requestAnimationFrame(() => {
        const view = sourceEditor.current;
        if (view) { view.dispatch({ selection: { anchor: errorOffset }, scrollIntoView: true }); view.focus(); }
      });
    }}>定位到原文</button>}<button className="text-button" onClick={onRun}>重试</button></div>}</MotionPresence>
    {compareSteps && <div className="document-tabs compare-steps">
      <SegmentedControl label="比较步骤" value={compareTab}
        options={[{value:'input',label:active === 'json-schema' ? '样本' : '基准'},
          {value:'target',label:active === 'json-schema' ? '定义' : '对照'},
          {value:'output',label:'结果'}]}
        onChange={value => { setFocus(''); setDocumentTab(value); }} />
    </div>}
    {workflow === 'format' && <div className="document-tabs"><SegmentedControl label="文档视图" value={compareTab}
      options={[{ value: 'input', label: '编辑原文' }, { value: 'output', label: '查看结果' }]} onChange={value => { setDocumentTab(value); setFocus(''); }} />{formatSettings ? <div className="json-document-actions">{status}{editorSettings}</div> : <small>原始文档与处理结果分别保留</small>}</div>}
    <div className={`editors experience-layout ${adjustable ? `editors-${arrangement}` : ''}`} data-focus={focus || undefined} data-document={compareTab} data-single={outputHidden && workflow !== "compare" || undefined} ref={split} style={{ '--split': `${divider.ratio}%` } as CSSProperties}>
      {inputPanel}
      {workflow === 'compare' && <section tabIndex={-1} data-mode-hidden={targetHidden} inert={targetHidden} className="editor-card target-card"
        onDragOver={e => { if (compareFiles) e.preventDefault(); }}
        onDropCapture={e => { if (compareFiles) dropFile(e, true); }}>
        <div className="editor-title"><strong key={swaps} className={swaps ? 'swap-right' : undefined}>{secondLabel}</strong><div className="editor-actions">
          {compareFiles && <>
            <input type="file" hidden ref={rightFile} aria-label="选择右侧文件" onChange={e => { void load(e.target.files ?? undefined, true); e.target.value = ''; }} />
            <button className="icon-button" disabled={busy || fileBusy} aria-label="导入右侧文件" title="导入右侧文件" onClick={() => rightFile.current?.click()}><Upload size={14} /></button>
            {reportOptions?.swap !== false && <button className="text-button" disabled={busy || fileBusy} onClick={() => {
              setSwaps(value => value + 1); setUndo(task);
              onEdit({ input: task.options.target || '', fileName: task.options.targetFileName || undefined, encoding: task.options.targetEncoding || undefined,
                options: { ...task.options, target: task.input, targetFileName: task.fileName ?? '', targetEncoding: task.encoding ?? '' } });
            }}><ArrowLeftRight size={14} />交换两份文本</button>}</>}
          <button className="icon-button" aria-label={'清空' + secondLabel} disabled={busy || fileBusy} onClick={() => {
            setUndo(task); onEdit({ options: { ...task.options, [secondKey]: '', ...(compareFiles ? { targetFileName: '', targetEncoding: '' } : {}) } });
          }}><Trash2 size={14} /></button>
        </div></div>
        {compareFiles && inputLabel(task, true) && <FileMeta name={inputLabel(task, true)} encoding={task.options.targetEncoding || '文本'} />}
        <div className="editor-body"><CodeEditor label={secondLabel} language={reportOptions?.secondaryLanguage ?? (active === 'json-schema' || task.options.mode === 'json' ? 'json' : 'text')}
          value={task.options[secondKey] || ''} onChange={value => onEdit({ options: { ...task.options, [secondKey]: value } })} readOnly={busy || fileBusy} {...editorProps} /></div>
        <div className="editor-footer">{(task.options[secondKey] || '').length.toLocaleString()} 字符</div>
      </section>}
      {adjustable && <div className="split-handle" role="separator" aria-label="调整输入与结果宽度" aria-orientation="vertical" aria-valuemin={divider.minimum} aria-valuemax={divider.maximum} aria-valuenow={Math.round(divider.ratio)} title="拖动调整左右宽度，双击重置 50%" tabIndex={0} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setRatio(Math.max(divider.minimum, Math.min(divider.maximum, divider.ratio + (event.key === 'ArrowLeft' ? -2 : 2)))); } }} onDoubleClick={() => setRatio(50)} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); if (split.current) split.current.dataset.resizing = "true"; }} onPointerMove={event => { if (!event.currentTarget.hasPointerCapture(event.pointerId) || !split.current) return; const rect = split.current.getBoundingClientRect(); setRatio(Math.max(divider.minimum, Math.min(divider.maximum, (event.clientX - rect.left) / rect.width * 100))); }} onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)} onLostPointerCapture={() => { if (split.current) delete split.current.dataset.resizing; }}><span /></div>}
      {outputPanel}
    </div>
    <UpgradePanel id={active} current={task.input}/>
    <ToolRecipes input={task.input} />
    <MotionDetails className="tool-help"><summary>使用提示与边界</summary><p>{experience.hint}</p><p>{tool.description}</p><p>输入上限 {active === 'xml' ? '200,000' : '2,000,000'} 字符。正则任务超时 3 秒，其他文本任务 10 秒；可主动取消。JSON 结构预览保留数字原文与重复字段，支持最多 8,000 节点。</p><p>代码编辑器支持 {findShortcut} 查找、撤销与重做；按 Esc 再按 Tab 离开编辑区。拖入文件会替换当前输入，可通过底部“撤销”恢复。</p></MotionDetails>
    </div>
    <nav className="mobile-task-actions" aria-label="当前任务快捷操作">{narrow && status}<button type="button" onClick={() => jumpTo('input')}>{generated ? '参数' : '输入'}</button>
      {compareSteps && <button type="button" onClick={() => jumpTo('target')}>{active === 'json-schema' ? '定义' : '对照'}</button>}
      <button type="button" onClick={() => jumpTo('output')}>结果</button>{busy
        ? <button type="button" onClick={onCancel}>取消处理</button>
        : <button type="button" disabled={fileBusy} onClick={onRun}>{runLabel}</button>}
    </nav>
  </div>;
}
