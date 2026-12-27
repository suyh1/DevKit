import { Modal } from '../project-components';
import { fitsInline, RecordFields, revealDetail } from '../analysis/AnalysisTable';
import { Fragment, useMemo, useState, useEffect, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, Search } from 'lucide-react';
import { TextInput } from '../TextControl';
import { usePages } from '../analysis/ReportControls';
import { useDocuments } from './document-context';
import { markerFor, describeLines, type DataRow, type delimitedRows } from './sheet-preview';
import './sheets.css';

type Sheet = ReturnType<typeof delimitedRows>;
export function SheetPreview({
  sheet,
  selected,
  select,
  objects,
  columns,
  actions,
  types,
  toSource,
  title,
  kind,
  rowSource,
}: {
  sheet: Sheet;
  selected: number;
  select: (index: number) => void;
  objects?: DataRow[];
  columns?: string[];
  actions?: ReactNode;
  types?: string[];
  toSource?: (index: number) => void;
  title: string;
  kind: string;
  rowSource?: ReactNode;
}) {
  const { copy, download, task, maximized } = useDocuments();
  const { rows, headers, lines } = sheet;
  const [detailRow, showDetail] = useState<number>();
  const [query, filter] = useState('');
  const [column, choose] = useState(0);
  const [expanded, open] = useState(false);
  const [sort, order] = useState<{ column: number; reverse: boolean }>();
  const [start, showFrom] = useState(0);
  const begin = start < headers.length ? start : 0;
  const viewport = headers.slice(begin, begin + 30);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const indexes = rows
      .map((_, i) => i)
      .filter((index) => !q || rows[index].some((cell) => cell.toLowerCase().includes(q)));
    if (sort) {
      const compare = new Intl.Collator(undefined, { numeric: true }).compare;
      indexes.sort((a, b) => (sort.reverse ? -1 : 1) * compare(rows[a][sort.column] ?? '', rows[b][sort.column] ?? ''));
    }
    return indexes;
  }, [rows, query, sort]);
  const pages = usePages(matches, 50, query + '-' + sort?.column + '-' + sort?.reverse, '表格');
  useEffect(() => {
    // A selection made in the source editor follows the underlying row, even after sorting.
    const position = matches.indexOf(selected);
    if (position >= 0) pages.change(Math.floor(position / 50));
  }, [selected]);
  const row = rows[selected];
  const active = column < headers.length ? column : 0;
  const detail = row?.[active];
  return (
    <section className="report-card output-card sheet-preview" tabIndex={-1} hidden={!!maximized}>
      <header className="rp-line">
        <h2>{title}</h2>
        {actions}
        <div className="rp-line rp-end">
          {headers.length > 30 && (
            <select aria-label="预览列范围" value={begin} onChange={(e) => showFrom(+e.target.value)}>
              {Array.from({ length: Math.ceil(headers.length / 30) }, (_, i) => (
                <option key={i} value={30 * i}>
                  第 {i * 30 + 1}–{Math.min((i + 1) * 30, headers.length)} 列
                </option>
              ))}
            </select>
          )}
          {(rows.length > 8 || !rowSource) && (
            <label className="sheet-find">
              <Search size={14} />
              <TextInput
                type="search"
                aria-label="搜索表格"
                placeholder="搜索表格"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
          )}
        </div>
      </header>
      <div className="rp-table sheet-grid">
        <table aria-label={title}>
          <thead>
            <tr>
              <th scope="col">记录</th>
              {viewport.map((name, j) => {
                const c = j + begin;
                return (
                  <th
                    key={c}
                    scope="col"
                    aria-sort={sort?.column === c ? (sort.reverse ? 'descending' : 'ascending') : undefined}
                  >
                    <button
                      type="button"
                      aria-label={'按 ' + name + ' 排序'}
                      onClick={() => order({ column: c, reverse: sort?.column === c && !sort.reverse })}
                    >
                      {name || '空列名'} {types && <small>{types[c]}</small>}{' '}
                      {sort?.column === c ? sort.reverse ? <ChevronDown size={12} /> : <ChevronUp size={12} /> : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pages.visible.map((index) => {
              const inline = fitsInline(headers, rows[index]);
              const shown = detailRow === index;
              return (
                <Fragment key={index}>
                  <tr data-selected={index === selected}>
                    <th scope="row">
                      <button
                        type="button"
                        className="analysis-row-toggle"
                        aria-label={'查看记录 ' + (index + 1)}
                        aria-expanded={inline ? shown : undefined}
                        aria-haspopup={inline ? undefined : 'dialog'}
                        onClick={() => {
                          select(index);
                          showDetail(shown ? undefined : index);
                          open(false);
                        }}
                      >
                        {index + 1}
                      </button>
                    </th>
                    {viewport.map((_, j) => {
                      const c = j + begin;
                      const value = rows[index][c] ?? '';
                      const marker = columns ? markerFor(objects?.[index], columns[c]) : '';
                      const current = index === selected && active === c;
                      return (
                        <td key={c}>
                          <button
                            className="sheet-cell"
                            aria-expanded={current && expanded}
                            data-current={current}
                            aria-label={
                              '记录 ' +
                              (index + 1) +
                              ' · ' +
                              headers[c] +
                              ' · ' +
                              (value || marker || '空值').slice(0, 120)
                            }
                            onClick={() => {
                              showDetail(undefined);
                              select(index);
                              choose(c);
                              open(!current || !expanded);
                            }}
                          >
                            <span>{value || (!marker ? '—' : '')}</span>
                            {marker && (
                              <small className="sheet-marker" aria-label={marker}>
                                {value === marker ? '标记' : marker}
                              </small>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                  {inline && shown && (
                    <tr ref={revealDetail} className="analysis-row-detail">
                      <td colSpan={viewport.length + 1}>
                        <RecordFields header={headers} row={rows[index]} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!matches.length && <p role="status">{rows.length ? '没有匹配的记录' : '只有表头，没有数据行。'}</p>}
      </div>
      {row && pages.visible.includes(selected) && (
        <div className="sheet-selection">
          <div className="rp-line">
            {!rowSource && (
              <button type="button" className="text-button" aria-expanded={expanded} onClick={() => open(!expanded)}>
                {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}记录 {selected + 1} · {headers[active]}
              </button>
            )}
            {rowSource}
            {toSource && (
              <button type="button" className="text-button rp-end" onClick={() => toSource(selected)}>
                定位原文 {describeLines(lines[selected])}
              </button>
            )}
          </div>
          {expanded && !rowSource && <pre>{detail || '空值'}</pre>}
        </div>
      )}
      <footer className="rp-line">
        <span>
          {query ? matches.length + ' 条匹配 · ' : ''}
          {rows.length.toLocaleString()} 条记录 · {headers.length} 列
        </span>
        {pages.pager}
        <button type="button" className="text-button rp-end" onClick={() => void copy(task.output)}>
          <Copy size={14} />
          复制 {kind}
        </button>
        <button type="button" className="text-button" onClick={() => void download()}>
          <Download size={14} />
          下载 {kind}
        </button>
      </footer>
      {detailRow !== undefined && pages.visible.includes(detailRow) && !fitsInline(headers, rows[detailRow]) && (
        <Modal title={'记录 ' + (detailRow + 1)} closeLabel="关闭记录详情" close={() => showDetail(undefined)}>
          <div className="analysis-row-detail">
            <RecordFields header={headers} row={rows[detailRow]} />
          </div>
        </Modal>
      )}
    </section>
  );
}
