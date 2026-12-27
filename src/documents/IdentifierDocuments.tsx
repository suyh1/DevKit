import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, Copy, PanelLeft } from 'lucide-react';
import NumberStepper from '../NumberStepper';
import ToolRecipes from '../ToolRecipes';
import { MotionButton } from '../Motion';
import { usePages } from '../analysis/ReportControls';
import { GeneratedCopy, GeneratedExport } from './GeneratedActions';
import { useDocuments } from './document-context';
import UuidDialog from './UuidDialog';
import './document-rail.css';
import './identifiers.css';

export default function IdentifierDocuments() {
  const { busy } = useDocuments();
  const [open, show] = useState(false);
  const version = useRef<HTMLSelectElement>(null);
  function close() {
    show(false);
    requestAnimationFrame(() => version.current?.focus({ preventScroll: true }));
  }
  return (
    <IdentifierBatch
      type="UUID"
      mode={
        <label>
          版本
          <select
            ref={version}
            aria-label="UUID 版本"
            disabled={busy}
            value={open ? '7' : '4'}
            onChange={(e) => show(e.target.value === '7')}
          >
            <option value="4">UUID v4 · 安全随机</option>
            <option value="7">UUID v7 · 生成或解析</option>
          </select>
        </label>
      }
    >
      {open && <UuidDialog close={close} />}
    </IdentifierBatch>
  );
}

export function Identifier({ value, timed }: { value: string; timed: boolean }) {
  return (
    <code className="identifier-value">
      {timed ? (
        <>
          <mark>{value.slice(0, 10)}</mark>
          {value.slice(10)}
        </>
      ) : (
        value
      )}
    </code>
  );
}

export function IdentifierBatch({
  type,
  mode,
  configuration,
  description,
  time,
  children,
}: {
  type: 'UUID' | 'ULID';
  mode: ReactNode;
  configuration?: ReactNode;
  description?: ReactNode;
  time?: ReactNode;
  children?: ReactNode;
}) {
  const { task, run, ready, busy, status, copy, headingActions, width, onEdit, undo, hint } = useDocuments();
  const [folded, fold] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const values = ready && task.output ? task.output.split('\n') : [];
  const total = values.length;
  const pages = usePages(values, 50, task.output, type);
  const timed = type === 'ULID';
  const label = timed ? 'ULID' : 'UUID v4';
  const railAvailable = width >= 1180 && (pages.pages > 1 || (timed && total > 1));
  const rail = railAvailable && !folded;
  const range = pages.start + 1 + '–' + (pages.start + pages.visible.length);
  const headings = (
    <>
      <ToolRecipes input={task.input} />
      {headingActions}
      <details className="identifier-help">
        <summary>帮助</summary>
        <p>{hint}</p>
      </details>
    </>
  );
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [pages.page, task.output]);
  function config(value: string) {
    onEdit({ input: value, fileName: undefined, encoding: undefined });
  }
  const results =
    total === 1 ? (
      <section className="report-card output-card identifier-single" tabIndex={-1}>
        <div className="rp-line">
          <strong>{label}</strong>
          <Identifier value={values[0]} timed={timed} />
          {time}
          <div className="rp-line rp-end">
            <GeneratedCopy count={1} />
            <GeneratedExport />
          </div>
        </div>
      </section>
    ) : (
      <section className="identifier-batch output-card" tabIndex={-1} data-timed={timed}>
        <header className="rp-line">
          <h2>
            {type} · {total.toLocaleString()} 条
          </h2>
          {timed ? time : <span>安全随机 · v4</span>}
          <div className="rp-end">
            <GeneratedCopy count={total} />
          </div>
        </header>
        <div className={timed ? 'identifier-cards' : 'report-card identifier-table'}>
          {pages.pages > 1 && (
            <div className="rp-line identifier-range">
              <strong>
                第 {pages.page + 1} 页 · 第 {range} 条
              </strong>
              <MotionButton
                variant="copy"
                className="text-button rp-end"
                onClick={() => void copy(pages.visible.join('\n'))}
              >
                <Copy size={14} />
                复制本页 {pages.visible.length} 条
              </MotionButton>
            </div>
          )}
          <div ref={list} className="identifier-list" aria-label={type + ' 清单'} tabIndex={0} role="region">
            {pages.visible.map((value, i) => {
              const n = pages.start + i + 1;
              return (
                <div key={n} className="identifier-row">
                  <span>{String(n).padStart(2, '0')}</span>
                  <Identifier value={value} timed={timed} />
                  <MotionButton
                    variant="copy"
                    className="icon-button"
                    aria-label={'复制第 ' + n + ' 条'}
                    onClick={() => void copy(value)}
                  >
                    <Copy size={15} />
                  </MotionButton>
                </div>
              );
            })}
          </div>
          <footer className="rp-line">
            <span>{timed ? '前 10 位为本批时间前缀' : '本页第 ' + range + ' 条'}</span>
            {pages.pager}
            <div className="rp-line rp-end">
              <GeneratedExport />
            </div>
          </footer>
        </div>
      </section>
    );
  return (
    <>
      {rail && (
        <aside className="report-card doc-rail" aria-label="标识导航">
          <header className="rp-line">
            <PanelLeft size={16} />
            <h2>{timed ? '时间前缀' : '页码导航'}</h2>
            <button
              className="icon-button rp-end"
              type="button"
              aria-label="收起标识导航"
              onClick={() => fold(true)}
            >
              <ChevronLeft size={16} />
            </button>
          </header>
          {timed && (
            <section>
              <h3>前 10 位</h3>
              <code>{values[0].slice(0, 10)}</code>
              <button className="text-button" type="button" onClick={() => void copy(values[0].slice(0, 10))}>
                复制时间前缀
                <Copy size={14} />
              </button>
            </section>
          )}
          {pages.pages > 1 && (
            <section>
              <h3>
                第 {range} 条 · 共 {pages.pages} 页
              </h3>
              <nav className="identifier-pages" aria-label="直接选择页码">
                {Array.from({ length: pages.pages }, (_, i) => (
                  <button
                    key={i}
                    aria-current={pages.page === i ? 'page' : undefined}
                    aria-label={'跳到第 ' + (i + 1) + ' 页'}
                    type="button"
                    onClick={() => pages.change(i)}
                  >
                    {i + 1}
                  </button>
                ))}
              </nav>
            </section>
          )}
          <section className="rp-line doc-other">{headings}</section>
        </aside>
      )}
      <div className="rp-scroll tool-document">
        <div className="rp-line rp-commands identifier-commands">
          {railAvailable && folded && (
            <button className="text-button" type="button" onClick={() => fold(false)}>
              <PanelLeft size={15} />
              展开标识导航
            </button>
          )}
          {task.status !== 'idle' && status}
          {undo && (
            <button className="text-button" type="button" disabled={busy} onClick={undo}>
              撤销
            </button>
          )}
          {!rail && <div className="rp-line rp-end">{headings}</div>}
        </div>
        <div className="rp-line rp-settings doc-settings identifier-settings input-card" tabIndex={-1}>
          {mode}
          <NumberStepper
            className="identifier-size"
            label={type + ' 生成数量'}
            value={task.input}
            disabled={busy}
            min={1}
            max={1000}
            onChange={config}
          />
          {configuration}
          <small>每次最多 1,000 条</small>
          <div className="rp-end">{run}</div>
        </div>
        {description}
        {task.error && (
          <div role="alert" className="task-error">
            {task.error}
          </div>
        )}
        {task.status === 'stale' && <div className="stale-banner">配置已更改，请重新生成。</div>}
        {!!total && results}
        {children}
      </div>
    </>
  );
}
