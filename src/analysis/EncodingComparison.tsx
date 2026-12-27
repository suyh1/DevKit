import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { EditorView } from '@codemirror/view';
import { lineCounts } from '../line-counts';
import { EditorBody } from '../documents/DocumentCode';
import { encodings, type InspectorState } from './inspection';
import { ReportCard } from './ReportControls';
import { reportTable } from './report-model';

export default function EncodingComparison({
  report,
  file,
  paste,
  text,
  onText,
  busy,
  options,
  option,
  copy,
  save,
  filename,
}: InspectorState) {
  const [line, setLine] = useState(1);
  const editor = useRef<EditorView | null>(null);
  const meta = report?.repair;
  const source = paste ? text : (meta?.original ?? '');
  const original = source.replace(/\r\n?/g, '\n');
  const result = report?.sourceText?.replace(/\r\n?/g, '\n') ?? '';
  const charset = options.dest || 'utf-8';
  const count = meta ? meta.crlf + meta.cr + meta.lf + Number(!!meta.outputLength) : 0;
  const details = report && reportTable(report.rows);
  useEffect(() => setLine(1), [file, paste]);
  const destination = (
    <label>
      导出编码
      <select aria-label="导出编码" value={charset} disabled={busy} onChange={(e) => option('dest', e.target.value)}>
        {encodings.map((v) => (
          <option key={v} value={v}>
            {v.toUpperCase()}
          </option>
        ))}
      </select>
    </label>
  );
  const cursor = (_: number, __: number, target: number) => setLine(target);
  function jump() {
    const view = editor.current;
    if (!view) return;
    const target = view.state.doc.line(Math.min(line, view.state.doc.lines));
    view.dispatch({ selection: { anchor: target.from }, scrollIntoView: true });
    view.focus();
    view.dom.scrollIntoView({ block: 'nearest' });
  }
  const note = (length: number) => (length > 20000 ? ' · 仅预览前 20,000 字符' : '');
  if (!paste && !report) return null;
  return (
    <>
      <div className="inspection-compare">
        <ReportCard
          title="原文"
          subtitle={report?.summary}
          className="inspection-editor"
          actions={
            paste &&
            text && (
              <button className="text-button" disabled={busy} onClick={() => onText('')}>
                清空文本
              </button>
            )
          }
          footer={
            <>
              <span>
                {paste ? 'UTF-8' : meta?.encoding.toUpperCase()}
                {!paste && meta ? note(meta.sourceLength) : ''}
              </span>
              <span className="rp-end">
                {meta ? count : lineCounts(text).lines} 行{meta ? ' · CRLF ' + meta.crlf : ''}
              </span>
            </>
          }
        >
          <EditorBody
            label={paste ? '粘贴乱码文本' : '文件原文'}
            value={original}
            readOnly={!paste || busy}
            placeholder="在此粘贴乱码文本"
            wrap
            onCursor={cursor}
            onReady={(v) => {
              editor.current = v;
            }}
            highlightLine={meta ? line : undefined}
            onChange={paste ? onText : undefined}
          />
        </ReportCard>
        <ReportCard
          title="修复预览"
          className="inspection-editor inspect-result rp-output"
          actions={
            meta && (
              <button type="button" className="text-button" onClick={jump}>
                返回原文第 {line} 行
              </button>
            )
          }
          footer={
            meta && (
              <>
                <span>
                  {charset.toUpperCase()}
                  {note(meta.outputLength)}
                </span>
                <span className="rp-end">
                  {count} 行 · CRLF {meta.crlf} · LF {meta.lf} · CR {meta.cr}
                </span>
              </>
            )
          }
        >
          {report ? (
            <EditorBody label="修复文本" value={result} readOnly wrap onCursor={cursor} highlightLine={line} />
          ) : (
            <p>处理后对照同一行的文字和换行符。</p>
          )}
        </ReportCard>
      </div>
      <div className="rp-line rp-settings repair-save">
        {details && (
          <details>
            <summary>字节与换行明细</summary>
            <dl>
              {details.rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || '—'}</dd>
                </div>
              ))}
            </dl>
            <button type="button" className="text-button" onClick={() => copy(details.rows[0][1], '字节')}>
              复制前 64 字节
            </button>
          </details>
        )}
        <div className="rp-end rp-line">
          {destination}
          {report && (
            <>
              <small>
                {filename} · {report.blob?.size.toLocaleString()} 字节
              </small>
              <button className="secondary-button" disabled={busy} onClick={save}>
                <Download size={14} />
                保存修复后的文本
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
