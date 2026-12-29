import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { GridPreview } from '../analysis/Charts';
import { previewGrid, type GridCell } from '../analysis/grid-preview';
import { grid } from '../analysis/visual';
import { TextInput } from '../TextControl';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { normalized } from './type-links';
import { lineIndex } from './source-range';
import './grid-documents.css';

export default function GridDocuments() {
  const { task, busy, ready, option, edit, onEdit, focusDocument, maximized, copy, onRun, invalidDraft } = useDocuments();
  const { input, options: o } = task;
  const [guides, toggle] = useState(true);
  const [editing, expand] = useState(false);
  const [selection, select] = useState<GridCell>();
  const opener = useRef<HTMLButtonElement>(null);
  const source = useMemo(() => normalized(input), [input]);
  const lines = useMemo(() => lineIndex(source), [source]);
  const preview = useMemo(() => previewGrid(source, o), [source, o]);
  const model = preview.model;
  const current =
    model?.areas.find(
      (cell) => cell.name === selection?.name && (cell.name !== '.' || selection.from === cell.from),
    ) ??
    model?.areas.find((cell) => cell.name !== '.') ??
    model?.areas[0];
  // A new mark also asks CodeMirror to reveal its line. Keep the mark
  // stable when focus moves from the input to CSS in the stacked view.
  const sourceMarks = useMemo(
    () => {
      const cell = preview.issue ?? current;
      return cell && cell.to > cell.from ? [{ from: cell.from, to: cell.to, active: true }] : undefined;
    },
    [current, preview.issue],
  );
  const css = useMemo(() => {
    if (ready) return task.output;
    if (!model || model.more) return '';
    return grid(source, o);
  }, [source, o, model, ready, task.output]);
  const show = editing || !model;
  // Return to the board after generating from the toolbar. Never collapse while typing.
  useEffect(() => {
    if (ready && !document.activeElement?.closest('.input-card, .grid-gap, .grid-ratios')) expand(false);
  }, [ready]);
  const sourcePoint = preview.issue?.from ?? current?.from ?? 0;
  function locate() {
    expand(true);
    focusDocument('input', sourcePoint);
  }
  function collapse() {
    expand(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  function addRow() {
    const columns = model?.tracks.length ?? o.tracks.trim().split(/\s+/, 500).length;
    const next =
      input.trimEnd() +
      (input.trim() ? (input.includes('\r\n') ? '\r\n' : '\n') : '') +
      Array(columns).fill('.').join(' ');
    edit({ input: next });
    expand(true);
    focusDocument('input', normalized(next).lastIndexOf('\n') + 1);
  }
  const note = current && (
    <div className="rp-line grid-note">
      <strong>{current.name === '.' ? '空位' : current.name}</strong>
      <span>
        第 {current.row} 行 · 第 {current.column} 列
      </span>
      {current.width > 1 && <span>跨 {current.width} 列</span>}
      {current.height > 1 && <span>跨 {current.height} 行</span>}
      <button className="text-button rp-end" type="button" onClick={locate}>
        返回原文
      </button>
    </div>
  );
  return (
    <DocumentFrame
      allowLayout
      inputLabel="编辑区域"
      outputLabel={ready ? '查看 CSS' : '生成网格 CSS'}
      hidePrevious
      onShow={(side) => {
        expand(side === 'input');
      }}
      settings={
        <>
          <label className="grid-gap">
            间距
            <TextInput
              aria-label="间距 px"
              type="number"
              min={0}
              value={o.gap}
              disabled={busy}
              onChange={(e) => option({ gap: e.target.value })}
            />
            px
          </label>
          <label>
            <input type="checkbox" checked={guides} onChange={(e) => toggle(e.target.checked)} />
            显示辅助线
          </label>
          <button
            type="button"
            ref={opener}
            className="text-button"
            aria-expanded={show}
            disabled={busy}
            onClick={() => (editing && model ? collapse() : locate())}
          >
            {editing && model ? '收起原文' : '编辑区域'}
          </button>
          <button type="button" disabled={busy} className="text-button" onClick={addRow}>
            <Plus size={15} />
            添加空行
          </button>
        </>
      }
      extra={
        show ? (
          <label>
            列宽比例
            <TextInput
              aria-label="列宽比例（空格分隔）"
              className="grid-ratios"
              value={o.tracks}
              disabled={busy}
              onChange={(e) => option({ tracks: e.target.value })}
            />
          </label>
        ) : undefined
      }
    >
      <DocumentCode
        side="input"
        title="具名网格区域"
        language="text"
        preserveLineEndings
        hidden={!show && maximized !== 'input'}
        placeholder="每行一组区域名，空格分隔，以 . 表示空位"
        subtitle={<span>名称用空格分隔，空位用 .</span>}
        highlight={preview.issue?.line ?? (current && lines.line(current.from))}
        marks={sourceMarks}
        onCursor={(from) => {
          const match = model?.areas.find((area) => area.from <= from && from <= area.to);
          if (match) select(match);
        }}
        onChange={(input) => {
          expand(true);
          onEdit({ input });
        }}
      />
      <DocumentPair className="grid-documents" minWidth={900}>
        <section className="report-card grid-board" hidden={!!maximized}>
          <header className="rp-line">
            <h2>网格区域</h2>
            {model && (
              <span>
                {model.rows.length} 行 × {model.tracks.length} 列 · 间距 {o.gap || 0}px
              </span>
            )}
          </header>
          {preview.issue && <button className="text-button" onClick={locate}>定位到第 {preview.issue.line} 行</button>}
          <GridPreview
            input={source}
            options={o}
            preview={preview}
            busy={busy}
            guides={guides}
            selection={current?.from}
            change={(tracks, commit) => option({ tracks }, commit)}
            onSelectArea={(_, __, cell) => select(cell)}
          />
        </section>
        <DocumentCode
          side="output"
          title="CSS"
          language="css"
          copyLabel="复制 CSS"
          value={css}
          placeholder="输入有效区域和列宽比例后预览 CSS"
          subtitle={!ready && css ? <span>实时预览</span> : undefined}
          hideTools={!ready}
          actions={!ready && css ? (
            <button type="button" className="text-button" disabled={busy || invalidDraft} onClick={() => {
              // This preview uses the same complete grid as the worker. Truncated previews never reach this action.
              onRun();
              void copy(css, '已复制当前网格 CSS');
            }}>更新并复制 CSS</button>
          ) : undefined}
          highlight={current?.line}
          footer={note}
          onCursor={(_, __, line) => {
            const cell = model?.areas.find((cell) => cell.line === line);
            if (cell) select(cell);
          }}
        />
      </DocumentPair>
    </DocumentFrame>
  );
}
