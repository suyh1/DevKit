import { useMemo, useState, useEffect } from 'react';
import { Copy } from 'lucide-react';
import ResultView from '../ResultView';
import SegmentedControl from '../SegmentedControl';
import { useDocuments } from './document-context';
import { ReportCard, usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { lineIndex } from './source-range';
import './message-documents.css';

type Part = {
  name: string;
  contentType: string;
  filename?: string;
  bytes: number;
  preview: string;
  headers: Record<string, string>;
};
type Event = { index: number; event: string; id?: string; data: unknown; retry?: number; comments?: string[] };
type Stream = { kind: 'multipart'; parts: Part[] } | { kind: 'sse'; events: Event[] };
type Http = {
  kind: 'http-request' | 'http-response';
  headers: { name: string; value: string }[];
  body: unknown;
  bodyBytes: number;
  bodyFormat: string;
  chunkedDecoded: boolean;
};
type Point = { label: string; value: string; line: number; note?: string };
const categories = { 'http-request': 'HTTP 请求', 'http-response': 'HTTP 响应', sse: 'SSE 事件流', multipart: 'Multipart 分段' };
const modes = [
  { value: 'auto', label: '自动识别' },
  { value: 'http', label: 'HTTP 原始报文' },
  { value: 'multipart', label: 'Multipart 分段' },
  { value: 'sse', label: 'SSE 事件流' },
];
const display = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

function MessageSection({
  title,
  rows,
  active,
  go,
  body,
}: {
  title: string;
  rows: Point[];
  active?: Point;
  go: (point: Point) => void;
  body?: string;
}) {
  const { copy, task } = useDocuments();
  const { pager, visible } = usePages(rows, 12, String(task.revision), title);
  if (!rows.length) return null;
  return (
    <ReportCard
      title={title}
      subtitle={rows.length > 1 ? rows.length + ' 项' : undefined}
      footer={pager}
      className="message-section"
      actions={
        body !== undefined && (
          <button type="button" className="text-button" onClick={() => copy(body)}>
            复制正文 · {body.length.toLocaleString()} 字符
          </button>
        )
      }
    >
      {visible.map((row, i) => (
        <div className="message-record" key={i}>
          <button
            type="button"
            className="message-jump"
            onClick={() => go(row)}
            aria-pressed={row.line === active?.line && row.label === active.label}
            title={'定位第 ' + row.line + ' 行'}
          >
            <b>{row.label}</b>
            <code>{row.value.length > 1200 ? row.value.slice(0, 1200) + '…' : row.value}</code>
            {row.value.length > 1200 && <small>当前显示 1,200 / {row.value.length.toLocaleString()} 字符</small>}
            {row.note && <small>{row.note}</small>}
            <span>第 {row.line} 行</span>
          </button>
          <button type="button" className="icon-button" title={(row.note?.includes('仅预览') ? '复制预览' : '复制全文') + ' · ' + row.value.length.toLocaleString() + ' 字符'}
            aria-label={(row.note?.includes('仅预览') ? '复制预览 ' : '复制 ') + row.label} onClick={() => copy(row.value)}>
            <Copy size={14} />
          </button>
        </div>
      ))}
    </ReportCard>
  );
}

function BodyFormat({
  content,
  positions,
  go,
  active,
  body,
}: {
  content: Stream;
  positions: number[];
  go: (point: Point) => void;
  active?: Point;
  body?: string;
}) {
  const rows = useMemo(
    () =>
      content.kind === 'multipart'
        ? content.parts.map((p, i) => ({
            label: p.name || '分段 ' + (i + 1),
            value: p.preview,
            line: positions[i],
            note: [p.filename, p.contentType, p.bytes + ' 字节', p.preview.endsWith('…') ? '仅预览前 2,000 字符' : '']
              .filter(Boolean)
              .join(' · '),
          }))
        : content.events.map((e, i) => ({
            label: e.event + ' #' + e.index,
            value: display(e.data),
            line: positions[i],
            note: [
              e.id !== undefined ? 'id ' + e.id : '',
              e.retry != null ? '重试 ' + e.retry + ' ms' : '',
              e.comments?.join(' / '),
            ]
              .filter(Boolean)
              .join(' · '),
          })),
    [content, positions],
  );
  return <MessageSection title={categories[content.kind]} rows={rows} body={body} go={go} active={active} />;
}

export default function MessageDocuments() {
  const { task, option, copy, busy, ready, focusDocument, maximized, download } = useDocuments();
  const { input, output, options } = task;
  const map = ready ? task.details?.message : undefined;
  const report = useMemo<Http | Stream | undefined>(() => (ready ? JSON.parse(output) : undefined), [output, ready]);
  const original = useMemo(() => input.replace(/\r\n?/g, '\n'), [input]);
  const starts = useMemo(() => lineIndex(original).starts, [original]);
  const http = report && 'headers' in report ? report : undefined;
  const fields = useMemo(
    () => http?.headers.map(({ name, value }, i) => ({ label: name, value, line: map?.headerLines[i] ?? i + 2 })) ?? [],
    [http, map],
  );
  const [point, select] = useState<Point>();
  const [bodyView, switchBody] = useState('fields');
  const [full, expand] = useState(false);
  useEffect(() => {
    select(undefined);
    switchBody('fields');
  }, [input, options.mode]);
  const startLine = original.split('\n', 1)[0];
  const first = map?.bodyLine ?? 1;
  const active = ready ? point : undefined;
  function jump(row: Point) {
    select(row);
    focusDocument('input', starts[row.line - 1]);
  }
  const section = { go: jump, active };
  const body = map?.body ?? '';
  const headerEnd = map?.headEnd;
  const marked = headerEnd && map.bodyLine ? headerEnd + 1 : undefined;
  const type = report && categories[report.kind];
  const parsed = http && (http.bodyFormat === 'multipart' || http.bodyFormat === 'sse') ? (http.body as Stream) : undefined;
  return (
    <DocumentFrame
      inputLabel="原始报文"
      outputLabel="查看分段"
      accept=".txt,.http,.log,.sse"
      settings={
        <>
          <label>
            识别方式
            <select
              value={options.mode || 'auto'}
              aria-label="识别方式"
              onChange={(e) => option({ mode: e.target.value })}
              disabled={busy}
            >
              {modes.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {type && (
            <span className="rp-scope" role="status">
              已识别 · {type}
              {http?.chunkedDecoded ? ' · Chunked' : ''}
            </span>
          )}
        </>
      }
    >
      <DocumentPair initialRatio={48} className="message-pair">
        <DocumentCode
          title="原始报文"
          language="text"
          side="input"
          actions={
            <button type="button" className="text-button" disabled={!input} onClick={() => copy(input)}>
              复制原文
            </button>
          }
          separatorLine={marked}
          highlight={active?.line}
          footer={
            <>
              <span>{input ? starts.length : 0} 行</span>
              {headerEnd && <span>头部至第 {headerEnd} 行</span>}
              {map?.bodyLine && (
                <button
                  type="button"
                  className="text-button rp-end"
                  onClick={() => jump({ label: '正文', value: '', line: first })}
                >
                  正文第 {first} 行
                </button>
              )}
            </>
          }
        />
        <div className="message-results output-card" tabIndex={-1} hidden={!!maximized}>
          {!report && (
            <ReportCard title="报文结构">
              <p>拆解后按原文顺序查看请求、响应、分段或事件。</p>
            </ReportCard>
          )}
          {http && (
            <>
              <ReportCard
                className="message-first"
                title={
                  <button className="text-button" onClick={() => jump({ label: startLine, value: '', line: 1 })}>
                    {startLine}
                  </button>
                }
                actions={
                  <button type="button" className="text-button" onClick={() => copy(startLine)}>
                    复制首行
                  </button>
                }
              >
                {fields.length > 0 && (
                  <MessageSection title={http.kind === 'http-request' ? '请求头' : '响应头'} rows={fields} {...section} />
                )}
              </ReportCard>
              {map?.chunks.length ? (
                <MessageSection
                  title="Chunked 数据块"
                  rows={map.chunks.map((c, i) => ({
                    label: '块 ' + (i + 1),
                    value: c.length + ' 字节 · 解码偏移 ' + c.offset,
                    line: c.line,
                  }))}
                  {...section}
                />
              ) : null}
              {parsed && map ? <BodyFormat content={parsed} positions={map.sections} body={body} {...section} /> : null}
              {http.bodyBytes > 0 && !parsed && (
                <>
                  <div className="rp-line message-kind">
                    <span>正文 · {http.bodyBytes} 字节</span>
                    {!!map?.fields?.length && (
                      <div className="rp-end">
                        <SegmentedControl
                          label="正文显示方式"
                          value={bodyView}
                          onChange={switchBody}
                          options={[
                            { value: 'fields', label: '字段' },
                            { value: 'raw', label: 'JSON 原文' },
                          ]}
                        />
                      </div>
                    )}
                  </div>
                  <MessageSection
                    title={http.bodyFormat === 'json' ? 'JSON 正文' : '正文内容'}
                    rows={
                      map?.fields?.length && bodyView === 'fields' ? map.fields : [{ label: '正文', line: first, value: body }]
                    }
                    body={body}
                    {...section}
                  />
                </>
              )}
            </>
          )}
          {report && map && 'kind' in report && (report.kind === 'multipart' || report.kind === 'sse') && (
            <BodyFormat content={report} positions={map.sections} {...section} />
          )}
          {report && (
            <details className="message-full" open={full} onToggle={(e) => expand(e.currentTarget.open)}>
              <summary>解析报告 · JSON · {output.length.toLocaleString()} 字符</summary>
              {full && (
                <>
                  <div className="rp-line">
                    <button className="text-button" onClick={() => copy(output)}>
                      复制解析报告
                    </button>
                    <button className="text-button" onClick={() => void download()}>
                      导出 JSON
                    </button>
                  </div>
                  <ResultView toolId="http-raw" text={output} source={input} onCopy={copy} />
                </>
              )}
            </details>
          )}
        </div>
      </DocumentPair>
    </DocumentFrame>
  );
}
