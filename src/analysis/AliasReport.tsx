import { useMemo, useState } from 'react';
import { Copy, Eye } from 'lucide-react';
import { useReport } from './report-context';
import { aliasGroups, type AliasGroup, type AliasRecord } from './alias-groups';
import { ReportCard, RecordDetail, Fields, FieldPicker, ExportReport, EditLink, usePages } from './ReportControls';
import { tablePreview } from './report-model';

function GroupCard({ group, one, open }: { group: AliasGroup; one: boolean; open: (row: AliasRecord) => void }) {
  const { copy } = useReport();
  const { pager, visible } = usePages(group.items, 10, group.name, '组内记录');
  return (
    <ReportCard
      className="rp-alias-card"
      title={one ? '脱敏预览' : group.items.length > 1 ? '同一组 × ' + group.items.length : '独立 · 1 条'}
      subtitle={[...group.fields].join('、') + ' · 已隐藏原值'}
      actions={
        <button
          type="button"
          className="text-button"
          onClick={() => copy(group.name)}
          aria-label={'复制替名 ' + group.name}
        >
          <Copy size={14} />
          复制
        </button>
      }
    >
      <code className="rp-alias">{group.name}</code>
      <div className="rp-alias-records">
        {visible.map((row) => (
          <div className="rp-line" key={row.number}>
            <span>第 {row.number} 行</span>
            <strong>
              {row.context
                .slice(0, 3)
                .map((v) => v.slice(0, 70))
                .join('　')}
            </strong>
            <button
              type="button"
              className="text-button rp-end"
              aria-label={'查看副本第 ' + row.number + ' 行'}
              onClick={() => open(row)}
            >
              <Eye size={14} />
              查看
            </button>
          </div>
        ))}
      </div>
      {pager}
    </ReportCard>
  );
}

export default function AliasReport() {
  const {
    task: { input, options },
    report,
    header,
    option,
    disabled,
    ready,
  } = useReport();
  const { records, groups, fields, issue } = useMemo(() => aliasGroups(report, options.keys), [report, options.keys]);
  const columns = useMemo(
    () => (fields.length ? fields : /^\s*[[{]/.test(input) ? [] : tablePreview(input).header),
    [input, fields],
  );
  const replaced = useMemo(() => new Set(groups.flatMap(group => [...group.fields])), [groups]);
  const [detail, open] = useState<AliasRecord>();
  const [search, filter] = useState('');
  const ordered = useMemo(
    () =>
      search.trim()
        ? groups.filter((g) => {
            const term = search.trim().toLowerCase();
            return (
              g.name.toLowerCase().includes(term) ||
              g.items.some((r) => r.context.some((v) => v.toLowerCase().includes(term)))
            );
          })
        : groups,
    [search, groups],
  );
  const { pager, visible } = usePages(ordered, 8, report.slice(0, 100) + search, '替名组');
  const source = usePages(records, 20, undefined, '脱敏来源');
  const single = records.length === 1;
  const context = options.salt || '空命名空间';
  const grouped = groups.length > 1;
  function showRecord(row: AliasRecord) {
    open(row);
  }
  return (
    <>
      {header(
        <>
          <FieldPicker label="替名字段" header={columns} />
          <label>
            复用范围
            <input
              disabled={disabled}
              aria-label="命名空间"
              placeholder="命名空间"
              value={options.salt}
              onChange={(e) => option({ salt: e.target.value })}
            />
          </label>
          <span className="rp-scope">相同值在同一命名空间内跨字段复用替名</span>
        </>,
      )}
      {ready && (
        <div className="rp-pair rp-alias-layout" data-one={single}>
          <ReportCard
            title="源记录 · 隐藏原值"
            className="rp-safe-source"
            subtitle={records.length + ' 条记录'}
            actions={<EditLink label="查看原文" />}
            footer={source.pager}
          >
            <div className="rp-safe-rows">
              {source.visible.map((row) => (
                <div key={row.number}>
                  <span>第 {row.number} 行</span>
                  <code>
                    {row.columns
                      .map(
                        (column, i) =>
                          column +
                          ' ' +
                          (row.aliases.has(column)
                            ? row.aliases.get(column)
                              ? '•••'
                              : '空值'
                            : row.values[i] || '空值'),
                      )
                      .join('　')}
                  </code>
                </div>
              ))}
            </div>
          </ReportCard>
          <section className="rp-output rp-group" tabIndex={-1}>
            {(!single || grouped) && (
              <div className="rp-line">
                <h2>{groups.length} 个替名组</h2>
                <span>共 {records.length} 条</span>
                {groups.length > 6 && (
                  <input
                    type="search"
                    className="rp-end"
                    value={search}
                    placeholder="查找替名或副本字段"
                    aria-label="查找替名或副本字段"
                    onChange={(e) => filter(e.target.value)}
                  />
                )}
              </div>
            )}
            {issue ? (
              <p role="alert">{issue}</p>
            ) : !visible.length ? (
              <p>{groups.length ? '没有匹配的替名。' : '选中字段均为空值，副本保留空值。'}</p>
            ) : (
              <div className="rp-alias-cards" data-multiple={grouped}>
                {visible.map((group) => (
                  <GroupCard group={group} key={group.name} one={single && !grouped} open={showRecord} />
                ))}
              </div>
            )}
            <div className="rp-line">
              {pager}
              <span>仅导出脱敏后的副本 · 已替换 {replaced.size} 个字段</span>
              {!issue && !!fields.length && <details>
                <summary>核对未替换字段（{fields.filter(field => !replaced.has(field)).length}）</summary>
                <p className="disclosure-scroll" style={{ overflowWrap: 'anywhere' }}>
                  {fields.filter(field => !replaced.has(field)).join('、') || '已识别字段均有替换'}。
                  统计基于表头或首条记录，其他记录可能有额外字段。分享之前请检查副本。
                </p>
              </details>}
              <div className="rp-end">
                <ExportReport />
              </div>
            </div>
          </section>
          {detail && (
            <RecordDetail
              title="记录详情 · 脱敏副本"
              subtitle={'第 ' + detail.number + ' 行 · 命名空间 ' + context}
              close={() => open(undefined)}
            >
              <Fields header={detail.columns} values={detail.values} />
            </RecordDetail>
          )}
        </div>
      )}
    </>
  );
}
