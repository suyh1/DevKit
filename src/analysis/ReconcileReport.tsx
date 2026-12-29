import { useMemo, useState } from 'react';
import { ArrowRight, Copy, Maximize2 } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { useReport } from './report-context';
import {
  ReportCard,
  RecordDetail,
  FieldPicker,
  ExportReport,
  EditLink,
  SourceGrid,
  useSorting,
  usePages,
} from './ReportControls';
import { comparisons, reportTable, tablePreview, type SourceTable } from './report-model';
import { csv } from './csv';

type Comparison = ReturnType<typeof comparisons>['rows'][number];
const labels = ['基准表', '待核对表'];

function Summary({ row }: { row: Comparison }) {
  return (
    <div className="rp-line rp-change">
      <strong>{row.field}</strong>
      <code>{row.values[0] || '空值'}</code>
      <ArrowRight size={16} />
      <code>{row.values[1] || '空值'}</code>
      {row.delta && <span className="rp-tag rp-end">差额 {row.delta}</span>}
    </div>
  );
}

function PairedRecords({ row, tables }: { row: Comparison; tables: SourceTable[] }) {
  const { narrow } = useReport();
  const [side, setSide] = useState('0');
  const columns = [...new Set(tables.flatMap((t) => t.header))];
  const [left, right] = row.matches;
  const a = usePages(left, 25, undefined, '基准表源记录');
  const b = usePages(right, 25, undefined, '待核对表源记录');
  return (
    <>
      {narrow && (
        <SegmentedControl
          label="源记录"
          value={side}
          onChange={setSide}
          options={labels.map((label, i) => ({ value: String(i), label: label + ' ' + row.matches[i].length }))}
        />
      )}
      <div className="rp-pair rp-aligned">
        {[a, b].map(({ pager, visible }, i) => (
          <section key={i} hidden={narrow && +side !== i}>
            <h3>
              {labels[i]} · {row.matches[i].length} 条
            </h3>
            {pager}
            {!visible.length ? (
              <p>没有同键记录</p>
            ) : (
              <div className="rp-table">
                <table>
                  <thead>
                    <tr>
                      <th>源行</th>
                      {columns.map((name) => (
                        <th key={name}>{name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((record) => (
                      <tr key={record.number}>
                        <th>第 {record.number} 行</th>
                        {columns.map((name) => {
                          const column = tables[i].header.indexOf(name);
                          return (
                            <td key={name} className={name === row.field ? 'rp-delta' : ''}>
                              {record.cells[column] === undefined ? '无此列' : record.cells[column] || '空值'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

function InlineSources({ row, open }: { row: Comparison; open: () => void }) {
  const { copy } = useReport();
  return (
    <div className="rp-inspection">
      <div className="rp-line">
        <strong>{row.name}</strong>
        <span className="rp-tag">{row.status}</span>
        <button type="button" className="text-button rp-end" onClick={open}>
          <Maximize2 size={14} />
          记录详情
        </button>
      </div>
      <div className="rp-values-compare">
        {row.matches.map((group, i) => (
          <div key={i}>
            <div className="rp-line">
              {labels[i]}
              {group.length ? ' · 第 ' + group[0].number + ' 行' : ''}
              {group.length > 1 && <span>共 {group.length} 条</span>}
              {!!group.length && (
                <button
                  className="icon-button rp-end"
                  onClick={() => copy(csv([group[0].cells]))}
                  aria-label={'复制' + labels[i] + '第 ' + group[0].number + ' 行'}
                >
                  <Copy size={14} />
                </button>
              )}
            </div>
            <code>{group.length ? csv([group[0].cells]) : '没有同键记录'}</code>
          </div>
        ))}
        <div>
          <Summary row={row} />
        </div>
      </div>
    </div>
  );
}

export default function ReconcileReport() {
  const {
    task: { input, options },
    report,
    ready,
    header,
  } = useReport();
  const [query, setQuery] = useState('');
  const [facet, setFacet] = useState('');
  const [focus, setFocus] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<Comparison>();
  const left = useMemo(() => tablePreview(input, true, true), [input]);
  const right = useMemo(() => tablePreview(options.target || '', true, true), [options.target]);
  const { save } = useReport();
  const data = useMemo(() => reportTable(report), [report]);
  const { rows, keys, mainField } = useMemo(
    () => comparisons(data, left, right),
    [data, left, right],
  );
  const { order, sort, head } = useSorting();
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    return counts;
  }, [rows]);
  const currentFacet = counts.has(facet) ? facet : '';
  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (!currentFacet || currentFacet === r.status) &&
        (!search || [r.name, r.field, ...r.values].some((value) => value.toLowerCase().includes(search))),
    );
    return order(filtered, (r, i) =>
      i < keys.length ? r.id[i] : [r.status, r.field, ...r.values, r.delta][i - keys.length],
    );
  }, [query, currentFacet, sort, keys, rows]);
  const { visible, pager, page } = usePages(matches, 50, currentFacet + query + JSON.stringify(sort), '对账明细');
  const scope = JSON.stringify([currentFacet, page]);
  const identity = (row: Comparison) => JSON.stringify([row.key, row.field]);
  const selected = visible.find((r) => identity(r) === focus[scope]) ?? visible[0];
  function select(row: Comparison) {
    setFocus((prev) => ({ ...prev, [scope]: identity(row) }));
  }
  const sources = [left, right];
  return (
    <>
      {header(<FieldPicker label="业务键" header={left.header} other={right.header} />)}
      {ready && (
        <>
          <div className="rp-pair rp-source-pair">
            {sources.map((table, i) => (
              <ReportCard
                key={i}
                title={labels[i]}
                subtitle={table.rows.length + ' 行'}
                actions={<EditLink side={i ? 'target' : 'input'} />}
              >
                <SourceGrid
                  data={table}
                  label={labels[i]}
                  selected={new Set(selected?.matches[i].map((r) => r.number))}
                />
              </ReportCard>
            ))}
          </div>
          {!rows.length ? (
            <ReportCard title="两表核对一致" className="rp-output" actions={<ExportReport />}>
              <p>未发现同键字段差异、单侧记录或重复键。</p>
            </ReportCard>
          ) : rows.length === 1 ? (
            <ReportCard
              title={rows[0].name}
              subtitle={rows[0].status}
              className="rp-output"
              actions={
                <>
                  <button className="text-button" onClick={() => setDetail(rows[0])}>
                    记录详情
                  </button>
                  <ExportReport />
                </>
              }
            >
              <Summary row={rows[0]} />
            </ReportCard>
          ) : (
            <ReportCard
              title="对账明细"
              className="rp-output"
              actions={
                <>
                  {rows.length > 8 && (
                    <input
                      type="search"
                      aria-label="查找对账记录"
                      placeholder="查找订单、字段或值"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  )}
                  <SegmentedControl
                    label="差异状态"
                    value={currentFacet}
                    onChange={setFacet}
                    options={[
                      { value: '', label: '全部 ' + rows.length },
                      ...[...counts].map(([value, total]) => ({ value, label: value + ' ' + total })),
                    ]}
                  />
                </>
              }
              footer={
                <>
                  <span>
                    当前 {matches.length} 条 · 导出包含全部 {rows.length} 条
                  </span>
                  {pager}
                  <div className="rp-line rp-end">
                    {matches.length < rows.length && <button className="text-button" disabled={!matches.length} type="button"
                      onClick={() => save(csv([data.header, ...matches.map(row => data.rows[row.index])]), 'reconcile-matches.csv')}>
                      导出当前匹配 {matches.length} 条
                    </button>}
                    <ExportReport label={'导出全部 ' + rows.length + ' 条'} />
                  </div>
                </>
              }
            >
              <div className="rp-table rp-differences" key={scope}>
                <table>
                  <thead>
                    <tr>
                      {keys.map((h, i) => head(h, i))}
                      {head('变动', keys.length)}
                      {!mainField && head('字段', keys.length + 1)}
                      {head('基准' + (mainField || '值'), keys.length + 2, true)}
                      {head('核对' + (mainField || '值'), keys.length + 3, true)}
                      {head('差额', keys.length + 4, true)}
                      <th>详情</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => (
                      <tr key={row.index} data-selected={row === selected} onClick={() => select(row)}>
                        {row.id.map((value, i) => (
                          <td key={i}>
                            {i ? (
                              value
                            ) : (
                              <button
                                className="text-button"
                                onClick={() => select(row)}
                                aria-pressed={row === selected}
                                aria-label={'选中 ' + row.name}
                              >
                                {value || '空值'}
                              </button>
                            )}
                          </td>
                        ))}
                        <td>
                          <span className={row.status === '变更' ? 'rp-warn' : ''}>{row.status}</span>
                        </td>
                        {!mainField && <td>{row.field}</td>}
                        {row.values.map((value, i) => (
                          <td data-number="true" key={i}>
                            {value || '空值'}
                          </td>
                        ))}
                        <td data-number="true" className="rp-delta">
                          {row.delta || '—'}
                        </td>
                        <td>
                          <button
                            className="text-button"
                            aria-label={'记录详情 ' + row.name}
                            onClick={() => setDetail(row)}
                          >
                            查看
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visible.length && <p>没有匹配的对账记录。</p>}
              </div>
              {selected && <InlineSources row={selected} open={() => setDetail(selected)} />}
            </ReportCard>
          )}
          {detail && (
            <RecordDetail
              title="记录详情 · 双表业务键"
              subtitle={detail.name}
              close={() => setDetail(undefined)}
              summary={
                <div className="rp-line">
                  <span className="rp-tag">{detail.status}</span>
                  <Summary row={detail} />
                </div>
              }
            >
              <PairedRecords row={detail} tables={sources} />
            </RecordDetail>
          )}
        </>
      )}
    </>
  );
}
