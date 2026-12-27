import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Copy, PencilLine, Plus } from 'lucide-react';
import { cssBasis, cssUnits, dimensionRows, equation, inverseDimensions } from '../css-units';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import DocumentRail, { useDocumentRail } from './DocumentRail';
import { useDocuments } from './document-context';
import ClampDialog, { useClamp } from './ClampDialog';
import { normalized } from './type-links';
import './unit-documents.css';

const units = ['px', 'rem', 'em', 'vw'];
function convert(input: string, options: Record<string, string>) {
  try {
    return cssUnits(input, options);
  } catch {
    return '';
  }
}

export default function UnitDocuments() {
  const {
    task,
    ready,
    busy,
    edit,
    option,
    onEdit,
    saveUndo,
    copy,
    focusDocument,
    maximized,
    width,
    narrow,
    onRun,
    onNotice,
  } = useDocuments();
  const { input, options: o } = task;
  const modes = useRef<HTMLDivElement>(null);
  const [editing, expand] = useState(false);
  useEffect(() => {
    if (ready) expand(false);
  }, [ready]);
  const [at, select] = useState(0);
  const [draft, mark] = useState<string>();
  const clamp = useClamp(o.base, o.viewport);
  const source = useMemo(() => dimensionRows(input), [input]);
  const lines = source.lines;
  const count = lines.length;
  const pages = usePages(lines, 30, task.id, '尺寸');
  const index = at >= pages.start && at < pages.start + pages.visible.length ? at : pages.start;
  const from = o.from || 'px',
    to = o.to || 'rem';
  const active = [from, to];
  const interactive = draft === input && !!count;
  const output = useMemo(
    () => (ready ? task.output : interactive && input.length <= 64000 ? convert(input, o) : ''),
    [input, ready, o, interactive, task.output],
  );
  const results = useMemo(() => (output ? output.split('\n') : []), [output]);
  let basisProblem = '';
  try {
    cssBasis(o);
  } catch (e) {
    basisProblem = (e as Error).message;
  }
  const visible = (ready || interactive) && !basisProblem && !task.error;
  const show = editing || !visible || !!task.error;
  const rail = useDocumentRail('源值与操作', count >= 9 && width >= 1120 && !narrow);
  function reveal(offset = source.offset(index)) {
    expand(true);
    focusDocument('input', normalized(input.slice(0, offset)).length);
  }
  function swap() {
    const next = inverseDimensions(output, to);
    if (next.length > 2_000_000) {
      onNotice('交换后的源值超过 200 万字符，请分批处理。', 'error');
      return;
    }
    mark(undefined);
    edit({ input: next || input, options: { ...o, from: to, to: from } }, !!next);
  }
  function unit(key: 'from' | 'to') {
    const label = key === 'from' ? '输入单位' : '输出单位';
    return (
      <select
        title={label}
        aria-label={label}
        value={key === 'from' ? from : to}
        disabled={busy}
        onChange={(e) => {
          mark(undefined);
          option({ [key]: e.target.value }, ready);
        }}
      >
        {units.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    );
  }
  function field(key: 'base' | 'viewport', label: string) {
    return (
      <label>
        {label}
        <TextInput
          type="number"
          step="any"
          min={0}
          value={o[key]}
          aria-label={label + ' px'}
          readOnly={busy}
          onChange={(e) => {
            if (visible) mark(input);
            option({ [key]: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) {
              e.preventDefault();
              onRun();
            }
          }}
        />
        px
      </label>
    );
  }
  function close() {
    clamp.show(false);
    requestAnimationFrame(() =>
      modes.current?.querySelector<HTMLButtonElement>('button[value=unit]')?.focus({ preventScroll: true }),
    );
  }
  function update(i: number, value: string) {
    const next = source.replace(i, value, from);
    if (next.length > 2_000_000) {
      onNotice('输入不能超过 200 万字符。', 'error');
      return;
    }
    if (ready) saveUndo();
    mark(next);
    onEdit({ input: next });
  }
  function add() {
    const next = input.trimEnd() + (input.trim() ? (input.includes('\r\n') ? '\r\n' : '\n') : '');
    if (next.length > 2_000_000) return;
    edit({ input: next });
    expand(true);
    focusDocument('input', normalized(next).length);
  }
  const summary = (
    <>
      <span>
        {count.toLocaleString()} 行 · {from}
      </span>
      <button
        className="text-button"
        type="button"
        disabled={busy}
        aria-expanded={show}
        onClick={() => (show && visible ? expand(false) : reveal())}
      >
        <PencilLine size={14} />
        {show && visible ? '收起源值' : '编辑源值'}
      </button>
    </>
  );
  const settings = (
    <>
      <div ref={modes}>
        <SegmentedControl
          label="换算模式"
          value={clamp.open ? 'clamp' : 'unit'}
          options={[
            { value: 'unit', label: '单位换算' },
            { value: 'clamp', label: '响应字号 clamp()' },
          ]}
          onChange={(v) => clamp.show(v === 'clamp')}
        />
      </div>
      <div className="rp-line unit-pair">
        {unit('from')}
        <button
          type="button"
          aria-label="交换单位"
          className="icon-button"
          title={output ? '将结果作为新的源值' : '交换输入和输出单位'}
          disabled={busy}
          onClick={swap}
        >
          <ArrowRightLeft size={16} />
        </button>
        {unit('to')}
      </div>
      {active.some((n) => n === 'em' || n === 'rem') && field('base', '字体基准')}
      {active.includes('vw') && field('viewport', '视口宽度')}
    </>
  );
  const current = lines[index] && results[index];
  return (
    <DocumentFrame
      inputLabel="编辑源值"
      outputLabel={ready ? '查看尺寸' : '换算尺寸'}
      settings={settings}
      hidePrevious
      onShow={(side) => {
        if (side === 'input') {
          reveal();
          return true;
        }
      }}
      commands={rail.opener}
      sidePanel={
        rail.expanded ? (
          <DocumentRail rail={rail}>
            <section className="rp-line unit-summary">{summary}</section>
          </DocumentRail>
        ) : undefined
      }
    >
      {basisProblem && !task.error && (
        <p className="rp-warn" role="alert">
          {basisProblem}
        </p>
      )}
      <DocumentCode
        side="input"
        title="尺寸值"
        language="text"
        preserveLineEndings
        hidden={!show && maximized !== 'input'}
        highlight={count ? normalized(input.slice(0, source.offset(index))).split('\n').length : undefined}
        placeholder={'16' + from + '\n24' + from + '\n-8' + from}
        subtitle={<span>每行一个 {from} 数值</span>}
        onChange={(input) => {
          mark(undefined);
          onEdit({ input });
        }}
      />
      {visible && (
        <section tabIndex={-1} className="report-card output-card unit-sheet" hidden={!!maximized}>
          <header className="rp-line">
            <h2>尺寸换算表</h2>
            {!rail.expanded && summary}
            {!ready && <span role="status">预览 · 换算后可导出完整文件</span>}
            <div className="rp-end">{pages.pager}</div>
          </header>
          <div className="unit-scroll">
            <table aria-label="尺寸换算表">
              <thead>
                <tr>
                  <th scope="col">行</th>
                  <th scope="col">源值 · {from}</th>
                  <th scope="col">换算值 · {to}</th>
                  <th scope="col">复制</th>
                </tr>
              </thead>
              <tbody>
                {pages.visible.map((line, n) => {
                  const i = n + pages.start;
                  const raw = line.trim();
                  const value = raw.endsWith(from) ? raw.slice(0, -from.length).trimEnd() : raw;
                  const converted = results[i] ?? (line.length < 64000 ? convert(line, o) : '');
                  return (
                    <tr
                      key={i}
                      data-current={index === i}
                      onClick={() => select(i)}
                      onFocus={() => select(i)}
                    >
                      <th scope="row">{i + 1}</th>
                      <td>
                        <label>
                          <TextInput
                            aria-label={'第 ' + (i + 1) + ' 行源值'}
                            inputMode="decimal"
                            value={value}
                            aria-invalid={!converted}
                            readOnly={busy}
                            onChange={(e) => update(i, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) {
                                e.preventDefault();
                                onRun();
                              }
                            }}
                          />
                          <span>{from}</span>
                        </label>
                      </td>
                      <td>
                        {converted ? (
                          <>
                            <strong>{converted.slice(0, -to.length)}</strong> {to}
                          </>
                        ) : (
                          <span className="rp-warn">请检查数值</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-button"
                          title="复制换算值"
                          aria-label={'复制第 ' + (i + 1) + ' 行换算值'}
                          disabled={!converted}
                          onClick={() => void copy(converted)}
                        >
                          <Copy size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="rp-line">
            <div className="unit-equation" aria-live="polite">
              <span>第 {index + 1} 行</span>
              {current ? (
                <code>{equation(lines[index], current, o)}</code>
              ) : (
                <span>检查输入和单位后重新换算</span>
              )}
            </div>
            <div className="rp-line rp-end">
              <button type="button" className="text-button" disabled={busy} onClick={add}>
                <Plus size={14} />
                添加一行
              </button>
              <button
                type="button"
                className="text-button"
                disabled={!output}
                onClick={() => void copy(output)}
              >
                <Copy size={14} />
                复制整列
              </button>
            </div>
          </footer>
        </section>
      )}
      {clamp.open && <ClampDialog state={clamp} close={close} />}
    </DocumentFrame>
  );
}
