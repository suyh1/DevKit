import { useId, useMemo, useRef, useState } from 'react';
import { policyLines, type PolicyLine } from '../analysis/policy-lines';
import { usePages } from '../analysis/ReportControls';
import { editorPositions } from '../editor-positions';
import SegmentedControl from '../SegmentedControl';
import { TextArea, TextInput } from '../TextControl';
import type { Task } from '../workbench';
import { useDocuments } from './document-context';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { policyFindings } from './policy-findings';
import { PolicyIssues, PolicySummary } from './PolicyResults';
import './policy.css';

const resources = [
  'script-src',
  'img-src',
  'style-src',
  'connect-src',
  'font-src',
  'media-src',
  'frame-src',
  'object-src',
  'worker-src',
  'default-src',
];
type Draft = Pick<Task, 'input' | 'encoding' | 'fileName'>;
export default function PolicyDocuments() {
  const { task, ready, busy, edit, option, focusDocument, maximized } = useDocuments();
  const { input, options: o } = task;
  const cors = o.mode === 'cors';
  const suggestions = useId();
  const sources = useRef<Record<string, Draft>>({});
  const [rawRevision, setRawRevision] = useState<number>();
  const view = rawRevision === (task.revision ?? 0) ? 'raw' : 'lines';
  const [choice, setChoice] = useState<{ revision?: number; index: number }>();
  const reader = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => (ready ? policyLines(input, cors) : []), [input, ready, cors]);
  const data = useMemo(
    () => (ready ? policyFindings(task.output, lines, o) : null),
    [task.output, ready, lines, o],
  );
  const { visible, pager, change } = usePages(lines, 50, String(task.revision), '策略指令');
  const selected = choice && choice.revision === task.revision ? lines[choice.index] : data?.match;
  const split = !!data && !!lines.length && view === 'lines';
  const positions = useMemo(() => editorPositions(input), [input]);
  const marks = useMemo(() => (selected ? positions.marks(selected) : undefined), [positions, selected]);
  function switchTo(mode: string) {
    if (mode === o.mode) return;
    sources.current[o.mode] = { input, encoding: task.encoding, fileName: task.fileName };
    const draft = sources.current[mode];
    edit({
      input: draft?.input ?? '',
      encoding: draft?.encoding,
      fileName: draft?.fileName,
      options: { ...o, mode },
    });
  }
  function select(line: PolicyLine) {
    const index = lines.indexOf(line);
    setChoice({ revision: task.revision, index });
    return index;
  }
  function locate(line: PolicyLine) {
    const index = select(line);
    if (split) {
      change(Math.floor(index / 50));
      requestAnimationFrame(() => {
        const row = reader.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: 'nearest' });
      });
    } else focusDocument('input', positions.doc(line.from));
  }
  function raw() {
    setRawRevision(task.revision ?? 0);
    focusDocument('input', selected ? positions.doc(selected.from) : undefined);
  }
  function field(name: string, key: string, wide = false) {
    const props = { value: o[key] ?? '', disabled: busy, 'aria-label': name, spellCheck: false };
    return (
      <label>
        {name}
        {wide ? (
          <TextArea
            {...props}
            rows={1}
            onChange={(e) => option({ [key]: e.target.value.replace(/[\r\n]/g, '') })}
          />
        ) : (
          <TextInput
            {...props}
            list={key === 'resource' ? suggestions : undefined}
            onChange={(e) => option({ [key]: e.target.value })}
          />
        )}
      </label>
    );
  }
  return (
    <DocumentFrame
      outputLabel={ready ? '模拟结论' : '检查策略'}
      inputLabel={cors ? '响应头原文' : '策略原文'}
      onShow={(side) => {
        if (side === 'input') {
          raw();
          return true;
        }
      }}
      settings={
        <>
          <SegmentedControl
            label="安全策略模式"
            value={o.mode}
            options={[
              { value: 'csp', label: 'CSP' },
              { value: 'cors', label: 'CORS' },
            ]}
            disabled={busy}
            onChange={switchTo}
          />
          {cors ? (
            <>
              {field('请求方法', 'method')}
              <SegmentedControl
                label="CORS 凭据"
                value={o.credentials}
                disabled={busy}
                options={[
                  { value: 'off', label: '不携带凭据' },
                  { value: 'on', label: '携带凭据' },
                ]}
                onChange={(credentials) => option({ credentials })}
              />
            </>
          ) : (
            field('资源类型', 'resource')
          )}
          {!cors && (
            <datalist id={suggestions}>
              {resources.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          )}
        </>
      }
    >
      {!maximized && (
        <div className="report-card policy-request">
          <h2>请求</h2>
          {field('页面来源', 'origin', true)}
          {cors ? field('请求头', 'reqHeaders', true) : field('资源地址', 'testUrl', true)}
        </div>
      )}
      {data && !maximized && (
        <div className="rp-line" style={{ overflowWrap: 'anywhere' }}>
          <strong>本次模拟</strong>
          <span>来源 · {o.origin}</span>
          {cors ? <span>{o.method} · {o.credentials === 'on' ? '携带凭据' : '不携带凭据'}</span>
            : <span>{o.resource} · {o.testUrl}</span>}
        </div>
      )}
      <div className="policy-work" data-paired={!!data && !maximized}>
        {data && !maximized && <PolicySummary data={data} jump={locate} />}
        <DocumentCode
          side="input"
          title={cors ? '响应头' : '策略头部'}
          label={cors ? '响应头原文' : '策略原文'}
          preserveLineEndings
          marks={marks}
          hideTools={!!data}
          placeholder={
            cors
              ? '粘贴 Access-Control-Allow-* 响应头，每行一项'
              : '粘贴 Content-Security-Policy 内容，分号分隔各项指令'
          }
          actions={
            !!data &&
            !!lines.length && (
              <SegmentedControl
                label="策略阅读方式"
                value={view}
                options={[
                  { value: 'lines', label: cors ? '分行阅读' : '按指令读' },
                  { value: 'raw', label: '原文' },
                ]}
                onChange={(next) => {
                  if (next === 'raw') raw();
                  else {
                    setRawRevision(undefined);
                    if (selected) change(Math.floor(lines.indexOf(selected) / 50));
                  }
                }}
              />
            )
          }
          body={
            split ? (
              <div className="policy-lines" ref={reader}>
                {visible.map((line) => (
                  <button
                    type="button"
                    key={line.index}
                    aria-pressed={line === selected}
                    onClick={() => select(line)}
                    onDoubleClick={() => {
                      select(line);
                      setRawRevision(task.revision ?? 0);
                      focusDocument('input', positions.doc(line.from));
                    }}
                  >
                    <span>{line.index + 1}</span>
                    <code>{input.slice(line.from, line.to)}</code>
                  </button>
                ))}
              </div>
            ) : undefined
          }
          footer={
            split ? (
              <>
                <span>
                  {lines.length} 条{cors ? '响应头' : '指令'}
                </span>
                {pager}
              </>
            ) : undefined
          }
        />
      </div>
      {data && !maximized && (
        <>
          <PolicyIssues items={data.main} jump={locate} />
          {data.extra.length > 0 && (
            <details className="policy-more" key={task.revision}>
              <summary>其余检查与建议 · {data.extra.length} 项</summary>
              <PolicyIssues items={data.extra} jump={locate} />
            </details>
          )}
        </>
      )}
    </DocumentFrame>
  );
}
