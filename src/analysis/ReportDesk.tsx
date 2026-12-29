import { inputLabel } from '../task-input';
import { useEffect, useState, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { ArrowLeftRight, ChevronDown, FileUp, FlaskConical, PencilLine, Trash2, Undo2 } from 'lucide-react';
import CodeEditor, { type EditorLanguage } from '../CodeEditor';
import ActionPopover from '../ActionPopover';
import { type Task } from '../workbench';
import { canFocusResult, useContentWidth } from '../surface-layout';
import ToolRecipes from '../ToolRecipes';
import ResultSelection from '../ResultSelection';
import { type AnalysisSpec } from './catalog';
import { ReportContext, type ReportContextValue, type Side } from './report-context';
import { DocumentName } from './ReportControls';
import ReconcileReport from './ReconcileReport';
import HealthReport from './HealthReport';
import MappingReport from './MappingReport';
import AliasReport from './AliasReport';
import LocaleReport from './LocaleReport';
import SpringReport from './SpringReport';
import LockReport from './LockReport';
import SbomReport from './SbomReport';
import HarReport from './HarReport';
import ContractReport from './ContractReport';
import CacheReport from './CacheReport';
import CookieReport from './CookieReport';
import PivotReport from './PivotReport';
import './reports.css';

export type ReportDeskProps = {
  task: Task;
  spec: AnalysisSpec;
  onEdit: (patch: Partial<Task>) => void;
  onRun: () => void;
  saveUndo: () => void;
  undo?: () => void;
  onSample: () => void;
  onCancel: () => void;
  inputActions: ReactNode;
  resultActions: ReactNode;
  headingActions: ReactNode;
  busy: boolean;
  status: ReactNode;
  run: ReactNode;
  wrap: boolean;
  toggleWrap: () => void;
  tabSize: number;
  asCsv: (text: string) => void;
  copy: (text: string, receipt?: string) => Promise<void>;
  download: () => Promise<void>;
  save: (text: string, filename: string) => void;
  load: (file: File | FileList | undefined, right?: boolean) => Promise<void>;
  inputFile: RefObject<HTMLInputElement | null>;
  targetFile: RefObject<HTMLInputElement | null>;
  hint: string;
};

const swapText: Record<string, string> = {
  'openapi-diff': '交换契约',
  'npm-lock-diff': '交换锁文件',
  'sbom-diff': '交换清单',
  reconcile: '交换两表',
  'i18n-diff': '交换基准与译文',
  'spring-config': '交换 YAML',
};
const exportNames: Record<string, string> = {
  'openapi-diff': '导出 Markdown',
  'csv-health': '导出检查报告',
  pivot: '导出 CSV',
  reconcile: '导出明细',
  pseudonym: '下载脱敏副本',
  'json-map': '导出 JSON',
};

const reports = {
  reconcile: ReconcileReport,
  'csv-health': HealthReport,
  pivot: PivotReport,
  'cookie-context': CookieReport,
  'http-cache': CacheReport,
  'openapi-diff': ContractReport,
  'har-waterfall': HarReport,
  'sbom-diff': SbomReport,
  'npm-lock-diff': LockReport,
  'spring-config': SpringReport,
  'i18n-diff': LocaleReport,
  pseudonym: AliasReport,
  'json-map': MappingReport,
};

export default function ReportDesk(props: ReportDeskProps) {
  const { task, spec, inputFile, targetFile, run, status, undo, onRun, saveUndo, onEdit, load, busy } = props;
  const { toolId: id, input, options } = task;
  const root = useRef<HTMLDivElement>(null);
  const width = useContentWidth(root);
  const narrow = width < 900;
  const ready = task.status === 'success';
  const [editing, setEditing] = useState(!ready);
  const [raw, setRaw] = useState(false);
  const [full, setFull] = useState<'input' | 'target' | 'output' | ''>('');
  const [focus, setFocus] = useState<{ side: Side; line?: number }>();
  const [returnTo, setReturnTo] = useState<HTMLElement>();
  const previousStatus = useRef(task.status);
  const swapped = useRef<Task['options'] | undefined>(undefined);
  const editors = useRef<Partial<Record<Side, EditorView | null>>>({});
  const [rerun, setRerun] = useState<number>();
  const rawResult = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLDivElement>(null);
  const lastOpener = useRef<HTMLElement | null>(null);
  const language: EditorLanguage =
    id === 'har-waterfall' ||
    id === 'sbom-diff' ||
    id === 'npm-lock-diff' ||
    id === 'i18n-diff' ||
    id === 'json-map' ||
    (id === 'pseudonym' && /^\s*[[{]/.test(input))
      ? 'json'
      : id === 'spring-config'
        ? 'yaml'
        : 'text';

  function resultFocus(back = false) {
    const panel = root.current;
    if (!panel) return;
    const button =
      back && returnTo && panel.contains(returnTo) && returnTo.getClientRects().length
        ? returnTo
        : (panel.querySelector<HTMLElement>('[data-result-focus]') ?? panel.querySelector<HTMLElement>('.rp-output'));
    if (button) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  useLayoutEffect(() => {
    const changed = previousStatus.current !== task.status;
    previousStatus.current = task.status;
    if (!changed) return;
    if (ready) {
      setEditing(false);
      setRaw(false);
      setFull('');
      setFocus(undefined);
      const editingField =
        root.current?.contains(document.activeElement) &&
        document.activeElement?.matches('input[type=text],input:not([type])');
      if (!editingField && root.current?.getClientRects().length) {
        requestAnimationFrame(() => {
          if (!canFocusResult(root.current)) return;
          if (narrow) resultFocus();
          else root.current?.scrollIntoView({ block: 'start' });
        });
      }
    } else if (task.status === 'error') {
      setEditing(true);
      setFull('');
      requestAnimationFrame(() => root.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' }));
    }
  }, [task.status]);
  useEffect(() => {
    if (rerun === undefined) return;
    setRerun(undefined);
    if (task.revision === rerun && !busy) onRun();
  }, [rerun, task.revision]);
  function edit(patch: Partial<Task>, check = false) {
    if (busy) return;
    saveUndo();
    onEdit(patch);
    if (check) setRerun((task.revision ?? 0) + 1);
  }
  function option(patch: Record<string, string>, check = false) {
    if (check) edit({ options: { ...options, ...patch } }, true);
    else if (!busy) onEdit({ options: { ...options, ...patch } });
  }
  function focusEditor(side: Side, view: EditorView | null | undefined) {
    if (!view || !focus || focus.side !== side || !editing || !view.dom.getClientRects().length) return;
    const line = focus.line;
    if (line != null) {
      const position = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: position.from, head: position.to }, scrollIntoView: true });
    }
    view.focus();
    view.dom.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setFocus(undefined);
  }
  useLayoutEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => focusEditor(focus.side, editors.current[focus.side]));
    return () => cancelAnimationFrame(frame);
  }, [editing, focus]);
  const errorSide = spec.second && /^右表/.test(task.error) ? 'target' : 'input';
  const errorLine = Number(/第\s*(\d+)\s*行/.exec(task.error)?.[1]);
  function editSource(side: Side = 'input', line?: number) {
    // Return to the file or record that opened the editor. The dock and
    // toolbar switch documents, so they should reveal the result itself.
    const opener = document.activeElement;
    setReturnTo(
      opener instanceof HTMLElement && !opener.closest('.rp-shortcuts, .rp-commands') && !source.current?.contains(opener)
        ? opener
        : undefined,
    );
    setFull('');
    setEditing(true);
    setFocus({ side, line });
  }
  function showResults() {
    if (!ready) {
      onRun();
      return;
    }
    setEditing(false);
    setFull('');
    setRaw(false);
    requestAnimationFrame(() => resultFocus(true));
  }
  function importFile(side: Side = 'input') {
    (side === 'input' ? inputFile : targetFile).current?.click();
  }
  function swap() {
    const reversed = {
      ...options,
      target: input,
      targetFileName: task.fileName ?? '',
      targetEncoding: task.encoding ?? '',
    };
    if (ready && spec.sources) swapped.current = reversed;
    edit(
      {
        input: options.target || '',
        fileName: options.targetFileName || undefined,
        encoding: options.targetEncoding || undefined,
        options: reversed,
      },
      ready,
    );
  }
  function drop(e: React.DragEvent, side: Side) {
    const files = e.dataTransfer.files;
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    setEditing(true);
    void load(files, side === 'target');
  }
  function editor(side: Side) {
    const right = side === 'target';
    const label = spec.sources?.[right ? 1 : 0] ?? (right ? spec.second : spec.inputLabel);
    const value = right ? options.target || '' : input;
    const lines = Math.min(20, value.split('\n', 20).length);
    return (
      <section
        hidden={!!full && full !== side}
        className={'report-card rp-editor ' + side + '-card'}
        onDragOver={(e) => e.preventDefault()}
        onDropCapture={(e) => drop(e, side)}
      >
        <header className="rp-line">
          <h2>{label}</h2>
          {spec.sources && <DocumentName label={label || (right ? '右侧' : '左侧')} name={inputLabel(task, right)} encoding={right ? options.targetEncoding : task.encoding} />}
          <div className="rp-line rp-end">
            {right && (
              <>
                <button className="text-button" disabled={busy} onClick={() => importFile('target')}>
                  <FileUp size={14} />
                  导入{label}
                </button>
                <button
                  className="icon-button"
                  aria-label={'清空' + label}
                  disabled={busy}
                  onClick={() => edit({ options: { ...options, target: '', targetFileName: '', targetEncoding: '' } })}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
            <button className="text-button" aria-pressed={full === side} onClick={() => setFull(full === side ? '' : side)}>
              {full === side ? '还原' : '放大'}
            </button>
          </div>
        </header>
        <div className="editor-body" style={{ '--rp-lines': lines } as React.CSSProperties}>
          <CodeEditor
            value={value}
            language={id === 'openapi-diff' ? (/^\s*\{/.test(value) ? 'json' : 'yaml') : language}
            label={right ? label : '输入内容'}
            readOnly={busy}
            tabSize={props.tabSize}
            wrap={props.wrap}
            placeholder={'粘贴' + label + '或拖入文件'}
            onReady={(view) => {
              editors.current[side] = view;
              if (view && focus?.side === side) requestAnimationFrame(() => focusEditor(side, view));
            }}
            onChange={(text) => (right ? option({ target: text }) : onEdit({ input: text }))}
          />
        </div>
        <footer>{value.length.toLocaleString()} 字符</footer>
      </section>
    );
  }
  function header(settings?: ReactNode, form?: (editor: ReactNode, actions: ReactNode) => ReactNode) {
    const actions = (
      <div className="rp-line rp-end">
        {task.status !== 'idle' && status}
        {editing && ready && (
          <button className="secondary-button" onClick={showResults}>
            返回{spec.outputLabel}
          </button>
        )}
        {run}
      </div>
    );
    const editors = (
      <div className="rp-editors" data-full={!!full} ref={source} hidden={!editing && !form}>
        {editor('input')}
        {spec.second && editor('target')}
      </div>
    );
    return (
      <>
        {!form && (
          <div className="rp-line rp-settings">
            {settings}
            {spec.second && (
              <button className="text-button" disabled={busy} onClick={swap}>
                <ArrowLeftRight size={14} />
                {swapText[id] || '交换两份文本'}
              </button>
            )}
            {actions}
          </div>
        )}
        {task.error && (
          <div className="task-error" role="alert">
            {task.error}
            {errorLine > 0 && (!spec.second || /^[左右]表/.test(task.error)) && (
              <button type="button" onClick={() => editSource(errorSide, errorLine)}>
                定位{errorSide === 'target' ? '右表' : spec.second ? '左表' : '原文'}第 {errorLine} 行
              </button>
            )}
            <button type="button" onClick={onRun}>
              重试
            </button>
          </div>
        )}
        {(task.status === 'stale' || (!ready && !busy && !!task.output)) && (
          <div className="rp-line stale-banner">
            {task.output ? '上次结果' + (task.outputOrigin ? ' · ' + task.outputOrigin : '') : '输入或配置已更改'}，请重新{spec.action}。
            {!editing && (
              <button className="text-button" onClick={() => editSource()}>
                检查原文
              </button>
            )}
            {!!task.output && (
              <button className="text-button" onClick={() => setRaw(!raw)}>
                {raw ? '收起' : '上次结果'}
              </button>
            )}
          </div>
        )}
        {form ? form(editors, actions) : editors}
        {raw && task.output && (
          <div className="report-card rp-raw" ref={rawResult} tabIndex={-1}>
            <header className="rp-line">
              <h2>{ready ? '结果原文' : '上次结果 · 待更新'}</h2>
              <button
                className="text-button rp-end"
                onClick={() => {
                  setRaw(false);
                  setFull('');
                  lastOpener.current?.focus();
                }}
              >
                收起原文
              </button>
            </header>
            <ResultSelection onCopy={props.copy}>
              <div className="editor-body">
                <CodeEditor
                  label="处理结果"
                  value={task.output}
                  language={spec.ext === 'md' ? 'markdown' : /^\s*[[{]/.test(task.output) ? 'json' : 'text'}
                  readOnly
                  wrap={props.wrap}
                  tabSize={props.tabSize}
                />
              </div>
            </ResultSelection>
          </div>
        )}
      </>
    );
  }

  const context: ReportContextValue = {
    task,
    ready,
    narrow,
    disabled: busy,
    report: ready ? task.output : '',
    header,
    editing,
    onRun,
    editSource,
    importFile,
    edit,
    option,
    asCsv: props.asCsv,
    copy: props.copy,
    download: props.download,
    save: props.save,
    resultLabel: spec.outputLabel,
    exportLabel: exportNames[id] ?? '导出报告',
  };
  const Report = reports[id as keyof typeof reports];
  return (
    <ReportContext.Provider value={context}>
      <div
        ref={root}
        className="text-workbench report-desk"
        data-tool={id}
        data-compact={narrow || undefined}
        data-full={full || undefined}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && full && !e.defaultPrevented) {
            e.stopPropagation();
            setFull('');
          }
        }}
      >
        <div className="rp-scroll">
          <input
            hidden
            type="file"
            aria-label="选择输入文件"
            ref={inputFile}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setEditing(true);
                void load(file);
              }
              e.target.value = '';
            }}
          />
          {spec.second && (
            <input
              hidden
              type="file"
              aria-label="选择右侧文件"
              ref={targetFile}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setEditing(true);
                  void load(file, true);
                }
                e.target.value = '';
              }}
            />
          )}
          <div className="rp-line rp-commands">
            <ActionPopover
              className="rp-input-menu"
              label="输入"
              triggerClassName="text-button"
              trigger={
                <>
                  输入
                  <ChevronDown size={14} />
                </>
              }
            >
              {props.inputActions}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  props.onSample();
                  setEditing(true);
                }}
              >
                <FlaskConical size={15} />
                填入示例
              </button>
              <button type="button" aria-pressed={props.wrap} onClick={props.toggleWrap}>
                自动换行{props.wrap ? ' · 已开启' : ''}
              </button>
            </ActionPopover>
            <button className="text-button" onClick={() => editSource()}>
              <PencilLine size={14} />
              {editing ? spec.inputLabel : '编辑原文'}
            </button>
            {spec.second && !spec.sources && (
              <button className="text-button" onClick={() => importFile('target')} disabled={busy}>
                <FileUp size={14} />
                导入{spec.second}
              </button>
            )}
            {!input && !ready && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  props.onSample();
                  setEditing(true);
                }}
              >
                填入示例
              </button>
            )}
            {undo && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  if (ready && spec.sources && swapped.current === task.options) setRerun((task.revision ?? 0) + 1);
                  else setEditing(true);
                  swapped.current = undefined;
                  undo();
                }}
              >
                <Undo2 size={14} />
                撤销
              </button>
            )}
            <div className="rp-line rp-end">
              {ready && (
                <>
                  <button
                    className="text-button"
                    aria-expanded={raw}
                    onClick={(e) => {
                      lastOpener.current = e.currentTarget;
                      setRaw(!raw);
                      if (!raw) requestAnimationFrame(() => rawResult.current?.focus());
                    }}
                  >
                    结果原文
                  </button>
                  {props.resultActions}
                </>
              )}
              <ToolRecipes input={input} />
              {props.headingActions}
              <ActionPopover className="rp-help" label="使用提示与边界" triggerClassName="text-button" trigger="帮助" keepOpen>
                <p>{props.hint}</p>
                <p>{spec.description}</p>
                <p>最多输入 2,000,000 字符，10 秒超时。编辑器中按 Esc 再按 Tab 离开。</p>
              </ActionPopover>
            </div>
          </div>
          {!spec.sources && (inputLabel(task) || inputLabel(task, true)) && (
            <div className="rp-line rp-files" role="status">
              <DocumentName label={spec.inputLabel} name={inputLabel(task)} encoding={task.encoding} />
              {spec.second && (
                <DocumentName label={spec.second} name={inputLabel(task, true)} encoding={options.targetEncoding} />
              )}
            </div>
          )}
          {Report && <Report />}
        </div>
        {narrow && (
          <nav className="rp-shortcuts" aria-label="当前任务快捷操作">
            <button onClick={() => editSource()}>输入</button>
            {spec.second && <button onClick={() => editSource('target')}>对照</button>}
            {task.status === 'running' ? (
              <button type="button" onClick={props.onCancel}>
                取消处理
              </button>
            ) : (
              <button onClick={showResults} disabled={busy}>
                {ready ? spec.outputLabel : spec.action}
              </button>
            )}
          </nav>
        )}
      </div>
    </ReportContext.Provider>
  );
}
