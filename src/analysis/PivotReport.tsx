import { useEffect, useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { useReport } from './report-context';
import { ReportCard, FieldPicker, ExportReport, EditLink, SourceGrid, useSorting, usePages } from './ReportControls';
import { aggregateNames, pivotSummary, reportTable, tablePreview, chosenFields } from './report-model';
import { fieldText } from './tabular';

export default function PivotReport() {
  const {
    task: { input, options },
    report,
    ready,
    header,
    option,
    disabled,
    copy,
  } = useReport();
  const [group, setGroup] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    setAll(false);
    setGroup('');
  }, [input]);
  const [search, setSearch] = useState('');
  const columns = options.headers !== 'none';
  const first = columns ? 2 : 1;
  const count = options.aggregate === 'count';
  const data = useMemo(() => tablePreview(input, columns, ready && columns), [input, columns, ready]);
  const results = useMemo(
    () => (ready ? pivotSummary(data, reportTable(report), options) : undefined),
    [data, report, options, ready],
  );
  const { head, order, sort } = useSorting();
  const ordered = useMemo(() => {
    if (!results) return [];
    const k = results.keys.length;
    return order(
      results.rows.filter((r) => !search || r.labels.some((v) => v.toLowerCase().includes(search.toLowerCase()))),
      (r, i) => (i < k ? r.labels[i] : i === k ? r.matches.length : i === k + 1 ? Number(r.value) : r.numerator),
    );
  }, [results, sort, search]);
  const { visible, pager, page } = usePages(ordered, 50, JSON.stringify([sort, search]), '透视分组');
  const selected = visible.find((r) => r.key === group) ?? visible[0];
  const matches = selected?.matches ?? [];
  const detail = usePages(matches, 25, selected?.key, '来源明细');
  const fields = chosenFields(options.keys);
  function toggleHeader() {
    const newHeader = tablePreview(input, !columns).header;
    const remap = (name: string) => newHeader[data.header.indexOf(name)] ?? name;
    option({ headers: columns ? 'none' : 'first', keys: fieldText(fields.map(remap)), value: remap(options.value) });
  }
  return (
    <>
      {header(
        <>
          <label className="rp-check">
            <input type="checkbox" checked={columns} onChange={toggleHeader} disabled={disabled} />
            首行为列名
          </label>
          <FieldPicker label="行分组" header={data.header} />
          {!count && (
            <label>
              数值
              {data.header.length ? (
                <select
                  value={options.value}
                  aria-label="数值字段"
                  onChange={(e) => option({ value: e.target.value })}
                  disabled={disabled}
                >
                  {!data.header.includes(options.value) && <option value={options.value}>选择数值列</option>}
                  {data.header.map((name, i) => (
                    <option key={i}>{name}</option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label="数值字段"
                  disabled={disabled}
                  value={options.value}
                  onChange={(e) => option({ value: e.target.value })}
                />
              )}
            </label>
          )}
          <label>
            聚合
            <select
              aria-label="聚合函数"
              value={options.aggregate}
              onChange={(e) => option({ aggregate: e.target.value })}
              disabled={disabled}
            >
              {Object.entries(aggregateNames).map(([value, name]) => (
                <option value={value} key={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {['sum', 'avg'].includes(options.aggregate) && (
            <label className="rp-check" title="输入至多两位小数，按分精确累加，均值四舍五入">
              <input
                type="checkbox"
                checked={options.precision === 'money'}
                disabled={disabled}
                onChange={(e) => option({ precision: e.target.checked ? 'money' : '' })}
              />
              金额模式
            </label>
          )}
        </>,
      )}
      {results && (
        <>
          <div className="rp-pair rp-pivot">
            <ReportCard
              title="分组汇总"
              subtitle={results.rows.length + ' 组'}
              className="rp-output"
              actions={
                <>
                  {results.rows.length > 8 && (
                    <input
                      type="search"
                      placeholder="查找分组"
                      aria-label="查找分组"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  )}
                  <button type="button" className="text-button" onClick={() => copy(report)}>
                    <Copy size={14} />
                    复制全部 {results.rows.length} 组
                  </button>
                </>
              }
              footer={
                <>
                  {pager}
                  <span>当前匹配 {ordered.length} 组 · 合计与导出包含全部 {results.rows.length} 组</span>
                  <div className="rp-end">
                    <ExportReport />
                  </div>
                </>
              }
            >
              <div className="rp-table rp-summary" key={page + '-' + search}>
                <table>
                  <thead>
                    <tr>
                      {results.keys.map((key, i) => head(key, i))}
                      {!count && head('笔数', results.keys.length, true)}
                      {head(results.label, results.keys.length + 1, true)}
                      {head(results.shareLabel, results.keys.length + 2, true)}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => (
                      <tr
                        key={row.key}
                        data-selected={row === selected}
                        onClick={() => {
                          setGroup(row.key);
                          setAll(false);
                        }}
                      >
                        {row.labels.map((part, i) => (
                          <td key={i}>
                            {i ? (
                              part
                            ) : (
                              <button
                                className="text-button"
                                aria-pressed={selected === row}
                                aria-label={'查看分组 ' + row.labels.join(' · ')}
                              >
                                {part || '空值'}
                              </button>
                            )}
                          </td>
                        ))}
                        {!count && <td data-number="true">{row.matches.length}</td>}
                        <td data-number="true">
                          <strong>{row.value}</strong>
                        </td>
                        <td data-number="true">{row.share}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={results.keys.length}>全部 {results.rows.length} 组合计</th>
                      {!count && <td data-number="true">{data.rows.length}</td>}
                      <td data-number="true">{results.finalValue}</td>
                      <td data-number="true">{results.denominator ? '100.00%' : '—'}</td>
                    </tr>
                  </tfoot>
                </table>
                {!visible.length && <p>没有匹配的分组。</p>}
              </div>
            </ReportCard>
            {selected && (
              <ReportCard
                title={'来源明细 · ' + selected.labels.join(' · ')}
                subtitle={matches.length + ' 笔'}
                actions={
                  <button type="button" className="text-button" aria-pressed={all} onClick={() => setAll(!all)}>
                    {all ? '仅看本组' : '全部 ' + data.rows.length + ' 笔'}
                  </button>
                }
                footer={
                  <>
                    {!all && detail.pager}
                    <span>
                      本组 {selected.value} · {results.shareLabel} {selected.share}
                    </span>
                    <div className="rp-end">
                      <EditLink line={matches[0]?.number} />
                    </div>
                  </>
                }
              >
                {all ? (
                  <SourceGrid
                    data={data}
                    start={first}
                    numbered
                    label="全部源记录"
                    selected={new Set(matches.map((row) => row.number))}
                  />
                ) : (
                  <div className="rp-table rp-group-detail" key={selected.key + detail.page}>
                    <table>
                      <thead>
                        <tr>
                          <th>行</th>
                          {data.header.map((name, i) => (
                            <th key={i} data-number={results.column === i}>
                              {name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.visible.map(({ number, cells }) => (
                          <tr key={number}>
                            <td>{number}</td>
                            {cells.map((value, i) => (
                              <td key={i} data-number={results.column === i}>
                                {results.column === i ? results.format(value) : value}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ReportCard>
            )}
          </div>
          {selected && data.rows.length > 2 && (
            <div className="rp-pair rp-pivot-proof">
              <ReportCard title="源数据" subtitle={data.rows.length + ' 笔'} actions={<EditLink />}>
                <SourceGrid
                  data={data}
                  start={first}
                  label="透视源表"
                  numbered
                  selected={new Set(matches.map((row) => row.number))}
                />
              </ReportCard>
              <ReportCard
                title={results.shareLabel}
                subtitle={
                  results.denominator
                    ? '合计 ' + (options.aggregate === 'sum' ? results.finalValue : data.rows.length)
                    : '合计为零，无法计算占比'
                }
              >
                <div className="rp-bars">
                  {visible.map((row) => (
                    <button key={row.key} aria-pressed={row === selected} onClick={() => setGroup(row.key)}>
                      <span>{row.labels.join(' · ')}</span>
                      <b>{options.aggregate === 'sum' ? row.value : row.matches.length}</b>
                      <meter min={0} max={100} value={Math.max(0, Math.min(100, parseFloat(row.share) || 0))} />
                      <span>{row.share}</span>
                    </button>
                  ))}
                </div>
                {!!results.denominator && (
                  <p>
                    {options.aggregate === 'sum'
                      ? matches.length <= 8
                        ? '(' + matches.map((row) => row.cells[results.column]).join(' + ') + ')'
                        : selected.value
                      : matches.length}{' '}
                    ÷ {options.aggregate === 'sum' ? results.finalValue : data.rows.length} = {selected.share}
                  </p>
                )}
              </ReportCard>
            </div>
          )}
        </>
      )}
    </>
  );
}
