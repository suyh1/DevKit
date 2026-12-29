import { toolClient } from '../tool-clients';
import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Columns2, FlaskConical, Rows2, Undo2 } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import ToolRecipes from '../ToolRecipes';
import { editorSplit } from '../tool-layout';
import { useContentWidth } from '../surface-layout';
import { useDocuments, type DocumentRole } from './document-context';

export function DocumentFrame({
  children,
  settings,
  keepSettingsInFocus = false,
  inputExtra,
  commands,
  sidePanel,
  extra,
  footer,
  description,
  accept,
  second,
  secondFileLabel,
  secondAccept = '.json,.txt',
  outputLabel,
  inputLabel = '原文',
  help,
  onShow,
  hidePrevious = false,
  undoInMenu = false,
  showRouting = true,
  allowLayout = false,
  runFirst = false,
  inlineRun = false,
  inlineSample = false,
  inlineError = false,
  recipes = true,
  problem,
}: {
  children: ReactNode;
  settings?: ReactNode;
  keepSettingsInFocus?: boolean;
  inputExtra?: ReactNode;
  commands?: ReactNode;
  sidePanel?: ReactNode;
  extra?: ReactNode;
  footer?: ReactNode;
  description?: ReactNode;
  accept?: string;
  second?: string;
  secondFileLabel?: string;
  secondAccept?: string;
  outputLabel: string;
  inputLabel?: string;
  help?: ReactNode;
  onShow?: (side: DocumentRole) => boolean | void;
  hidePrevious?: boolean;
  undoInMenu?: boolean;
  showRouting?: boolean;
  allowLayout?: boolean;
  runFirst?: boolean;
  inlineRun?: boolean;
  inlineSample?: boolean;
  inlineError?: boolean;
  recipes?: boolean;
  problem?: ReactNode;
}) {
  const {
    task,
    inputFile,
    targetFile,
    invalidDraft,
    onRun,
    onCancel,
    onSample,
    busy,
    load,
    undo,
    inputActions,
    headingActions,
    wrap,
    toggleWrap,
    ready,
    resultActions,
    layout,
    setLayout,
    hint,
    toolDescription,
    status,
    run,
    focusDocument,
    maximized,
    errorOffset,
  } = useDocuments();
  const active = task.status === 'running';
  function show(role: DocumentRole) {
    if (!onShow?.(role)) focusDocument(role);
  }
  function fileInput(other: boolean) {
    return (
      <input
        hidden
        type="file"
        aria-label={other ? secondFileLabel ?? '选择右侧文件' : '选择输入文件'}
        ref={other ? targetFile : inputFile}
        accept={other ? secondAccept : accept}
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onShow?.(other ? 'target' : 'input');
            void load(file, other);
          }
          e.target.value = '';
        }}
      />
    );
  }
  const inputMenu = (
    <ActionPopover
      className="rp-input-menu"
      triggerClassName="text-button"
      label="输入"
      trigger={
        <>
          输入
          <ChevronDown size={14} />
        </>
      }
    >
      {inputActions}
      <button type="button" disabled={busy} onClick={onSample}>
        <FlaskConical size={14} />
        填入示例
      </button>
      {inputExtra}
      {undoInMenu && undo && (
        <button type="button" disabled={busy} onClick={undo}>
          <Undo2 size={14} />
          撤销
        </button>
      )}
      <button type="button" aria-pressed={wrap} onClick={toggleWrap}>
        自动换行{wrap ? ' · 已开启' : ''}
      </button>
    </ActionPopover>
  );
  const execute = (
    <div className="rp-line doc-run">
      {task.status !== 'idle' && status}
      {run}
    </div>
  );
  return (
    <>
      {!maximized && sidePanel}
      <div className="rp-scroll tool-document">
        {fileInput(false)}
        {second && fileInput(true)}
        {!sidePanel && <div className="rp-line rp-commands" hidden={!!maximized}>
          {!maximized && inputMenu}
          {!inlineSample && !task.input && !task.fileName && (
            <button className="text-button" disabled={busy} onClick={onSample}>
              填入示例
            </button>
          )}
          {!undoInMenu && undo && (
            <button type="button" className="text-button" disabled={busy} onClick={undo}>
              <Undo2 size={14} />
              撤销
            </button>
          )}
          {commands}
          <div className="rp-line rp-end">
            {allowLayout && ready && (
              <button
                type="button"
                className="text-button"
                onClick={() => setLayout(layout === 'stack' ? 'split' : 'stack')}
              >
                {layout === 'stack' ? (
                  <>
                    <Columns2 size={14} />
                    左右布局
                  </>
                ) : (
                  <>
                    <Rows2 size={14} />
                    上下布局
                  </>
                )}
              </button>
            )}
            {ready && showRouting && resultActions}
            {recipes && <ToolRecipes input={task.input} />}
            {headingActions}
            <ActionPopover
              className="rp-help"
              triggerClassName="text-button"
              label="使用提示与边界"
              trigger="帮助"
              keepOpen
            >
              {help || <p>{hint}</p>}
              {toolDescription && toolDescription !== hint && <p>{toolDescription}</p>}
              <p>编辑器最多输入 {Math.min(toolClient(task.toolId)?.inputLimit ?? 2_000_000, 2_000_000).toLocaleString('en-US')} 字符。导入文本文件最多 8 MB。</p>
              <p>查找用 Ctrl / ⌘ F，按 Esc 再按 Tab 离开编辑器。可用 Ctrl / ⌘ Enter 执行。</p>
            </ActionPopover>
          </div>
        </div>}
        {maximized && !sidePanel && !keepSettingsInFocus && (
          <div className="rp-line doc-focused-actions">
            {maximized === 'input' && inputMenu}
            {maximized === 'input' && !inlineRun && <div className="rp-end">{execute}</div>}
            {maximized === 'output' && ready && showRouting && <div className="rp-line rp-end">{resultActions}</div>}
          </div>
        )}
        <div className="rp-line rp-settings doc-settings" hidden={!!maximized && !keepSettingsInFocus}>
          {maximized === 'input' && keepSettingsInFocus && inputMenu}
          {settings}
          {runFirst && execute}
          <div className="rp-line rp-end">
            {extra}
            {maximized === 'output' && keepSettingsInFocus && ready && showRouting && resultActions}
            {!inlineRun && !runFirst && execute}
          </div>
        </div>
        {description}
        {(task.status === 'stale' || (!ready && !busy && !!task.output)) && !hidePrevious && (
          <div className="rp-line stale-banner">{task.output ? '上次结果' + (task.outputOrigin ? ' · ' + task.outputOrigin : '') : '输入或配置已更改'}，请重新处理。</div>
        )}
        {task.error && !inlineError && (
          <div className="task-error" role="alert">
            <span className="sr-only">本次处理失败。</span>
            <span>{task.error}</span>
            {problem}
            {errorOffset != null && (
              <button
                type="button"
                onClick={() => {
                  onShow?.('input');
                  focusDocument('input', errorOffset);
                }}
              >
                定位到原文
              </button>
            )}
            {!inlineRun && <button type="button" disabled={busy||invalidDraft} onClick={onRun}>
              重试
            </button>}
          </div>
        )}
        {children}
      </div>
      <nav className="rp-shortcuts" aria-label="当前文档快捷操作" hidden={!!maximized && !keepSettingsInFocus}>
        {footer ?? (
          <>
            <button type="button" onClick={() => show('input')}>
              {inputLabel}
            </button>
            {second && (
              <button type="button" onClick={() => show('target')}>
                {second}
              </button>
            )}
            {active ? (
              <button type="button" onClick={onCancel}>
                取消处理
              </button>
            ) : (
              <button type="button" disabled={busy||invalidDraft} onClick={() => (ready ? show('output') : onRun())}>
                {outputLabel}
              </button>
            )}
          </>
        )}
      </nav>
    </>
  );
}

export function DocumentPair({
  children,
  single = false,
  initialRatio = 50,
  minWidth = 760,
  className = '',
}: {
  children: ReactNode;
  single?: boolean;
  initialRatio?: number;
  minWidth?: number;
  className?: string;
}) {
  const { layout, maximized } = useDocuments();
  const host = useRef<HTMLDivElement>(null);
  const width = useContentWidth(host);
  const [manualRatio, setRatio] = useState<number>();
  const ratio = manualRatio ?? initialRatio;
  const divider = editorSplit(width, ratio);
  const split = width >= minWidth && !single && !maximized && layout !== 'stack';
  function change(n: number) {
    setRatio(Math.min(divider.maximum, Math.max(divider.minimum, n)));
  }
  return (
    <div
      className={'doc-pair ' + className}
      ref={host}
      data-split={split}
      style={{ '--doc-ratio': (divider.available ? divider.ratio : 50) + '%' } as React.CSSProperties}
    >
      {children}
      {split && divider.available && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="调整输入与结果宽度"
          aria-orientation="vertical"
          aria-valuenow={Math.round(divider.ratio)}
          aria-valuemin={divider.minimum}
          aria-valuemax={divider.maximum}
          className="doc-divider"
          title="拖动调整宽度，双击重置"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              change(divider.ratio + (e.key === 'ArrowLeft' ? -2 : 2));
            }
            if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              change(e.key === 'Home' ? 0 : 100);
            }
          }}
          onDoubleClick={() => setRatio(undefined)}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!host.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const bounds = host.current.getBoundingClientRect();
            change(((e.clientX - bounds.left) * 100) / bounds.width);
          }}
          onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
        />
      )}
    </div>
  );
}
