import {byAnalysis} from './catalog';
import { TextInput } from '../TextControl';
import { Modal } from '../project-components';
import { type ReactNode, Fragment, useId, useMemo, useState } from 'react';
import { AppWindow, ChevronRight, Search } from 'lucide-react';
import ResultPager from '../ResultPager';
import { fieldNames, indexByKeys, selectField, table } from './tabular';
import { parseCsv } from '../practical';

export default function AnalysisTable({ text, tool, reconcile }: { text: string; tool?: string; reconcile?: { left: string; right: string } }) {
  const records = useMemo(() => {
    try { return parseCsv(text, ',', true, Number.MAX_SAFE_INTEGER); }
    catch { return null; }
  }, [text]);
  const comparison = useMemo(() => {
    if (!reconcile || !records?.length) return null;
    const [header, ...rows] = records;
    const keys = header.slice(1, -3);
    const { left, right } = reconcile;
    let sources: { header: string[]; groups: ReturnType<typeof indexByKeys> }[] | undefined;
    const loadSources = () => [left, right].map(input => {
      const data = table(input);
      return { header: data.header, groups: indexByKeys(data, keys) };
    });
    const rowKeys = new Map<string[], string>();
    const presentation = rows.map(row => {
      const parts = row.slice(1, 1 + keys.length);
      const display = [parts.map((value, i) => keys[i] + '=' + value).join(' · '), row[0], ...row.slice(1 + keys.length)];
      rowKeys.set(display, JSON.stringify(parts));
      return display;
    });
    function details(row: string[]) {
      const key = rowKeys.get(row)!;
      sources ??= loadSources();
      return sources.map(({ header, groups }, i) => {
        const matches = groups.get(key) || [];
        return <section key={i}><h3>{i === 0 ? '左表' : '右表'} · {matches.length} 条源记录</h3>
          {matches.length > 0 ? <SourceRows header={header} rows={matches} /> : <p>没有相同业务键的记录</p>}
        </section>;
      });
    }
    return { records: [['组合业务键', '状态', ...header.slice(-3)], ...presentation], details };
  }, [records, reconcile?.left, reconcile?.right]);
  if (!records) return <><p role="status">无法显示表格预览，以下为原始结果。</p><pre>{text}</pre></>;
  const details=tool && byAnalysis.get(tool)?.table;
  if (details) return <ResultTable records={records} columnLimit={details.columns} inlineDetailLabel={details.label} moreFields={details.details}/>;
  if (tool === 'spring-config') {
    const mainColumns=[0,1,2,6],secondary=[3,4,5];
    const project = (row: string[]) => [...mainColumns, ...secondary].map(index => row[index] ?? '');
    return <ResultTable records={records.map(project)} columnLimit={mainColumns.length}
      inlineDetailLabel='查看覆盖顺序'
      moreFields={secondary.length} />;
  }
  return <ResultTable records={comparison?.records ?? records} details={comparison?.details} />;
}

function SourceRows({ header, rows }: { header: string[]; rows: string[][] }) {
  const [page, setPage] = useState(0);
  return <><ResultPager page={page} pages={Math.ceil(rows.length / 25)} onPage={setPage} jumpLabel="源记录页码" />
    {rows.slice(page * 25, page * 25 + 25).map((row, i) => <RecordFields key={i} header={header} row={row} />)}</>;
}

export function AliasPreview({ text, fields, namespace }: { text: string; fields: string; namespace: string }) {
  const projection = useMemo(() => {
    const keys = fieldNames(fields);
    let rows: unknown[][];
    if (/^\s*[[{]/.test(text)) {
      const data = JSON.parse(text);
      rows = (Array.isArray(data) ? data : [data]).map(record => keys.map(key => selectField(record, key)));
    } else {
      const data = table(text);
      const indices = keys.map(key => data.header.indexOf(key));
      rows = data.rows.map(row => indices.map(index => row[index]));
    }
    const affected = rows.filter(row => row.some(value => value !== '' && value != null)).length;
    return { records: [keys, ...rows.map(row => row.map(value => value == null || value === '' ? '空值' : String(value)))], affected };
  }, [text, fields]);
  return <section><p>脱敏副本 · {fields} · 命名空间 {namespace || '（空）'} · {projection.affected} 行包含替名。同一命名空间内跨字段的相同值会使用同一替名。</p>
    <ResultTable records={projection.records} /></section>;
}

const collator = new Intl.Collator('zh-CN', { numeric: true });

function fitsInline(header: string[], row: string[]) {
  return header.length <= 4 && header.every((label, i) => {
    const value = row[i] ?? '';
    return label.length <= 40 && value.length <= 80 && !/[\r\n]/.test(label) && !/[\r\n]/.test(value);
  });
}

function RecordFields({ header, row }: { header: string[]; row: string[] }) {
  return <dl>{header.map((label, i) => <div key={i}>
    <dt>{label || '空列名'}</dt>
    <dd><pre>{row[i]}</pre></dd>
  </div>)}</dl>;
}

export function ResultTable({ records, columnLimit, details, inlineDetailLabel, moreFields = 0 }: { records: string[][]; columnLimit?: number; inlineDetailLabel?: string; moreFields?: number; details?: (row: string[]) => ReactNode }) {
  const [query, setQuery] = useState('');
  const [facet, setFacet] = useState('');
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [selected, select] = useState<{ index: number; row: string[] } | null>(null);
  const detailId = useId();
  const [columns = [], ...rows] = records;
  const header = columns.slice(0, columnLimit);
  const detailHeader = moreFields ? columns : header;
  const inlineRecord = (row: string[]) => !details && (inlineDetailLabel ? row.join('').length <= 1800 : fitsInline(header, row));
  const needle = query.trim().toLocaleLowerCase();
  const facetColumn = header.findIndex(label => ['问题', '状态', '差异', '严重程度', '变更类型', '结论', '问题类型', '差异类型', '类型变化'].includes(label));
  const facetValue = (row: string[]) => {
    const value = row[facetColumn] ?? '';
    return header[facetColumn] === '问题' ? value.split('：', 1)[0] : value;
  };
  const counts = new Map<string, number>();
  if (facetColumn >= 0) for (const row of rows) {
    const value = facetValue(row);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const filtered = facet && counts.has(facet) ? rows.filter(row => facetValue(row) === facet) : rows;
  const matches = needle
    ? filtered.filter((row) =>
        row.some(
          (cell, i) => (columnLimit === undefined || i < columnLimit) && cell.toLocaleLowerCase().includes(needle),
        ),
      )
    : filtered;
  const visible = sort ? [...matches].sort((a, b) => {
    const order = collator.compare(a[sort.column] || '', b[sort.column] || '');
    return sort.descending ? -order : order;
  }) : matches;
  const pages = Math.max(1, Math.ceil(visible.length / 50));
  const current = Math.min(page, pages - 1);
  const pageRows = visible.slice(current * 50, current * 50 + 50);
  const candidate = selected && pageRows[selected.index];
  const selectedRow = candidate && (candidate === selected.row || (
    candidate.length === selected.row.length && candidate.every((cell, i) => cell === selected.row[i])
  )) ? candidate : null;

  function move(next: number) {
    setPage(next);
    select(null);
  }
  return (
    <div className="data-table analysis-data">
      <div className="analysis-table-tools">
        <label className="analysis-table-search">
          <Search size={15} aria-hidden="true" />
          <TextInput
            embedded
            type="search"
            aria-label="筛选结果"
            placeholder="筛选结果"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              move(0);
            }}
          />
        </label>
        {counts.size > 0 && counts.size <= 20 && <label>{header[facetColumn]}
          <select value={counts.has(facet) ? facet : ''} onChange={event => { setFacet(event.target.value); move(0); }}>
            <option value="">全部（{rows.length}）</option>
            {[...counts].map(([value, count]) => <option key={value} value={value}>{value}（{count}）</option>)}
          </select>
        </label>}
        <span role="status">
          {needle || (facet && counts.has(facet)) ? visible.length + ' / ' + rows.length + ' 条匹配' : '共 ' + rows.length + ' 条'}
          {pages > 1 && ` · 当前第 ${current * 50 + 1}–${current * 50 + pageRows.length} 条`}
          {!moreFields && header.length < columns.length && ' · 预览前 ' + header.length + ' 列'}
        </span>
      </div>
      {counts.size > 1 && counts.size <= 8 && <div className="analysis-facets" role="group" aria-label="按结果类型筛选">
        {[...counts].map(([value, count]) => <button key={value} type="button" title={value} aria-pressed={facet === value}
          onClick={() => { setFacet(facet === value ? '' : value); move(0); }}>
          <span>{value}</span><b>{count}</b>
        </button>)}
      </div>}
      <div className="analysis-table-scroll" key={current}>
        <table>
          <thead>
            <tr>
              {header.map((label, i) => (
                <th scope="col" key={i} aria-sort={sort?.column === i ? (sort.descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" onClick={() => {
                    setSort({ column: i, descending: sort?.column === i && !sort.descending }); move(0);
                  }}>{label || '空列名'}{sort?.column === i ? (sort.descending ? ' ↓' : ' ↑') : ''}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, index) => {
              const open = selected?.index === index && selectedRow === row;
              const inline = inlineRecord(row);
              const Icon = inline ? ChevronRight : AppWindow;
              return (
                <Fragment key={index}>
                  <tr data-selected={open || undefined}>
                    {row.slice(0, columnLimit).map((value, i) => (
                      <td key={i} data-label={header[i]}>
                        {i === 0 ? (
                          <button
                            className="analysis-row-toggle"
                            aria-expanded={inline ? open : undefined}
                            aria-haspopup={inline ? undefined : 'dialog'}
                            aria-controls={open ? detailId : undefined}
                            onClick={() => select(open ? null : { index, row })}
                          >
                            <Icon size={14} aria-hidden="true" />
                            {value || '查看记录'}{inlineDetailLabel && <small>{inlineDetailLabel}</small>}
                          </button>
                        ) : details && i >= 3 ? (
                          <button className="text-button" aria-haspopup="dialog" onClick={() => select({ index, row })}>{value || '空值'}</button>
                        ) : (
                          value
                        )}
                      </td>
                    ))}
                  </tr>
                  {open && inline && <tr id={detailId} className="analysis-row-detail">
                    <td colSpan={header.length}><RecordFields header={detailHeader} row={row} /></td>
                  </tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!visible.length && <p className="analysis-table-empty">{needle ? '没有匹配的记录' : '没有记录'}</p>}
      </div>
      {selectedRow && !inlineRecord(selectedRow) && (
        <Modal title="记录详情" closeLabel="关闭记录详情" close={() => select(null)}>
          <div className="analysis-row-detail" id={detailId}>
            <RecordFields header={detailHeader} row={selectedRow} />
            {details?.(selectedRow)}
          </div>
        </Modal>
      )}
      <ResultPager page={current} pages={pages} onPage={move} />
    </div>
  );
}
