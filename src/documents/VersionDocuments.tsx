import { useState, useMemo } from 'react';
import { FileDown } from 'lucide-react';
import type { VersionCheck } from '../record-tools';
import { TextInput } from '../TextControl';
import { usePages, ReportCard } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import ResultView from '../ResultView';
import { lineIndex } from './source-range';
import './versions.css';

function Versions({
  rows,
  accepted,
  selected,
  goto,
  revision,
}: {
  rows: VersionCheck[];
  accepted: boolean;
  selected?: number;
  goto: (line: number) => void;
  revision: string;
}) {
  const title = accepted ? '范围内' : '范围外';
  const { pager, visible } = usePages(rows, 12, revision, title);
  if (!rows.length) return null;
  return (
    <ReportCard
      className={'version-group ' + (accepted ? 'in-range' : 'out-of-range')}
      title={title}
      subtitle={rows.length + ' 项'}
      footer={pager}
    >
      {visible.map((row) => (
        <button
          type="button"
          key={row.line}
          className="version-point"
          aria-pressed={row.line === selected}
          title={'定位候选第 ' + row.line + ' 行'}
          onClick={() => goto(row.line)}
        >
          <code>{row.value}</code>
          <span>第 {row.line} 行</span>
          <b>{row.reason}</b>
        </button>
      ))}
    </ReportCard>
  );
}

export default function VersionDocuments() {
  const { task, busy, ready, option, copy, download, focusDocument, maximized } = useDocuments();
  const { input, output, options, details } = task;
  const report = ready ? details?.versions : undefined;
  const source = useMemo(() => {
    const normalized = input.replace(/\r\n/g, '\n');
    const count = normalized.split('\n').reduce((n, t) => n + Number(!!t.trim()), 0);
    return { count, starts: lineIndex(normalized).starts };
  }, [input]);
  const [active, select] = useState<{ line: number; value: string }>();
  const selected = active?.value === input ? active?.line : undefined;
  const rows = (report?.matched.length ?? 0) + (report?.rejected.length ?? 0);
  const single = !!report && rows === 1;
  const first = report?.matched[0];
  const sole = first ?? report?.rejected[0];
  const valid = report ? rows - report.rejected.filter((x) => !x.valid).length : undefined;
  const [show, setShow] = useState(false);
  function jump(line: number) {
    select({ line, value: input });
    focusDocument('input', source.starts[line - 1]);
  }
  const rev = String(task.revision);
  return (
    <DocumentFrame
      inputLabel="编辑候选"
      outputLabel="查看结论"
      accept=".txt,.list"
      settings={
        <>
          <label className="version-filter">
            npm 版本范围
            <TextInput
              aria-label="npm 版本范围"
              value={options.range ?? '*'}
              placeholder="^1.2.3"
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => option({ range: e.target.value })}
            />
          </label>
          <span className="rp-scope">
            {source.count} 行候选{valid !== undefined ? ' · ' + valid + ' 行有效' : ''}
          </span>
        </>
      }
      extra={
        ready && (
          <button type="button" className="text-button" onClick={() => focusDocument('input')}>
            编辑候选
          </button>
        )
      }
    >
      <DocumentPair initialRatio={single || !ready ? 49 : 32} minWidth={760} className="versions-pair">
        <DocumentCode
          title="候选版本"
          side="input"
          language="text"
          placeholder="每行一个版本，如 1.4.0"
          highlight={selected}
          onCursor={(_, __, line) => {
            if (ready) select({ line, value: input });
          }}
          footer={<span>{selected ? '第 ' + selected + ' 行' : '每行一个版本'}</span>}
        />
        <section className="version-results output-card" tabIndex={-1} hidden={!!maximized}>
          {report ? (
            <>
              <ReportCard
                title={single ? '版本范围检查' : '最高匹配版本'}
                className={'version-verdict' + (first ? ' has-match' : '')}
                actions={
                  <>
                    {first && (
                      <button type="button" className="text-button" onClick={() => copy(first.value)}>
                        复制最高版本
                      </button>
                    )}
                    <button type="button" className="text-button" onClick={() => void download()}>
                      <FileDown size={14} />
                      导出 JSON
                    </button>
                  </>
                }
              >
                <div className="version-conclusion" aria-live="polite">
                  <div className="rp-line">
                    <code>{single ? sole?.value : first?.value || '无匹配'}</code>
                    <b className="rp-end">{single ? sole?.reason : report.matched.length + ' 个匹配'}</b>
                  </div>
                  <div className="version-bounds" aria-label="npm 范围端点">
                    {report.bounds.map((set, i) => (
                      <div key={i} className="rp-line">
                        {i > 0 && <span>或</span>}
                        {set.map((lim, k) => (
                          <code key={k}>{lim}</code>
                        ))}
                      </div>
                    ))}
                  </div>
                  {!!single && sole && (
                    <button className="text-button" onClick={() => jump(sole.line)}>
                      定位第 {sole.line} 行
                    </button>
                  )}
                  {rows === 0 && <p>没有候选版本，请粘贴版本号。</p>}
                </div>
              </ReportCard>
              {!single && (
                <div className="version-groups">
                  <Versions accepted rows={report.matched} selected={selected} goto={jump} revision={rev} />
                  <Versions accepted={false} rows={report.rejected} selected={selected} goto={jump} revision={rev} />
                </div>
              )}
            </>
          ) : (
            !ready && (
              <ReportCard title="版本范围检查">
                <p>检查后显示范围端点、最高匹配和各行结论。</p>
              </ReportCard>
            )
          )}
          {ready && (
            <details className="version-data" open={show} onToggle={(event) => setShow(event.currentTarget.open)}>
              <summary>完整结果 · JSON</summary>
              {show && <ResultView toolId="semver" source={input} text={output} onCopy={copy} />}
            </details>
          )}
        </section>
      </DocumentPair>
    </DocumentFrame>
  );
}
