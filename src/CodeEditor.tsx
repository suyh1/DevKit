import { TextArea } from './TextControl';
import { Component, lazy, Suspense, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import Skeleton from './Skeleton';

export type EditorLanguage = 'json' | 'javascript' | 'typescript' | 'html' | 'xml' | 'java' | 'css' | 'yaml' | 'toml' | 'properties' | 'shell' | 'sql' | 'nginx' | 'markdown' | 'diff' | 'text';
export type CodeEditorProps = {
  dialect?:string;
  annotations?: import('./editor-annotations').SourceAnnotation[];
  diagnosticLines?: number[];
  preserveLineEndings?: boolean;
  unit?: 'percent' | 'unicode' | 'entity';
  separatorLine?: number;
  highlightLine?: number;
  marks?: {from:number;to:number;active?:boolean;empty?:boolean}[];
  highlightEnd?: number;
  /** Offsets within the selected lines, normalized to LF. */
  highlightCells?: { from: number; to: number }[];
  onCursor?: (from: number, to: number, line: number) => void;
  onReady?: (view: import('@codemirror/view').EditorView | null) => void; value: string; onChange?: (value: string) => void; label: string; language?: EditorLanguage; readOnly?: boolean; wrap?: boolean; placeholder?: string; tabSize?: number };
const Editor = lazy(() => import('./CodeEditorView'));
class EditorRecovery extends Component<{ children: ReactNode; editor: CodeEditorProps }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const { editor } = this.props;
    return <div className="editor-recovery"><p role="status">代码编辑器加载失败，已切换为纯文本模式。</p><TextArea embedded aria-label={editor.label} value={editor.value} readOnly={editor.readOnly} onChange={event => editor.onChange?.(event.target.value)} spellCheck={false} /></div>;
  }
}
function EditorPlaceholder({ show, onShow }: { show: boolean; onShow: (show: boolean) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onShow(true), 150);
    return () => window.clearTimeout(timer);
  }, [onShow]);
  return show ? <Skeleton /> : null;
}

export default function CodeEditor(props: CodeEditorProps) {
  const [showSkeleton, setShowSkeleton] = useState(false);
  return <div className="motion-editor-stage" data-waited={showSkeleton}>
    <EditorRecovery editor={props}>
      <Suspense fallback={<EditorPlaceholder show={showSkeleton} onShow={setShowSkeleton} />}>
        <Editor {...props} />
      </Suspense>
    </EditorRecovery>
  </div>;
}
