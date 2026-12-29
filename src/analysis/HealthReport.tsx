import { useMemo, useState } from 'react';
import { Check, AlertTriangle, ChevronRight } from 'lucide-react';
import { useReport } from './report-context';
import { tableDelimiter } from './tabular';
import { ReportCard, ExportReport, EditLink, SourceGrid, usePages, useSorting } from './ReportControls';
import {
  groupIssues,
  reportTable,
  tablePreview,
  replaceRecord,
  type IssueGroup,
  type SourceTable,
} from './report-model';

function Correction({ group, data }: { group: IssueGroup; data: SourceTable }) {
  const { task, edit, disabled } = useReport();
  const line = data.lines?.[group.number - 1];
  const source = group.number === 1 ? data.header : data.rows[group.number - 2];
  const [fields, setFields] = useState(() =>
    Array.from({ length: Math.max(source.length, data.header.length) }, (_, i) => source[i] ?? ''),
  );
  const [problem, setProblem] = useState('');
  const changed = source.length !== fields.length || fields.some((v, i) => v !== source[i]);
  return (
    <ReportCard
      title={'修正第 ' + group.number + ' 条记录'}
      subtitle={group.issues.map((i) => i.kind + ' · ' + i.detail).join('，')}
      className="rp-correction"
      actions={<EditLink line={line?.first ?? group.number}
        label={line ? '定位原文第 ' + line.first + (line.last > line.first ? '–' + line.last : '') + ' 行' : '编辑源表'} />}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || disabled) return;
          try {
            edit({ input: replaceRecord(task.input, group.number, fields), inputMeta: { modified: true } }, true);
          } catch (error) {
            setProblem((error as Error).message);
          }
        }}
      >
        {fields.map((value, index) => (
          <label key={index}>
            {group.number === 1 ? '第 ' + (index + 1) + ' 列' : data.header[index] || '额外列 ' + (index + 1)}
            {value.includes('\n') || value.includes('\r') || value.length > 80 ? (
              <textarea
                value={value}
                disabled={disabled}
                onChange={(e) => setFields(fields.map((field, i) => (i === index ? e.target.value : field)))}
              />
            ) : (
              <input
                value={value}
                disabled={disabled}
                placeholder={index >= source.length ? '缺失' : '空值'}
                onChange={(e) => setFields(fields.map((field, i) => (i === index ? e.target.value : field)))}
              />
            )}
          </label>
        ))}
        {source.length > data.header.length && fields.length > data.header.length && (
          <button
            className="text-button"
            type="button"
            onClick={() => setFields(fields.slice(0, data.header.length))}
          >
            移除多余列
          </button>
        )}
        <button type="submit" className="secondary-button" disabled={!changed || disabled}>
          应用并复查
        </button>
      </form>
      {problem && <p role="alert">{problem}</p>}
    </ReportCard>
  );
}

export default function HealthReport() {
  const {
    task: { input, fileName, inputMeta },
    save,
    ready,
    report,
    header,
  } = useReport();
  const [selected, select] = useState<number>();
  const [facet, setFacet] = useState('');
  const [search, setSearch] = useState('');
  const data = useMemo(() => tablePreview(input, true, false, true), [input]);
  const format = tableDelimiter(input) === '\t' ? 'TSV' : 'CSV';
  const saveSource = <button type="button" className="text-button" onClick={() =>
    save(input, (fileName?.replace(/\.[^.]+$/, '') || 'table') + '-checked.' + format.toLowerCase())}>
    另存{inputMeta?.modified ? '修正版' : '当前表格'} {format}
  </button>;
  const records = useMemo(() => reportTable(report), [report]);
  const { counts, groups } = useMemo(() => groupIssues(records), [records]);
  const current = counts.has(facet) ? facet : '';
  const { order, head, sort } = useSorting({ column: 1, desc: true });
  const items = useMemo(() => {
    const needle = search.toLowerCase().trim();
    return order(
      groups.filter(
        (row) =>
          (!current || row.issues.some((i) => i.kind === current)) &&
          (!needle ||
            String(row.number).includes(needle) ||
            row.issues.some((i) => (i.kind + i.detail).toLowerCase().includes(needle)) ||
            data.rows[row.number - 2]?.some((cell) => cell.toLowerCase().includes(needle))),
      ),
      (row, c) => (c === 0 ? row.number : c === 1 ? row.issues.length : row.issues[0].kind),
    );
  }, [search, groups, sort, current, data]);
  const pages = usePages(items, 50, JSON.stringify([current, search, sort]), '问题');
  const active = pages.visible.find((row) => row.number === selected) ?? pages.visible[0];
  function choose(number: number) {
    const index = items.findIndex((row) => row.number === number);
    if (index !== -1) {
      pages.change(Math.floor(index / 50));
      select(number);
    }
  }
  return (
    <>
      {header(
        input ? (
          <strong>
            {(data.rows.length + (data.header.length ? 1 : 0)).toLocaleString()} 行 · {data.header.length} 列
          </strong>
        ) : null,
      )}
      {ready && (
        <>
          <div className="rp-pair rp-health">
            <ReportCard
              title="源表"
              subtitle={data.rows.length.toLocaleString() + ' 行'}
              actions={<EditLink />}
              footer={<>首条为列名，按原始记录编号。{saveSource}</>}
            >
              <SourceGrid
                data={data}
                label="源表"
                numbered
                sortable
                issues
                selected={new Set([active?.number ?? 2])}
                onSelect={choose}
              />
            </ReportCard>
            {!groups.length ? (
              <ReportCard
                className="rp-output"
                title="检查结果"
                actions={<ExportReport />}
                footer="未检测到空值、重复记录或列数异常"
              >
                <div className="rp-pass">
                  <Check size={16} />
                  通过 · 已检查 {data.rows.length.toLocaleString()} 条记录
                </div>
                <dl className="rp-counts">
                  {['空值', '重复记录', '列数异常'].map((name) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>0</dd>
                    </div>
                  ))}
                </dl>
              </ReportCard>
            ) : (
              <ReportCard
                title={records.rows.length.toLocaleString() + ' 个问题'}
                subtitle={groups.length.toLocaleString() + ' 行受影响'}
                className="rp-output"
                actions={
                  <select aria-label="筛选问题类别" value={current} onChange={(e) => setFacet(e.target.value)}>
                    <option value="">全部问题</option>
                    {[...counts].map(([kind, n]) => (
                      <option key={kind} value={kind}>
                        {kind} {n}
                      </option>
                    ))}
                  </select>
                }
                footer={
                  <>
                    {pages.pager}
                    <div className="rp-end">
                      <ExportReport />
                    </div>
                  </>
                }
              >
                {(groups.length > 6 || data.rows.length > 50) && (
                  <div className="rp-line rp-finding-tools">
                    <input
                      type="search"
                      aria-label="查找问题行"
                      placeholder="行号、单元格或问题"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <span>匹配 {items.length} 行</span>
                  </div>
                )}
                <div className="rp-table rp-findings" key={pages.page + current + search}>
                  <table>
                    <thead>
                      <tr>
                        {head('记录号', 0)}
                        {head('问题数', 1)}
                        {head('问题', 2)}
                      </tr>
                    </thead>
                    <tbody>
                      {pages.visible.map((row) => (
                        <tr key={row.number} data-selected={active === row}>
                          <td colSpan={3}>
                            <button
                              type="button"
                              aria-label={'定位第 ' + row.number + ' 行'}
                              onClick={() => select(row.number)}
                              aria-pressed={active === row}
                              data-result-focus={active === row ? '' : undefined}
                            >
                              <AlertTriangle size={16} />
                              <span>
                                <strong>
                                  第 {row.number} 行 · {row.issues.length} 个问题
                                </strong>
                                {row.number !== 1 && <small>{data.rows[row.number - 2][0]}</small>}
                                {row.issues.map(({ kind, detail }, i) => (
                                  <span key={i}>
                                    {kind} · {detail}
                                  </span>
                                ))}
                              </span>
                              <ChevronRight size={15} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!items.length && <p>没有匹配的问题。</p>}
                </div>
              </ReportCard>
            )}
          </div>
          {active && <Correction key={active.number} group={active} data={data} />}
        </>
      )}
    </>
  );
}
