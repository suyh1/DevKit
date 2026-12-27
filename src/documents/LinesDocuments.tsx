import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ArrowLeftRight } from 'lucide-react';
import { TextInput } from '../TextControl';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode, { EditorBody } from './DocumentCode';
import { lineRecordIndex, recordLinks } from './record-links';
import { lineIndex } from './source-range';
import { describeLines } from './sheet-preview';

export default function LinesDocuments() {
  const { task, ready, busy, edit, option, copy, focusDocument, wrap, resultActions, attach } = useDocuments();
  const { input, options, output } = task;
  const reverse = options.mode === 'lines';
  const source = reverse ? 'JSON 数组' : 'JSON Lines';
  const target = reverse ? 'JSON Lines' : 'JSON 数组';
  const data = useMemo(() => (ready ? recordLinks(input, reverse) : null), [ready, input, reverse]);
  const [index, select] = useState<number>();
  const [preview, format] = useState(true);
  const selected = data?.records[Math.min(data.records.length - 1, index ?? (data.skipped ? 1 : 0))];
  useEffect(() => {
    select(undefined);
    format(true);
  }, [input]);
  const array = useMemo(
    () =>
      ready && !reverse && output !== '[]' ? '[\n  ' + output.slice(1, -1).replaceAll('\n', '\n  ') + '\n]' : output,
    [output, reverse, ready],
  );
  const error = task.error?.match(/第 (\d+) 行/);
  const marked = error ? Number(error[1]) : selected?.first;
  const skip = data?.skipped ?? 0;
  const showArray = ready && !reverse && preview && output !== '[]';
  const summary =
    selected &&
    (reverse
      ? '数组 [' + selected.index + '] → 第 ' + (selected.index + 1) + ' 行'
      : describeLines(selected) + ' → 数组 [' + selected.index + ']');
  const inputAt = (offset: number, _to: number, line: number) => {
    if (data?.records.length) select(lineRecordIndex(data.records, offset, line));
  };
  const outputAt = (_offset: number, _to: number, line: number) => {
    if (!data?.records.length) return;
    select(Math.min(data.records.length - 1, Math.max(0, line - (showArray ? 2 : 1))));
  };
  const outputLine = selected ? selected.index + (showArray ? 2 : 1) : undefined;
  const single = data?.records.length === 1 && !skip;
  return (
    <DocumentFrame
      showRouting={false}
      inputLabel={source}
      outputLabel={target}
      allowLayout
      accept={reverse ? '.json,.txt' : '.jsonl,.ndjson,.txt,.json'}
      problem={
        error && (
          <button onClick={() => focusDocument('input', lineIndex(input).starts[Number(error[1]) - 1])}>
            定位第 {error[1]} 行
          </button>
        )
      }
      settings={
        <>
          <strong>{source}</strong>
          <button
            className="icon-button"
            aria-label="交换转换方向"
            disabled={busy}
            onClick={() =>
              edit({
                ...(ready ? { input: output, fileName: undefined, encoding: undefined } : {}),
                options: { ...options, mode: reverse ? 'array' : 'lines' },
              })
            }
          >
            <ArrowLeftRight size={14} />
          </button>
          <strong>{target}</strong>
          {!reverse && (
            <label>
              空行
              <select
                value={options.blank}
                aria-label="空行策略"
                disabled={busy}
                onChange={(e) => option({ blank: e.target.value }, ready)}
              >
                <option value="skip">跳过</option>
                <option value="error">报错</option>
              </select>
            </label>
          )}
        </>
      }
    >
      <DocumentPair single={!ready}>
        <DocumentCode
          side="input"
          title={source}
          language="json"
          onCursor={inputAt}
          highlight={marked}
          highlightEnd={selected?.last}
          placeholder={reverse ? '粘贴 JSON 数组' : '每行一条 JSON 记录'}
          footer={
            data ? (
              <span>
                {data.records.length} 条记录{skip ? ' · 跳过 ' + skip + ' 个空行' : ''}
              </span>
            ) : undefined
          }
        />
        {ready && (
          <DocumentCode
            side="output"
            title={target}
            language="json"
            onCursor={outputAt}
            highlight={outputLine}
            actions={
              !reverse &&
              !!selected && (
                <button className="text-button" onClick={() => format(!preview)}>
                  {preview ? '原始结果' : '分行预览'}
                </button>
              )
            }
            body={
              showArray ? (
                <EditorBody
                  value={array}
                  language="json"
                  label="数组分行预览"
                  onReady={(view) => attach('output', view)}
                  wrap={wrap}
                  onCursor={outputAt}
                  highlightLine={outputLine}
                  readOnly
                />
              ) : null
            }
            footer={
              <>
                {single && selected ? (
                  <>
                    <span>{summary}</span>
                    <button className="text-button" onClick={() => focusDocument('input', selected.start)}>
                      定位来源
                    </button>
                    <button className="text-button" onClick={() => copy(selected.raw)}>
                      复制原值
                    </button>
                  </>
                ) : (
                  <span>{data?.records.length} 条记录</span>
                )}
                <div className="rp-line rp-end">{resultActions}</div>
              </>
            }
          />
        )}
      </DocumentPair>
      {!single && selected && data && (
        <section className="report-card record-link">
          <div className="rp-line">
            <strong>{summary}</strong>
            {data.records.length > 1 && (
              <div className="rp-line">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="上一条记录"
                  disabled={!selected.index}
                  onClick={() => select(selected.index - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <label>
                  数组下标
                  <TextInput
                    type="number"
                    min={0}
                    max={data.records.length - 1}
                    value={selected.index}
                    onChange={(e) => {
                      const value = e.target.valueAsNumber;
                      if (Number.isInteger(value) && value >= 0 && value < data.records.length) select(value);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="下一条记录"
                  disabled={selected.index === data.records.length - 1}
                  onClick={() => select(selected.index + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
            <button className="text-button rp-end" onClick={() => focusDocument('input', selected.start)}>
              定位来源
            </button>
            <button className="text-button" onClick={() => copy(selected.raw)}>
              复制原值
            </button>
          </div>
          {skip > 0 && <p>已跳过 {skip} 个空行，空行不占数组下标。</p>}
        </section>
      )}
    </DocumentFrame>
  );
}
