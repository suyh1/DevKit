import { inputLabel } from '../task-input';
import { useEffect, useState, type ReactNode } from 'react';
import { Copy, FileUp, Maximize2, Minimize2 } from 'lucide-react';
import type { EditorView } from '@codemirror/view';
import CodeEditor, { type CodeEditorProps, type EditorLanguage } from '../CodeEditor';
import ResultSelection from '../ResultSelection';
import { useDocuments, type DocumentRole } from './document-context';

export default function DocumentCode({
  side,
  title,
  language,
  unit,
  actions,
  children,
  footer,
  hidden,
  highlight,
  separatorLine,
  highlightEnd,
  highlightCells,
  marks,
  preserveLineEndings,
  diagnosticLines,
  annotations,
  regionName,
  copyLabel = '复制全文',
  onCursor,
  onReady,
  label,
  placeholder,
  heading,
  hideTools = false,
  body,
  subtitle,
  value: text,
  onChange,
  readOnly,
  extraClass = '',
}: {
  side: DocumentRole;
  title: ReactNode;
  language?: EditorLanguage;
  unit?: CodeEditorProps['unit'];
  actions?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  hidden?: boolean;
  separatorLine?: number;
  highlight?: number;
  highlightEnd?: number;
  highlightCells?: CodeEditorProps['highlightCells'];
  annotations?: CodeEditorProps['annotations'];
  diagnosticLines?: CodeEditorProps['diagnosticLines'];
  preserveLineEndings?: CodeEditorProps['preserveLineEndings'];
  marks?: CodeEditorProps['marks'];
  regionName?: string;
  copyLabel?: string;
  onCursor?: (from: number, to: number, line: number) => void;
  onReady?: (view: EditorView | null) => void;
  label?: string;
  placeholder?: string;
  heading?: ReactNode;
  hideTools?: boolean;
  body?: ReactNode;
  subtitle?: ReactNode;
  value?: string;
  onChange?: (s: string) => void;
  readOnly?: boolean;
  extraClass?: string;
}) {
  const { task, attach, inputFile, targetFile, busy, load, onEdit, maximized, maximize, copy, wrap, tabSize, ready } =
    useDocuments();
  const { options } = task;
  const output = side === 'output',
    right = side === 'target';
  const full = maximized === side;
  const value = text ?? (output ? task.output : right ? (options.target ?? '') : task.input);
  const file = output ? '' : inputLabel(task, right);
  const encoding = right ? options.targetEncoding : output ? '' : task.encoding;
  const isHidden = hidden || (!!maximized && !full);
  const input = right ? targetFile : inputFile;
  const editor = body ?? (
    <EditorBody
      hidden={isHidden}
      dialect={language==='sql'?options.dialect:undefined}
      label={label ?? (output ? '处理结果' : right ? '对照内容' : '输入内容')}
      language={language}
      unit={unit}
      value={value}
      placeholder={placeholder}
      wrap={wrap}
      tabSize={tabSize}
      onCursor={onCursor}
      separatorLine={separatorLine}
      highlightLine={highlight}
      highlightEnd={highlightEnd}
      highlightCells={highlightCells}
      annotations={annotations}
      diagnosticLines={diagnosticLines}
      preserveLineEndings={preserveLineEndings}
      marks={marks}
      onReady={(current) => {
        attach(side, current);
        onReady?.(current);
      }}
      readOnly={readOnly ?? (output || busy)}
      onChange={
        onChange ?? (output ? undefined : (s) => onEdit(right ? { options: { ...options, target: s } } : { input: s }))
      }
    />
  );
  return (
    <section
      className={'report-card doc-code ' + side + '-card ' + extraClass}
      tabIndex={-1}
      hidden={isHidden}
      aria-busy={busy}
      data-expanded={full}
      onDragOver={(e) => {
        if (!output) e.preventDefault();
      }}
      // Intercept files before CodeMirror inserts unvalidated bytes at the caret.
      // Ordinary text drags still use the editor's native handling.
      onDropCapture={(e) => {
        if (output) return;
        const files = e.dataTransfer.files;
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void load(files, right);
      }}
    >
      <header className="rp-line">
        <h2>{title}</h2>
        {subtitle}
        {file && (
          <details className="doc-filename">
            <summary title={file}>{file}</summary>
            <p>
              {file} · {encoding || '文本'}
            </p>
          </details>
        )}
        <div className="rp-line rp-end">
          {actions}
          {!hideTools &&
            (!output ? (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                aria-label={right ? '导入右侧文件' : '打开文件'}
                onClick={() => input.current?.click()}
              >
                <FileUp size={14} />
                {right
                  ? task.toolId === 'repro-anonymize'
                    ? '导入字典'
                    : task.toolId === 'json-schema'
                      ? '读取定义'
                      : '打开对照文件'
                  : '打开文件'}
              </button>
            ) : (
              <button type="button" className="text-button" data-copy-document={side} disabled={!ready} onClick={() => copy(value)}>
                <Copy size={14} />
                {copyLabel}
              </button>
            ))}
          <button
            type="button"
            className="icon-button"
            aria-label={(full ? '还原' : '最大化') + (regionName ?? (right ? '对照区' : output ? '结果区' : '输入区'))}
            data-maximize-side={side}
            onClick={() => maximize(side)}
          >
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </header>
      {heading}
      {output ? <ResultSelection onCopy={copy}>{editor}</ResultSelection> : editor}
      {children}
      <footer className="rp-line">
        {footer ?? (
          <span>
            {value ? value.split('\n').length : 0} 行 · {value.length.toLocaleString()} 字符
          </span>
        )}
        {encoding && <span className="rp-end">{encoding}</span>}
      </footer>
    </section>
  );
}

export function EditorBody({
  hidden: isHidden,
  className = 'editor-body',
  ...props
}: CodeEditorProps & { hidden?: boolean; className?: string }) {
  const { value, wrap, tabSize, onReady } = props;
  const [element, setElement] = useState<EditorView | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!element || isHidden) return;
    const { dom, contentDOM, scrollDOM } = element;
    let frame = 0;
    function measure() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!dom.isConnected || !dom.getClientRects().length) return;
        const last = element!.lineBlockAt(element!.state.doc.length);
        const padding = element!.documentPadding;
        const panel = Array.from(dom.querySelectorAll<HTMLElement>('.cm-panels')).reduce(
          (sum, node) => sum + node.offsetHeight,
          0,
        );
        setHeight(Math.ceil(last.bottom + padding.top + padding.bottom + panel + 3));
      });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(contentDOM);
    observer.observe(scrollDOM);
    const panels = new MutationObserver(measure);
    panels.observe(dom, { childList: true });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      panels.disconnect();
    };
  }, [element, isHidden, value, wrap, tabSize]);
  return (
    <div
      className={className}
      style={
        {
          '--code-height': (height || Math.min(500, 38 + value.split('\n', 22).length * 23)) + 'px',
        } as React.CSSProperties
      }
    >
      <CodeEditor
        {...props}
        onReady={(current) => {
          setElement(current);
          onReady?.(current);
        }}
      />
    </div>
  );
}
