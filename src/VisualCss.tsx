import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import CodeEditor from './CodeEditor';
import { MotionButton } from './Motion';
import { copyText } from './motion-primitives';
import type { Notify } from './ToastStack';
import './analysis/reports.css';
import './visual-workbench.css';

export function CopyCss({ css, onNotice, label = '复制 CSS' }: { css: string; onNotice: Notify; label?: string }) {
  return (
    <MotionButton
      className="run-button visual-copy"
      variant="copy"
      aria-label={label}
      disabled={!css}
      onClick={async () => {
        try {
          await copyText(css);
        } catch {
          onNotice('复制失败，请选择代码手动复制。', 'error');
        }
      }}
    >
      <Copy size={15} />
      {label}
    </MotionButton>
  );
}

export function VisualCss({
  css,
  label,
  line,
  children,
}: {
  css: string;
  label: string;
  line?: number;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="report-card visual-preview visual-source">
      <header className="rp-line">
        <h2>
          <button className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            {label}
          </button>
        </h2>
        <span className="rp-end">{css.split('\n').length} 行</span>
      </header>
      {open && (
        <>
          <div className="visual-editor">
            <CodeEditor label="CSS 代码" value={css} language="css" readOnly wrap highlightLine={line} />
          </div>
          {children}
        </>
      )}
    </section>
  );
}
