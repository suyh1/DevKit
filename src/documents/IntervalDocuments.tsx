import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, FileUp } from 'lucide-react';
import { TextInput } from '../TextControl';
import AnalysisTable from '../analysis/AnalysisTable';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import IntervalChart from './IntervalChart';
import { updateEndpoints, readableTime } from './interval-scale';
import { lineIndex } from './source-range';

type Side = 'input' | 'target';
const labels = { input: 'A 组', target: 'B 组' };

function Endpoints({
  side,
  text,
  initial,
  close,
}: {
  side: Side;
  text: string;
  initial: number;
  close: () => void;
}) {
  const { busy, task, edit } = useDocuments();
  const lines = useMemo(() => text.split(/\r\n?|\n/), [text]);
  const [line, choose] = useState(Math.min(initial, lines.length));
  const fields = (n: number) => (lines[n - 1] ?? '').trim().split(/\s*\/\s*|\s+/);
  const [[first, last], set] = useState(() => fields(line));
  const [error, warn] = useState('');
  const group = labels[side];
  return (
    <form
      className="iv-edit rp-line"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const updated = updateEndpoints(text, line, first ?? '', last ?? '');
          edit(side === 'input' ? { input: updated } : { options: { ...task.options, target: updated } }, true);
          close();
        } catch (e) {
          warn((e as Error).message);
        }
      }}
    >
      <label>
        行号
        <TextInput
          type="number"
          aria-label={group + '行号'}
          min={1}
          max={lines.length}
          value={line || ''}
          onChange={(e) => {
            choose(+e.target.value);
            set(fields(+e.target.value));
            warn('');
          }}
        />
      </label>
      <label>
        起始
        <TextInput
          aria-label={group + '起始'}
          value={first ?? ''}
          onChange={(e) => set([e.target.value, last])}
          placeholder="2026-01-01T08:00Z"
        />
      </label>
      <label>
        结束
        <TextInput
          aria-label={group + '结束'}
          value={last ?? ''}
          onChange={(e) => set([first, e.target.value])}
          placeholder="2026-01-01T10:00Z"
        />
      </label>
      <button className="secondary-button" type="submit" disabled={busy || !line}>
        应用并计算
      </button>
      <button className="text-button" type="button" onClick={close}>
        取消
      </button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export default function IntervalDocuments() {
  const { task, ready, busy, edit, inputFile, targetFile, focusDocument, maximized } = useDocuments();
  const { input, output, options } = task;
  const target = options.target ?? '';
  const data = ready ? task.details?.intervals : undefined;
  const [typing, write] = useState(false);
  const [endpoint, change] = useState<Side>();
  const [lines, point] = useState({ input: 1, target: 1 });
  const [table, show] = useState(false);
  const sources = typing || !data || !data.times.length || !!maximized;
  useEffect(() => {
    if (data) {
      write(data.sources[0].length + data.sources[1].length > 2);
      show(false);
      change(undefined);
    }
  }, [data]);
  function swap() {
    change(undefined);
    edit(
      {
        input: target,
        fileName: options.targetFileName || undefined,
        encoding: options.targetEncoding || undefined,
        options: {
          ...options,
          target: input,
          targetFileName: task.fileName ?? '',
          targetEncoding: task.encoding ?? '',
        },
      },
      ready,
    );
  }
  function open(side: Side, line?: number) {
    write(true);
    change(undefined);
    const text = side === 'input' ? input : target;
    if (line) point((prev) => ({ ...prev, [side]: line }));
    focusDocument(side, line ? lineIndex(text.replace(/\r\n?/g, '\n')).starts[line - 1] : undefined);
  }
  function editor(side: Side) {
    const group = labels[side];
    const right = side === 'target';
    const text = right ? target : input;
    const at = lines[side];
    return (
      <DocumentCode
        side={side}
        hidden={!sources}
        title={group + ' · 原始区间'}
        language="text"
        label={group + '区间原文'}
        hideTools
        preserveLineEndings
        regionName={group + '原文'}
        onCursor={(_a, _b, n) => point((prev) => ({ ...prev, [side]: n }))}
        placeholder="2026-01-01T09:00Z / 2026-01-01T11:00Z"
        actions={
          <>
            <button
              className="text-button"
              disabled={busy}
              aria-label={'导入 ' + group}
              onClick={() => {
                change(undefined);
                (right ? targetFile : inputFile).current?.click();
              }}
            >
              <FileUp size={14} />
              导入
            </button>
            <button
              className="text-button"
              aria-label={'编辑 ' + group + '端点'}
              disabled={busy}
              aria-expanded={endpoint === side}
              onClick={() => change(side === endpoint ? undefined : side)}
            >
              编辑端点
            </button>
            {right && target && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  edit({ options: { ...options, target: '', targetFileName: '', targetEncoding: '' } })
                }
                disabled={busy}
              >
                清空 B 组
              </button>
            )}
          </>
        }
      >
        {endpoint === side && (
          <Endpoints side={side} text={text} initial={at} key={text} close={() => open(side)} />
        )}
      </DocumentCode>
    );
  }
  const day = data?.times.length ? readableTime(data.times[0], true).split(' ')[0] : undefined;
  const problem = /第 ([12]) 组第 (\d+) 行/.exec(task.error);
  return (
    <DocumentFrame
      inputLabel="A 组"
      second="B 组"
      secondFileLabel="选择 B 组文件"
      secondAccept=""
      outputLabel={ready ? '区间时轴' : '计算区间'}
      commands={
        <>
          <button className="text-button" disabled={busy} onClick={swap}>
            <ArrowLeftRight size={14} />
            交换两组
          </button>
          {data && (
            <button type="button" className="text-button" aria-expanded={table} onClick={() => show(!table)}>
              {table ? '收起结果表' : '区间结果表'}
            </button>
          )}
        </>
      }
      settings={
        <>
          {day && <strong>{day}</strong>}
          <span className="iv-format">UTC · 含起始，不含结束。相接区间不重叠</span>
          {data && data.times.length > 0 && (
            <button
              className="secondary-button"
              aria-expanded={sources}
              onClick={() => {
                if (sources) {
                  write(false);
                  change(undefined);
                } else open('input');
              }}
            >
              {sources ? '收起两组原文' : '编辑区间'}
            </button>
          )}
          {!data && <span className="iv-format">每行两个带时区的 ISO 时刻，以斜杠分隔</span>}
        </>
      }
      onShow={(side) => {
        if (side !== 'output') {
          open(side);
          return true;
        }
      }}
      problem={
        problem && (
          <button type="button" onClick={() => open(problem[1] === '1' ? 'input' : 'target', Number(problem[2]))}>
            定位{problem[1] === '1' ? ' A' : ' B'} 组第 {problem[2]} 行
          </button>
        )
      }
    >
      {data && !maximized && <IntervalChart data={data} locate={open} />}
      <div className="iv-source" hidden={!sources}>
        <DocumentPair>
          {editor('input')}
          {editor('target')}
        </DocumentPair>
      </div>
      {data && table && !maximized && (
        <section className="report-card iv-table">
          <header className="rp-line">
            <h2>区间结果表</h2>
            <span>UTC · 包含起始，不含结束</span>
          </header>
          <AnalysisTable tool="intervals" text={output} />
        </section>
      )}
    </DocumentFrame>
  );
}
