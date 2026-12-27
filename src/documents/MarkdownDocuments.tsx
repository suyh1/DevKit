import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { Delimiter } from './CsvImportDocuments';
import { SheetPreview } from './SheetPreview';
import { describeLines } from './sheet-preview';
import { currentCells, tableSelection } from './markdown-selection';

function MarkedLine({ value }: { value: string }) {
  return (
    <code>{value.split(/(\\[|\\])/).map((part, i) => (part === '\\|' ? <mark key={i}>{part}</mark> : part))}</code>
  );
}

export default function MarkdownDocuments() {
  const { task, ready, busy, edit, option, narrow, copy } = useDocuments();
  const { options, input, output } = task;
  const reverse = options.mode === 'delimited';
  const format = options.delimiter === 'tab' ? 'TSV' : 'CSV';
  const source = reverse ? 'Markdown' : format;
  const target = reverse ? format : 'Markdown';
  const [index, select] = useState<number>();
  const [view, show] = useState<string>();
  const [explain, expand] = useState<boolean>();
  useEffect(() => {
    select(undefined);
    show(undefined);
    expand(undefined);
  }, [input]);
  const data = useMemo(() => {
    if (!ready || input.length > 2_000_000 || output.length > 4_000_000) return;
    try {
      return tableSelection(input, output, options);
    } catch {
      return;
    }
  }, [input, output, options, ready]);
  const selected = index ?? Math.max(0, data?.escape ?? 0);
  const range = data?.sheet.lines[selected];
  const markdownLine = (data?.first ?? 3) + selected;
  const first = reverse ? markdownLine : range?.first,
    last = reverse ? markdownLine : range?.last;
  const cells = useMemo(() => {
    if (!first || !last || !data) return;
    try {
      return currentCells(input, { first, last }, options.mode, options.delimiter);
    } catch {
      return;
    }
  }, [data, first, last, input, options]);
  const text = data?.source[selected];
  const preview = !!data && (view ?? (data.sheet.rows.length > 1 ? 'table' : 'source')) === 'table';
  const expanded = explain ?? (!narrow && data?.escape === selected);
  function chooseRow(n: number) {
    select(n);
    expand(true);
  }
  function selectLine(line: number, md: boolean) {
    if (!data) return;
    const position = md
      ? line - data.first
      : data.sheet.lines.findIndex(({ first, last }) => line >= first && line <= last);
    if (position >= 0 && position < data.sheet.rows.length) chooseRow(position);
  }
  const formatControl = (
    <div className="rp-line">
      {reverse && <strong>{target}</strong>}
      <Delimiter />
      {!reverse && <span className="sr-only">{source}</span>}
    </div>
  );
  const switcher = data && (
    <SegmentedControl
      label="表格结果视图"
      value={preview ? 'table' : 'source'}
      options={[
        { value: 'table', label: '预览' },
        { value: 'source', label: target },
      ]}
      onChange={show}
    />
  );
  return (
    <DocumentFrame
      inputLabel={source + ' 原文'}
      outputLabel={target + ' 结果'}
      allowLayout
      accept={reverse ? '.md,.txt' : '.csv,.tsv,.txt'}
      settings={
        <>
          {reverse ? <strong>Markdown</strong> : formatControl}
          <button
            type="button"
            aria-label="交换转换方向"
            className="icon-button"
            disabled={busy}
            onClick={() =>
              edit({
                ...(ready ? { input: output, fileName: undefined, encoding: undefined } : {}),
                options: { ...options, mode: reverse ? 'markdown' : 'delimited' },
              })
            }
          >
            <ArrowLeftRight size={14} />
          </button>
          {reverse ? formatControl : <strong>Markdown</strong>}
          {reverse && (
            <label>
              公式前缀
              <select
                aria-label="公式前缀"
                value={options.excelSafe ?? 'off'}
                disabled={busy}
                onChange={(e) => option({ excelSafe: e.target.value }, ready)}
              >
                <option value="off">保持原值</option>
                <option value="on">加单引号防止执行</option>
              </select>
            </label>
          )}
        </>
      }
    >
      <DocumentPair single={!ready}>
        <DocumentCode
          side="input"
          title={source + ' 原文'}
          language="text"
          placeholder={reverse ? '粘贴 Markdown 表格' : '粘贴带表头的 ' + format}
          highlight={range ? first : undefined}
          highlightEnd={last}
          highlightCells={cells}
          onCursor={(_from, _to, line) => selectLine(line, reverse)}
          footer={
            range && data ? (
              <span>
                记录 {selected + 1} · {describeLines(reverse ? { first: markdownLine, last: markdownLine } : range)} ·{' '}
                {data.sheet.headers.length} 列
              </span>
            ) : undefined
          }
        />
        {ready &&
          (preview && data ? (
            <SheetPreview
              sheet={data.sheet}
              title="表格预览"
              kind={target}
              selected={selected}
              select={chooseRow}
              actions={switcher}
              rowSource={
                text !== undefined && (
                  <div className="markdown-sentence">
                    <div className="rp-line">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        className="text-button"
                        onClick={() => expand(!expanded)}
                      >
                        第 {selected + 1} 条记录 · Markdown 原文
                      </button>
                      {expanded && (
                        <button className="text-button rp-end" type="button" onClick={() => copy(text)}>
                          复制 Markdown 行
                        </button>
                      )}
                    </div>
                    {expanded && (
                      <>
                        <MarkedLine value={text} />
                        {text.includes('\\|') && <p>转义的竖线仍在单元格内。</p>}
                      </>
                    )}
                  </div>
                )
              }
            />
          ) : (
            <DocumentCode
              side="output"
              title={target + ' 结果'}
              language="text"
              copyLabel={'复制 ' + target}
              actions={switcher}
              highlight={range ? (reverse ? range.first : markdownLine) : undefined}
              highlightEnd={reverse ? range?.last : undefined}
              onCursor={(_from, _to, line) => selectLine(line, !reverse)}
              footer={
                data ? (
                  <span>
                    {data.sheet.rows.length.toLocaleString()} 条记录 · {data.sheet.headers.length} 列
                  </span>
                ) : undefined
              }
            />
          ))}
      </DocumentPair>
    </DocumentFrame>
  );
}
